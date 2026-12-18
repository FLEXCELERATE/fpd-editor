/**
 * Completion for FPD text. What can be written comes from `@fpd-editor/core`;
 * this file adds the description and the snippet of each item. A word the core
 * knows and this file does not is still offered, without a description.
 */

import type * as monaco from 'monaco-editor';
import {
    CONNECTION_OPERATORS,
    END_DELIMITER,
    FLOW_OPERATORS,
    KEYWORDS,
    LAYOUT_WORD,
    PLACEMENT_ANNOTATIONS,
    PROCESS_OPERATOR_KEYWORD,
    START_DELIMITER,
    STATE_KEYWORDS,
    TECHNICAL_RESOURCE_KEYWORD,
    USAGE_OPERATOR,
} from '@fpd-editor/core';

export interface FpdCompletion {
    label: string;
    kind: 'keyword' | 'operator' | 'snippet';
    insertText: string;
    /** Whether `insertText` holds snippet placeholders (`${1:…}`). */
    isSnippet?: boolean;
    detail?: string;
    /**
     * How many characters in front of the cursor the item replaces. When absent,
     * it replaces the word the cursor is in.
     */
    replaces?: number;
}

const DELIMITER_DETAILS: Record<string, string> = {
    [START_DELIMITER]: 'Begin FPD document',
    [END_DELIMITER]: 'End FPD document',
};

const ANNOTATION_DETAILS: Record<string, string> = {
    '@boundary': 'Place state on system limit boundary (auto-detect side)',
    '@boundary-top': 'Place state on top edge of system limit',
    '@boundary-bottom': 'Place state on bottom edge of system limit',
    '@boundary-left': 'Place state on left edge of system limit',
    '@boundary-right': 'Place state on right edge of system limit',
    '@internal': 'Place state fully inside system limit',
};

const element = (keyword: string, detail: string) => ({
    insertText: `${keyword} \${1:Id} "\${2:Label}"`,
    detail,
});

const KEYWORD_SNIPPETS: Record<string, { insertText: string; detail: string }> = {
    [STATE_KEYWORDS.product]: element(STATE_KEYWORDS.product, 'Declare a Product state'),
    [STATE_KEYWORDS.energy]: element(STATE_KEYWORDS.energy, 'Declare an Energy state'),
    [STATE_KEYWORDS.information]: element(
        STATE_KEYWORDS.information,
        'Declare an Information state',
    ),
    [PROCESS_OPERATOR_KEYWORD]: element(PROCESS_OPERATOR_KEYWORD, 'Declare a Process Operator'),
    [TECHNICAL_RESOURCE_KEYWORD]: element(
        TECHNICAL_RESOURCE_KEYWORD,
        'Declare a Technical Resource',
    ),
    title: { insertText: 'title "${1:Process Name}"', detail: 'Set process title' },
    system: {
        insertText: 'system "${1:Name}" {\n\t$0\n}',
        detail: 'Declare a system with its limit',
    },
};

const OPERATOR_DETAILS: Record<string, string> = {
    [FLOW_OPERATORS.flow]: 'Flow connection',
    [FLOW_OPERATORS.alternativeFlow]: 'Alternative flow connection',
    [FLOW_OPERATORS.parallelFlow]: 'Parallel flow connection',
    [USAGE_OPERATOR]: 'Usage connection',
};

const TEMPLATE = [
    START_DELIMITER,
    'title "${1:Process Name}"',
    '',
    '// States',
    `${STATE_KEYWORDS.product} \${2:P1} "\${3:Input}"`,
    `${STATE_KEYWORDS.product} \${4:P2} "\${5:Output}"`,
    '',
    '// Process Operators',
    `${PROCESS_OPERATOR_KEYWORD} \${6:PO1} "\${7:Processing}"`,
    '',
    '// Connections',
    `\${2:P1} ${FLOW_OPERATORS.flow} \${6:PO1}`,
    `\${6:PO1} ${FLOW_OPERATORS.flow} \${4:P2}`,
    '',
    END_DELIMITER,
].join('\n');

const OPERATORS = [...CONNECTION_OPERATORS.keys()];
const OPERATOR_CHARACTERS = new Set(OPERATORS.flatMap((operator) => [...operator]));

const ENDS_WITH_ID = /[\p{L}_][\p{L}0-9_]*$/u;
/** `@` and what is written of the word behind it, at the cursor. */
const AT_WORD = /@[\p{L}0-9-]*$/u;

/** The characters of `chars` that `text` ends with. */
function trailing(text: string, chars: ReadonlySet<string>): string {
    let start = text.length;
    while (start > 0 && chars.has(text[start - 1])) start--;
    return text.slice(start);
}

function delimiters(): FpdCompletion[] {
    return [START_DELIMITER, END_DELIMITER].map((delimiter) => ({
        label: delimiter,
        kind: 'keyword',
        insertText: delimiter,
        detail: DELIMITER_DETAILS[delimiter],
    }));
}

