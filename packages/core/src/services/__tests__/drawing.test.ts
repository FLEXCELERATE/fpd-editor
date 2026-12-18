import { describe, it, expect, beforeAll } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
    ARROWHEADS,
    PRIMITIVE_KINDS,
    arrowheadTriangle,
    buildDrawing,
    type GroupPrimitive,
    type PolylinePrimitive,
    type Primitive,
    type PrimitiveKind,
    type RectPrimitive,
    type TextPrimitive,
} from '../drawing';
import { drawingToSvg, renderSvg } from '../svgRenderer';
import { drawOnPage, type PdfFonts, type PdfSurface } from '../../export/pdfExporter';
import type { DiagramLayout, LayoutConnection, LayoutElement, SystemLimitRect } from '../layout';
import { STROKE_WIDTH } from '../designTokens';
import { fitBoxText } from '../textMetrics';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function el(
    id: string,
    type: string,
    x: number,
    y: number,
    opts: Partial<LayoutElement> = {},
): LayoutElement {
    const isState = type === 'state';
    return {
        id,
        type,
        label: id,
        x,
        y,
        width: isState ? 55 : 150,
        height: isState ? 50 : 80,
        ...opts,
    };
}

function conn(
    sourceId: string,
    targetId: string,
    opts: Partial<LayoutConnection> = {},
): LayoutConnection {
    return { id: `${sourceId}_${targetId}`, sourceId, targetId, isUsage: false, ...opts };
}

function layout(
    elements: LayoutElement[],
    connections: LayoutConnection[] = [],
    systemLimits: SystemLimitRect[] = [],
): DiagramLayout {
    return { elements, connections, systemLimits, systemLimit: systemLimits[0] ?? null };
}

function groupOf(primitives: Primitive[], elementId: string): GroupPrimitive {
    const found = primitives.find(
        (p): p is GroupPrimitive => p.kind === 'group' && p.data['element-id'] === elementId,
    );
    if (!found) throw new Error(`no group for ${elementId}`);
    return found;
}

function textOf(group: GroupPrimitive): TextPrimitive {
    return group.children.find((p): p is TextPrimitive => p.kind === 'text')!;
}

function lineOf(primitives: Primitive[], connectionId: string): PolylinePrimitive {
    return primitives.find(
        (p): p is PolylinePrimitive =>
            p.kind === 'polyline' && p.data?.['connection-id'] === connectionId,
    )!;
}

/** One of everything the drawing can contain. */
function fullLayout(): DiagramLayout {
    return layout(
        [
            el('p1', 'state', 100, 0, { stateType: 'product', label: 'Raw', lineNumber: 3 }),
            el('e1', 'state', 300, 0, { stateType: 'energy', labelRow: 1 }),
            el('i1', 'state', 500, 0, { stateType: 'information', label: 'Level' }),
            el('po1', 'processOperator', 250, 200, { label: 'Mix', decomposed: true }),
            el('po2', 'processOperator', 250, 450),
            el('tr1', 'technicalResource', 600, 200, { label: 'Tank' }),
            el('p2', 'state', 300, 650, { stateType: 'product' }),
        ],
        [
            conn('p1', 'po1', { lineNumber: 9 }),
            conn('e1', 'po1', { flowType: 'parallelFlow' }),
            conn('i1', 'po1', { flowType: 'alternativeFlow' }),
            conn('po1', 'tr1', { isUsage: true }),
            conn('po1', 'po2', { isCrossSystem: true }),
            conn('po2', 'p2'),
        ],
        [{ id: 'sys', label: 'Plant', x: 50, y: -80, width: 800, height: 800 }],
    );
}

// ---------------------------------------------------------------------------
// buildDrawing
// ---------------------------------------------------------------------------

