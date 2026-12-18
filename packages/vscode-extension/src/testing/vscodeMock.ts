/**
 * The part of the `vscode` API the language features use, for tests:
 * `vi.mock('vscode', async () => await import('./testing/vscodeMock'))`.
 */

export class Position {
    constructor(
        public readonly line: number,
        public readonly character: number,
    ) {}
}

export class Range {
    constructor(
        public readonly start: Position,
        public readonly end: Position,
    ) {}
}

export enum DiagnosticSeverity {
    Error = 0,
    Warning = 1,
    Information = 2,
    Hint = 3,
}

export class Diagnostic {
    source?: string;
    constructor(
        public readonly range: Range,
        public readonly message: string,
        public readonly severity: DiagnosticSeverity = DiagnosticSeverity.Error,
    ) {}
}

export enum CompletionItemKind {
    Keyword = 13,
    Operator = 23,
}

export class SnippetString {
    constructor(public readonly value: string) {}
}

export class MarkdownString {
    constructor(public readonly value: string) {}
}

export class CompletionItem {
    insertText?: string | SnippetString;
    documentation?: MarkdownString;
    detail?: string;
    sortText?: string;
    constructor(
        public readonly label: string,
        public readonly kind?: CompletionItemKind,
    ) {}
}

export class Disposable {
    constructor(private readonly onDispose: () => void) {}
    dispose(): void {
        this.onDispose();
    }
}

type Listener<T> = (value: T) => void;

/** An event of the mock: `event` is what the code subscribes to, `fire` what a test calls. */
function createEvent<T>() {
    const listeners = new Set<Listener<T>>();
    return {
        event: (listener: Listener<T>) => {
            listeners.add(listener);
            return new Disposable(() => listeners.delete(listener));
        },
        fire: (value: T) => {
            for (const listener of [...listeners]) listener(value);
        },
    };
}

/** The diagnostics the code has set, by `uri.toString()`. */
export const publishedDiagnostics = new Map<string, Diagnostic[]>();

const didOpen = createEvent<MockTextDocument>();
const didChange = createEvent<{ document: MockTextDocument }>();
const didClose = createEvent<MockTextDocument>();
const didChangeEditor = createEvent<{ document: MockTextDocument } | undefined>();

/** Fire the editor events the way VS Code does. */
export const fire = {
    openTextDocument: didOpen.fire,
    changeTextDocument: didChange.fire,
    closeTextDocument: didClose.fire,
    changeActiveTextEditor: didChangeEditor.fire,
};

export const languages = {
    createDiagnosticCollection: () => ({
        set: (uri: { toString(): string }, diagnostics: Diagnostic[]) => {
            publishedDiagnostics.set(uri.toString(), diagnostics);
        },
        delete: (uri: { toString(): string }) => {
            publishedDiagnostics.delete(uri.toString());
        },
        dispose: () => publishedDiagnostics.clear(),
    }),
    registerCompletionItemProvider: () => new Disposable(() => undefined),
};

export const workspace = {
    onDidOpenTextDocument: didOpen.event,
    onDidChangeTextDocument: didChange.event,
    onDidCloseTextDocument: didClose.event,
};

export const window: {
    activeTextEditor: { document: MockTextDocument } | undefined;
    onDidChangeActiveTextEditor: typeof didChangeEditor.event;
} = {
    activeTextEditor: undefined,
    onDidChangeActiveTextEditor: didChangeEditor.event,
};

export interface MockTextDocument {
    languageId: string;
    uri: { toString(): string };
    lineCount: number;
    getText(): string;
    lineAt(line: number | Position): { text: string };
}

/** A text document as the providers read it. */
export function createDocument(
    text: string,
    languageId = 'fpd',
    name = 'test.fpd',
): MockTextDocument {
    const lines = text.split(/\r?\n/);
    return {
        languageId,
        uri: { toString: () => `file:///${name}` },
        lineCount: lines.length,
        getText: () => text,
        lineAt: (line) => ({ text: lines[typeof line === 'number' ? line : line.line] ?? '' }),
    };
}
