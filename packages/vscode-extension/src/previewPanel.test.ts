import { afterEach, describe, it, expect, vi } from 'vitest';

/**
 * The preview webview's own part.
 *
 * The diagram itself is core's business and covered by core's tests. What only
 * exists here is the webview shell (its Content Security Policy, and the script
 * that turns an SVG string arriving by message into DOM: both guard against
 * script injection) and the messages between the panel and the page.
 */

const disposable = { dispose: vi.fn() };

function makeWebview() {
    return {
        html: '',
        cspSource: 'vscode-webview://test',
        asWebviewUri: (uri: { path: string }) => ({ toString: () => `vscode-webview:${uri.path}` }),
        onDidReceiveMessage: vi.fn(() => disposable),
        postMessage: vi.fn(),
    };
}

const webview = makeWebview();

vi.mock('vscode', () => ({
    Uri: {
        file: (p: string) => ({ path: p, fsPath: p }),
        joinPath: (base: { path: string }, ...parts: string[]) => ({
            path: [base.path, ...parts].join('/'),
            fsPath: [base.path, ...parts].join('/'),
        }),
    },
    ViewColumn: { Beside: 2, One: 1 },
    window: {
        createWebviewPanel: () => ({
            webview,
            onDidDispose: vi.fn(() => disposable),
            reveal: vi.fn(),
            dispose: vi.fn(),
            title: '',
        }),
        showTextDocument: vi.fn(),
        showErrorMessage: vi.fn(),
    },
    workspace: { openTextDocument: vi.fn() },
    Position: class {},
    Selection: class {
        constructor(
            public anchor: unknown,
            public active: unknown,
        ) {}
    },
    Range: class {},
    TextEditorRevealType: { InCenter: 2 },
}));

import { PreviewPanel } from './previewPanel';
import { StateManager } from './stateManager';

afterEach(() => {
    PreviewPanel.getCurrent()?.dispose();
    webview.postMessage.mockClear();
    webview.onDidReceiveMessage.mockClear();
});

/** Build a panel and hand back the HTML it installed on its webview. */
function webviewHtml(): string {
    const stateManager = {
        onStateChanged: vi.fn(() => () => undefined),
        getSnapshot: () => ({ svg: '', errors: [], version: 0 }),
        getService: () => ({}),
        loadFromText: vi.fn(async () => undefined),
        parse: vi.fn(async () => ({ model: {}, diagram: {} })),
    };
    PreviewPanel.createOrShow(
        { path: '/ext', fsPath: '/ext' } as never,
        stateManager as never,
        undefined,
    );
    return webview.html;
}