describe('buildDrawing', () => {
    it('draws system limits first, then connections, then elements', () => {
        const { primitives } = buildDrawing(fullLayout());
        const order = primitives.map((p) =>
            p.kind === 'group' ? 'element' : p.kind === 'polyline' ? 'connection' : 'limit',
        );
        expect(order.join(' ')).toMatch(/^(limit )+(connection )+(element ?)+$/);
        expect(order.filter((o) => o === 'element')).toHaveLength(7);
        expect(order.filter((o) => o === 'connection')).toHaveLength(6);
    });

    it('draws each kind of state with its own shape and colour', () => {
        const { primitives } = buildDrawing(fullLayout());
        const shape = (id: string) => groupOf(primitives, id).children[0];

        expect(shape('p1')).toMatchObject({ kind: 'circle', cx: 127.5, cy: 25, r: 25 });
        const diamond = shape('e1');
        expect(diamond.kind === 'polygon' && diamond.points).toEqual([
            [327.5, 0],
            [355, 25],
            [327.5, 50],
            [300, 25],
        ]);
        const hexagon = shape('i1');
        expect(hexagon.kind === 'polygon' && hexagon.points).toHaveLength(6);

        const fills = ['p1', 'e1', 'i1'].map((id) => (shape(id) as { fill?: string }).fill);
        expect(new Set(fills).size).toBe(3);
    });

    it('falls back to the product shape for a state of unknown kind, keeping the kind', () => {
        const { primitives } = buildDrawing(layout([el('s', 'state', 0, 0, { stateType: 'x' })]));
        const group = groupOf(primitives, 's');
        expect(group.children[0].kind).toBe('circle');
        expect(group.data['state-type']).toBe('x');
    });

    it('puts a state label right-aligned above and left of the shape', () => {
        const { primitives } = buildDrawing(fullLayout());

        // Id and name: the name sits 8 above the shape, the id a line higher.
        expect(textOf(groupOf(primitives, 'p1'))).toMatchObject({
            anchor: 'end',
            x: 94,
            y: -22,
            lines: ['p1', 'Raw'],
            lineHeight: 14,
            fontSize: 11,
        });
        // Id only, one lane up: 8 above the shape, lifted by one label block.
        expect(textOf(groupOf(primitives, 'e1'))).toMatchObject({
            x: 294,
            y: -8 - 35,
            lines: ['e1'],
        });
    });

    it('centres the text of a box and wraps it to the box', () => {
        const long = el('po', 'processOperator', 0, 0, { label: 'Füllstandshöhe Regulieren' });
        const text = textOf(groupOf(buildDrawing(layout([long])).primitives, 'po'));

        expect(text.anchor).toBe('middle');
        expect(text.x).toBe(75);
        expect(text.lines).toEqual(['po', 'Füllstandshöhe', 'Regulieren']);
        // Block centred on the middle of the box, baseline a third of the size lower.
        const middle = text.y + ((text.lines.length - 1) * text.lineHeight) / 2;
        expect(middle).toBeCloseTo(40 + text.fontSize / 3, 9);
    });

    it('fits box text by the width of the label itself, not of its XML escape', () => {
        // Escaped, every '&' is five characters wide and the name no longer fits a line.
        const label = 'A & B & C & D & E & F';
        const po = el('po', 'processOperator', 0, 0, { label });
        const text = textOf(groupOf(buildDrawing(layout([po])).primitives, 'po'));

        expect(text.lines).toEqual(fitBoxText(['po', label], 138, 72, 13).lines);
        expect(text.lines).toEqual(['po', label]);
        expect(renderSvg(layout([po]))).toContain('>A &amp; B &amp; C &amp; D &amp; E &amp; F<');
    });

    it('marks an operator that has a sub-process, and only that one', () => {
        const { primitives } = buildDrawing(fullLayout());
        const marked = groupOf(primitives, 'po1');
        const plain = groupOf(primitives, 'po2');

        expect(marked.data['decomposed']).toBe('true');
        expect('decomposed' in plain.data).toBe(false);
        expect(plain.children.map((p) => p.kind)).toEqual(['rect', 'text']);

        const mark = marked.children[2] as GroupPrimitive;
        expect(mark.data).toEqual({ 'decomposition-mark': 'true' });
        expect(mark.children.map((p) => p.kind)).toEqual(['rect', 'polyline', 'polyline']);
        // A box of 11 at the middle of the lower edge, 2 above it.
        expect(mark.children[0]).toMatchObject({ x: 319.5, y: 267, width: 11, height: 11 });
    });

    it('gives a resource round ends and an operator square corners', () => {
        const { primitives } = buildDrawing(fullLayout());
        const box = (id: string) => groupOf(primitives, id).children[0] as RectPrimitive;
        expect(box('tr1').radius).toBe(box('tr1').height / 2);
        expect(box('po1').radius).toBe(0);
    });

    it('styles each kind of connection', () => {
        const { primitives } = buildDrawing(fullLayout());
        const style = (id: string) => {
            const { stroke, startArrow, endArrow } = lineOf(primitives, id);
            return { dash: stroke.dash, width: stroke.width, startArrow, endArrow };
        };
        const solid = { dash: undefined, width: STROKE_WIDTH, startArrow: undefined };

        expect(style('p1_po1')).toEqual({ ...solid, endArrow: 'flow' });
        expect(style('e1_po1')).toEqual({ ...solid, endArrow: 'parallel' });
        expect(style('i1_po1')).toEqual({ ...solid, endArrow: 'alternative' });
        expect(style('po1_po2')).toEqual({ ...solid, endArrow: 'crossSystem' });
        expect(style('po1_tr1')).toEqual({
            dash: [6, 4],
            width: STROKE_WIDTH,
            startArrow: 'usage',
            endArrow: 'usage',
        });
    });

    it('carries the ids and line numbers the SVG consumers look up', () => {
        const { primitives } = buildDrawing(fullLayout());
        expect(groupOf(primitives, 'p1').data).toEqual({
            'element-id': 'p1',
            'element-type': 'state',
            'state-type': 'product',
            'line-number': '3',
        });
        expect(groupOf(primitives, 'tr1').data).toEqual({
            'element-id': 'tr1',
            'element-type': 'technicalResource',
            'line-number': '',
        });
        expect(lineOf(primitives, 'p1_po1').data).toEqual({
            'connection-id': 'p1_po1',
            'line-number': '9',
        });
    });

    it('draws a dashed frame per system limit, with its label in bold outside the corner', () => {
        const { primitives } = buildDrawing(fullLayout());
        expect(primitives[0]).toMatchObject({
            kind: 'rect',
            x: 50,
            y: -80,
            width: 800,
            height: 800,
            stroke: { dash: [10, 12] },
        });
        expect((primitives[0] as RectPrimitive).fill).toBeUndefined();
        expect(primitives[1]).toMatchObject({
            kind: 'text',
            x: 850,
            y: -85,
            lines: ['Plant'],
            anchor: 'start',
            bold: true,
        });

        const unnamed = buildDrawing(layout([], [], [{ x: 0, y: 0, width: 10, height: 10 }]));
        expect(unnamed.primitives.map((p) => p.kind)).toEqual(['rect']);
    });

    it('leaves out connections without both ends and elements of unknown type', () => {
        const { primitives } = buildDrawing(
            layout(
                [el('a', 'state', 0, 0), el('x', 'somethingElse', 200, 0)],
                [conn('a', 'ghost')],
            ),
        );
        expect(primitives).toHaveLength(1);
        expect(groupOf(primitives, 'a')).toBeDefined();
    });

    it('treats ids that name object properties like any other id', () => {
        const { primitives } = buildDrawing(
            layout(
                [el('constructor', 'state', 0, 0), el('toString', 'processOperator', 0, 200)],
                [conn('constructor', 'toString'), conn('constructor', 'hasOwnProperty')],
            ),
        );
        expect(primitives.filter((p) => p.kind === 'polyline')).toHaveLength(1);
        expect(groupOf(primitives, 'constructor').data['element-id']).toBe('constructor');
    });
});

