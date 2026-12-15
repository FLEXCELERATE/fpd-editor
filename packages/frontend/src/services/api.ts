/**
 * FPD service facade for the web app.
 *
 * Parsing, rendering, and exporting run directly in the browser via
 * `@fpd-editor/core` — no backend round-trip. The functions keep their
 * former async signatures so callers are agnostic about where the work
 * happens (and could be pointed back at a remote API if ever needed).
 */

import { FpdService } from '@fpd-editor/core';
import type { ProcessModel } from '../types/fpd';

const service = new FpdService();

interface ParseResponse {
    model: ProcessModel;
    diagram: unknown;
}

interface ImportResponse {
    source: string;
    model: ProcessModel;
    diagram: unknown;
    /** What the imported file held that could not be taken over. */
    importWarnings: string[];
}

export async function parseSource(source: string): Promise<ParseResponse> {
    const { model, diagram } = service.parse(source);
    return { model: model as ProcessModel, diagram };
}

export async function renderSvg(source: string): Promise<string> {
    return service.renderSvg(source);
}

/** The VDI 3682 XML document, and warnings about what it does not hold. */
export async function exportXml(source: string): Promise<{ blob: Blob; warnings: string[] }> {
    const { xml, warnings } = service.buildXml(source);
    return { blob: new Blob([xml], { type: 'application/xml' }), warnings };
}

/** The AutomationML document, and warnings about what it could not take. */
export async function exportAml(
    source: string,
    fileName?: string,
): Promise<{ blob: Blob; warnings: string[] }> {
    const { xml, warnings } = service.buildAml(source, fileName);
    return { blob: new Blob([xml], { type: 'application/xml' }), warnings };
}

export async function exportText(source: string): Promise<Blob> {
    return new Blob([service.exportText(source)], { type: 'text/plain' });
}

export async function importFile(content: string, filename: string): Promise<ImportResponse> {
    const { model, diagram, source, importWarnings } = service.importFile(content, filename);
    return { source, model: model as ProcessModel, diagram, importWarnings };
}

/** Trigger a file download from a Blob. */
export function downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}
