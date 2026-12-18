import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import {
    CONNECTION_OPERATORS,
    ELEMENT_KEYWORDS,
    END_DELIMITER,
    KEYWORDS,
    LAYOUT_WORD,
    PLACEMENT_ANNOTATIONS,
    START_DELIMITER,
} from '@fpd-editor/core';

/**
 * The TextMate grammar and the language configuration are static files, so
 * they cannot take the language from core. These tests read them and fail when
 * core has a word, operator, delimiter or annotation they do not know, or the
 * other way round.
 */

interface Rule {
    name?: string;
    match?: string;
    begin?: string;
    end?: string;
    captures?: Record<string, { name: string }>;
    patterns?: Rule[];
    include?: string;
}

interface Grammar {
    patterns: Rule[];
    repository: Record<string, Rule>;
}

const ROOT = path.resolve(__dirname, '..');
const grammar: Grammar = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'syntaxes/fpd.tmLanguage.json'), 'utf-8'),
);

/** The rules of a list, with every `#include` replaced by what it names. */
function flatten(rules: Rule[]): Rule[] {
    return rules.flatMap((rule) => {
        if (rule.include) {
            return flatten(grammar.repository[rule.include.slice(1)].patterns ?? []);
        }
        return rule.match || rule.begin ? [rule] : flatten(rule.patterns ?? []);
    });
}

interface Token {
    text: string;
    scope: string;
}

/**
 * One line the way a TextMate engine reads it: at each position the rule that
 * matches earliest wins, the first of them when several do. The grammar keeps
 * to what Oniguruma and JavaScript regular expressions have in common.
 */
function tokenize(line: string): Token[] {
    const tokens: Token[] = [];
    const earliest = (rules: Rule[], from: number, extra?: { end: string }) => {
        let best: { rule?: Rule; match: RegExpExecArray } | undefined;
        const candidates: { rule?: Rule; source: string }[] = [
            ...(extra ? [{ source: extra.end }] : []),
            ...rules.map((rule) => ({ rule, source: (rule.match ?? rule.begin)! })),
        ];
        for (const { rule, source } of candidates) {
            const re = new RegExp(source, 'gmu');
            re.lastIndex = from;
            const match = re.exec(line);
            if (match && (!best || match.index < best.match.index)) {
                best = { rule, match };
            }
        }
        return best;
    };

    const top = flatten(grammar.patterns);
    let pos = 0;
    while (pos < line.length) {
        const found = earliest(top, pos);
        if (!found?.rule) break;
        const { rule, match } = found;
        if (rule.match) {
            const capture = rule.captures?.['1'];
            tokens.push({
                text: capture ? match[1] : match[0],
                scope: capture ? capture.name : rule.name!,
            });
            pos = match.index + Math.max(match[0].length, 1);
            continue;
        }
        // A begin/end rule: its own rules apply until the end matches.
        const start = match.index;
        const inner = flatten(rule.patterns ?? []);
        pos = start + match[0].length;
        let closed = false;
        while (!closed) {
            const next = earliest(inner, pos, { end: rule.end! });
            if (!next) {
                pos = line.length;
                break;
            }
            if (next.rule) {
                tokens.push({ text: next.match[0], scope: next.rule.name! });
            } else {
                closed = true;
            }
            pos = next.match.index + next.match[0].length;
            if (next.match[0].length === 0) break;
        }
        tokens.push({ text: line.slice(start, pos), scope: rule.name! });
    }
    return tokens;
}

/** `text` read alone is one token of that scope family. */
function expectSingleToken(text: string, scopePrefix: string): void {
    const tokens = tokenize(text);
    expect(tokens.map((t) => t.text)).toEqual([text]);
    expect(tokens[0].scope.startsWith(scopePrefix), `${text} is ${tokens[0].scope}`).toBe(true);
}

/** The words a `(a|b|c)` group of a rule lists. */
function alternatives(repositoryKey: string): string[] {
    return (grammar.repository[repositoryKey].patterns ?? []).flatMap((rule) => {
        const group = /\(((?:[\w-]+\|)*[\w-]+)\)/.exec(rule.match ?? '');
        return group ? group[1].split('|') : [];
    });
}