// ---------------------------------------------------------------------------
// Arrowheads
// ---------------------------------------------------------------------------

describe('arrowheadTriangle', () => {
    const line = (points: [number, number][], extra: Partial<PolylinePrimitive> = {}) =>
        ({
            kind: 'polyline',
            points,
            stroke: { color: '#000000', width: 1.5 },
            endArrow: 'flow',
            ...extra,
        }) as PolylinePrimitive;

    it('puts the tip on the end of the line, eight line widths long and wide', () => {
        const triangle = arrowheadTriangle(
            line([
                [0, 0],
                [0, 100],
            ]),
            'end',
        )!;
        expect(triangle[0]).toEqual([0, 100]);
        const base = triangle.slice(1).sort((a, b) => a[0] - b[0]);
        expect(base[0][0]).toBeCloseTo(-6, 9);
        expect(base[1][0]).toBeCloseTo(6, 9);
        expect(base[0][1]).toBeCloseTo(88, 9);
        expect(base[1][1]).toBeCloseTo(88, 9);
    });

    it('points along the last segment, and backwards at the start', () => {
        const usage = line(
            [
                [0, 0],
                [50, 0],
                [50, 40],
            ],
            { startArrow: 'usage', endArrow: 'usage' },
        );
        const start = arrowheadTriangle(usage, 'start')!;
        const end = arrowheadTriangle(usage, 'end')!;
        // Six line widths: 9. The start head lies along the first segment.
        expect(start[0]).toEqual([0, 0]);
        expect(start[1][0]).toBeCloseTo(9, 9);
        expect(end[0]).toEqual([50, 40]);
        expect(end[1][1]).toBeCloseTo(31, 9);
    });

    it('scales with the width of the line', () => {
        const thin = arrowheadTriangle(
            line(
                [
                    [0, 0],
                    [100, 0],
                ],
                { stroke: { color: '#000000', width: 0.5 } },
            ),
            'end',
        )!;
        expect(thin[1][0]).toBeCloseTo(100 - ARROWHEADS.flow.strokeWidths * 0.5, 9);
    });

    it('is undefined where the line has no arrow or no direction', () => {
        const straight = line([
            [0, 0],
            [10, 0],
        ]);
        expect(arrowheadTriangle(straight, 'start')).toBeUndefined();
        expect(
            arrowheadTriangle(
                line([
                    [5, 5],
                    [5, 5],
                ]),
                'end',
            ),
        ).toBeUndefined();
    });
});

