/** Dropdown menu that exports the document or a picture of the diagram. */

import { useCallback, useState } from 'react';
import type { PdfOptions } from '@fpd-editor/core';
import { fpdService } from '../../services/fpdService';
import { downloadBlob } from '../../services/download';
import { exportPngImage, exportSvgImage } from '../../services/imageExport';
import { useEditorContext } from '../../context/EditorContext';
import { showToast } from '../Toast/Toast';

interface ExportMenuProps {
    getSvgElement?: () => SVGSVGElement | null;
    processTitle?: string;
    /**
     * The process operator whose sub-process the diagram shows, if not the top
     * level. PDF and pictures follow the diagram, and their file is named
     * after it; XML, AutomationML and text always hold the whole document.
     */
    levelId?: string;
}

type ExportFormat = 'xml' | 'aml' | 'text' | 'pdf' | 'svg' | 'png';

const FORMAT_LABELS: Record<ExportFormat, string> = {
    xml: 'Export VDI 3682 XML',
    aml: 'Export AutomationML',
    text: 'Export FPD Text',
    pdf: 'Export PDF Document',
    svg: 'Export SVG Image',
    png: 'Export PNG Image',
};

const FORMAT_EXTENSIONS: Record<ExportFormat, string> = {
    xml: '.xml',
    aml: '.aml',
    text: '.fpd',
    pdf: '.pdf',
    svg: '.svg',
    png: '.png',
};

const PDF_PAGE: PdfOptions = { pageSize: 'A4', orientation: 'portrait' };

function sanitizeFilename(title: string): string {
    return title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'diagram';
}

function xmlBlob(xml: string): Blob {
    return new Blob([xml], { type: 'application/xml' });
}

export function ExportMenu({ getSvgElement, processTitle, levelId }: ExportMenuProps) {
    const { source, loading } = useEditorContext();
    const [open, setOpen] = useState(false);
    const [exporting, setExporting] = useState(false);

    const handleExport = useCallback(
        async (format: ExportFormat) => {
            setOpen(false);
            setExporting(true);
            try {
                const baseFilename = sanitizeFilename(processTitle || 'diagram');
                const levelSuffix = levelId ? '_' + sanitizeFilename(levelId) : '';
                const documentName = baseFilename + FORMAT_EXTENSIONS[format];
                const diagramName = baseFilename + levelSuffix + FORMAT_EXTENSIONS[format];
                // An exporter leaves out what its format cannot hold. It says
                // what, and the user has to see it.
                const warn = (warnings: string[]) =>
                    warnings.forEach((warning) => showToast(warning, 'warning'));

                switch (format) {
                    case 'xml': {
                        const { xml, warnings } = fpdService.buildXml(source);
                        warn(warnings);
                        downloadBlob(xmlBlob(xml), documentName);
                        break;
                    }
                    case 'aml': {
                        const { xml, warnings } = fpdService.buildAml(source, documentName);
                        warn(warnings);
                        downloadBlob(xmlBlob(xml), documentName);
                        break;
                    }
                    case 'text': {
                        const text = fpdService.exportText(source);
                        downloadBlob(new Blob([text], { type: 'text/plain' }), documentName);
                        break;
                    }
                    case 'pdf': {
                        // One page per level from the top level, or the one
                        // sub-process that is shown.
                        const title = processTitle || 'Untitled Process';
                        const pdf = await fpdService.exportPdf(
                            source,
                            { ...PDF_PAGE, title: levelId ? `${title} – ${levelId}` : title },
                            levelId,
                        );
                        downloadBlob(new Blob([pdf], { type: 'application/pdf' }), diagramName);
                        break;
                    }
                    case 'svg':
                    case 'png': {
                        const svgElement = getSvgElement?.();
                        if (!svgElement) {
                            showToast(
                                'No diagram to export. Write FPD text to create a diagram first.',
                            );
                            return;
                        }
                        if (format === 'svg') {
                            exportSvgImage(svgElement, diagramName);
                        } else {
                            await exportPngImage(svgElement, diagramName);
                        }
                        break;
                    }
                }
            } catch (err) {
                showToast(err instanceof Error ? err.message : 'Export failed');
            } finally {
                setExporting(false);
            }
        },
        [source, getSvgElement, processTitle, levelId],
    );

    const isDisabled = loading || !source.trim() || exporting;

    return (
        <div className="export-menu">
            <button
                className="toolbar__button"
                onClick={() => setOpen((prev) => !prev)}
                disabled={isDisabled}
                aria-label="Export diagram"
                aria-haspopup="true"
                aria-expanded={open}
            >
                {exporting ? 'Exporting…' : 'Export ▾'}
            </button>
            {open && (
                <>
                    <div className="export-menu__backdrop" onClick={() => setOpen(false)} />
                    <ul className="export-menu__dropdown" role="menu">
                        {(Object.keys(FORMAT_LABELS) as ExportFormat[]).map((format) => (
                            <li key={format} role="menuitem">
                                <button
                                    className="export-menu__item"
                                    onClick={() => handleExport(format)}
                                >
                                    {FORMAT_LABELS[format]}
                                </button>
                            </li>
                        ))}
                    </ul>
                </>
            )}
        </div>
    );
}
