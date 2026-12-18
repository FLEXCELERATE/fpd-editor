/** @fpd-editor/core — shared FPD parsing, layout, rendering, and export engine. */

// Models
export type {
    StateType,
    StatePlacement,
    FlowType,
    Identification,
    State,
    ProcessOperator,
    TechnicalResource,
    Flow,
    Usage,
    SystemLimit,
    Characteristic,
    CharacteristicValue,
    ValidityLimit,
    Bounds,
    LayoutPoint,
    ModelLayout,
} from './models/fpdModel';
export { createModelLayout } from './models/fpdModel';

export type { Diagnostic, DiagnosticSeverity } from './models/diagnostic';
export { errorsOf, formatDiagnostic, hasErrors, warningsOf } from './models/diagnostic';

export type { ProcessModel } from './models/processModel';
export { createProcessModel } from './models/processModel';

// The language
export {
    CHARACTERISTIC_WORD,
    CONNECTION_OPERATORS,
    ELEMENT_KEYWORDS,
    END_DELIMITER,
    FLOW_OPERATORS,
    KEYWORDS,
    LAYOUT_WORD,
    PLACEMENT_ANNOTATIONS,
    PROCESS_OPERATOR_KEYWORD,
    START_DELIMITER,
    STATE_KEYWORDS,
    TECHNICAL_RESOURCE_KEYWORD,
    USAGE_OPERATOR,
    isElementId,
} from './parser/syntax';

// Parser
export { FpdParser } from './parser/parser';
export {
    validateConnections,
    validateConnectivity,
    validateDecomposition,
    validateModel,
} from './parser/validator';
export {
    boundaryStates,
    interfaceOf,
    isDecomposed,
    levelOf,
    levelPath,
    subProcessIds,
    topLevel,
} from './models/levels';
export type { LevelStep } from './models/levels';

// Layout
export type {
    LayoutConfig,
    LayoutElement,
    LayoutConnection,
    SystemLimitRect,
    DiagramLayout,
} from './services/layout';
export {
    createLayoutConfig,
    computeLayout,
    computeLevelLayout,
    computeAllLayouts,
} from './services/layout';

// Design tokens
export {
    COLORS,
    FONT_FAMILY,
    STROKE_WIDTH,
    STATE_LABEL_FONT_SIZE,
    PROCESS_LABEL_FONT_SIZE,
    SYSTEM_LIMIT_LABEL_FONT_SIZE,
} from './services/designTokens';

// Rendering
export { renderSvg } from './services/svgRenderer';

// Export
export { exportXml, buildXml } from './export/xmlExporter';
export type { XmlExportResult } from './export/xmlExporter';
export { exportText } from './export/textExporter';
export { exportPdf } from './export/pdfExporter';
export type { PageSizeOption, OrientationOption, PdfOptions } from './export/pdfExporter';

export { exportAml, buildAml } from './aml/amlExporter';
export type { AmlExportOptions, AmlExportResult } from './aml/amlExporter';

// Import
export { importAml, isAmlContent } from './aml/amlImporter';
export { detectFormat, importXml } from './import/xmlImporter';

// Facade
export { FpdService } from './fpdService';
export type { ParseResult } from './fpdService';
