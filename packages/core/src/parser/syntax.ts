/**
 * The FPD text language in one place: its words, operators and annotations.
 * The parser, the exporters, the editors' highlighting and their completion
 * lists all take them from here.
 */

import type { FlowType, StatePlacement, StateType } from '../models/fpdModel';

export enum TokenType {
    START_FPD = 'START_FPD',
    END_FPD = 'END_FPD',
    KEYWORD = 'KEYWORD',
    IDENTIFIER = 'IDENTIFIER',
    STRING = 'STRING',
    NUMBER = 'NUMBER',
    ORDINAL = 'ORDINAL',
    FLOW = 'FLOW',
    ALTERNATIVE_FLOW = 'ALTERNATIVE_FLOW',
    PARALLEL_FLOW = 'PARALLEL_FLOW',
    USAGE = 'USAGE',
    ANNOTATION = 'ANNOTATION',
    COMMENT = 'COMMENT',
    LBRACE = 'LBRACE',
    RBRACE = 'RBRACE',
    NEWLINE = 'NEWLINE',
    EOF = 'EOF',
}

/** Block delimiters */
export const START_DELIMITER = '@startfpd';
export const END_DELIMITER = '@endfpd';

/** The keyword of each kind of state. */
export const STATE_KEYWORDS: Readonly<Record<StateType, string>> = {
    product: 'product',
    energy: 'energy',
    information: 'information',
};

export const PROCESS_OPERATOR_KEYWORD = 'process_operator';
export const TECHNICAL_RESOURCE_KEYWORD = 'technical_resource';

/** Element keywords */
export const ELEMENT_KEYWORDS: ReadonlySet<string> = new Set([
    ...Object.values(STATE_KEYWORDS),
    PROCESS_OPERATOR_KEYWORD,
    TECHNICAL_RESOURCE_KEYWORD,
]);

/** The kind of state a keyword declares; undefined for every other word. */
export function stateTypeOf(keyword: string): StateType | undefined {
    return (Object.keys(STATE_KEYWORDS) as StateType[]).find((t) => STATE_KEYWORDS[t] === keyword);
}

/**
 * Other keywords. `layout` is not among them: it opens the layout block only as
 * the first word of a top-level statement followed by `{` (see the parser), and
 * is an ordinary identifier everywhere else, so documents that use it as an
 * element id keep working.
 */
const OTHER_KEYWORDS: ReadonlySet<string> = new Set(['title', 'system']);

/** The word that opens the `layout { … }` block. */
export const LAYOUT_WORD = 'layout';

/**
 * The word that starts a `characteristic <element> "<name>" …` statement. Like
 * `layout` it is no keyword: it counts only as the first word of a statement
 * followed by an element id and a string.
 */
export const CHARACTERISTIC_WORD = 'characteristic';

/** All keywords */
export const KEYWORDS: ReadonlySet<string> = new Set([...ELEMENT_KEYWORDS, ...OTHER_KEYWORDS]);

/** Where a state can be pinned; written after it as `@boundary-top` and so on. */
export const STATE_PLACEMENTS: readonly StatePlacement[] = [
    'boundary',
    'boundary-top',
    'boundary-bottom',
    'boundary-left',
    'boundary-right',
    'internal',
];

/** Placement annotations for states */
export const PLACEMENT_ANNOTATIONS: ReadonlySet<string> = new Set(
    STATE_PLACEMENTS.map((placement) => `@${placement}`),
);

/**
 * Sorted by length descending for greedy matching. Without this, `@boundary`
 * would match before `@boundary-top` (the trailing `-` passes the word-boundary
 * check), breaking every directional boundary annotation.
 */
export const PLACEMENT_ANNOTATIONS_SORTED: readonly string[] = [...PLACEMENT_ANNOTATIONS].sort(
    (a, b) => b.length - a.length,
);

/** Connection operators mapped to token types */
export const CONNECTION_OPERATORS: ReadonlyMap<string, TokenType> = new Map([
    ['-->', TokenType.FLOW],
    ['-.->', TokenType.ALTERNATIVE_FLOW],
    ['==>', TokenType.PARALLEL_FLOW],
    ['<..>', TokenType.USAGE],
]);

/** The kind of flow each flow token stands for. */
export const FLOW_TOKEN_TYPES: ReadonlyMap<TokenType, FlowType> = new Map([
    [TokenType.FLOW, 'flow'],
    [TokenType.ALTERNATIVE_FLOW, 'alternativeFlow'],
    [TokenType.PARALLEL_FLOW, 'parallelFlow'],
]);

/** Sorted by length descending for greedy matching */
export const CONNECTION_OPERATORS_SORTED: readonly string[] = [...CONNECTION_OPERATORS.keys()].sort(
    (a, b) => b.length - a.length,
);

/** How each kind of flow is written. */
export const FLOW_OPERATORS: Readonly<Record<FlowType, string>> = {
    flow: '-->',
    alternativeFlow: '-.->',
    parallelFlow: '==>',
};

/** How a usage (process operator to technical resource) is written. */
export const USAGE_OPERATOR = '<..>';

/** An element id: a letter or `_`, then letters, digits and `_`. */
export const IDENTIFIER_PATTERN = /^[\p{L}_][\p{L}0-9_]*$/u;

/** Systems have no id in the text; they are numbered in the order they are written. */
export const GENERATED_SYSTEM_PREFIX = 'system_';
const GENERATED_SYSTEM_ID = /^system_\d+$/;

/** Whether `id` can be written as the id of an element. */
export function isElementId(id: string): boolean {
    return IDENTIFIER_PATTERN.test(id) && !KEYWORDS.has(id) && !GENERATED_SYSTEM_ID.test(id);
}

/** Whether `id` is one of the ids the parser gives to systems. */
export function isGeneratedSystemId(id: string): boolean {
    return GENERATED_SYSTEM_ID.test(id);
}
