/**
 * The drawing of a VDI 3682 process diagram, independent of the output format.
 *
 * `buildDrawing` turns a layout into a list of primitives in diagram
 * coordinates (y grows downwards, as in SVG). Every decision about geometry,
 * colour, stroke and text placement is taken here; the SVG renderer and the PDF
 * exporter only write the primitives out, so the two cannot drift apart.
 */

import type { DiagramLayout, LayoutConnection, LayoutElement, SystemLimitRect } from './layout';
import {
    ARROWHEAD_WIDTHS,
    ARROWHEAD_WIDTHS_USAGE,
    COLORS,
    DECOMPOSITION_MARK_SIZE,
    DECOMPOSITION_MARK_STROKE_WIDTH,
    DECOMPOSITION_PLUS_STROKE_WIDTH,
    PROCESS_LABEL_FONT_SIZE,
    STATE_LABEL_FONT_SIZE,
    STROKE_WIDTH,
    SYSTEM_LIMIT_DASH,
    SYSTEM_LIMIT_LABEL_FONT_SIZE,
    TECHNICAL_RESOURCE_RADIUS,
    USAGE_DASH,
} from './designTokens';
import { type ContentBounds, type Point, computeContentBounds, computeRouting } from './routing';
import { STATE_LABEL_BLOCK_H, STATE_LABEL_GAP, fitBoxText } from './textMetrics';

// ---------- Primitives ----------

export interface Stroke {
    color: string;
    width: number;
    /** Lengths of dashes and gaps in turn; a solid line when absent. */
    dash?: readonly number[];
}

/**
 * Attributes that identify a primitive to the consumers of the SVG (the editor
 * and the VS Code preview find elements and connections by them). The key is
 * the attribute name without its `data-` prefix; the order is the output order.
 */
export type DataAttributes = Readonly<Record<string, string>>;

interface Shape {
    /** Not filled when absent. */
    fill?: string;
    /** No outline when absent. */
    stroke?: Stroke;
    data?: DataAttributes;
}

export interface RectPrimitive extends Shape {
    kind: 'rect';
    x: number;
    y: number;
    width: number;
    height: number;
    /**
     * Corner radius. As in SVG it is limited to half the width horizontally and
     * half the height vertically, so a radius of half the height gives a box
     * with round ends.
     */
    radius?: number;
}

export interface CirclePrimitive extends Shape {
    kind: 'circle';
    cx: number;
    cy: number;
    r: number;
}

/** A closed outline through `points`. */
export interface PolygonPrimitive extends Shape {
    kind: 'polygon';
    points: Point[];
}

/** An open line through `points`, optionally with an arrowhead at either end. */
export interface PolylinePrimitive {
    kind: 'polyline';
    points: Point[];
    stroke: Stroke;
    startArrow?: ArrowheadKind;
    endArrow?: ArrowheadKind;
    data?: DataAttributes;
}

/**
 * Lines of text set below each other. `x` is the anchor of every line, `y` the
 * baseline of the first; each further baseline is `lineHeight` lower.
 */
export interface TextPrimitive {
    kind: 'text';
    x: number;
    y: number;
    lines: string[];
    lineHeight: number;
    anchor: 'start' | 'middle' | 'end';
    fontSize: number;
    bold?: boolean;
    fill: string;
}

/** Primitives that belong together, drawn in order. */
export interface GroupPrimitive {
    kind: 'group';
    data: DataAttributes;
    children: Primitive[];
}

export type Primitive =
    | RectPrimitive
    | CirclePrimitive
    | PolygonPrimitive
    | PolylinePrimitive
    | TextPrimitive
    | GroupPrimitive;

export type PrimitiveKind = Primitive['kind'];

// A new kind does not compile until it is listed here, and the tests run every
// listed kind through both writers.
const KINDS: Record<PrimitiveKind, true> = {
    rect: true,
    circle: true,
    polygon: true,
    polyline: true,
    text: true,
    group: true,
};

export const PRIMITIVE_KINDS = Object.keys(KINDS) as PrimitiveKind[];

/** For the `default` branch of a switch over the kinds: a kind left out there does not compile. */
export function unknownPrimitive(primitive: never): never {
    throw new Error(`Unknown drawing primitive: ${JSON.stringify(primitive)}`);
}

export interface Drawing {
    /** The area the primitives occupy, margin included. */
    bounds: ContentBounds;
    /** In drawing order: later ones cover earlier ones. */
    primitives: Primitive[];
}

// ---------- Arrowheads ----------