function annotations(): FpdCompletion[] {
    return [...PLACEMENT_ANNOTATIONS].map((annotation) => ({
        label: annotation,
        kind: 'keyword',
        insertText: annotation,
        detail: ANNOTATION_DETAILS[annotation],
    }));
}

function operators(): FpdCompletion[] {
    return OPERATORS.map((operator) => ({
        label: operator,
        kind: 'operator',
        insertText: `${operator} `,
        detail: OPERATOR_DETAILS[operator],
    }));
}

/**
 * Those of `items` that `typed` is the beginning of, replacing it. None when
 * `typed` is complete and nothing longer starts with it: with a list open, the
 * Enter key would accept the item instead of ending the line.
 */
function completing(typed: string, items: FpdCompletion[]): FpdCompletion[] {
    const matching = items.filter((item) => item.label.startsWith(typed));
    if (matching.length === 1 && matching[0].label === typed) return [];
    return matching.map((item) => ({ ...item, replaces: typed.length }));
}

/**
 * What can be written at the cursor. `textBefore` is the text of the line in
 * front of it.
 */
export function fpdCompletions(textBefore: string): FpdCompletion[] {
    // Monaco's words end at `@`, `-` and the characters of the operators. An
    // item that starts with one of them has to say how much of the text in
    // front of the cursor it replaces, or what is typed already stays in
    // front of it (`@@boundary`).
    const atWord = textBefore.match(AT_WORD)?.[0];
    if (atWord !== undefined) {
        const head = textBefore.slice(0, textBefore.length - atWord.length).trim();
        // A document delimiter stands alone; a placement follows the label of a state.
        const items = head === '' ? delimiters() : head.endsWith('"') ? annotations() : [];
        return completing(atWord, items);
    }

    const operatorStart = trailing(textBefore, OPERATOR_CHARACTERS);
    if (operatorStart !== '') {
        const head = textBefore.slice(0, textBefore.length - operatorStart.length).trimEnd();
        return ENDS_WITH_ID.test(head) ? completing(operatorStart, operators()) : [];
    }

    const before = textBefore.trim();
    const completions: FpdCompletion[] = [];

    if (before === '') {
        completions.push(...delimiters());
    }
    if (before.endsWith('"')) {
        completions.push(...annotations());
    }

    for (const keyword of KEYWORDS) {
        const snippet = KEYWORD_SNIPPETS[keyword];
        completions.push({
            label: keyword,
            kind: 'keyword',
            insertText: snippet?.insertText ?? keyword,
            isSnippet: snippet !== undefined,
            detail: snippet?.detail,
        });
    }
    completions.push({
        label: LAYOUT_WORD,
        kind: 'keyword',
        insertText: `${LAYOUT_WORD} {\n\t$0\n}`,
        isSnippet: true,
        detail: 'Pin positions and sizes in the drawing',
    });

    // A connection starts with the id of an element.
    if (/\s$/.test(textBefore) && ENDS_WITH_ID.test(before)) {
        completions.push(...operators());
    }

    completions.push({
        label: 'fpd-template',
        kind: 'snippet',
        insertText: TEMPLATE,
        isSnippet: true,
        detail: 'Full FPD document template',
    });

    return completions;
}

/** The characters, besides letters, on which the list opens. */
const TRIGGER_CHARACTERS = ['@', ...OPERATOR_CHARACTERS];

export function createFpdCompletionProvider(
    monacoInstance: typeof monaco,
): monaco.languages.CompletionItemProvider {
    const { CompletionItemKind, CompletionItemInsertTextRule } = monacoInstance.languages;
    const kinds = {
        keyword: CompletionItemKind.Keyword,
        operator: CompletionItemKind.Operator,
        snippet: CompletionItemKind.Snippet,
    };

    return {
        triggerCharacters: TRIGGER_CHARACTERS,

        provideCompletionItems(model, position) {
            const word = model.getWordUntilPosition(position);
            const line = {
                startLineNumber: position.lineNumber,
                endLineNumber: position.lineNumber,
            };
            const textBefore = model
                .getLineContent(position.lineNumber)
                .slice(0, position.column - 1);
            const rangeOf = (completion: FpdCompletion): monaco.IRange =>
                completion.replaces === undefined
                    ? { ...line, startColumn: word.startColumn, endColumn: word.endColumn }
                    : {
                          ...line,
                          startColumn: position.column - completion.replaces,
                          endColumn: position.column,
                      };

            const completions = fpdCompletions(textBefore);
            return {
                // The list for a begun `@` word or operator depends on what is
                // typed of it, so Monaco has to ask again after each character.
                incomplete: completions.some((completion) => completion.replaces !== undefined),
                suggestions: completions.map((completion) => ({
                    label: completion.label,
                    kind: kinds[completion.kind],
                    insertText: completion.insertText,
                    insertTextRules: completion.isSnippet
                        ? CompletionItemInsertTextRule.InsertAsSnippet
                        : undefined,
                    detail: completion.detail,
                    range: rangeOf(completion),
                })),
            };
        },
    };
}
