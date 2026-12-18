/**
 * PDF exporter for VDI 3682 process diagrams: draws the primitives of a
 * drawing (see `services/drawing.ts`) on PDF pages with pdf-lib. It decides
 * nothing about the geometry; what it adds is the fit of a drawing to its page.
 */

import { PDFDocument, PDFFont, PDFPage, rgb, RGB, StandardFonts } from 'pdf-lib';

import type { DiagramLayout } from '../services/layout';
import {
    type Drawing,
    type PolylinePrimitive,
    type Primitive,
    type RectPrimitive,
    type Stroke,
    type TextPrimitive,
    arrowheadTriangle,
    ARROWHEADS,
    buildDrawing,
    unknownPrimitive,
} from '../services/drawing';
import type { ContentBounds, Point } from '../services/routing';

// ---------- Options ----------

export type PageSizeOption = 'A4' | 'Letter';
export type OrientationOption = 'portrait' | 'landscape';

export interface PdfOptions {
    pageSize?: PageSizeOption;
    orientation?: OrientationOption;
    author?: string;
    title?: string;
}

/** Width and height in points, portrait. */
const PAGE_SIZES: Record<PageSizeOption, [number, number]> = {
    A4: [595.28, 841.89],
    Letter: [612, 792],
};

function pageSizeOf(pageSize: PageSizeOption, orientation: OrientationOption): [number, number] {
    const [w, h] = PAGE_SIZES[pageSize] ?? PAGE_SIZES.A4;
    return orientation === 'landscape' ? [h, w] : [w, h];
}

// ---------- Page transform ----------

/** Free space kept on every side of the page. */
const PAGE_MARGIN = 40;

/**
 * Where a drawing lands on its page. A diagram point (x, y) is drawn at
 * `x * scale + offsetX` from the left and `y * scale + offsetY` from the *top*
 * edge; every length, stroke width, dash and font size is multiplied by `scale`.
 */
export interface PageTransform {
    scale: number;
    offsetX: number;
    offsetY: number;
    pageHeight: number;
}

/** Centres the drawing between the margins, scaled down to fit but never enlarged. */
export function fitToPage(
    bounds: ContentBounds,
    pageWidth: number,
    pageHeight: number,
): PageTransform {
    const availW = pageWidth - 2 * PAGE_MARGIN;
    const availH = pageHeight - 2 * PAGE_MARGIN;
    const scale = Math.min(
        bounds.width > 0 ? availW / bounds.width : 1,
        bounds.height > 0 ? availH / bounds.height : 1,
        1,
    );
    return {
        scale,
        offsetX: PAGE_MARGIN + (availW - bounds.width * scale) / 2 - bounds.x * scale,
        offsetY: PAGE_MARGIN + (availH - bounds.height * scale) / 2 - bounds.y * scale,
        pageHeight,
    };
}

// ---------- Text the fonts can encode ----------

const CHARACTER_SETS = new WeakMap<PDFFont, Set<number>>();

/**
 * A copy of `text` the font can encode. The standard fonts cover WinAnsi only,
 * and `drawText` throws on anything else, which would reject the whole export
 * for one CJK label. White space becomes a plain space, as it is displayed in
 * the SVG; every other character the font lacks becomes '?'.
 */
function encodable(text: string, font: PDFFont): string {
    let supported = CHARACTER_SETS.get(font);
    if (!supported) {
        supported = new Set(font.getCharacterSet());
        CHARACTER_SETS.set(font, supported);
    }
    let out = '';
    for (const ch of text) {
        if (/\s/.test(ch)) {
            out += ' ';
        } else {
            out += supported.has(ch.codePointAt(0) as number) ? ch : '?';
        }
    }
    return out;
}

// ---------- The writer ----------

/** What the writer needs of a page; `PDFPage` in production, a recorder in tests. */
export type PdfSurface = Pick<PDFPage, 'drawSvgPath' | 'drawCircle' | 'drawText'>;

export interface PdfFonts {
    regular: PDFFont;
    bold: PDFFont;
}

function toRgb(hex: string): RGB {
    const h = hex.replace('#', '');
    return rgb(
        parseInt(h.substring(0, 2), 16) / 255,
        parseInt(h.substring(2, 4), 16) / 255,
        parseInt(h.substring(4, 6), 16) / 255,
    );
}

/**
 * Three decimals are far below what a printer resolves, and a fixed notation
 * keeps exponents such as `1e-7` out of the path syntax.
 */
function num(value: number): string {
    return String(Number(value.toFixed(3)));
}

/**
 * Draws primitives on a page. Paths are written in page coordinates measured
 * from the top left corner and handed to `drawSvgPath` with the top edge as
 * origin, which flips them into PDF space (y upwards); so arcs keep the sweep
 * direction they have in SVG.
 */