export type ArrowheadKind = 'flow' | 'alternative' | 'parallel' | 'usage' | 'crossSystem';

export interface Arrowhead {
    color: string;
    /** Length and width of the head, in widths of the line it sits on. */
    strokeWidths: number;
}

/** In the order the SVG defines its markers. */
export const ARROWHEADS: Readonly<Record<ArrowheadKind, Arrowhead>> = {
    flow: { color: COLORS['flow'], strokeWidths: ARROWHEAD_WIDTHS },
    alternative: { color: COLORS['alternativeFlow'], strokeWidths: ARROWHEAD_WIDTHS },
    parallel: { color: COLORS['parallelFlow'], strokeWidths: ARROWHEAD_WIDTHS },
    usage: { color: COLORS['usage'], strokeWidths: ARROWHEAD_WIDTHS_USAGE },
    crossSystem: { color: COLORS['crossSystem'], strokeWidths: ARROWHEAD_WIDTHS },
};

/**
 * The triangle of the arrowhead at one end of a line: its tip on the end point,
 * pointing away from the line, as long and as wide as the head's size.
 * Undefined when the line has no direction there (all its points coincide).
 */
export function arrowheadTriangle(
    line: PolylinePrimitive,
    end: 'start' | 'end',
): [Point, Point, Point] | undefined {
    const kind = end === 'start' ? line.startArrow : line.endArrow;
    if (!kind) return undefined;
    const points = end === 'start' ? line.points : [...line.points].reverse();
    const tip = points[0];
    // The direction comes from the nearest point that differs from the tip.
    const from = points.find((p) => p[0] !== tip[0] || p[1] !== tip[1]);
    if (!from) return undefined;

    const size = ARROWHEADS[kind].strokeWidths * line.stroke.width;
    const dx = tip[0] - from[0];
    const dy = tip[1] - from[1];
    const length = Math.hypot(dx, dy);
    const ux = dx / length;
    const uy = dy / length;
    const baseX = tip[0] - ux * size;
    const baseY = tip[1] - uy * size;
    const half = size / 2;
    return [tip, [baseX - uy * half, baseY + ux * half], [baseX + uy * half, baseY - ux * half]];
}

// ---------- Geometry of the parts ----------

const OUTLINE: Stroke = { color: COLORS['black'], width: STROKE_WIDTH };

/** Baseline of a state's lowest label line, above the top of its shape. */
const STATE_LABEL_BASELINE = 8;
/** Distance between the baselines of a state's id and its name. */
const STATE_LABEL_LINE_STEP = 14;

/** Room the text of a box keeps free at its left and right together. */
const OPERATOR_TEXT_INSET_X = 12;
/** A resource needs more: its round ends leave less width for text. */
const RESOURCE_TEXT_INSET_X = 24;
/** Room the text of a box keeps free at its top and bottom together. */
const BOX_TEXT_INSET_Y = 8;

/** Gap between the sub-process mark and the lower edge of its operator. */
const DECOMPOSITION_MARK_GAP = 2;
/** Distance of the plus from the frame of the mark. */
const DECOMPOSITION_PLUS_INSET = 2.5;

/** Distance of a system limit's label baseline above its frame. */
const SYSTEM_LIMIT_LABEL_GAP = 5;

/** The id of an element and, when it has one of its own, its name. */
function labelParts(el: LayoutElement): string[] {
    const name = el.label || el.id;
    return name !== el.id ? [el.id, name] : [el.id];
}

function lineNumberOf(item: { lineNumber?: number }): string {
    return item.lineNumber ? String(item.lineNumber) : '';
}

function systemLimitPrimitives(limit: SystemLimitRect): Primitive[] {
    const { x, y, width, height } = limit;
    const primitives: Primitive[] = [
        { kind: 'rect', x, y, width, height, stroke: { ...OUTLINE, dash: SYSTEM_LIMIT_DASH } },
    ];
    if (limit.label) {
        // The label starts at the upper right corner and runs outwards, so it
        // never lies over the states on the frame.
        primitives.push({
            kind: 'text',
            x: x + width,
            y: y - SYSTEM_LIMIT_LABEL_GAP,
            lines: [limit.label],
            lineHeight: SYSTEM_LIMIT_LABEL_FONT_SIZE,
            anchor: 'start',
            fontSize: SYSTEM_LIMIT_LABEL_FONT_SIZE,
            bold: true,
            fill: COLORS['black'],
        });
    }
    return primitives;
}

