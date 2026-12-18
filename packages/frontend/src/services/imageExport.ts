/**
 * Pictures of the diagram as it is shown: a standalone SVG file, or a PNG.
 * Both hold the whole drawing, whatever part of it the view shows.
 */

import { downloadBlob, downloadUrl } from './download';

/** Space around the drawing, in SVG units. */
const MARGIN = 50;

/** PNG pixels per SVG unit, for a sharp picture on high-density screens. */
const PNG_SCALE = 2;

interface PreparedSvg {
    text: string;
    width: number;
    height: number;
}

/** A copy of the shown SVG that stands on its own and frames the whole drawing. */
function prepareSvg(svgElement: SVGSVGElement): PreparedSvg {
    const clone = svgElement.cloneNode(true) as SVGSVGElement;

    // The glow that marks the selected element belongs to the editor, not the picture.
    clone.querySelectorAll('[filter]').forEach((el) => el.removeAttribute('filter'));
    clone.style.background = '';

    // The bounding box can only be measured while the clone is in the document.
    clone.style.position = 'absolute';
    clone.style.left = '-9999px';
    clone.style.top = '-9999px';
    document.body.appendChild(clone);
    const box = clone.getBBox();
    document.body.removeChild(clone);
    clone.style.position = '';
    clone.style.left = '';
    clone.style.top = '';

    const width = box.width + 2 * MARGIN;
    const height = box.height + 2 * MARGIN;
    if (!(width > 0) || !(height > 0)) {
        throw new Error('The diagram has no size');
    }
    clone.setAttribute('viewBox', `${box.x - MARGIN} ${box.y - MARGIN} ${width} ${height}`);
    clone.setAttribute('width', String(width));
    clone.setAttribute('height', String(height));
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');

    return { text: new XMLSerializer().serializeToString(clone), width, height };
}

function svgBlob(text: string): Blob {
    return new Blob([text], { type: 'image/svg+xml;charset=utf-8' });
}

export function exportSvgImage(svgElement: SVGSVGElement, filename: string): void {
    downloadBlob(svgBlob(prepareSvg(svgElement).text), filename);
}

export async function exportPngImage(svgElement: SVGSVGElement, filename: string): Promise<void> {
    const { text, width, height } = prepareSvg(svgElement);

    const canvas = document.createElement('canvas');
    canvas.width = width * PNG_SCALE;
    canvas.height = height * PNG_SCALE;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not get canvas 2d context');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const url = URL.createObjectURL(svgBlob(text));
    try {
        await new Promise<void>((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve();
            };
            img.onerror = () => reject(new Error('Failed to render SVG to canvas'));
            img.src = url;
        });
    } finally {
        URL.revokeObjectURL(url);
    }

    downloadUrl(canvas.toDataURL('image/png'), filename);
}