describe('preview webview shell', () => {
    it('locks scripts to a nonce and forbids everything else by default', () => {
        const html = webviewHtml();
        const csp = /content="([^"]*default-src[^"]*)"/.exec(html)?.[1];
        expect(csp).toBeDefined();
        expect(csp).toContain("default-src 'none'");
        expect(csp).toContain("object-src 'none'");
        // Scripts must run by nonce, never inline.
        expect(csp).toMatch(/script-src 'nonce-[A-Za-z0-9]+'/);
        expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    });

    it('gives every script tag the nonce from the policy', () => {
        const html = webviewHtml();
        const nonce = /script-src 'nonce-([A-Za-z0-9]+)'/.exec(html)?.[1];
        expect(nonce).toBeTruthy();
        const scripts = html.match(/<script[^>]*>/g) ?? [];
        expect(scripts.length).toBeGreaterThan(0);
        for (const tag of scripts) {
            expect(tag).toContain(`nonce="${nonce}"`);
        }
    });

    it('uses a fresh nonce for each panel', () => {
        const first = /nonce-([A-Za-z0-9]+)/.exec(webviewHtml())?.[1];
        PreviewPanel.getCurrent()?.dispose();
        const second = /nonce-([A-Za-z0-9]+)/.exec(webviewHtml())?.[1];
        expect(first).toBeTruthy();
        expect(second).not.toBe(first);
    });

    it('builds the SVG through DOMParser rather than innerHTML', () => {
        const html = webviewHtml();
        expect(html).toContain('DOMParser');
        // The diagram must never be assigned as markup.
        expect(html).not.toMatch(/preview\.innerHTML\s*=\s*[^'"]*svg/i);
    });
});

describe('preview messages', () => {
    const TEXT = [
        '@startfpd',
        'title "Tank Farm"',
        'product P1 "Raw material"',
        'product P2 "Stored material"',
        'process_operator O1 "Storing" {',
        '  process_operator O1a "Filling"',
        '  P1 --> O1a',
        '  O1a --> P2',
        '}',
        'P1 --> O1',
        'O1 --> P2',
        'P1 --> O9',
        '@endfpd',
    ].join('\n');

    function makeEditor(text: string) {
        const lines = text.split('\n');
        return {
            document: {
                languageId: 'fpd',
                lineCount: lines.length,
                getText: () => text,
                lineAt: (line: number) => ({ range: { start: { line, character: 0 } } }),
            },
            selection: undefined as unknown as { anchor: { line: number } },
            revealRange: vi.fn(),
            viewColumn: 1,
        };
    }

    /** A panel on the real state manager, and what the page would send it. */
    async function openPanel(text: string) {
        const editor = makeEditor(text);
        const panel = PreviewPanel.createOrShow(
            { path: '/ext', fsPath: '/ext' } as never,
            new StateManager({ appendLine: vi.fn() } as never),
            editor as never,
        );
        await panel.update();
        const fromPage = webview.onDidReceiveMessage.mock.calls[0][0] as (m: unknown) => void;
        return { panel, editor, fromPage };
    }

    const lastMessage = () => webview.postMessage.mock.calls.at(-1)![0];

    it('sends the drawing together with the errors and warnings of the text', async () => {
        await openPanel(TEXT);

        const message = lastMessage();
        expect(message.type).toBe('svgUpdate');
        expect(message.svg).toContain('data-element-id="O1"');
        expect(message.errors).toEqual(["Line 12: Element 'O9' is not defined"]);
        expect(message.warnings).toEqual([]);
        expect(message.title).toBe('Tank Farm');
        expect(message.levelPath).toEqual([]);
    });

    it('clears the page for an empty text', async () => {
        await openPanel('');
        expect(lastMessage()).toEqual({ type: 'clear' });
    });

    it('opens a sub-process on request of the page, and the top level again', async () => {
        const { fromPage } = await openPanel(TEXT);

        fromPage({ type: 'openLevel', operatorId: 'O1' });
        expect(lastMessage().levelPath).toEqual([{ operatorId: 'O1', label: 'Storing' }]);
        expect(lastMessage().svg).toContain('data-element-id="O1a"');

        fromPage({ type: 'openLevel', operatorId: null });
        expect(lastMessage().levelPath).toEqual([]);
    });

    it('puts the cursor on the line the page names, inside the document', async () => {
        const { editor, fromPage } = await openPanel(TEXT);

        fromPage({ type: 'goToLine', line: 5 });
        expect(editor.selection.anchor).toEqual({ line: 4, character: 0 });
        expect(editor.revealRange).toHaveBeenCalledTimes(1);

        fromPage({ type: 'goToLine', line: '999' });
        expect(editor.selection.anchor).toEqual({ line: 12, character: 0 });

        fromPage({ type: 'goToLine', line: 'not a line' });
        expect(editor.revealRange).toHaveBeenCalledTimes(2);
    });

    it('stops sending when the panel is closed', async () => {
        const stateManager = new StateManager({ appendLine: vi.fn() } as never);
        const panel = PreviewPanel.createOrShow(
            { path: '/ext', fsPath: '/ext' } as never,
            stateManager,
            makeEditor(TEXT) as never,
        );
        await panel.update();
        expect(webview.postMessage).toHaveBeenCalled();

        panel.dispose();
        webview.postMessage.mockClear();
        await stateManager.loadFromText(TEXT);

        expect(PreviewPanel.isActive()).toBe(false);
        expect(webview.postMessage).not.toHaveBeenCalled();
    });
});
