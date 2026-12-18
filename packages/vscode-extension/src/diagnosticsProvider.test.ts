import * as fs from 'fs';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('vscode', async () => await import('./testing/vscodeMock'));

import { FpdService } from '@fpd-editor/core';
import {
    FpdDiagnosticsProvider,
    diagnosticRange,
    registerDiagnosticsProvider,
} from './diagnosticsProvider';
import {
    createDocument,
    Diagnostic,
    DiagnosticSeverity,
    fire,
    publishedDiagnostics,
    window,
    type MockTextDocument,
} from './testing/vscodeMock';

const EXAMPLES_DIR = path.resolve(__dirname, '../../../docs/examples');

function fpd(...lines: string[]): string {
    return lines.join('\n');
}

/** A complete document around the given lines; they start on line 2. */
function wrapped(...lines: string[]): string {
    return fpd('@startfpd', ...lines, '@endfpd');
}

const STATE = 'product P1 "In"';
const OPERATOR = 'process_operator O1 "Op"';
const FLOW = 'P1 --> O1';

function check(text: string): Diagnostic[] {
    const provider = new FpdDiagnosticsProvider();
    const document = createDocument(text);
    provider.validateDocument(document as never);
    return publishedDiagnostics.get(document.uri.toString()) ?? [];
}

function errors(text: string): Diagnostic[] {
    return check(text).filter((d) => d.severity === DiagnosticSeverity.Error);
}

/** The text a diagnostic is shown on; `line` counts from 1 as in the editor. */
function marked(text: string, diagnostic: Diagnostic): { line: number; text: string } {
    const { start, end } = diagnostic.range;
    expect(end.line).toBe(start.line);
    return {
        line: start.line + 1,
        text: text.split('\n')[start.line].slice(start.character, end.character),
    };
}

function find(diagnostics: Diagnostic[], message: RegExp): Diagnostic {
    const found = diagnostics.find((d) => message.test(d.message));
    expect(found, `no diagnostic matching ${message}`).toBeDefined();
    return found!;
}

beforeEach(() => {
    publishedDiagnostics.clear();
    window.activeTextEditor = undefined;
});

describe('valid documents', () => {
    const examples = fs.readdirSync(EXAMPLES_DIR).filter((name) => name.endsWith('.fpd'));

    it('finds the examples', () => {
        expect(examples.length).toBeGreaterThanOrEqual(4);
    });

    it.each(examples)('reports no error in docs/examples/%s', (name) => {
        const text = fs.readFileSync(path.join(EXAMPLES_DIR, name), 'utf-8');
        expect(errors(text).map((d) => d.message)).toEqual([]);
    });

    // Each of these was marked as an error by the regular expressions this
    // provider had instead of the parser.
    it.each([
        [
            'a comment after a declaration',
            wrapped('product P1 "In" // raw material', OPERATOR, FLOW),
        ],
        ['a comment after a connection', wrapped(STATE, OPERATOR, 'P1 --> O1 // feeds it')],
        ['a connection without spaces', wrapped(STATE, OPERATOR, 'P1-->O1')],
        ['a comment after @startfpd', fpd('@startfpd // begin', STATE, OPERATOR, FLOW, '@endfpd')],
        ['an id with letters beyond ASCII', wrapped('product Öl "Oil"', OPERATOR, 'Öl --> O1')],
        ['an escaped quote in a label', wrapped('product P1 "5\\" pipe"', OPERATOR, FLOW)],
        ['a backslash in a label', wrapped('product P1 "C:\\temp"', OPERATOR, FLOW)],
        [
            'a comment after a closing brace',
            wrapped('system "S" {', STATE, OPERATOR, FLOW, '} // end of S'),
        ],
    ])('accepts %s', (_name, text) => {
        expect(errors(text).map((d) => d.message)).toEqual([]);
    });

    it('reports nothing for an empty document', () => {
        expect(check('')).toEqual([]);
        expect(check('  \n\t\n')).toEqual([]);
    });
});

