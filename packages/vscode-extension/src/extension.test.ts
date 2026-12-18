import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ui = vi.hoisted(() => ({
    commands: new Map<string, () => Promise<void> | void>(),
    log: [] as string[],
    saveTarget: undefined as string | undefined,
    showInformationMessage: vi.fn(),
    showWarningMessage: vi.fn(),
    showErrorMessage: vi.fn(),
}));

vi.mock('vscode', async () => {
    const mock = await import('./testing/vscodeMock');
    return {
        ...mock,
        Uri: { file: (fsPath: string) => ({ fsPath }) },
        commands: {
            registerCommand: (id: string, run: () => Promise<void> | void) => {
                ui.commands.set(id, run);
                return new mock.Disposable(() => ui.commands.delete(id));
            },
        },
        window: Object.assign(mock.window, {
            createOutputChannel: () => ({
                appendLine: (line: string) => ui.log.push(line),
                dispose: () => undefined,
            }),
            showSaveDialog: async () =>
                ui.saveTarget === undefined ? undefined : { fsPath: ui.saveTarget },
            showInformationMessage: ui.showInformationMessage,
            showWarningMessage: ui.showWarningMessage,
            showErrorMessage: ui.showErrorMessage,
        }),
        workspace: Object.assign(mock.workspace, {
            getConfiguration: () => ({ get: <T>(_key: string, fallback: T) => fallback }),
        }),
    };
});

// The skill installer and the preview panel have tests of their own.
vi.mock('./skillInstaller', () => ({ registerSkillInstaller: vi.fn() }));
vi.mock('./previewPanel', () => ({
    PreviewPanel: { createOrShow: vi.fn(), isActive: () => false, getCurrent: () => undefined },
}));

import { FpdService } from '@fpd-editor/core';
import { activate, deactivate } from './extension';
import { createDocument, window } from './testing/vscodeMock';

const ROOT = path.resolve(__dirname, '..');
const EXAMPLES_DIR = path.resolve(ROOT, '../../docs/examples');
const SIMPLE = fs.readFileSync(path.join(EXAMPLES_DIR, 'dosing-module.fpd'), 'utf-8');
const DECOMPOSED = fs.readFileSync(
    path.join(EXAMPLES_DIR, 'dosing-module-decomposed.fpd'),
    'utf-8',
);

let dir: string;
let context: { subscriptions: { dispose(): void }[] };

function open(text: string, languageId = 'fpd'): void {
    window.activeTextEditor = {
        document: Object.assign(createDocument(text, languageId), {
            fileName: path.join(dir, 'plant.fpd'),
        }),
    };
}

async function run(format: string, target = `plant.${format}`): Promise<string> {
    ui.saveTarget = path.join(dir, target);
    await ui.commands.get(`fpd.export.${format}`)!();
    return ui.saveTarget;
}

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fpd-export-'));
    context = { subscriptions: [] };
    window.activeTextEditor = undefined;
    ui.log.length = 0;
    vi.clearAllMocks();
    activate(context as never);
});

afterEach(() => {
    for (const subscription of context.subscriptions) subscription.dispose();
    deactivate();
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
});

describe('commands', () => {
    it('registers every command of package.json', () => {
        const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
        const declared: string[] = manifest.contributes.commands.map(
            (c: { command: string }) => c.command,
        );
        // `fpd.skill.install` is registered by the skill installer, mocked here.
        expect([...ui.commands.keys(), 'fpd.skill.install'].sort()).toEqual(declared.sort());
    });
});