export function drawOnPage(
    page: PdfSurface,
    primitives: Primitive[],
    transform: PageTransform,
    fonts: PdfFonts,
): void {
    const { scale, offsetX, offsetY, pageHeight } = transform;
    const left = (x: number): number => x * scale + offsetX;
    const top = (y: number): number => y * scale + offsetY;
    const at = ([x, y]: Point): string => `${num(left(x))} ${num(top(y))}`;

    const drawPath = (path: string, fill?: string, stroke?: Stroke): void => {
        page.drawSvgPath(path, {
            x: 0,
            y: pageHeight,
            color: fill === undefined ? undefined : toRgb(fill),
            borderColor: stroke && toRgb(stroke.color),
            borderWidth: stroke && stroke.width * scale,
            borderDashArray: stroke?.dash?.map((length) => length * scale),
        });
    };

    const outline = (points: Point[], closed: boolean): string =>
        points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${at(p)}`).join(' ') + (closed ? ' Z' : '');

    const drawRect = (r: RectPrimitive): void => {
        const x0 = left(r.x);
        const y0 = top(r.y);
        const x1 = x0 + r.width * scale;
        const y1 = y0 + r.height * scale;
        const rx = Math.min(r.radius ?? 0, r.width / 2) * scale;
        const ry = Math.min(r.radius ?? 0, r.height / 2) * scale;
        if (rx <= 0 || ry <= 0) {
            drawPath(
                `M ${num(x0)} ${num(y0)} L ${num(x1)} ${num(y0)} ` +
                    `L ${num(x1)} ${num(y1)} L ${num(x0)} ${num(y1)} Z`,
                r.fill,
                r.stroke,
            );
            return;
        }
        const corner = (x: number, y: number): string =>
            `A ${num(rx)} ${num(ry)} 0 0 1 ${num(x)} ${num(y)}`;
        drawPath(
            `M ${num(x0 + rx)} ${num(y0)} ` +
                `L ${num(x1 - rx)} ${num(y0)} ${corner(x1, y0 + ry)} ` +
                `L ${num(x1)} ${num(y1 - ry)} ${corner(x1 - rx, y1)} ` +
                `L ${num(x0 + rx)} ${num(y1)} ${corner(x0, y1 - ry)} ` +
                `L ${num(x0)} ${num(y0 + ry)} ${corner(x0 + rx, y0)} Z`,
            r.fill,
            r.stroke,
        );
    };

    const drawPolyline = (line: PolylinePrimitive): void => {
        drawPath(outline(line.points, false), undefined, line.stroke);
        for (const end of ['start', 'end'] as const) {
            const kind = end === 'start' ? line.startArrow : line.endArrow;
            const triangle = arrowheadTriangle(line, end);
            if (kind && triangle) {
                drawPath(outline(triangle, true), ARROWHEADS[kind].color);
            }
        }
    };

    const drawText = (t: TextPrimitive): void => {
        const font = t.bold ? fonts.bold : fonts.regular;
        const size = t.fontSize * scale;
        t.lines.forEach((line, i) => {
            const content = encodable(line, font);
            const width = font.widthOfTextAtSize(content, size);
            const shift = t.anchor === 'end' ? width : t.anchor === 'middle' ? width / 2 : 0;
            page.drawText(content, {
                x: left(t.x) - shift,
                y: pageHeight - top(t.y + i * t.lineHeight),
                size,
                font,
                color: toRgb(t.fill),
            });
        });
    };

    for (const p of primitives) {
        switch (p.kind) {
            case 'rect':
                drawRect(p);
                break;
            case 'circle':
                page.drawCircle({
                    x: left(p.cx),
                    y: pageHeight - top(p.cy),
                    size: p.r * scale,
                    color: p.fill === undefined ? undefined : toRgb(p.fill),
                    borderColor: p.stroke && toRgb(p.stroke.color),
                    borderWidth: p.stroke && p.stroke.width * scale,
                    borderDashArray: p.stroke?.dash?.map((length) => length * scale),
                });
                break;
            case 'polygon':
                drawPath(outline(p.points, true), p.fill, p.stroke);
                break;
            case 'polyline':
                drawPolyline(p);
                break;
            case 'text':
                drawText(p);
                break;
            case 'group':
                drawOnPage(page, p.children, transform, fonts);
                break;
            default:
                unknownPrimitive(p);
        }
    }
}

// ---------- Public API ----------

/**
 * Renders layouts as one PDF document, a page each: the levels of a decomposed
 * process, the top level first. Without any layout the document has one empty
 * page, because a PDF without pages is not valid.
 */
export async function exportPdf(pages: DiagramLayout[], options?: PdfOptions): Promise<Uint8Array> {
    const [pageWidth, pageHeight] = pageSizeOf(
        options?.pageSize ?? 'A4',
        options?.orientation ?? 'landscape',
    );

    const pdfDoc = await PDFDocument.create();
    if (options?.title) pdfDoc.setTitle(options.title);
    pdfDoc.setSubject('VDI 3682 Formalized Process Description');
    pdfDoc.setCreator('FPD Editor');
    if (options?.author) pdfDoc.setAuthor(options.author);

    const fonts: PdfFonts = {
        regular: await pdfDoc.embedFont(StandardFonts.Helvetica),
        bold: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
    };

    const drawings: Array<Drawing | undefined> = pages.map(buildDrawing);
    for (const drawing of drawings.length > 0 ? drawings : [undefined]) {
        const page = pdfDoc.addPage([pageWidth, pageHeight]);
        if (drawing) {
            drawOnPage(
                page,
                drawing.primitives,
                fitToPage(drawing.bounds, pageWidth, pageHeight),
                fonts,
            );
        }
    }

    return pdfDoc.save();
}
