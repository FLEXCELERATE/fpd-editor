/**
 * Design tokens for VDI 3682 diagrams: the colours, font sizes, stroke widths
 * and fixed sizes of the drawing, whatever format it is written to.
 */

// ---------- Colour palette (hex) ----------

export const COLORS: Record<string, string> = {
    product: '#E51400',
    energy: '#6E9AD1',
    information: '#2F4DA1',
    processOperator: '#11AE4B',
    technicalResource: '#888889',
    // Every kind of flow is drawn in black. Alternative and parallel flows are
    // told apart by their routing, not their colour: an alternative flow runs
    // straight, a parallel one is angled, and both bundle onto a single shared
    // port at the element they branch from or merge into, where a plain flow
    // gets its own. Dashing is reserved for resource assignment.
    flow: '#000000',
    alternativeFlow: '#000000',
    parallelFlow: '#000000',
    usage: '#888889',
    crossSystem: '#000000',
    black: '#000000',
    white: '#ffffff',
};

// ---------- Typography ----------

export const FONT_FAMILY = 'Helvetica, Arial, sans-serif';
export const STATE_LABEL_FONT_SIZE = 11;
export const PROCESS_LABEL_FONT_SIZE = 13;
export const SYSTEM_LIMIT_LABEL_FONT_SIZE = 12;

// ---------- Stroke ----------

export const STROKE_WIDTH = 1.5;
/** Dashes and gaps of a system limit's frame. */
export const SYSTEM_LIMIT_DASH: readonly number[] = [10, 12];
/** Dashes and gaps of the line that assigns a resource to an operator. */
export const USAGE_DASH: readonly number[] = [6, 4];

// ---------- Sizes ----------

/** Corner radius of a technical resource: half its usual height, for round ends. */
export const TECHNICAL_RESOURCE_RADIUS = 40;

/** Length and width of a flow's arrowhead, in widths of its line. */
export const ARROWHEAD_WIDTHS = 8;
/** The heads of a resource assignment are smaller: it has one at each end. */
export const ARROWHEAD_WIDTHS_USAGE = 6;

/** Side length of the mark on an operator that has a sub-process. */
export const DECOMPOSITION_MARK_SIZE = 11;
export const DECOMPOSITION_MARK_STROKE_WIDTH = 1;
export const DECOMPOSITION_PLUS_STROKE_WIDTH = 1.2;
