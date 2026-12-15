import * as vscode from 'vscode';
import { FpdService, ParseResult, renderSvg } from '@fpd-editor/core';
import type { DiagramLayout, LevelStep, ProcessModel } from '@fpd-editor/core';

/**
 * Snapshot of the current diagram state.
 * Listeners receive this whenever state changes.
 */
export interface StateSnapshot {
    /** The drawing of the level that is shown. */
    svg: string;
    errors: string[];
    warnings: string[];
    version: number;
    /** Title of the process, for the first step of the path. */
    title: string;
    /**
     * The operators opened to reach the sub-process that is shown, outermost
     * first. Empty on the top level.
     */
    levelPath: LevelStep[];
}

/**
 * StateManager — Single Source of Truth for diagram state.
 *
 * Parses FPD text via the TypeScript core engine (no backend server needed)
 * and notifies all listeners (webview, diagnostics) on change.
 */
export class StateManager {
    private svg = '';
    private model: ProcessModel | null = null;
    /** The drawing of the top level, as parsing returned it. */
    private diagram: DiagramLayout | null = null;
    /** The operator whose sub-process is shown; null for the top level. */
    private levelId: string | null = null;
    private levelPath: LevelStep[] = [];
    private errors: string[] = [];
    private warnings: string[] = [];
    private version = 0;
    private listeners = new Set<(snapshot: StateSnapshot) => void>();
    private outputChannel: vscode.OutputChannel;
    private fpdService: FpdService;

    constructor(outputChannel: vscode.OutputChannel) {
        this.outputChannel = outputChannel;
        this.fpdService = new FpdService();
    }

    /** Subscribe to state changes. Returns unsubscribe function. */
    onStateChanged(listener: (s: StateSnapshot) => void): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    private notify(): void {
        const snapshot = this.getSnapshot();
        for (const listener of this.listeners) {
            listener(snapshot);
        }
    }

    /** Get current state snapshot. */
    getSnapshot(): StateSnapshot {
        return {
            svg: this.svg,
            errors: [...this.errors],
            warnings: [...this.warnings],
            version: this.version,
            title: this.model?.title ?? '',
            levelPath: [...this.levelPath],
        };
    }

    /**
     * Show the sub-process of a process operator, or the top level with null.
     * An operator without a sub-process leaves the view as it is.
     */
    setLevel(operatorId: string | null): void {
        if (operatorId !== null && this.model && !this.fpdService.level(this.model, operatorId)) {
            return;
        }
        this.levelId = operatorId;
        this.renderLevel();
        this.version++;
        this.notify();
    }

    /**
     * Draw the level that is open. A level the text no longer has falls back to
     * the top level, but stays selected: it comes back when the text has it again.
     */
    private renderLevel(): void {
        if (!this.model || !this.diagram) {
            this.svg = '';
            this.levelPath = [];
            return;
        }
        const level =
            this.levelId !== null ? this.fpdService.level(this.model, this.levelId) : undefined;
        this.svg = renderSvg(level ? level.diagram : this.diagram);
        this.levelPath = level ? level.path : [];
    }

    /** Get the FpdService instance for direct access (e.g. exports). */
    getService(): FpdService {
        return this.fpdService;
    }

    /**
     * Parse FPD text and update state.
     * Uses the TypeScript core engine directly — no HTTP needed.
     */
    async loadFromText(text: string): Promise<void> {
        if (!text.trim()) {
            this.model = null;
            this.diagram = null;
            this.levelPath = [];
            this.svg = '';
            this.errors = [];
            this.warnings = [];
            this.version++;
            this.notify();
            return;
        }

        try {
            // The core parser is non-throwing: syntax/semantic problems are
            // collected on the model rather than raised. Read them explicitly so
            // they actually reach the preview (previously the diagram rendered
            // silently and errors were never surfaced).
            const { model, diagram } = this.fpdService.parse(text);
            this.model = model;
            this.diagram = diagram;
            this.renderLevel();
            this.errors = [...model.errors];
            this.warnings = [...model.warnings];
            this.version++;
            this.notify();
            if (this.errors.length > 0) {
                this.outputChannel.appendLine(`Parse errors:\n  ${this.errors.join('\n  ')}`);
            }
        } catch (error) {
            // Defensive: an unexpected renderer crash still surfaces something.
            const msg = error instanceof Error ? error.message : String(error);
            this.model = null;
            this.diagram = null;
            this.levelPath = [];
            this.svg = '';
            this.errors = [msg];
            this.warnings = [];
            this.version++;
            this.notify();
            this.outputChannel.appendLine(`Render error: ${msg}`);
        }
    }

    /**
     * Parse FPD text and return the full parse result with model and diagram data.
     */
    async parse(text: string): Promise<ParseResult> {
        return this.fpdService.parse(text);
    }
}
