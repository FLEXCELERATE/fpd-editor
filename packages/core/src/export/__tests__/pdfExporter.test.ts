import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { PDFDocument, PDFPage, StandardFonts } from 'pdf-lib';
import {
    drawOnPage,
    exportPdf,
    fitToPage,
    type PageTransform,
    type PdfFonts,
    type PdfSurface,
} from '../pdfExporter';
import { computeAllLayouts, computeLayout, DiagramLayout } from '../../services/layout';
import { buildDrawing, type Primitive } from '../../services/drawing';
import { drawingToSvg } from '../../services/svgRenderer';
import { FpdParser } from '../../parser/parser';
import { createProcessModel, ProcessModel } from '../../models/processModel';
import type { State, ProcessOperator, TechnicalResource, Flow, Usage } from '../../models/fpdModel';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeState(
    id: string,
    stateType: 'product' | 'energy' | 'information' = 'product',
    opts: Partial<State> = {},
): State {
    return { id, stateType, identification: { uniqueIdent: id }, label: id, ...opts };
}

function makePO(id: string, opts: Partial<ProcessOperator> = {}): ProcessOperator {
    return { id, identification: { uniqueIdent: id }, label: id, ...opts };
}

function makeTR(id: string, opts: Partial<TechnicalResource> = {}): TechnicalResource {
    return { id, identification: { uniqueIdent: id }, label: id, ...opts };
}

function makeFlow(src: string, tgt: string, opts: Partial<Flow> = {}): Flow {
    return { id: `flow_${src}_${tgt}`, sourceRef: src, targetRef: tgt, flowType: 'flow', ...opts };
}

function makeUsage(po: string, tr: string, opts: Partial<Usage> = {}): Usage {
    return { id: `usage_${po}_${tr}`, processOperatorRef: po, technicalResourceRef: tr, ...opts };
}

function buildLayout(setup: (m: ProcessModel) => void): DiagramLayout {
    const m = createProcessModel();
    setup(m);
    return computeLayout(m);
}

/** Every element type, every state type, a usage and a system limit. */
function mixedLayout(): DiagramLayout {
    return buildLayout((m) => {
        m.systemLimits.push({
            id: 'sys1',
            identification: { uniqueIdent: 'sys1' },
            label: 'Plant',
        });
        const inSys = { systemId: 'sys1' };
        m.states.push(makeState('p1', 'product', { label: 'Raw Material', ...inSys }));
        m.states.push(makeState('e1', 'energy', inSys));
        m.states.push(makeState('i1', 'information', inSys));
        m.states.push(makeState('p2', 'product', inSys));
        m.processOperators.push(makePO('po1', { label: 'Cut', ...inSys }));
        m.technicalResources.push(makeTR('tr1', inSys));
        m.flows.push(makeFlow('p1', 'po1', inSys));
        m.flows.push(makeFlow('e1', 'po1', inSys));
        m.flows.push(makeFlow('i1', 'po1', inSys));
        m.flows.push(makeFlow('po1', 'p2', inSys));
        m.usages.push(makeUsage('po1', 'tr1', inSys));
    });
}

type PathCall = { path: string; options: NonNullable<Parameters<PDFPage['drawSvgPath']>[1]> };
type CircleCall = NonNullable<Parameters<PDFPage['drawCircle']>[0]>;
type TextCall = { text: string; options: NonNullable<Parameters<PDFPage['drawText']>[1]> };

/** A stand-in for the page that keeps what the writer asks it to draw. */
function recorder(): {
    surface: PdfSurface;
    paths: PathCall[];
    circles: CircleCall[];
    texts: TextCall[];
} {
    const paths: PathCall[] = [];
    const circles: CircleCall[] = [];
    const texts: TextCall[] = [];
    return {
        surface: {
            drawSvgPath: (path, options = {}) => void paths.push({ path, options }),
            drawCircle: (options = {}) => void circles.push(options),
            drawText: (text, options = {}) => void texts.push({ text, options }),
        },
        paths,
        circles,
        texts,
    };
}

