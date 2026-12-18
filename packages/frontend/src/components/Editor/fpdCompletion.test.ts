import {
    CONNECTION_OPERATORS,
    END_DELIMITER,
    KEYWORDS,
    LAYOUT_WORD,
    PLACEMENT_ANNOTATIONS,
    START_DELIMITER,
} from '@fpd-editor/core';
import { fpdCompletions } from './fpdCompletion';

const labels = (textBefore: string) => fpdCompletions(textBefore).map((item) => item.label);
const find = (textBefore: string, label: string) =>
    fpdCompletions(textBefore).find((item) => item.label === label);

describe('FPD completion', () => {
    // These fail when the core gains a word that has no description here.
    it.each([...KEYWORDS, LAYOUT_WORD])('offers %s with a description and a snippet', (word) => {
        const item = find('', word);
        expect(item?.detail).toBeTruthy();
        expect(item?.isSnippet).toBe(true);
        expect(item?.insertText.startsWith(word)).toBe(true);
    });

    it.each([...CONNECTION_OPERATORS.keys()])('offers %s with a description', (operator) => {
        expect(find('P1 ', operator)?.detail).toBeTruthy();
    });

    it.each([...PLACEMENT_ANNOTATIONS])('offers %s with a description', (annotation) => {
        expect(find('product P1 "p" ', annotation)?.detail).toBeTruthy();
    });

    it.each([START_DELIMITER, END_DELIMITER])('offers %s with a description', (delimiter) => {
        expect(find('', delimiter)?.detail).toBeTruthy();
    });

    it('offers operators only behind an id', () => {
        const operator = [...CONNECTION_OPERATORS.keys()][0];
        expect(labels('  P1 ')).toContain(operator);
        expect(labels('')).not.toContain(operator);
        expect(labels('product P1 "p" ')).not.toContain(operator);
    });

    it('completes an operator that is begun, replacing what is typed of it', () => {
        expect(fpdCompletions('P1 -').map((item) => [item.label, item.replaces])).toEqual([
            ['-->', 1],
            ['-.->', 1],
        ]);
        expect(labels('P1 -.')).toEqual(['-.->']);
        expect(labels('P1 <')).toEqual(['<..>']);
        // No operator in front of an id.
        expect(labels('-')).toEqual([]);
    });

    it('completes a word begun with @, replacing the @ as well', () => {
        expect(fpdCompletions('@').map((item) => [item.label, item.replaces])).toEqual([
            [START_DELIMITER, 1],
            [END_DELIMITER, 1],
        ]);
        expect(labels('product P1 "p" @')).toEqual([...PLACEMENT_ANNOTATIONS]);
        expect(fpdCompletions('  product P1 "p" @boundary-t')).toEqual([
            expect.objectContaining({ label: '@boundary-top', replaces: '@boundary-t'.length }),
        ]);
    });

    it('offers nothing for what is written out, so that Enter ends the line', () => {
        expect(labels(START_DELIMITER)).toEqual([]);
        expect(labels('P1 -->')).toEqual([]);
        expect(labels('product P1 "p" @internal')).toEqual([]);
        // `@boundary` can still become `@boundary-top`.
        expect(labels('product P1 "p" @boundary')).toContain('@boundary-top');
    });
});
