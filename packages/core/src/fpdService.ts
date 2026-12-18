/** Facade that orchestrates all FPD operations: parse, render, export, import. */

import type { Diagnostic } from './models/diagnostic';
import { ProcessModel } from './models/processModel';
import { FpdParser } from './parser/parser';
import { validateModel } from './parser/validator';
import {
    computeAllLayouts,
    computeLayout,
    computeLevelLayout,
    DiagramLayout,
} from './services/layout';
import { levelPath, type LevelStep } from './models/levels';
import { renderSvg } from './services/svgRenderer';
import { exportText } from './export/textExporter';
import { buildXml, type XmlExportResult } from './export/xmlExporter';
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

        model.diagnostics.push(...validateModel(model));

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

    /**
     * Render FPD source text to an SVG string: the top level, or the
     * sub-process of `operatorId`.
     *
     * @throws When the operator has no sub-process.
     */
    renderSvg(source: string, operatorId?: string | null): string {
        const { model, diagram } = this.parse(source);
        if (operatorId === undefined || operatorId === null) {
            return renderSvg(diagram);
        }
        return renderSvg(this.levelOrThrow(model, operatorId));
    }

    /** Export FPD source text to SVG format; see `renderSvg`. */
    exportSvg(source: string, operatorId?: string | null): string {
        return this.renderSvg(source, operatorId);
    }

    /**
     * Export FPD source text to PDF format: one page per level, the top level
     * first. With `operatorId`, only the sub-process of that operator.
     *
     * @throws When the operator has no sub-process.
     */
    async exportPdf(
        source: string,
        options?: PdfOptions,
        operatorId?: string | null,
    ): Promise<Uint8Array> {
        const { model } = this.parse(source);
        const pages =
            operatorId === undefined || operatorId === null
                ? computeAllLayouts(model).map((level) => level.diagram)
                : [this.levelOrThrow(model, operatorId)];
        return exportPdf(pages, { title: model.title, ...options });
    }

    private levelOrThrow(model: ProcessModel, operatorId: string): DiagramLayout {
        const diagram = computeLevelLayout(model, operatorId);
        if (!diagram) {
            throw new Error(`'${operatorId}' is not a process operator with a sub-process`);
        }
        return diagram;
    }

    /** Export FPD source text to VDI 3682 XML. */
    exportXml(source: string): string {
        return this.buildXml(source).xml;
    }

    /**
     * As `exportXml`, together with warnings about what the file does not hold
     * (sub-processes). Callers with a user in front of them should show those.
     */
    buildXml(source: string): XmlExportResult {
        const { model } = this.parse(source);
        return buildXml(model);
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
     * The text is what the editor keeps, so model and drawing are read from it:
     * what is shown after the import is what the text says.
     *
     * `importWarnings` are the warnings about the imported file itself: what could
     * not be taken over. They are also among the diagnostics of the model
     * (marked `fromImport`), but unlike the rest of those they cannot be found
     * again by parsing `source`.
     */
    importFile(
        content: string,
        filename: string,
    ): { model: ProcessModel; diagram: DiagramLayout; source: string; importWarnings: string[] } {
        const format = detectFormat(filename, content);

        let source = content;
        let importWarnings: string[] = [];
        if (format === 'aml') {
            ({ source, warnings: importWarnings } = importAml(content));
        } else if (format === 'xml') {
            ({ source, warnings: importWarnings } = importXml(content));
        }

        const model = new FpdParser(source).parse();
        model.diagnostics.push(
            ...importWarnings.map((message): Diagnostic => ({
                severity: 'warning',
                message,
                fromImport: true,
            })),
            ...validateModel(model),
        );

        const diagram = computeLayout(model);
        return { model, diagram, source, importWarnings };
    }
}