describe('mistakes', () => {
    it('reports an undefined element on the line of the connection', () => {
        const text = wrapped('product P1 "In"', 'P1 --> O9');
        const d = find(errors(text), /'O9' is not defined/);
        expect(marked(text, d).line).toBe(3);
    });

    it('reports a duplicate id on the second declaration', () => {
        const text = wrapped(
            'product P1 "In"',
            'process_operator O1 "Op"',
            '  product P1 "Again"',
            'P1 --> O1',
        );
        const d = find(errors(text), /Duplicate element ID 'P1'/);
        expect(marked(text, d)).toEqual({ line: 4, text: 'product' });
    });

    it('marks an unterminated string from its quote to the end of the line', () => {
        const text = wrapped('process_operator O1 "Op"', 'product P1 "In', 'P1 --> O1');
        const d = find(errors(text), /Unterminated string/);
        expect(marked(text, d)).toEqual({ line: 3, text: '"In' });
    });

    it('reports a missing @endfpd where the text ends', () => {
        const text = fpd('@startfpd', 'product P1 "In"', 'process_operator O1 "Op"', 'P1 --> O1');
        const d = find(errors(text), /Missing @endfpd/);
        expect(marked(text, d)).toEqual({ line: 4, text: 'P1 --> O1' });
    });

    it('reports a state-to-state flow as a warning on its line, without the indentation', () => {
        const text = wrapped(
            'product P1 "In"',
            'product P2 "Out"',
            'process_operator O1 "Op"',
            'P1 --> O1',
            'O1 --> P2',
            '    P1 --> P2  ',
        );
        const d = find(check(text), /State -> State/);
        expect(d.severity).toBe(DiagnosticSeverity.Warning);
        expect(marked(text, d)).toEqual({ line: 7, text: 'P1 --> P2' });
    });

    it('reports a flow to a technical resource', () => {
        const text = wrapped('product P1 "In"', 'technical_resource T1 "Tank"', 'P1 --> T1');
        expect(check(text).some((d) => d.range.start.line === 3)).toBe(true);
    });

    it('reports an element id of the reserved form system_<n>', () => {
        const text = wrapped('product system_1 "In"');
        const d = find(errors(text), /'system_1' cannot be used as an element ID/);
        expect(marked(text, d).line).toBe(2);
    });

    it('reports an element that is connected to nothing as a warning', () => {
        const text = wrapped('product P1 "In"');
        const d = find(check(text), /not connected/);
        expect(d.severity).toBe(DiagnosticSeverity.Warning);
        expect(marked(text, d)).toEqual({ line: 2, text: 'product P1 "In"' });
    });

    it('reports exactly what core reports', () => {
        const text = wrapped('product P1 "In', 'P1 --> O9', 'product P1 "x"', 'bogus');
        const { model } = new FpdService().parse(text);
        expect(model.diagnostics.length).toBeGreaterThan(2);
        expect(check(text).map((d) => d.message)).toEqual(model.diagnostics.map((d) => d.message));
        expect(check(text).every((d) => d.source === 'fpd')).toBe(true);
    });
});

describe('diagnosticRange', () => {
    const document = createDocument(
        fpd('@startfpd', '  P1 -.-> O1 @boundary-top', '  system "Cell" #2 -12.5,50', ''),
    );
    const range = (line?: number, column?: number) => {
        const r = diagnosticRange(document as never, {
            severity: 'error',
            message: 'm',
            line,
            column,
        });
        return [r.start.line, r.start.character, r.end.line, r.end.character];
    };

    it('marks the token that starts at the column', () => {
        expect(range(2, 3)).toEqual([1, 2, 1, 4]); // P1
        expect(range(2, 6)).toEqual([1, 5, 1, 9]); // -.->
        expect(range(2, 14)).toEqual([1, 13, 1, 26]); // @boundary-top
        expect(range(3, 10)).toEqual([2, 9, 2, 15]); // "Cell"
        expect(range(3, 17)).toEqual([2, 16, 2, 18]); // #2
        expect(range(3, 20)).toEqual([2, 19, 2, 24]); // -12.5
    });

    it('marks one character where no token starts', () => {
        expect(range(3, 25)).toEqual([2, 24, 2, 25]); // the comma
    });

    it('marks the line without its indentation when there is no usable column', () => {
        expect(range(2)).toEqual([1, 2, 1, 26]);
        expect(range(2, 99)).toEqual([1, 2, 1, 26]);
        expect(range(2, 0)).toEqual([1, 2, 1, 26]);
    });

    it('marks the first line when there is no line', () => {
        expect(range()).toEqual([0, 0, 0, 9]);
        expect(range(undefined, 4)).toEqual([0, 0, 0, 9]);
    });

    it('stays inside the document for a line beyond its end', () => {
        expect(range(99)).toEqual([3, 0, 3, 0]);
        expect(range(0, 0)).toEqual([0, 0, 0, 9]);
    });
});

