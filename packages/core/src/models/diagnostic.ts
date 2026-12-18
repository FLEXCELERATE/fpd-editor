/** What the editor has to say about a document: one type for every source. */

export type DiagnosticSeverity = 'error' | 'warning';

export interface Diagnostic {
    severity: DiagnosticSeverity;
    /** The finding in words, without its position. */
    message: string;
    /** Line in the FPD text, counted from 1. Absent when the finding has no place in it. */
    line?: number;
    /** Column in that line, counted from 1. */
    column?: number;
    /**
     * Set on findings about an imported file (what could not be taken over).
     * Parsing the generated text again does not bring these back.
     */
    fromImport?: boolean;
}

/** The finding as one line of text: `Line 3: …`, or the message alone. */
export function formatDiagnostic(d: Diagnostic): string {
    return d.line !== undefined ? `Line ${d.line}: ${d.message}` : d.message;
}

interface WithDiagnostics {
    diagnostics: Diagnostic[];
}

function textsOf(model: WithDiagnostics, severity: DiagnosticSeverity): string[] {
    return model.diagnostics.filter((d) => d.severity === severity).map(formatDiagnostic);
}

/** The errors of a model as text. A model with errors is not exported. */
export function errorsOf(model: WithDiagnostics): string[] {
    return textsOf(model, 'error');
}

/** The warnings of a model as text. */
export function warningsOf(model: WithDiagnostics): string[] {
    return textsOf(model, 'warning');
}

export function hasErrors(model: WithDiagnostics): boolean {
    return model.diagnostics.some((d) => d.severity === 'error');
}