// ---------------------------------------------------------------------------
// Both writers handle every kind of primitive
// ---------------------------------------------------------------------------

describe('primitive kinds', () => {
    const SAMPLES: Record<PrimitiveKind, Primitive> = {
        rect: {
            kind: 'rect',
            x: 1,
            y: 2,
            width: 30,
            height: 20,
            fill: '#112233',
            stroke: { color: '#000000', width: 1 },
        },
        circle: { kind: 'circle', cx: 10, cy: 10, r: 5, fill: '#112233' },
        polygon: {
            kind: 'polygon',
            points: [
                [0, 0],
                [10, 0],
                [5, 8],
            ],
            fill: '#112233',
        },
        polyline: {
            kind: 'polyline',
            points: [
                [0, 0],
                [10, 0],
            ],
            stroke: { color: '#000000', width: 1 },
        },
        text: {
            kind: 'text',
            x: 0,
            y: 10,
            lines: ['sample'],
            lineHeight: 12,
            anchor: 'start',
            fontSize: 10,
            fill: '#000000',
        },
        group: {
            kind: 'group',
            data: { sample: 'yes' },
            children: [{ kind: 'circle', cx: 0, cy: 0, r: 1, fill: '#000000' }],
        },
    };
    const bounds = { x: 0, y: 0, width: 100, height: 100 };
    const transform = { scale: 1, offsetX: 0, offsetY: 0, pageHeight: 100 };
    let fonts: PdfFonts;

    beforeAll(async () => {
        const doc = await PDFDocument.create();
        fonts = {
            regular: await doc.embedFont(StandardFonts.Helvetica),
            bold: await doc.embedFont(StandardFonts.HelveticaBold),
        };
    });

    function countingSurface(): { surface: PdfSurface; calls: () => number } {
        let calls = 0;
        const count = () => {
            calls++;
        };
        return {
            surface: { drawSvgPath: count, drawCircle: count, drawText: count },
            calls: () => calls,
        };
    }

    it('has a sample for every kind there is', () => {
        expect(Object.keys(SAMPLES).sort()).toEqual([...PRIMITIVE_KINDS].sort());
    });

    it.each(PRIMITIVE_KINDS)('%s is written by the SVG writer', (kind) => {
        const empty = drawingToSvg({ bounds, primitives: [] });
        const svg = drawingToSvg({ bounds, primitives: [SAMPLES[kind]] });
        expect(svg.length).toBeGreaterThan(empty.length);
    });

    it.each(PRIMITIVE_KINDS)('%s is drawn by the PDF writer', (kind) => {
        const { surface, calls } = countingSurface();
        drawOnPage(surface, [SAMPLES[kind]], transform, fonts);
        expect(calls()).toBeGreaterThan(0);
    });

    it('a kind no writer knows is an error in both, not a silent gap', () => {
        const stranger = { kind: 'spline', points: [] } as unknown as Primitive;
        expect(() => drawingToSvg({ bounds, primitives: [stranger] })).toThrow(/spline/);
        expect(() => drawOnPage(countingSurface().surface, [stranger], transform, fonts)).toThrow(
            /spline/,
        );
    });

    it('a layout produces no kind outside the list', () => {
        const seen = new Set<string>();
        const visit = (primitives: Primitive[]) => {
            for (const p of primitives) {
                seen.add(p.kind);
                if (p.kind === 'group') visit(p.children);
            }
        };
        visit(buildDrawing(fullLayout()).primitives);
        expect([...seen].sort()).toEqual([...PRIMITIVE_KINDS].sort());
    });
});
