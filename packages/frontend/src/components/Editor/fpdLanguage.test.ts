import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import {
    CONNECTION_OPERATORS,
    END_DELIMITER,
    KEYWORDS,
    LAYOUT_WORD,
    PLACEMENT_ANNOTATIONS,
    START_DELIMITER,
} from '@fpd-editor/core';
import { FPD_LANGUAGE_ID, fpdLanguageDefinition } from './fpdLanguage';

/** The tokens Monaco makes of `text`, as [text, type], without white space. */
function tokenize(text: string): [string, string][] {
    const lines = text.split('\n');
    return monaco.editor.tokenize(text, FPD_LANGUAGE_ID).flatMap((tokens, lineIndex) => {
        const line = lines[lineIndex];
        return tokens
            .map((token, i): [string, string] => [
                line.slice(token.offset, tokens[i + 1]?.offset ?? line.length),
                token.type.replace(/\.fpd$/, ''),
            ])
            .filter(([tokenText]) => tokenText.trim() !== '');
    });
}

beforeAll(() => {
    // Monaco asks for the colour scheme of the system, which jsdom does not have.
    window.matchMedia = (() => ({
        matches: false,
        addEventListener() {},
        removeEventListener() {},
    })) as unknown as typeof window.matchMedia;

    monaco.languages.register({ id: FPD_LANGUAGE_ID });
    monaco.languages.setMonarchTokensProvider(FPD_LANGUAGE_ID, fpdLanguageDefinition);
});

describe('FPD highlighting', () => {
    it.each([...KEYWORDS])('knows the keyword %s of the parser', (keyword) => {
        expect(tokenize(`${keyword} X`)).toEqual([
            [keyword, 'keyword.element'],
            ['X', 'identifier'],
        ]);
    });

    it.each([...CONNECTION_OPERATORS.keys()])('knows the operator %s of the parser', (operator) => {
        expect(tokenize(`A ${operator} B`)).toEqual([
            ['A', 'identifier'],
            [operator, 'operator.connection'],
            ['B', 'identifier'],
        ]);
        // Also without spaces, and next to a digit.
        expect(tokenize(`A1${operator}B`)[1]).toEqual([operator, 'operator.connection']);
    });

    it.each([...PLACEMENT_ANNOTATIONS])('knows the annotation %s of the parser', (annotation) => {
        expect(tokenize(`product P "p" ${annotation}`).at(-1)).toEqual([
            annotation,
            'keyword.annotation',
        ]);
    });

    it('does not take a longer word for an annotation', () => {
        const types = tokenize('product P "p" @boundaryline').map(([, type]) => type);
        expect(types).not.toContain('keyword.annotation');
    });

    it('knows the delimiters of a document', () => {
        expect(tokenize(START_DELIMITER)).toEqual([[START_DELIMITER, 'keyword.control']]);
        expect(tokenize(END_DELIMITER)).toEqual([[END_DELIMITER, 'keyword.control']]);
    });

    it('reads the two escapes in a string, and every other backslash as it is', () => {
        expect(tokenize('title "a \\" b \\\\" X')).toEqual([
            ['title', 'keyword.element'],
            ['"a ', 'string'],
            ['\\"', 'string.escape'],
            [' b ', 'string'],
            ['\\\\', 'string.escape'],
            ['"', 'string'],
            ['X', 'identifier'],
        ]);
        expect(tokenize('"C:\\temp" X')).toEqual([
            ['"C:\\temp"', 'string'],
            ['X', 'identifier'],
        ]);
    });

    it('ends a string without closing quote at the end of the line', () => {
        expect(tokenize('title "open\nproduct P')).toEqual([
            ['title', 'keyword.element'],
            ['"open', 'string.invalid'],
            ['product', 'keyword.element'],
            ['P', 'identifier'],
        ]);
        // `\"` is an escape, so this string is still open.
        expect(tokenize('"open\\"').map(([, type]) => type)).toEqual(['string.invalid']);
    });

    it(`takes ${LAYOUT_WORD} for a keyword only in front of a brace`, () => {
        expect(tokenize(`${LAYOUT_WORD} {`)[0]).toEqual([LAYOUT_WORD, 'keyword.element']);
        expect(tokenize(`${LAYOUT_WORD}{`)[0]).toEqual([LAYOUT_WORD, 'keyword.element']);
        expect(tokenize(`P1 --> ${LAYOUT_WORD}`).at(-1)).toEqual([LAYOUT_WORD, 'identifier']);
        expect(tokenize(`product ${LAYOUT_WORD} "x"`)[1]).toEqual([LAYOUT_WORD, 'identifier']);
    });

    it('reads ids with letters of any script', () => {
        expect(tokenize('product Öl_1 "x"')[1]).toEqual(['Öl_1', 'identifier']);
    });

    it('reads comments and the numbers of the layout block', () => {
        expect(tokenize('P1 at 10 -2.5 #2 // note')).toEqual([
            ['P1', 'identifier'],
            ['at', 'identifier'],
            ['10', 'number'],
            ['-2.5', 'number'],
            ['#2', 'number'],
            ['// note', 'comment'],
        ]);
    });
});
