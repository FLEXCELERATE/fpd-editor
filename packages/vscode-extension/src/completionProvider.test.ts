import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', async () => await import('./testing/vscodeMock'));

import {
    CONNECTION_OPERATORS,
    END_DELIMITER,
    FpdService,
    KEYWORDS,
    LAYOUT_WORD,
    PLACEMENT_ANNOTATIONS,
    START_DELIMITER,
} from '@fpd-editor/core';
import { FpdCompletionProvider } from './completionProvider';
import {
    CompletionItem,
    CompletionItemKind,
    createDocument,
    Position,
    SnippetString,
} from './testing/vscodeMock';

/** The items offered at the end of `linePrefix`. */
function complete(linePrefix: string): CompletionItem[] {
    const document = createDocument(linePrefix);
    return new FpdCompletionProvider().provideCompletionItems(
        document as never,
        new Position(0, linePrefix.length) as never,
        undefined as never,
        undefined as never,
    ) as unknown as CompletionItem[];
}

const labels = (items: CompletionItem[]) => items.map((item) => item.label);

function inserted(item: CompletionItem): string {
    return item.insertText instanceof SnippetString ? item.insertText.value : item.insertText!;
}

/** A snippet as the text it leaves when no placeholder is changed. */
function expanded(snippet: string): string {
    return snippet.replace(/\$\{\d+:([^}]*)\}/g, '$1').replace(/\$\d+/g, '');
}

describe('at the start of a statement', () => {
    const items = complete('  ');

    it('offers every keyword, delimiter and annotation of core, and the layout block', () => {
        expect(labels(items).sort()).toEqual(
            [
                ...KEYWORDS,
                LAYOUT_WORD,
                START_DELIMITER,
                END_DELIMITER,
                ...PLACEMENT_ANNOTATIONS,
            ].sort(),
        );
    });

    it('describes every item', () => {
        for (const item of items) {
            expect(item.detail, item.label).toBeTruthy();
            expect(item.documentation?.value, item.label).toBeTruthy();
            expect(item.kind).toBe(CompletionItemKind.Keyword);
        }
    });

    it('sorts the keywords before the delimiters and annotations', () => {
        const sorted = [...items].sort((a, b) => a.sortText!.localeCompare(b.sortText!));
        const firstAt = sorted.findIndex((item) => item.label.startsWith('@'));
        expect(sorted.slice(firstAt).every((item) => item.label.startsWith('@'))).toBe(true);
    });

    it('offers nothing else in an empty line', () => {
        expect(labels(complete(''))).toEqual(labels(items));
    });

    // What a snippet inserts has to be FPD text the parser accepts.
    it('inserts snippets the parser reads without a syntax error', () => {
        const snippet = (label: string) =>
            expanded(inserted(items.find((item) => item.label === label)!));
        const text = [
            snippet(START_DELIMITER).trim().split('\n')[0],
            snippet('title'),
            ...['product', 'energy', 'information', 'process_operator', 'technical_resource'].map(
                (keyword, index) => snippet(keyword).replace('ID', `X${index}`),
            ),
            snippet('system'),
            snippet(LAYOUT_WORD),
            snippet(END_DELIMITER),
        ].join('\n');

        const { model } = new FpdService().parse(text);

        expect(model.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
        expect(model.title).toBe('Diagram Title');
        expect(model.states).toHaveLength(3);
        expect(model.processOperators).toHaveLength(1);
        expect(model.technicalResources).toHaveLength(1);
    });
});

describe('after a word', () => {
    it('offers the connection operators of core, each followed by a space', () => {
        const items = complete('P1 ');
        expect(labels(items)).toEqual([...CONNECTION_OPERATORS.keys()]);
        for (const item of items) {
            expect(item.kind).toBe(CompletionItemKind.Operator);
            expect(item.insertText).toBe(`${item.label} `);
            expect(item.detail, item.label).toBeTruthy();
            expect(item.documentation?.value, item.label).toBeTruthy();
        }
    });

    it('takes an id with letters beyond ASCII for a word', () => {
        expect(labels(complete('  Öl '))).toEqual([...CONNECTION_OPERATORS.keys()]);
    });

    it('offers no operators after an operator or a string', () => {
        expect(labels(complete('P1 --> '))).not.toContain('-->');
        expect(labels(complete('product P1 "In" '))).not.toContain('-->');
    });
});
