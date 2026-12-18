/**
 * Monarch tokenizer for the FPD text syntax. The words, operators and
 * annotations come from `@fpd-editor/core`, so the highlighting follows the
 * parser; the rules are in the order in which the core lexer tries them.
 */

import type * as monaco from 'monaco-editor';
import {
    CONNECTION_OPERATORS,
    END_DELIMITER,
    KEYWORDS,
    CHARACTERISTIC_WORD,
    LAYOUT_WORD,
    PLACEMENT_ANNOTATIONS,
    START_DELIMITER,
} from '@fpd-editor/core';

export const FPD_LANGUAGE_ID = 'fpd';

/** A pattern that matches any of `items` as written, the longest first. */
function anyOf(items: Iterable<string>): string {
    return [...items]
        .sort((a, b) => b.length - a.length)
        .map((item) => item.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
        .join('|');
}

/**
 * A pattern for words that start with `@`. Monarch reads `@name` in a pattern
 * as a reference to an attribute of the language, so the `@` has to stand in
 * front of a group.
 */
function atWord(words: Iterable<string>): string {
    return `@(?:${anyOf([...words].map((word) => word.replace(/^@/, '')))})`;
}

const LETTER_OR_DIGIT = '[\\p{L}0-9]';

export const fpdLanguageDefinition: monaco.languages.IMonarchLanguage = {
    defaultToken: '',
    tokenPostfix: '.fpd',
    // Ids and labels may hold letters of any script.
    unicode: true,

    keywords: [...KEYWORDS],

    tokenizer: {
        root: [
            [/\/\/.*$/, 'comment'],

            [new RegExp(atWord([START_DELIMITER, END_DELIMITER])), 'keyword.control'],
            // `@boundary` is not an annotation when it runs on into a longer word.
            [
                new RegExp(`${atWord(PLACEMENT_ANNOTATIONS)}(?!${LETTER_OR_DIGIT})`, 'u'),
                'keyword.annotation',
            ],

            // A string ends at its closing quote or at the end of the line.
            [/"(?:[^"\\]|\\["\\]|\\(?!["\\]))*$/, 'string.invalid'],
            [/"/, 'string', '@string'],

            [/[{}]/, 'delimiter.bracket'],

            [new RegExp(anyOf(CONNECTION_OPERATORS.keys())), 'operator.connection'],

            // `layout` opens the layout block only in front of `{`; everywhere
            // else it is an id like any other.
            [new RegExp(`${LAYOUT_WORD}(?=\\s*\\{)`), 'keyword.element'],
            // `characteristic` starts its statement only in front of an element
            // id and a string; everywhere else it is an identifier too.
            [
                new RegExp(`${CHARACTERISTIC_WORD}(?=\\s+[\\p{L}_][\\p{L}0-9_]*\\s+")`, 'u'),
                'keyword.element',
            ],
            [
                new RegExp(`[\\p{L}_](?:${LETTER_OR_DIGIT}|_)*`, 'u'),
                {
                    cases: {
                        '@keywords': 'keyword.element',
                        '@default': 'identifier',
                    },
                },
            ],

            // Coordinates and ordinals (`#2`) of the layout block.
            [/-?(?:\d+(?:\.(?!\.)\d*)?|\.\d+)/, 'number'],
            [/#\d+/, 'number'],

            [/\s+/, 'white'],
        ],

        string: [
            [/[^\\"]+/, 'string'],
            // The two escapes. Every other backslash stands for itself.
            [/\\["\\]/, 'string.escape'],
            [/\\/, 'string'],
            [/"/, 'string', '@pop'],
        ],
    },
};

export const fpdLanguageConfiguration: monaco.languages.LanguageConfiguration = {
    comments: {
        lineComment: '//',
    },
    brackets: [['{', '}']],
    autoClosingPairs: [
        { open: '"', close: '"' },
        { open: '{', close: '}' },
    ],
    surroundingPairs: [
        { open: '"', close: '"' },
        { open: '{', close: '}' },
    ],
};
