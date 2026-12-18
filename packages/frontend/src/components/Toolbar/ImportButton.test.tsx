import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ToastContainer } from '../Toast/Toast';
import { fpdService } from '../../services/fpdService';
import { ImportButton } from './ImportButton';

const FPD = '@startfpd\nproduct P1 "Raw"\nprocess_operator O1 "Cut"\nP1 --> O1\n@endfpd';

function importFile(name: string, content: string) {
    const onImport = vi.fn();
    const { container } = render(
        <>
            <ImportButton onImport={onImport} />
            <ToastContainer />
        </>,
    );
    const file = new File([content], name);
    // jsdom's File has no text().
    file.text = () => Promise.resolve(content);
    fireEvent.change(container.querySelector('input[type="file"]')!, {
        target: { files: [file] },
    });
    return onImport;
}

afterEach(() => vi.restoreAllMocks());

describe('ImportButton', () => {
    it('hands on the text of an FPD file as it is', async () => {
        const onImport = importFile('process.fpd', FPD);
        await waitFor(() => expect(onImport).toHaveBeenCalledWith(FPD, []));
    });

    it('turns other formats into FPD text', async () => {
        const { xml } = fpdService.buildXml(FPD);
        const onImport = importFile('process.xml', xml);

        await waitFor(() => expect(onImport).toHaveBeenCalled());
        const [source] = onImport.mock.calls[0];
        expect(source).toContain('@startfpd');
        expect(source).toContain('product P1 "Raw"');
    });

    it('hands on what the file held that could not be taken over', async () => {
        vi.spyOn(fpdService, 'importFile').mockReturnValue({
            ...fpdService.parse(FPD),
            source: FPD,
            importWarnings: ['Characteristics are not supported yet'],
        });
        const onImport = importFile('process.aml', '<CAEXFile/>');

        await waitFor(() =>
            expect(onImport).toHaveBeenCalledWith(FPD, ['Characteristics are not supported yet']),
        );
    });

    it('says so when a file cannot be read, and imports nothing', async () => {
        vi.spyOn(fpdService, 'importFile').mockImplementation(() => {
            throw new Error('Not a VDI 3682 document');
        });
        const onImport = importFile('broken.xml', '<nonsense');

        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toContain('Not a VDI 3682 document'),
        );
        expect(onImport).not.toHaveBeenCalled();
        // The button is ready for the next file.
        expect(screen.getByRole<HTMLButtonElement>('button', { name: /Import/ }).disabled).toBe(
            false,
        );
    });
});