/** Circle for a product, diamond for energy, hexagon for information. */
function stateShape(el: LayoutElement): Primitive {
    const { x, y, width: w, height: h } = el;
    if (el.stateType === 'energy') {
        const hw = w / 2;
        const hh = h / 2;
        return {
            kind: 'polygon',
            points: [
                [x + hw, y],
                [x + w, y + hh],
                [x + hw, y + h],
                [x, y + hh],
            ],
            fill: COLORS['energy'],
            stroke: OUTLINE,
        };
    }
    if (el.stateType === 'information') {
        const qw = w * 0.25;
        const hh = h / 2;
        return {
            kind: 'polygon',
            points: [
                [x + qw, y],
                [x + w - qw, y],
                [x + w, y + hh],
                [x + w - qw, y + h],
                [x + qw, y + h],
                [x, y + hh],
            ],
            fill: COLORS['information'],
            stroke: OUTLINE,
        };
    }
    return {
        kind: 'circle',
        cx: x + w / 2,
        cy: y + h / 2,
        r: Math.min(w, h) / 2,
        fill: COLORS['product'],
        stroke: OUTLINE,
    };
}

function statePrimitive(el: LayoutElement): Primitive {
    const lines = labelParts(el);
    // Boundary states of one operator stand closer together than their labels are
    // wide, so the labels are dealt across lanes stacked above the shape.
    const laneLift = (el.labelRow ?? 0) * STATE_LABEL_BLOCK_H;
    const firstBaseline =
        lines.length > 1
            ? el.y - (STATE_LABEL_BASELINE + STATE_LABEL_LINE_STEP)
            : el.y - STATE_LABEL_BASELINE;
    const label: TextPrimitive = {
        kind: 'text',
        // Above and to the left of the shape, clear of its whole horizontal
        // span, so no port on the top or bottom edge can fall under the label.
        // The layout reserves exactly this extent.
        x: el.x - STATE_LABEL_GAP,
        y: firstBaseline - laneLift,
        lines,
        lineHeight: STATE_LABEL_LINE_STEP,
        anchor: 'end',
        fontSize: STATE_LABEL_FONT_SIZE,
        fill: COLORS['black'],
    };
    return {
        kind: 'group',
        data: {
            'element-id': el.id,
            'element-type': 'state',
            'state-type': el.stateType || 'product',
            'line-number': lineNumberOf(el),
        },
        children: [stateShape(el), label],
    };
}

/**
 * The id and name of a box, centred in it. They are wrapped, and if that is
 * not enough shrunk, to fit `maxWidth` by `maxHeight`.
 */
function boxText(el: LayoutElement, maxWidth: number, maxHeight: number): TextPrimitive {
    const fitted = fitBoxText(labelParts(el), maxWidth, maxHeight, PROCESS_LABEL_FONT_SIZE);
    const cy = el.y + el.height / 2;
    return {
        kind: 'text',
        x: el.x + el.width / 2,
        // The first baseline sits half a block above the middle, plus a
        // baseline correction of a third of the font size.
        y: cy - ((fitted.lines.length - 1) * fitted.lineHeight) / 2 + fitted.fontSize / 3,
        lines: fitted.lines,
        lineHeight: fitted.lineHeight,
        anchor: 'middle',
        fontSize: fitted.fontSize,
        fill: COLORS['black'],
    };
}

/**
 * The mark of an operator that is detailed by a sub-process: a small box with a
 * plus at the middle of the lower edge, as known from collapsed sub-processes.
 */
function decompositionMark(el: LayoutElement): GroupPrimitive {
    const size = DECOMPOSITION_MARK_SIZE;
    const left = el.x + el.width / 2 - size / 2;
    const top = el.y + el.height - size - DECOMPOSITION_MARK_GAP;
    const cx = left + size / 2;
    const cy = top + size / 2;
    const arm = size / 2 - DECOMPOSITION_PLUS_INSET;
    const plus: Stroke = { color: COLORS['black'], width: DECOMPOSITION_PLUS_STROKE_WIDTH };
    return {
        kind: 'group',
        data: { 'decomposition-mark': 'true' },
        children: [
            {
                kind: 'rect',
                x: left,
                y: top,
                width: size,
                height: size,
                fill: COLORS['white'],
                stroke: { color: COLORS['black'], width: DECOMPOSITION_MARK_STROKE_WIDTH },
            },
            {
                kind: 'polyline',
                points: [
                    [cx - arm, cy],
                    [cx + arm, cy],
                ],
                stroke: plus,
            },
            {
                kind: 'polyline',
                points: [
                    [cx, cy - arm],
                    [cx, cy + arm],
                ],
                stroke: plus,
            },
        ],
    };
}

