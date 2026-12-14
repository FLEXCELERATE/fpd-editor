/** Facade that orchestrates all FPD operations: parse, render, export, import. */

import { ProcessModel } from './models/processModel';
import { FpdParser } from './parser/parser';
import { validateModel } from './parser/validator';
import { computeLayout, computeLevelLayout, DiagramLayout } from './services/layout';
import { levelPath, type LevelStep } from './models/levels';
import { renderSvg } from './services/svgRenderer';
import { exportText } from './export/textExporter';
import { exportXml } from './export/xmlExporter';
import { exportPdf, PdfOptions } from './export/pdfExporter';
import { detectFormat, importXml } from './import/xmlImporter';
import { buildAml, type AmlExportResult } from './aml/amlExporter';
import { importAml } from './aml/amlImporter';

export interface ParseResult {
    model: ProcessModel;
    diagram: DiagramLayout;
}

export class FpdService {
    /** Parse FPD source text into a model and diagram layout. */
    parse(source: string): ParseResult {
        const parser = new FpdParser(source);
        const model = parser.parse();

        const validationErrors = validateModel(model);
        if (validationErrors.length > 0) {
            model.warnings.push(...validationErrors);
        }

        const diagram = computeLayout(model);
        return { model, diagram };
    }

    /**
     * The drawing of one level of a parsed model: the sub-process of
     * `operatorId`, or the top level when it is not given. `path` names the
     * operators opened on the way down, outermost first. Undefined when the
     * operator has no sub-process (any more).
     */
    level(
        model: ProcessModel,
        operatorId?: string | null,
    ): { diagram: DiagramLayout; path: LevelStep[] } | undefined {
        if (operatorId === undefined || operatorId === null) {
            return { diagram: computeLayout(model), path: [] };
        }
        const diagram = computeLevelLayout(model, operatorId);
        return diagram ? { diagram, path: levelPath(model, operatorId) } : undefined;
    }

    /** Render FPD source text to an SVG string. */
    renderSvg(source: string): string {
        const { diagram } = this.parse(source);
        return renderSvg(diagram);
    }

    /** Export FPD source text to SVG format. */
    exportSvg(source: string): string {
        return this.renderSvg(source);
    }

    /** Export FPD source text to PDF format. */
    async exportPdf(source: string, options?: PdfOptions): Promise<Uint8Array> {
        const { model, diagram } = this.parse(source);
        return exportPdf(diagram, { title: model.title, ...options });
    }

    /** Export FPD source text to VDI 3682 XML. */
    exportXml(source: string): string {
        const { model } = this.parse(source);
        return exportXml(model);
    }

    /**
     * Export FPD source text to AutomationML (VDI_FPD domain library), layout
     * included, together with warnings about what AutomationML cannot express
     * and was left out. Callers with a user in front of them should show those.
     */
    buildAml(source: string, fileName?: string): AmlExportResult {
        const { model, diagram } = this.parse(source);
        return buildAml(model, diagram, { fileName });
    }

    /** As `buildAml`, but only the document text. */
    exportAml(source: string, fileName?: string): string {
        return this.buildAml(source, fileName).xml;
    }

    /** Export (reformat) FPD source text. */
    exportText(source: string): string {
        const { model } = this.parse(source);
        return exportText(model);
    }

    /**
     * Import a file (text, XML or AutomationML) and return model, diagram, and generated FPD source.
     *
     * `importWarnings` are the warnings about the imported file itself: what could
     * not be taken over. They are also part of `model.warnings`, but unlike the
     * rest of those they cannot be found again by parsing `source`.
     */
    importFile(
        content: string,
        filename: string,
    ): { model: ProcessModel; diagram: DiagramLayout; source: string; importWarnings: string[] } {
        const format = detectFormat(filename, content);

        let model: ProcessModel;
        let source: string;
        let importWarnings: string[] = [];

        if (format === 'aml') {
            // The text is what the editor keeps, so model and drawing are read from
            // it: what is shown after the import is what the text says.
            const result = importAml(content);
            source = result.source;
            model = new FpdParser(source).parse();
            importWarnings = [...result.model.warnings, ...result.warnings];
            model.warnings.push(...importWarnings);
        } else if (format === 'xml') {
            const result = importXml(content);
            model = result.model;
            source = result.source;
            importWarnings = [...result.xsdWarnings];
            model.warnings.push(...importWarnings);
        } else {
            const parser = new FpdParser(content);
            model = parser.parse();
            source = content;
        }

        const validationErrors = validateModel(model);
        if (validationErrors.length > 0) {
            model.warnings.push(...validationErrors);
        }

        const diagram = computeLayout(model);
        return { model, diagram, source, importWarnings };
    }
}
