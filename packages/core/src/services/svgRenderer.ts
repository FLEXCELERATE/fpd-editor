/**
 * SVG renderer for VDI 3682 process diagrams: writes the primitives of a
 * drawing (see `drawing.ts`) as an SVG document. It decides nothing about the
 * geometry; what it adds is the SVG frame around the primitives.
 */

import type { DiagramLayout } from './layout';
import { escapeXml } from '../utils';
import { FONT_FAMILY } from './designTokens';
import {
    ARROWHEADS,
    type ArrowheadKind,
    type DataAttributes,
    type Drawing,
    type Primitive,
    type Stroke,
    type TextPrimitive,
    buildDrawing,
    unknownPrimitive,
} from './drawing';
import type { Point } from './routing';

/** Shown instead of a drawing when the diagram has no elements. */
const EMPTY_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">' +
    '<text x="200" y="100" text-anchor="middle" font-family="sans-serif" ' +
    'fill="#888">No diagram to display</text></svg>';

/** Consumers put this filter on the element that is selected. */
const HIGHLIGHT_FILTER =
    '<filter id="highlight-glow" x="-50%" y="-50%" width="200%" height="200%">' +
    '<feGaussianBlur in="SourceGraphic" stdDeviation="3" result="blur"/>' +
    '<feColorMatrix in="blur" type="matrix" ' +
    'values="0 0 0 0 0.2  0 0 0 0 0.5  0 0 0 0 1  0 0 0 0.6 0" result="glow"/>' +
    '<feMerge><feMergeNode in="glow"/><feMergeNode in="SourceGraphic"/></feMerge>' +
    '</filter>\n';

function markerId(kind: ArrowheadKind): string {
    return `arrow-${kind}`;
}

/**
 * One marker per kind of arrowhead. A marker is sized in widths of the line
 * that refers to it and its tip (refX) lies on the end of that line, which is
 * the triangle `arrowheadTriangle` describes.
 */
function defs(): string {
    let markers = '';
    for (const kind of Object.keys(ARROWHEADS) as ArrowheadKind[]) {
        const { color, strokeWidths } = ARROWHEADS[kind];
        markers +=
            `<marker id="${markerId(kind)}" viewBox="0 0 10 10" refX="10" refY="5" ` +
            `markerWidth="${strokeWidths}" markerHeight="${strokeWidths}" ` +
            `orient="auto-start-reverse" markerUnits="strokeWidth">` +
            `<path d="M 0 0 L 10 5 L 0 10 Z" fill="${color}"/>` +
            `</marker>\n`;
    }
    return `<defs>\n${markers}${HIGHLIGHT_FILTER}</defs>\n`;
}

/** Every value is escaped here, so ids and labels cannot break out of an attribute. */
function dataAttributes(data: DataAttributes | undefined): string {
    let out = '';
    for (const name of Object.keys(data ?? {})) {
        out += `data-${name}="${escapeXml(data![name])}" `;
    }
    return out;
}

function paint(shape: { fill?: string; stroke?: Stroke }): string {
    let out = `fill="${shape.fill ?? 'none'}"`;
    if (shape.stroke) {
        out += ` stroke="${shape.stroke.color}" stroke-width="${shape.stroke.width}"`;
        if (shape.stroke.dash) {
            out += ` stroke-dasharray="${shape.stroke.dash.join(',')}"`;
        }
    }
    return out;
}

function pointList(points: Point[]): string {
    return points.map(([x, y]) => `${x},${y}`).join(' ');
}

function pathData(points: Point[]): string {
    return points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x},${y}`).join(' ');
}

function text(t: TextPrimitive): string {
    let spans = '';
    t.lines.forEach((line, i) => {
        const position = i === 0 ? `y="${t.y}"` : `dy="${t.lineHeight}"`;
        spans += `<tspan x="${t.x}" ${position}>${escapeXml(line)}</tspan>`;
    });
    return (
        `<text text-anchor="${t.anchor}" font-size="${t.fontSize}" ` +
        (t.bold ? 'font-weight="bold" ' : '') +
        `font-family="${FONT_FAMILY}" fill="${t.fill}">${spans}</text>`
    );
}

function element(p: Primitive): string {
    switch (p.kind) {
        case 'rect':
            return (
                `<rect ${dataAttributes(p.data)}x="${p.x}" y="${p.y}" ` +
                `width="${p.width}" height="${p.height}" ` +
                (p.radius === undefined ? '' : `rx="${p.radius}" ry="${p.radius}" `) +
                `${paint(p)}/>`
            );
        case 'circle':
            return (
                `<circle ${dataAttributes(p.data)}cx="${p.cx}" cy="${p.cy}" r="${p.r}" ` +
                `${paint(p)}/>`
            );
        case 'polygon':
            return `<polygon ${dataAttributes(p.data)}points="${pointList(p.points)}" ${paint(p)}/>`;
        case 'polyline':
            return (
                `<path ${dataAttributes(p.data)}d="${pathData(p.points)}" ${paint(p)}` +
                (p.startArrow ? ` marker-start="url(#${markerId(p.startArrow)})"` : '') +
                (p.endArrow ? ` marker-end="url(#${markerId(p.endArrow)})"` : '') +
                '/>'
            );
        case 'text':
            return text(p);
        case 'group':
            return `<g ${dataAttributes(p.data).trimEnd()}>${elements(p.children)}</g>`;
        default:
            return unknownPrimitive(p);
    }
}

function elements(primitives: Primitive[]): string {
    return primitives.map((p) => element(p) + '\n').join('');
}

/** The SVG document of a drawing, sized to its bounds. */
export function drawingToSvg(drawing: Drawing): string {
    const { x, y, width, height } = drawing.bounds;
    return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}" ` +
        `width="${width}" height="${height}" style="background:#fff">\n` +
        defs() +
        // The white background makes the SVG opaque as a file of its own. It is
        // transparent to the pointer because consumers put this content into
        // their own canvas, where a rect over the whole diagram would swallow
        // every drag and leave panning to the gaps between elements.
        `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="#fff" ` +
        `pointer-events="none"/>\n` +
        elements(drawing.primitives) +
        '</svg>'
    );
}

export function renderSvg(diagram: DiagramLayout): string {
    if (diagram.elements.length === 0) {
        return EMPTY_SVG;
    }
    return drawingToSvg(buildDrawing(diagram));
}