function processOperatorPrimitive(el: LayoutElement): Primitive {
    const { x, y, width, height } = el;
    // The mark takes the lower edge; the text stays centred in the box, so it
    // gives up the same height at the top.
    const markRoom = el.decomposed ? 2 * (DECOMPOSITION_MARK_SIZE + DECOMPOSITION_MARK_GAP) : 0;
    const children: Primitive[] = [
        {
            kind: 'rect',
            x,
            y,
            width,
            height,
            radius: 0,
            fill: COLORS['processOperator'],
            stroke: OUTLINE,
        },
        boxText(el, width - OPERATOR_TEXT_INSET_X, height - BOX_TEXT_INSET_Y - markRoom),
    ];
    const data: Record<string, string> = {
        'element-id': el.id,
        'element-type': 'processOperator',
        'line-number': lineNumberOf(el),
    };
    if (el.decomposed) {
        data['decomposed'] = 'true';
        children.push(decompositionMark(el));
    }
    return { kind: 'group', data, children };
}

function technicalResourcePrimitive(el: LayoutElement): Primitive {
    const { x, y, width, height } = el;
    return {
        kind: 'group',
        data: {
            'element-id': el.id,
            'element-type': 'technicalResource',
            'line-number': lineNumberOf(el),
        },
        children: [
            {
                kind: 'rect',
                x,
                y,
                width,
                height,
                radius: TECHNICAL_RESOURCE_RADIUS,
                fill: COLORS['technicalResource'],
                stroke: OUTLINE,
            },
            boxText(el, width - RESOURCE_TEXT_INSET_X, height - BOX_TEXT_INSET_Y),
        ],
    };
}

/** Nothing for an element of a type the drawing does not know. */
function elementPrimitive(el: LayoutElement): Primitive | undefined {
    switch (el.type) {
        case 'state':
            return statePrimitive(el);
        case 'processOperator':
            return processOperatorPrimitive(el);
        case 'technicalResource':
            return technicalResourcePrimitive(el);
        default:
            return undefined;
    }
}

/**
 * How a connection is drawn. Dashing marks resource assignment only; flows are
 * solid whatever their kind, and are told apart by their routing.
 */
function connectionStyle(conn: LayoutConnection): {
    stroke: Stroke;
    startArrow?: ArrowheadKind;
    endArrow: ArrowheadKind;
} {
    if (conn.isCrossSystem) {
        return {
            stroke: { color: COLORS['crossSystem'], width: STROKE_WIDTH },
            endArrow: 'crossSystem',
        };
    }
    if (conn.isUsage) {
        // A resource is assigned, not flowed into: the line points both ways.
        return {
            stroke: { color: COLORS['usage'], width: STROKE_WIDTH, dash: USAGE_DASH },
            startArrow: 'usage',
            endArrow: 'usage',
        };
    }
    if (conn.flowType === 'alternativeFlow') {
        return {
            stroke: { color: COLORS['alternativeFlow'], width: STROKE_WIDTH },
            endArrow: 'alternative',
        };
    }
    if (conn.flowType === 'parallelFlow') {
        return {
            stroke: { color: COLORS['parallelFlow'], width: STROKE_WIDTH },
            endArrow: 'parallel',
        };
    }
    return { stroke: { color: COLORS['flow'], width: STROKE_WIDTH }, endArrow: 'flow' };
}

function connectionPrimitive(conn: LayoutConnection, points: Point[]): PolylinePrimitive {
    return {
        kind: 'polyline',
        points,
        ...connectionStyle(conn),
        data: { 'connection-id': conn.id || '', 'line-number': lineNumberOf(conn) },
    };
}

// ---------- Public API ----------

/**
 * The drawing of a layout: system limits at the bottom, connections above
 * them, elements on top. Connections whose ends are not in the layout are left
 * out.
 */
export function buildDrawing(diagram: DiagramLayout): Drawing {
    const { elements, connections, systemLimits } = diagram;
    const primitives: Primitive[] = [];

    for (const limit of systemLimits) {
        primitives.push(...systemLimitPrimitives(limit));
    }
    for (const { conn, points } of computeRouting(elements, connections)) {
        if (points.length >= 2) {
            primitives.push(connectionPrimitive(conn, points));
        }
    }
    for (const el of elements) {
        const primitive = elementPrimitive(el);
        if (primitive) primitives.push(primitive);
    }

    return { bounds: computeContentBounds(elements, systemLimits, connections), primitives };
}