describe('a failure inside core', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('becomes one diagnostic instead of an exception', () => {
        vi.spyOn(FpdService.prototype, 'parse').mockImplementation(() => {
            throw new Error('boom');
        });
        const log = { appendLine: vi.fn() };
        const provider = new FpdDiagnosticsProvider(log as never);
        const document = createDocument(wrapped('product P1 "In"'));

        expect(() => provider.validateDocument(document as never)).not.toThrow();

        const diagnostics = publishedDiagnostics.get(document.uri.toString()) ?? [];
        expect(diagnostics.map((d) => d.message)).toEqual(['The FPD check failed: boom']);
        expect(diagnostics[0].range.start.line).toBe(0);
        expect(log.appendLine).toHaveBeenCalledWith('Diagnostics failed: boom');
    });
});

describe('registerDiagnosticsProvider', () => {
    const BROKEN = fpd('@startfpd', 'P1 --> O9', '@endfpd');
    let context: { subscriptions: { dispose(): void }[] };
    const published = (document: MockTextDocument) =>
        publishedDiagnostics.get(document.uri.toString());

    beforeEach(() => {
        vi.useFakeTimers();
        context = { subscriptions: [] };
    });

    afterEach(() => {
        for (const subscription of context.subscriptions) subscription.dispose();
        vi.useRealTimers();
    });

    it('checks the document of the active editor at once', () => {
        const document = createDocument(BROKEN);
        window.activeTextEditor = { document };
        registerDiagnosticsProvider(context as never);
        expect(published(document)?.length).toBeGreaterThan(0);
    });

    it('checks a document when it is opened and when its editor becomes active', () => {
        registerDiagnosticsProvider(context as never);
        const opened = createDocument(BROKEN, 'fpd', 'opened.fpd');
        const activated = createDocument(BROKEN, 'fpd', 'activated.fpd');

        fire.openTextDocument(opened);
        fire.changeActiveTextEditor({ document: activated });
        fire.changeActiveTextEditor(undefined);

        expect(published(opened)?.length).toBeGreaterThan(0);
        expect(published(activated)?.length).toBeGreaterThan(0);
    });

    it('checks a changed document once, 300 ms after the last change', () => {
        registerDiagnosticsProvider(context as never);
        const document = createDocument(BROKEN);

        fire.changeTextDocument({ document });
        vi.advanceTimersByTime(200);
        fire.changeTextDocument({ document });
        vi.advanceTimersByTime(299);
        expect(published(document)).toBeUndefined();

        vi.advanceTimersByTime(1);
        expect(published(document)?.length).toBeGreaterThan(0);
    });

    it('does not let a change of another kind of document put the check off', () => {
        registerDiagnosticsProvider(context as never);
        const document = createDocument(BROKEN);
        const log = createDocument('some output', 'log', 'output.log');

        fire.changeTextDocument({ document });
        vi.advanceTimersByTime(200);
        fire.changeTextDocument({ document: log });
        vi.advanceTimersByTime(100);

        expect(published(document)?.length).toBeGreaterThan(0);
        expect(published(log)).toBeUndefined();
    });

    it('leaves documents of other languages alone', () => {
        registerDiagnosticsProvider(context as never);
        const document = createDocument(BROKEN, 'plaintext', 'notes.txt');
        fire.openTextDocument(document);
        expect(published(document)).toBeUndefined();
    });

    it('removes the diagnostics of a document that is closed', () => {
        registerDiagnosticsProvider(context as never);
        const document = createDocument(BROKEN);
        fire.openTextDocument(document);
        fire.closeTextDocument(document);
        expect(published(document)).toBeUndefined();
    });

    it('does not check after it was disposed', () => {
        registerDiagnosticsProvider(context as never);
        const document = createDocument(BROKEN);
        fire.changeTextDocument({ document });
        for (const subscription of context.subscriptions.splice(0)) subscription.dispose();
        vi.advanceTimersByTime(1000);
        expect(published(document)).toBeUndefined();
    });
});
