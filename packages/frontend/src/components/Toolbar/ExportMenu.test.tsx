import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EditorProvider } from '../../context/EditorContext';
import { ToastContainer } from '../Toast/Toast';
import { downloadBlob } from '../../services/download';
import { fpdService } from '../../services/fpdService';
import { ExportMenu } from './ExportMenu';

// jsdom has no object URLs to download from.
vi.mock('../../services/download', () => ({ downloadBlob: vi.fn(), downloadUrl: vi.fn() }));

const DECOMPOSED = [
    '@startfpd',
    'title "Plant"',
    'product P1 "Raw"',
    'product P2 "Done"',
    'process_operator O1 "Cut" {',
    '  process_operator O1a "Saw"',
    '  P1 --> O1a',
    '  O1a --> P2',
    '}',
    'P1 --> O1',
    'O1 --> P2',
    '@endfpd',
].join('\n');

function renderMenu(source: string, levelId?: string) {
    render(
        <EditorProvider value={{ source, loading: false, hasErrors: false }}>
            <ExportMenu processTitle="Plant" levelId={levelId} />
            <ToastContainer />
        </EditorProvider>,
    );
}

function choose(label: string) {
    fireEvent.click(screen.getByRole('button', { name: 'Export diagram' }));
    fireEvent.click(screen.getByText(label));
}

const downloads = () => vi.mocked(downloadBlob).mock.calls;

afterEach(() => vi.clearAllMocks());

describe('ExportMenu', () => {
    it('downloads the XML and says what it does not hold', async () => {
        renderMenu(DECOMPOSED);
        choose('Export VDI 3682 XML');

        await waitFor(() => expect(downloads()).toHaveLength(1));
        const [blob, name] = downloads()[0];
        expect(name).toBe('Plant.xml');
        expect(blob.type).toBe('application/xml');
        expect(screen.getByRole('alert').textContent).toContain('Sub-processes are not written');
    });

    it('shows the warnings of the AutomationML export', async () => {
        vi.spyOn(fpdService, 'buildAml').mockReturnValue({
            xml: '<CAEXFile/>',
            warnings: ['First thing left out', 'Second thing left out'],
        });
        renderMenu(DECOMPOSED);
        choose('Export AutomationML');

        await waitFor(() => expect(downloads()).toHaveLength(1));
        expect(downloads()[0][1]).toBe('Plant.aml');
        const alert = screen.getByRole('alert').textContent;
        expect(alert).toContain('First thing left out');
        expect(alert).toContain('Second thing left out');
    });

    it('shows no warning when the export has none', async () => {
        renderMenu(DECOMPOSED);
        choose('Export FPD Text');

        await waitFor(() => expect(downloads()).toHaveLength(1));
        expect(downloads()[0][1]).toBe('Plant.fpd');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('makes the PDF of the whole document with the core', async () => {
        const exportPdf = vi.spyOn(fpdService, 'exportPdf');
        renderMenu(DECOMPOSED);
        choose('Export PDF Document');

        await waitFor(() => expect(downloads()).toHaveLength(1));
        const [blob, name] = downloads()[0];
        expect(name).toBe('Plant.pdf');
        expect(blob.type).toBe('application/pdf');
        expect(blob.size).toBeGreaterThan(0);
        expect(exportPdf).toHaveBeenCalledWith(
            DECOMPOSED,
            expect.objectContaining({ title: 'Plant' }),
            undefined,
        );
    });

    it('makes the PDF of the sub-process that is shown', async () => {
        const exportPdf = vi.spyOn(fpdService, 'exportPdf');
        renderMenu(DECOMPOSED, 'O1');
        choose('Export PDF Document');

        await waitFor(() => expect(downloads()).toHaveLength(1));
        expect(downloads()[0][1]).toBe('Plant_O1.pdf');
        expect(exportPdf).toHaveBeenCalledWith(
            DECOMPOSED,
            expect.objectContaining({ title: 'Plant – O1' }),
            'O1',
        );
    });

    it('says so when an export fails, and downloads nothing', async () => {
        vi.spyOn(fpdService, 'exportPdf').mockRejectedValue(new Error('No such level'));
        renderMenu(DECOMPOSED, 'O9');
        choose('Export PDF Document');

        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toContain('No such level'),
        );
        expect(downloads()).toHaveLength(0);
    });

    it('cannot export an empty document', () => {
        renderMenu('  ');
        expect(
            screen.getByRole<HTMLButtonElement>('button', { name: 'Export diagram' }).disabled,
        ).toBe(true);
    });
});