describe('TextMate grammar', () => {
    it.each([...KEYWORDS])('knows the keyword %s', (keyword) => {
        expectSingleToken(
            keyword,
            ELEMENT_KEYWORDS.has(keyword) ? 'keyword.element' : 'keyword.other',
        );
    });

    it('names no keyword core does not have', () => {
        expect(alternatives('keywords').sort()).toEqual([...KEYWORDS].sort());
    });

    it.each([START_DELIMITER, END_DELIMITER])('knows the delimiter %s', (delimiter) => {
        expectSingleToken(delimiter, 'keyword.control');
    });

    it.each([...PLACEMENT_ANNOTATIONS])('knows the annotation %s as a whole', (annotation) => {
        expectSingleToken(annotation, 'keyword.annotation');
    });

    it('names no annotation core does not have', () => {
        expect(
            alternatives('annotations')
                .map((word) => `@${word}`)
                .sort(),
        ).toEqual([...PLACEMENT_ANNOTATIONS].sort());
    });

    it.each([...CONNECTION_OPERATORS.keys()])('knows the operator %s', (operator) => {
        expectSingleToken(operator, 'keyword.operator.connection');
        expect(tokenize(`P1${operator}O1`).map((t) => t.text)).toEqual(['P1', operator, 'O1']);
    });

    it('names no operator core does not have', () => {
        const rules = grammar.repository['connection-operators'].patterns ?? [];
        expect(rules).toHaveLength(CONNECTION_OPERATORS.size);
    });

    it('reads the layout word as a keyword only where it opens the block', () => {
        expect(tokenize(`  ${LAYOUT_WORD} {`)[0]).toEqual({
            text: LAYOUT_WORD,
            scope: 'keyword.other.layout.fpd',
        });
        expect(tokenize(`product ${LAYOUT_WORD} "Plan"`)[1].scope).toMatch(/^variable\./);
        expect(tokenize(`${LAYOUT_WORD} --> O1`)[0].scope).toMatch(/^variable\./);
    });

    it('does not read a keyword inside a longer word', () => {
        expect(tokenize('products_1')).toEqual([
            { text: 'products_1', scope: 'variable.other.identifier.fpd' },
        ]);
        expect(tokenize('Öl')).toEqual([{ text: 'Öl', scope: 'variable.other.identifier.fpd' }]);
    });

    it('knows the two string escapes and no other', () => {
        const escapes = (line: string) =>
            tokenize(line)
                .filter((t) => t.scope.startsWith('constant.character.escape'))
                .map((t) => t.text);
        expect(escapes('title "a \\" b \\\\ c"')).toEqual(['\\"', '\\\\']);
        expect(escapes('title "C:\\temp\\new"')).toEqual([]);
    });

    it('keeps an escaped quote inside the string', () => {
        const strings = tokenize('product P1 "5\\" pipe" @internal').filter((t) =>
            t.scope.startsWith('string.'),
        );
        expect(strings.map((t) => t.text)).toEqual(['"5\\" pipe"']);
    });

    it('ends an unterminated string with its line', () => {
        expect(grammar.repository.strings.patterns?.[0].end).toBe('"|$');
        expect(tokenize('product P1 "In').at(-1)).toEqual({
            text: '"In',
            scope: 'string.quoted.double.fpd',
        });
    });

    it('reads the numbers and ordinals of the layout block', () => {
        const line = 'system "Cell" #2 900,-50.5 .5,300 // x,y width,height';
        const of = (prefix: string) =>
            tokenize(line)
                .filter((t) => t.scope.startsWith(prefix))
                .map((t) => t.text);
        expect(of('constant.numeric.ordinal')).toEqual(['#2']);
        expect(of('constant.numeric.fpd')).toEqual(['900', '-50.5', '.5', '300']);
        expect(of('comment.')).toEqual(['// x,y width,height']);
    });

    it('does not take the digits of an id for a number', () => {
        expect(tokenize('P1 --> O12').map((t) => t.scope.split('.')[0])).toEqual([
            'variable',
            'keyword',
            'variable',
        ]);
    });

    it('reads a comment after a statement', () => {
        expect(tokenize('P1 --> O1 // "not a string"').at(-1)).toEqual({
            text: '// "not a string"',
            scope: 'comment.line.double-slash.fpd',
        });
    });
});

describe('language configuration', () => {
    const config = JSON.parse(
        fs.readFileSync(path.join(ROOT, 'language-configuration.json'), 'utf-8'),
    );

    it('has the line comment of the language', () => {
        expect(config.comments).toEqual({ lineComment: '//' });
        expectSingleToken(`${config.comments.lineComment} note`, 'comment.line');
    });

    it('has the braces of blocks as brackets', () => {
        expect(config.brackets).toEqual([['{', '}']]);
    });

    it('folds from the start delimiter to the end delimiter', () => {
        expect(new RegExp(config.folding.markers.start).test(`  ${START_DELIMITER}`)).toBe(true);
        expect(new RegExp(config.folding.markers.end).test(END_DELIMITER)).toBe(true);
    });
});

describe('package.json', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));

    it('points at files that exist', () => {
        const files = [
            manifest.icon,
            ...manifest.contributes.languages.map(
                (l: { configuration: string }) => l.configuration,
            ),
            ...manifest.contributes.grammars.map((g: { path: string }) => g.path),
        ];
        for (const file of files) {
            expect(fs.existsSync(path.join(ROOT, file)), file).toBe(true);
        }
    });
});
