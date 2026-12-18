import * as vscode from 'vscode';
import { errorsOf, FpdService, ParseResult, renderSvg, warningsOf } from '@fpd-editor/core';
import type { DiagramLayout, LevelStep, ProcessModel } from '@fpd-editor/core';

/**
 * Snapshot of the current diagram state.
 * Listeners receive this whenever state changes.
 */
export interface StateSnapshot {
    /** The drawing of the level that is shown. */
    svg: string;
    /** Errors and warnings of the text as lines to show, `Line 3: …`. */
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
 * The one place that holds what the preview shows: the parsed text, the level
 * that is open and its drawing. Listeners (the preview panel) hear of every
 * change.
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

    /** Parse FPD text and update state. */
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
            // The parser does not throw: it collects what is wrong with the text
            // on the model and still returns what it could read. Both go to the
            // preview, the drawing and the findings.
            const { model, diagram } = this.fpdService.parse(text);
            this.model = model;
            this.diagram = diagram;
            this.renderLevel();
            this.errors = errorsOf(model);
            this.warnings = warningsOf(model);
            this.version++;
            this.notify();
            if (this.errors.length > 0) {
                this.outputChannel.appendLine(`Parse errors:\n  ${this.errors.join('\n  ')}`);
            }
        } catch (error) {
            // Layout and rendering can throw. The preview then shows the message
            // instead of a stale drawing.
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

    async parse(text: string): Promise<ParseResult> {
        return this.fpdService.parse(text);
    }
}
