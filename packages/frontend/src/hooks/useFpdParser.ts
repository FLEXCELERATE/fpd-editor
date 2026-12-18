/** Hook that parses the FPD text a short while after it stops changing. */

import { useEffect, useMemo, useState } from 'react';
import { renderSvg } from '@fpd-editor/core';
import type { Diagnostic, LevelStep, ProcessModel } from '@fpd-editor/core';
import { fpdService } from '../services/fpdService';

interface UseFpdParserOptions {
    /** Debounce delay in milliseconds. Defaults to 150. */
    debounceMs?: number;
    /**
     * The process operator whose sub-process is shown; null or undefined for the
     * top level.
     */
    levelId?: string | null;
}

interface UseFpdParserResult {
    model: ProcessModel | null;
    /** The drawing of the level that is shown. */
    svgContent: string | null;
    /**
     * The operators opened to reach the level that is shown, outermost first.
     * Empty on the top level, and when the requested level does not exist: then
     * the top level is shown.
     */
    levelPath: LevelStep[];
    /** Errors and warnings of the text as it was last parsed. */
    diagnostics: Diagnostic[];
    /** True from a change of the text until it has been parsed. */
    loading: boolean;
}

const NO_DIAGNOSTICS: Diagnostic[] = [];
const NO_LEVEL = { svgContent: null, levelPath: [] as LevelStep[] };

/**
 * Parsing is synchronous. The debounce only keeps the layout from being
 * computed on every keystroke, which is felt in large documents.
 */
export function useFpdParser(source: string, options?: UseFpdParserOptions): UseFpdParserResult {
    const debounceMs = options?.debounceMs ?? 150;
    const levelId = options?.levelId ?? null;
    const [model, setModel] = useState<ProcessModel | null>(null);
    const [diagnostics, setDiagnostics] = useState<Diagnostic[]>(NO_DIAGNOSTICS);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (!source.trim()) {
            setModel(null);
            setDiagnostics(NO_DIAGNOSTICS);
            setLoading(false);
            return;
        }

        setLoading(true);
        const timer = setTimeout(() => {
            try {
                const { model: parsedModel } = fpdService.parse(source);
                setModel(parsedModel);
                setDiagnostics(parsedModel.diagnostics);
            } catch (err) {
                // The model of the last text that could be read stays on show.
                setDiagnostics([
                    {
                        severity: 'error',
                        message: err instanceof Error ? err.message : 'Parse failed',
                    },
                ]);
            } finally {
                setLoading(false);
            }
        }, debounceMs);

        return () => clearTimeout(timer);
    }, [source, debounceMs]);

    // The drawing follows the model and the level that is open. When the text
    // does not have that level, the top level is shown.
    const { svgContent, levelPath } = useMemo(() => {
        if (!model) return NO_LEVEL;
        try {
            const level = fpdService.level(model, levelId) ?? fpdService.level(model);
            return level
                ? { svgContent: renderSvg(level.diagram), levelPath: level.path }
                : NO_LEVEL;
        } catch {
            return NO_LEVEL;
        }
    }, [model, levelId]);

    return { model, svgContent, levelPath, diagnostics, loading };
}