describe('export', () => {
    it('writes each format of a document without findings and says so', async () => {
        open(SIMPLE);
        const starts: Record<string, string> = {
            svg: '<svg',
            pdf: '%PDF-',
            xml: '<?xml',
            aml: '<?xml',
            text: '@startfpd',
        };
        for (const [format, start] of Object.entries(starts)) {
            const file = await run(format);
            expect(fs.readFileSync(file, 'latin1').startsWith(start), format).toBe(true);
        }
        expect(ui.showInformationMessage).toHaveBeenCalledTimes(5);
        expect(ui.showInformationMessage).toHaveBeenCalledWith('Exported SVG Image: plant.svg');
        expect(ui.showWarningMessage).not.toHaveBeenCalled();
        expect(ui.showErrorMessage).not.toHaveBeenCalled();
    });

    it('shows and logs what the VDI 3682 XML export leaves out', async () => {
        open(DECOMPOSED);
        const { warnings } = new FpdService().buildXml(DECOMPOSED);
        expect(warnings.length).toBeGreaterThan(0);

        const file = await run('xml');

        expect(fs.existsSync(file)).toBe(true);
        expect(ui.showInformationMessage).not.toHaveBeenCalled();
        const message: string = ui.showWarningMessage.mock.calls[0][0];
        expect(message).toContain(`plant.xml, with ${warnings.length} warning(s).`);
        for (const warning of warnings) {
            expect(message).toContain(warning);
            expect(ui.log).toContain(`Export warning: ${warning}`);
        }
    });

    it('shows and logs the warnings of the AutomationML export the same way', async () => {
        open(SIMPLE);
        vi.spyOn(FpdService.prototype, 'buildAml').mockReturnValue({
            xml: '<CAEXFile/>',
            warnings: ['Something AutomationML cannot hold.'],
        });

        const file = await run('aml');

        expect(fs.readFileSync(file, 'utf-8')).toBe('<CAEXFile/>');
        expect(ui.showWarningMessage.mock.calls[0][0]).toContain(
            'with 1 warning(s). Something AutomationML cannot hold.',
        );
        expect(ui.log).toContain('Export warning: Something AutomationML cannot hold.');
    });

    it('hands the name of the target file to the AutomationML export', async () => {
        open(SIMPLE);
        const buildAml = vi.spyOn(FpdService.prototype, 'buildAml');
        await run('aml', 'line 4.aml');
        expect(buildAml).toHaveBeenCalledWith(SIMPLE, 'line 4.aml');
    });

    // The extension does not hold an export back because of errors in the text
    // (the command line does): what could be read is written, in every format.
    it('exports a text with errors in every format alike', async () => {
        const broken = [
            '@startfpd',
            'product P1 "In"',
            'process_operator O1 "Op"',
            'P1 --> O9',
            'P1 --> O1',
        ].join('\n');
        expect(
            new FpdService().parse(broken).model.diagnostics.some((d) => d.severity === 'error'),
        ).toBe(true);
        open(broken);

        for (const format of ['svg', 'pdf', 'xml', 'aml', 'text']) {
            expect(fs.existsSync(await run(format)), format).toBe(true);
        }
        expect(ui.showErrorMessage).not.toHaveBeenCalled();
    });

    it('writes nothing when the save dialog is cancelled', async () => {
        open(SIMPLE);
        await ui.commands.get('fpd.export.svg')!();
        expect(fs.readdirSync(dir)).toEqual([]);
        expect(ui.showInformationMessage).not.toHaveBeenCalled();
    });

    it('asks for an FPD file when there is none, or an empty one', async () => {
        await run('svg');
        open(SIMPLE, 'plaintext');
        await run('svg');
        expect(ui.showWarningMessage).toHaveBeenCalledTimes(2);
        expect(ui.showWarningMessage).toHaveBeenLastCalledWith(
            'Please open an FPD file to export.',
        );

        open('  \n');
        await run('svg');
        expect(ui.showWarningMessage).toHaveBeenLastCalledWith('The FPD file is empty.');
        expect(fs.readdirSync(dir)).toEqual([]);
    });

    it('reports a failed export without file paths', async () => {
        open(SIMPLE);
        vi.spyOn(FpdService.prototype, 'exportSvg').mockImplementation(() => {
            throw new Error('cannot read C:\\Users\\me\\secret.txt or /home/me/secret.txt');
        });

        await run('svg');

        expect(ui.showErrorMessage).toHaveBeenCalledWith(
            'Export failed: cannot read <path> or <path>',
        );
        expect(fs.readdirSync(dir)).toEqual([]);
    });
});
