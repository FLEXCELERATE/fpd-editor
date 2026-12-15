/** Hook that parses FPD source text via the in-browser core engine, debounced. */

import { useEffect, useMemo, useState } from 'react';
import { FpdService, renderSvg as renderDiagramSvg } from '@fpd-editor/core';
import type { LevelStep, ProcessModel as CoreModel } from '@fpd-editor/core';
import type { ProcessModel } from '../types/fpd';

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
     * Empty on the top level, and when the requested level does not exist (any
     * more): then the top level is shown.
     */
    levelPath: LevelStep[];
    /** Newline-joined parse errors, or null. */
    error: string | null;
    /** Newline-joined validation warnings, or null. */
    warnings: string | null;
    loading: boolean;
}

const service = new FpdService();

/**
 * Parsing runs synchronously in the browser (no backend round-trip), so there
 * are no request races to guard against. The short debounce only avoids
 * re-running layout on every keystroke for large documents.
 */
export function useFpdParser(source: string, options?: UseFpdParserOptions): UseFpdParserResult {
    const debounceMs = options?.debounceMs ?? 150;
    const levelId = options?.levelId ?? null;
    const [model, setModel] = useState<CoreModel | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [warnings, setWarnings] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (!source.trim()) {
            setModel(null);
            setError(null);
            setWarnings(null);
            setLoading(false);
            return;
        }

        setLoading(true);
        const timer = setTimeout(() => {
            try {
                const { model: parsedModel } = service.parse(source);
                setModel(parsedModel);
                setError(parsedModel.errors.length > 0 ? parsedModel.errors.join('\n') : null);
                setWarnings(
                    parsedModel.warnings.length > 0 ? parsedModel.warnings.join('\n') : null,
                );
            } catch (err) {
                setError(err instanceof Error ? err.message : 'Parse failed');
            } finally {
                setLoading(false);
            }
        }, debounceMs);

        return () => clearTimeout(timer);
    }, [source, debounceMs]);

    // The drawing follows the model and the level that is open. A level that
    // the text no longer has falls back to the top level.
    const { svgContent, levelPath } = useMemo(() => {
        if (!model) {
            return { svgContent: null, levelPath: [] as LevelStep[] };
        }
        try {
            const level = service.level(model, levelId) ?? service.level(model);
            return level
                ? { svgContent: renderDiagramSvg(level.diagram), levelPath: level.path }
                : { svgContent: null, levelPath: [] as LevelStep[] };
        } catch {
            return { svgContent: null, levelPath: [] as LevelStep[] };
        }
    }, [model, levelId]);

    return {
        model: model as ProcessModel | null,
        svgContent,
        levelPath,
        error,
        warnings,
        loading,
    };
}
