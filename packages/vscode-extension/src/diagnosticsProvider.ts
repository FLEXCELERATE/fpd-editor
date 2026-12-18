import * as vscode from 'vscode';
import { CONNECTION_OPERATORS, FpdService } from '@fpd-editor/core';
import type { Diagnostic as FpdDiagnostic } from '@fpd-editor/core';

/** Typing pauses this long before the document is checked again. */
const VALIDATION_DELAY_MS = 300;

const DIAGNOSTIC_SOURCE = 'fpd';

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * What a column of core can point at, tried in this order at that position: a
 * string (to its closing quote or the end of the line), a connection operator,
 * an `@word`, a word, a `#2` ordinal, a number. The operators come from core
 * and stand before the number, so that `-->` is not read as a sign.
 */
const TOKEN_AT = new RegExp(
    [
        String.raw`"(?:\\["\\]|[^"])*"?`,
        ...[...CONNECTION_OPERATORS.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp),
        String.raw`@[\p{L}\p{N}_-]+`,
        String.raw`[\p{L}_][\p{L}\p{N}_]*`,
        String.raw`#\d+`,
        String.raw`-?(?:\d+\.?\d*|\.\d+)`,
    ].join('|'),
    'uy',
);

/**
 * The part of the document a finding of core is shown on. Core counts lines
 * and columns from 1, VS Code from 0.
 *
 * - Line and column: the token that starts at the column, or the one character
 *   there when it starts none.
 * - Line only: that line without its indentation.
 * - No line (a finding about the document as a whole): the first line.
 */
export function diagnosticRange(
    document: vscode.TextDocument,
    diagnostic: FpdDiagnostic,
): vscode.Range {
    const lastLine = Math.max(document.lineCount - 1, 0);
    const line = Math.min(Math.max((diagnostic.line ?? 1) - 1, 0), lastLine);
    const text = document.lineAt(line).text;

    if (diagnostic.line !== undefined && diagnostic.column !== undefined) {
        const start = diagnostic.column - 1;
        if (start >= 0 && start < text.length) {
            TOKEN_AT.lastIndex = start;
            const token = TOKEN_AT.exec(text);
            const length = token ? token[0].length : 1;
            return new vscode.Range(
                new vscode.Position(line, start),
                new vscode.Position(line, start + length),
            );
        }
    }

    const start = text.length - text.trimStart().length;
    const end = Math.max(text.trimEnd().length, start);
    return new vscode.Range(new vscode.Position(line, start), new vscode.Position(line, end));
}

/** The findings of core about `document`, as VS Code shows them. */
export function toVscodeDiagnostics(
    document: vscode.TextDocument,
    diagnostics: readonly FpdDiagnostic[],
): vscode.Diagnostic[] {
    return diagnostics.map((diagnostic) => {
        const result = new vscode.Diagnostic(
            diagnosticRange(document, diagnostic),
            diagnostic.message,
            diagnostic.severity === 'error'
                ? vscode.DiagnosticSeverity.Error
                : vscode.DiagnosticSeverity.Warning,
        );
        result.source = DIAGNOSTIC_SOURCE;
        return result;
    });
}

/**
 * Shows what core's parser and validator find in an FPD document. There is no
 * second set of rules here: a text is wrong exactly when core says so, which
 * is also what the preview and the exports go by.
 */
export class FpdDiagnosticsProvider {
    private readonly diagnosticCollection =
        vscode.languages.createDiagnosticCollection(DIAGNOSTIC_SOURCE);
    private readonly service = new FpdService();

    constructor(private readonly outputChannel?: vscode.OutputChannel) {}

    public validateDocument(document: vscode.TextDocument): void {
        if (document.languageId !== 'fpd') {
            return;
        }
        this.diagnosticCollection.set(document.uri, this.check(document));
    }

    private check(document: vscode.TextDocument): vscode.Diagnostic[] {
        const text = document.getText();
        // An empty document is not an FPD yet; the preview treats it the same way.
        if (!text.trim()) {
            return [];
        }
        try {
            const { model } = this.service.parse(text);
            return toVscodeDiagnostics(document, model.diagnostics);
        } catch (error) {
            // The parser reports problems of the text as diagnostics and does not
            // throw. If it throws all the same, that is a defect in the checker:
            // say so once on the first line, so that typing goes on undisturbed.
            const message = error instanceof Error ? error.message : String(error);
            this.outputChannel?.appendLine(`Diagnostics failed: ${message}`);
            return toVscodeDiagnostics(document, [
                { severity: 'error', message: `The FPD check failed: ${message}` },
            ]);
        }
    }

    public clearDiagnostics(document: vscode.TextDocument): void {
        this.diagnosticCollection.delete(document.uri);
    }

    public dispose(): void {
        this.diagnosticCollection.dispose();
    }
}

/**
 * Check FPD documents when they are opened, when their editor becomes active
 * and, after a pause in typing, when they change.
 */
export function registerDiagnosticsProvider(
    context: vscode.ExtensionContext,
    outputChannel?: vscode.OutputChannel,
): FpdDiagnosticsProvider {
    const provider = new FpdDiagnosticsProvider(outputChannel);

    if (vscode.window.activeTextEditor) {
        provider.validateDocument(vscode.window.activeTextEditor.document);
    }

    context.subscriptions.push(
        vscode.workspace.onDidOpenTextDocument((document) => {
            provider.validateDocument(document);
        }),
    );

    let validationTimeout: NodeJS.Timeout | undefined;
    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument((event) => {
            // Changes of other documents (the output channel among them) must not
            // put off the check of the FPD document that is being typed in.
            if (event.document.languageId !== 'fpd') {
                return;
            }
            if (validationTimeout) {
                clearTimeout(validationTimeout);
            }
            validationTimeout = setTimeout(() => {
                validationTimeout = undefined;
                provider.validateDocument(event.document);
            }, VALIDATION_DELAY_MS);
        }),
    );

    context.subscriptions.push(
        new vscode.Disposable(() => {
            if (validationTimeout) {
                clearTimeout(validationTimeout);
            }
        }),
    );

    context.subscriptions.push(
        vscode.workspace.onDidCloseTextDocument((document) => {
            provider.clearDiagnostics(document);
        }),
    );

    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor((editor) => {
            if (editor) {
                provider.validateDocument(editor.document);
            }
        }),
    );

    context.subscriptions.push(provider);

    return provider;
}