/** The numbers of a path, in order. */
function numbers(path: string): number[] {
    return (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
}

/** The coordinates of a path, x and y in turn, without the radii and flags of its arcs. */
function coordinates(path: string): number[] {
    return numbers(path.replace(/A [\d.]+ [\d.]+ 0 0 1/g, ''));
}

/** Primitives without their groups, in drawing order. */
function leaves(primitives: Primitive[]): Exclude<Primitive, { kind: 'group' }>[] {
    return primitives.flatMap((p) => (p.kind === 'group' ? leaves(p.children) : [p]));
}

const IDENTITY: PageTransform = { scale: 1, offsetX: 0, offsetY: 0, pageHeight: 1000 };

let fonts: PdfFonts;

beforeAll(async () => {
    const doc = await PDFDocument.create();
    fonts = {
        regular: await doc.embedFont(StandardFonts.Helvetica),
        bold: await doc.embedFont(StandardFonts.HelveticaBold),
    };
});

afterEach(() => {
    vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

describe('exportPdf', () => {
    it('produces a PDF with the metadata and page format asked for', async () => {
        const bytes = await exportPdf([mixedLayout()], {
            pageSize: 'Letter',
            orientation: 'portrait',
            title: 'My Process',
            author: 'Tester',
        });
        expect(String.fromCharCode(...bytes.slice(0, 5))).toBe('%PDF-');

        const doc = await PDFDocument.load(bytes);
        expect(doc.getTitle()).toBe('My Process');
        expect(doc.getAuthor()).toBe('Tester');
        expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    });

    it('defaults to A4 landscape', async () => {
        const doc = await PDFDocument.load(await exportPdf([mixedLayout()]));
        const { width, height } = doc.getPage(0).getSize();
        expect(width).toBeCloseTo(841.89, 2);
        expect(height).toBeCloseTo(595.28, 2);
    });

    it('produces one page per level of a decomposed process', async () => {
        const model = new FpdParser(
            [
                '@startfpd',
                'product P1 "In"',
                'product P2 "Out"',
                'process_operator O1 "Outer" {',
                '  product Z1 "Between"',
                '  process_operator O1a "First" {',
                '    product Y1 "Inner"',
                '    process_operator O1x "Innermost"',
                '    process_operator O1y "Last"',
                '    P1 --> O1x',
                '    O1x --> Y1',
                '    Y1 --> O1y',
                '    O1y --> Z1',
                '  }',
                '  process_operator O1b "Second"',
                '  P1 --> O1a',
                '  O1a --> Z1',
                '  Z1 --> O1b',
                '  O1b --> P2',
                '}',
                'P1 --> O1',
                'O1 --> P2',
                '@endfpd',
            ].join('\n'),
        ).parse();
        const levels = computeAllLayouts(model).map((level) => level.diagram);
        expect(levels).toHaveLength(3);

        const circles = vi.spyOn(PDFPage.prototype, 'drawCircle');
        const doc = await PDFDocument.load(await exportPdf(levels));
        expect(doc.getPageCount()).toBe(3);

        // Each page carries the states of its own level, in the order of the levels.
        const pages = [...new Set(circles.mock.contexts)];
        expect(pages).toHaveLength(3);
        pages.forEach((page, i) => {
            const drawn = circles.mock.contexts.filter((context) => context === page).length;
            expect(drawn).toBe(levels[i].elements.filter((e) => e.type === 'state').length);
        });
        expect(levels.map((l) => l.elements.filter((e) => e.type === 'state').length)).toEqual([
            2, 3, 3,
        ]);
    });

    it('produces a single empty page when there is nothing to draw', async () => {
        const empty: DiagramLayout = {
            elements: [],
            connections: [],
            systemLimits: [],
            systemLimit: null,
        };
        expect((await PDFDocument.load(await exportPdf([]))).getPageCount()).toBe(1);
        expect((await PDFDocument.load(await exportPdf([empty]))).getPageCount()).toBe(1);
    });

    it('keeps everything it draws on the page', async () => {
        const paths = vi.spyOn(PDFPage.prototype, 'drawSvgPath');
        const texts = vi.spyOn(PDFPage.prototype, 'drawText');

        await exportPdf([mixedLayout()]);

        // frame + operator + resource + diamond + hexagon, 5 lines, 4 + 2 arrowheads
        expect(paths.mock.calls).toHaveLength(16);
        paths.mock.calls.forEach(([path, options], i) => {
            const { width, height } = (paths.mock.contexts[i] as PDFPage).getSize();
            // drawSvgPath maps a path point (px, py) to (x + px, y - py) on the page.
            const coords = coordinates(path);
            for (let k = 0; k + 1 < coords.length; k += 2) {
                const x = (options?.x ?? 0) + coords[k];
                const y = (options?.y ?? 0) - coords[k + 1];
                expect(x).toBeGreaterThanOrEqual(0);
                expect(x).toBeLessThanOrEqual(width);
                expect(y).toBeGreaterThanOrEqual(0);
                expect(y).toBeLessThanOrEqual(height);
            }
        });
        expect(texts.mock.calls.length).toBeGreaterThan(0);
        for (const [, options] of texts.mock.calls) {
            expect(options!.x).toBeGreaterThanOrEqual(0);
            expect(options!.y).toBeGreaterThanOrEqual(0);
        }
    });

    it('replaces characters the standard fonts cannot encode instead of failing', async () => {
        const texts = vi.spyOn(PDFPage.prototype, 'drawText');
        const layout = buildLayout((m) => {
            m.systemLimits.push({
                id: 'sys1',
                identification: { uniqueIdent: 'sys1' },
                label: 'システム',
            });
            const inSys = { systemId: 'sys1' };
            m.states.push(makeState('材料', 'product', { label: 'Steel 🏭 β-phase', ...inSys }));
            m.states.push(makeState('s2', 'energy', { label: 'Ström & Wärme', ...inSys }));
            m.processOperators.push(makePO('po1', { label: '加工', ...inSys }));
            m.technicalResources.push(makeTR('tr1', { label: 'ロボット', ...inSys }));
            m.flows.push(makeFlow('材料', 'po1', inSys));
            m.flows.push(makeFlow('s2', 'po1', inSys));
            m.usages.push(makeUsage('po1', 'tr1', inSys));
        });
        const before = JSON.stringify(layout);

        await exportPdf([layout]);

        const drawn = texts.mock.calls.map(([text]) => text);
        // One character becomes one '?', whether it takes one UTF-16 unit or two.
        expect(drawn.sort()).toEqual(
            [
                '????',
                '??',
                'Steel ? ?-phase',
                's2',
                'Ström & Wärme',
                'po1',
                '??',
                'tr1',
                '????',
            ].sort(),
        );
        // The layout itself is not touched.
        expect(JSON.stringify(layout)).toBe(before);
    });
});

// ---------------------------------------------------------------------------
// The fit to the page
// ---------------------------------------------------------------------------

describe('fitToPage', () => {
    it('scales a drawing larger than the page down and centres it between the margins', () => {
        const bounds = { x: -100, y: 50, width: 2000, height: 600 };
        const t = fitToPage(bounds, 800, 600);

        expect(t.scale).toBeCloseTo(720 / 2000, 9);
        // Left and right edge of the drawing land on the margins.
        expect(bounds.x * t.scale + t.offsetX).toBeCloseTo(40, 9);
        expect((bounds.x + bounds.width) * t.scale + t.offsetX).toBeCloseTo(760, 9);
        // Vertically it is centred.
        const top = bounds.y * t.scale + t.offsetY;
        const bottom = (bounds.y + bounds.height) * t.scale + t.offsetY;
        expect(top).toBeCloseTo(600 - bottom, 9);
        expect(t.pageHeight).toBe(600);
    });

    it('never enlarges a small drawing', () => {
        const t = fitToPage({ x: 0, y: 0, width: 100, height: 50 }, 800, 600);
        expect(t.scale).toBe(1);
        expect(t.offsetX).toBe(350);
        expect(t.offsetY).toBe(275);
    });
});

// ---------------------------------------------------------------------------
// The writer
// ---------------------------------------------------------------------------

describe('drawOnPage', () => {
    it('draws every element of the layout at its place', () => {
        const layout = mixedLayout();
        const drawing = buildDrawing(layout);
        const transform = fitToPage(drawing.bounds, 841.89, 595.28);
        const { surface, paths, circles, texts } = recorder();

        drawOnPage(surface, drawing.primitives, transform, fonts);

        const left = (x: number) => x * transform.scale + transform.offsetX;
        const fromTop = (y: number) => y * transform.scale + transform.offsetY;
        expect(layout.elements).toHaveLength(6);
        for (const el of layout.elements) {
            // The id of every element is written.
            expect(texts.map((t) => t.text)).toContain(el.id);

            if (el.type === 'state' && el.stateType === 'product') {
                const y = transform.pageHeight - fromTop(el.y + el.height / 2);
                const circle = circles.find(
                    (c) =>
                        Math.abs((c.x ?? 0) - left(el.x + el.width / 2)) < 0.01 &&
                        Math.abs((c.y ?? 0) - y) < 0.01,
                );
                expect(circle, `no circle for ${el.id}`).toBeDefined();
                expect(circle!.size).toBeCloseTo((el.height / 2) * transform.scale, 6);
            } else {
                // The outline of every other shape spans exactly the element's box.
                const outline = paths.find(({ path }) => {
                    const coords = coordinates(path);
                    const xs = coords.filter((_, k) => k % 2 === 0);
                    const ys = coords.filter((_, k) => k % 2 === 1);
                    return (
                        path.endsWith('Z') &&
                        Math.abs(Math.min(...xs) - left(el.x)) < 0.01 &&
                        Math.abs(Math.max(...xs) - left(el.x + el.width)) < 0.01 &&
                        Math.abs(Math.min(...ys) - fromTop(el.y)) < 0.01 &&
                        Math.abs(Math.max(...ys) - fromTop(el.y + el.height)) < 0.01
                    );
                });
                expect(outline, `no outline for ${el.id}`).toBeDefined();
            }
        }
        expect(circles).toHaveLength(2);
    });

    it('draws what the SVG shows: the same primitives, at the same coordinates', () => {
        const drawing = buildDrawing(mixedLayout());
        const all = leaves(drawing.primitives);
        const svg = drawingToSvg(drawing);
        const { surface, paths, circles, texts } = recorder();
        drawOnPage(surface, drawing.primitives, IDENTITY, fonts);

        const count = (kind: Primitive['kind']) => all.filter((p) => p.kind === kind).length;
        const lines = all.flatMap((p) => (p.kind === 'polyline' ? [p] : []));
        const arrowheads = lines.reduce(
            (n, line) => n + (line.startArrow ? 1 : 0) + (line.endArrow ? 1 : 0),
            0,
        );
        const textLines = all.reduce((n, p) => n + (p.kind === 'text' ? p.lines.length : 0), 0);
        const inSvg = (tag: string) => svg.split(`<${tag} `).length - 1;

        // The PDF: one call per primitive, plus one per arrowhead and line of text.
        expect(circles).toHaveLength(count('circle'));
        expect(texts).toHaveLength(textLines);
        expect(paths).toHaveLength(
            count('rect') + count('polygon') + count('polyline') + arrowheads,
        );
        // The SVG: one element per primitive, besides its background and five markers.
        expect(inSvg('circle')).toBe(count('circle'));
        expect(inSvg('rect') - 1).toBe(count('rect'));
        expect(inSvg('polygon')).toBe(count('polygon'));
        expect(inSvg('path') - 5).toBe(count('polyline'));
        expect(inSvg('tspan')).toBe(textLines);

        // With no scaling and no offset every line runs through the points the SVG names.
        const svgLines = [...svg.matchAll(/data-connection-id="[^"]*"[^>]* d="([^"]*)"/g)].map(
            (m) => numbers(m[1]),
        );
        const pdfLines = paths
            .filter(({ path }) => !path.endsWith('Z'))
            .map((p) => numbers(p.path));
        expect(svgLines).toHaveLength(5);
        expect(pdfLines).toHaveLength(5);
        svgLines.forEach((svgLine, i) => {
            expect(pdfLines[i]).toEqual(svgLine.map((n) => expect.closeTo(n, 2)));
        });
        // And every text is anchored on the baseline the SVG gives it.
        const baselines = all.flatMap((p) =>
            p.kind === 'text' ? p.lines.map((_, i) => p.y + i * p.lineHeight) : [],
        );
        expect(texts.map((t) => IDENTITY.pageHeight - (t.options.y ?? 0))).toEqual(
            baselines.map((y) => expect.closeTo(y, 6)),
        );
    });

    it('scales stroke widths, dashes, font sizes and lengths with the page transform', () => {
        const drawing = buildDrawing(mixedLayout());
        const full = recorder();
        const half = recorder();
        drawOnPage(full.surface, drawing.primitives, IDENTITY, fonts);
        drawOnPage(
            half.surface,
            drawing.primitives,
            { scale: 0.5, offsetX: 30, offsetY: 20, pageHeight: 1000 },
            fonts,
        );

        // Not vacuous: outlines, dashed lines and text are all there at full size.
        expect(full.paths.map((p) => p.options.borderWidth)).toContain(1.5);
        expect(full.paths.map((p) => p.options.borderDashArray)).toContainEqual([10, 12]);
        expect(full.paths.map((p) => p.options.borderDashArray)).toContainEqual([6, 4]);
        expect(full.texts.map((t) => t.options.size)).toEqual(expect.arrayContaining([11, 12, 13]));

        full.paths.forEach(({ path, options }, i) => {
            const scaled = half.paths[i];
            if (options.borderWidth === undefined) {
                expect(scaled.options.borderWidth).toBeUndefined();
            } else {
                expect(scaled.options.borderWidth).toBeCloseTo(options.borderWidth / 2, 9);
            }
            expect(scaled.options.borderDashArray).toEqual(
                options.borderDashArray?.map((length) => length / 2),
            );
            // Corner radii and coordinates alike.
            const radii = (d: string) =>
                [...d.matchAll(/A ([\d.]+) ([\d.]+) /g)].flatMap((m) => [+m[1], +m[2]]);
            expect(radii(scaled.path)).toEqual(radii(path).map((r) => expect.closeTo(r / 2, 2)));
            expect(coordinates(scaled.path)).toEqual(
                coordinates(path).map((value, k) =>
                    expect.closeTo(value / 2 + (k % 2 === 0 ? 30 : 20), 2),
                ),
            );
        });
        full.circles.forEach((circle, i) => {
            expect(half.circles[i].size).toBeCloseTo(circle.size! / 2, 9);
            expect(half.circles[i].borderWidth).toBeCloseTo(circle.borderWidth! / 2, 9);
            expect(half.circles[i].x).toBeCloseTo(circle.x! / 2 + 30, 9);
            expect(1000 - half.circles[i].y!).toBeCloseTo((1000 - circle.y!) / 2 + 20, 9);
        });
        full.texts.forEach(({ options }, i) => {
            expect(half.texts[i].options.size).toBeCloseTo(options.size! / 2, 9);
            expect(1000 - half.texts[i].options.y!).toBeCloseTo((1000 - options.y!) / 2 + 20, 9);
        });
    });

    it('scales arrowheads with the line they sit on', () => {
        const line: Primitive = {
            kind: 'polyline',
            points: [
                [0, 100],
                [200, 100],
            ],
            stroke: { color: '#000000', width: 1.5 },
            endArrow: 'flow',
        };
        const { surface, paths } = recorder();
        drawOnPage(surface, [line], { ...IDENTITY, scale: 0.5 }, fonts);

        expect(paths).toHaveLength(2);
        const [tipX, tipY, baseX] = numbers(paths[1].path);
        // The head is 8 line widths long: 12 in the diagram, 6 on this page.
        expect([tipX, tipY]).toEqual([100, 50]);
        expect(baseX).toBeCloseTo(94, 6);
        // Filled in the colour of the line, without an outline that would enlarge it.
        expect(paths[1].options.color).toEqual(paths[0].options.borderColor);
        expect(paths[1].options.borderWidth).toBeUndefined();
    });

    it('limits a corner radius to half the box, as SVG does', () => {
        const box = (width: number, height: number): Primitive => ({
            kind: 'rect',
            x: 0,
            y: 0,
            width,
            height,
            radius: 40,
            fill: '#888889',
        });
        const { surface, paths } = recorder();
        drawOnPage(
            surface,
            [box(150, 80), box(40, 30), { ...box(40, 30), radius: 0 }],
            IDENTITY,
            fonts,
        );

        expect(paths[0].path).toContain('A 40 40 0 0 1');
        expect(paths[1].path).toContain('A 20 15 0 0 1');
        expect(paths[2].path).not.toContain('A');
    });

    it('anchors text at its start, middle or end, measured in the font it is set in', () => {
        const text = (anchor: 'start' | 'middle' | 'end', bold = false): Primitive => ({
            kind: 'text',
            x: 300,
            y: 100,
            lines: ['Füllstand', 'Wi'],
            lineHeight: 14,
            anchor,
            fontSize: 20,
            bold,
            fill: '#000000',
        });
        const { surface, texts } = recorder();
        drawOnPage(
            surface,
            [text('start'), text('middle'), text('end'), text('end', true)],
            IDENTITY,
            fonts,
        );

        const wide = fonts.regular.widthOfTextAtSize('Füllstand', 20);
        const narrow = fonts.regular.widthOfTextAtSize('Wi', 20);
        expect(texts.map((t) => t.options.x)).toEqual([
            300,
            300,
            expect.closeTo(300 - wide / 2, 9),
            expect.closeTo(300 - narrow / 2, 9),
            expect.closeTo(300 - wide, 9),
            expect.closeTo(300 - narrow, 9),
            expect.closeTo(300 - fonts.bold.widthOfTextAtSize('Füllstand', 20), 9),
            expect.closeTo(300 - fonts.bold.widthOfTextAtSize('Wi', 20), 9),
        ]);
        // The second line is one line height below the first.
        expect(texts[0].options.y).toBe(900);
        expect(texts[1].options.y).toBe(886);
        expect(texts[5].options.font).toBe(fonts.regular);
        expect(texts[6].options.font).toBe(fonts.bold);
    });

    it('writes white space as a space and unknown characters as question marks', () => {
        const { surface, texts } = recorder();
        const label: Primitive = {
            kind: 'text',
            x: 0,
            y: 0,
            lines: ['two\nlines\tand 日本'],
            lineHeight: 12,
            anchor: 'middle',
            fontSize: 12,
            fill: '#000000',
        };
        drawOnPage(surface, [label], IDENTITY, fonts);
        expect(texts[0].text).toBe('two lines and ??');
    });
});
