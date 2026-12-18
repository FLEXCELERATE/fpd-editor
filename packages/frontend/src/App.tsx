import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './App.css';
import FpdEditor, { FpdEditorRef } from './components/Editor/FpdEditor';
import { DiagramRenderer, DiagramRendererRef } from './components/Diagram/DiagramRenderer';
import { ViewportControls } from './components/Diagram/ViewportControls';
import { Toolbar } from './components/Toolbar/Toolbar';
import { ErrorBoundary } from './components/ErrorBoundary/ErrorBoundary';
import { ToastContainer } from './components/Toast/Toast';
import { EditorProvider } from './context/EditorContext';
import { useFpdParser } from './hooks/useFpdParser';
import { useDiagramSync } from './hooks/useDiagramSync';
import { useViewport } from './hooks/useViewport';
import { useSplitPane } from './hooks/useSplitPane';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { loadInitialSource, saveSource } from './services/documentStorage';
import { formatDiagnostic } from '@fpd-editor/core';
import type { Diagnostic } from '@fpd-editor/core';
import type { DiagramBounds } from './types/diagram';

const DEFAULT_SOURCE = `@startfpd
title "FLEXCELERATE DosingModule_v01"

system "DosingModule_v01" {
  // === Input Products ===
  product P1 "Medium A"
  product P2 "Medium B"
  product P3 "(Inert) Gas"
  product P4 "Cleansing Medium"

  // === Intermediate Products ===
  product P7 "Stored Medium"
  product P8 "Transported Medium"
  product P9 "Circulation"
  product P10 "Circulated Medium"

  // === Output Products ===
  product P5 "Exhaust Gas"
  product P6 "(Inert) Gas"
  product P11 "Waste"
  product P12 "Product"

  // === Energy ===
  energy E1 "Electrical Energy"

  // === Information Inputs ===
  information I1 "Pressure"
  information I2 "Level"
  information I5 "Flow"
  information I6 "Circulation Time"
  information I9 "Pressure"
  information I10 "Flow"
  information I11 "Amount"

  // === Information Outputs ===
  information I3 "Level"
  information I4 "Pressure"
  information I7 "Flow"
  information I8 "Flow-Ratio"
  information I12 "Flow"
  information I13 "Pressure"
  information I14 "Energy Consumption"

  // === Process Operators ===
  process_operator O1 "Storing"
  process_operator O2 "Transporting"
  process_operator O3 "Circulation"
  process_operator O4 "Dosing"

  // === O1 Storing ===
  P1 --> O1
  P2 --> O1
  P3 --> O1
  P4 --> O1
  I1 ==> O1
  I2 ==> O1
  O1 --> P5
  O1 --> P6
  O1 --> P7

  // === O2 Transporting ===
  P7 --> O2
  E1 --> O2
  P9 --> O1
  O2 --> P8
  O2 ==> I3
  O2 ==> I4

  // === O3 Circulation ===
  P8 --> O3
  I5 -.-> O3
  I6 -.-> O3
  O3 --> P9
  O3 -.-> P10
  O3 -.-> P11
  O3 ==> I7
  O3 ==> I8

  // === O4 Dosing ===
  P10 --> O4
  I9 ==> O4
  I10 -.-> O4
  I11 -.-> O4
  O4 --> P12
  O4 ==> I12
  O4 ==> I13
  O4 ==> I14
}

@endfpd
`;

/** The findings of one severity, one per line; nothing when there are none. */
function DiagnosticsPanel({
    title,
    diagnostics,
    warning,
}: {
    title: string;
    diagnostics: Diagnostic[];
    warning?: boolean;
}) {
    if (diagnostics.length === 0) return null;
    return (
        <div className={warning ? 'error-panel error-panel--warning' : 'error-panel'}>
            <div className="error-panel__header">
                <span className="error-panel__icon">⚠</span>
                {title}
            </div>
            <ul className="error-panel__body">
                {diagnostics.map((diagnostic, index) => (
                    <li key={index}>{formatDiagnostic(diagnostic)}</li>
                ))}
            </ul>
        </div>
    );
}

export default function App() {
    const splitPaneRef = useRef<HTMLElement>(null);
    const editorRef = useRef<FpdEditorRef>(null);
    const diagramRef = useRef<DiagramRendererRef>(null);
    const diagramContainerRef = useRef<HTMLDivElement>(null);
    const contentBoundsRef = useRef<DiagramBounds | null>(null);

    // The document saved in this browser, or the example.
    const [source, setSource] = useState(() => loadInitialSource(DEFAULT_SOURCE));

    // Save a moment after the last change, so a reload does not lose work.
    useEffect(() => {
        const timer = setTimeout(() => saveSource(source), 500);
        return () => clearTimeout(timer);
    }, [source]);

    // The process operator whose sub-process the diagram shows; null on the top
    // level. The text is one document for all levels, only the drawing changes.
    const [levelId, setLevelId] = useState<string | null>(null);
    const { model, svgContent, levelPath, diagnostics, loading } = useFpdParser(source, {
        levelId,
    });
    const { lineToElement, selectedElementId, setSelectedElementId } = useDiagramSync(model);
    const {
        viewport,
        setViewport,
        zoomIn,
        zoomOut,
        zoomToFit,
        resetViewport,
        handleWheel,
        handleMouseDown: handleDiagramMouseDown,
        handleTouchStart,
        setBounds,
    } = useViewport();

    const handleContentBounds = useCallback(
        (bounds: DiagramBounds) => {
            contentBoundsRef.current = bounds;
            setBounds(bounds);
        },
        [setBounds],
    );

    const handleZoomToFit = useCallback(() => {
        const container = diagramContainerRef.current;
        const bounds = contentBoundsRef.current;
        if (!container || !bounds) return;
        const rect = container.getBoundingClientRect();
        zoomToFit(bounds, rect.width, rect.height);
    }, [zoomToFit]);

    const handleElementClick = useCallback((lineNumber: number) => {
        editorRef.current?.scrollToLine(lineNumber);
    }, []);

    // Every level is a drawing of its own, so the view starts afresh on each.
    const shownLevelId = levelPath.length > 0 ? levelPath[levelPath.length - 1].operatorId : null;
    useEffect(() => {
        resetViewport();
    }, [shownLevelId, resetViewport]);

    // Leave the sub-process with Escape while the diagram has the focus.
    const handleDiagramKeyDown = useCallback(
        (e: React.KeyboardEvent<HTMLDivElement>) => {
            if (e.key === 'Escape' && levelPath.length > 0) {
                e.preventDefault();
                setLevelId(
                    levelPath.length > 1 ? levelPath[levelPath.length - 2].operatorId : null,
                );
            }
        },
        [levelPath],
    );

    const getSvgElement = useCallback(() => {
        return diagramRef.current?.getSvgElement() ?? null;
    }, []);

    // The text editor keeps the undo history: typing, imports and everything
    // else that changes the text goes through it.
    const [undoState, setUndoState] = useState({ canUndo: false, canRedo: false });
    const handleUndo = useCallback(() => editorRef.current?.undo(), []);
    const handleRedo = useCallback(() => editorRef.current?.redo(), []);

    useKeyboardShortcuts({
        onUndo: handleUndo,
        onRedo: handleRedo,
        onZoomIn: zoomIn,
        onZoomOut: zoomOut,
        onResetViewport: resetViewport,
    });

    // What the last imported file held that the text could not take. Parsing the
    // text cannot find these again, so they are kept beside it and shown for as
    // long as the editor holds the text as it was imported.
    const [importNotes, setImportNotes] = useState<{
        source: string;
        warnings: Diagnostic[];
    } | null>(null);

    const handleImport = useCallback((imported: string, importWarnings: string[]) => {
        setImportNotes(
            importWarnings.length > 0
                ? {
                      source: imported,
                      warnings: importWarnings.map((message) => ({
                          severity: 'warning',
                          message,
                          fromImport: true,
                      })),
                  }
                : null,
        );
        setLevelId(null);
        // The import is one undo step of its own.
        editorRef.current?.pushUndoStop();
        setSource(imported);
    }, []);

    const errors = useMemo(() => diagnostics.filter((d) => d.severity === 'error'), [diagnostics]);
    const warnings = useMemo(() => {
        const fromImport = importNotes && importNotes.source === source ? importNotes.warnings : [];
        return [...fromImport, ...diagnostics.filter((d) => d.severity === 'warning')];
    }, [importNotes, source, diagnostics]);

    const handleCursorPositionChange = useCallback(
        (lineNumber: number) => {
            setSelectedElementId(lineToElement.get(lineNumber) ?? null);
        },
        [lineToElement, setSelectedElementId],
    );

    const {
        editorStyle,
        handleMouseDown,
        handleKeyDown: handleDividerKeyDown,
    } = useSplitPane(splitPaneRef);

    const editorContextValue = useMemo(
        () => ({ source, loading, hasErrors: errors.length > 0 }),
        [source, loading, errors],
    );

    return (
        <EditorProvider value={editorContextValue}>
            <div className="app">
                <header>
                    <ErrorBoundary componentName="Toolbar">
                        <Toolbar
                            onImport={handleImport}
                            onUndo={handleUndo}
                            onRedo={handleRedo}
                            canUndo={undoState.canUndo}
                            canRedo={undoState.canRedo}
                            getSvgElement={getSvgElement}
                            processTitle={model?.title}
                            levelId={shownLevelId ?? undefined}
                        />
                    </ErrorBoundary>
                </header>
                <main className="split-pane" ref={splitPaneRef}>
                    <div className="split-pane__editor" style={editorStyle}>
                        <ErrorBoundary componentName="Editor">
                            <FpdEditor
                                ref={editorRef}
                                value={source}
                                onChange={setSource}
                                diagnostics={diagnostics}
                                onCursorPositionChange={handleCursorPositionChange}
                                onUndoStateChange={setUndoState}
                            />
                        </ErrorBoundary>
                    </div>
                    <div
                        className="split-pane__divider"
                        onMouseDown={handleMouseDown}
                        onKeyDown={handleDividerKeyDown}
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Resize editor and preview panels"
                        tabIndex={0}
                    />
                    <div className="split-pane__preview">
                        {levelPath.length > 0 && (
                            <nav className="level-path" aria-label="Sub-process path">
                                <button
                                    type="button"
                                    className="level-path__step"
                                    onClick={() => setLevelId(null)}
                                    title="Back to the top level"
                                >
                                    {model?.title || 'Process'}
                                </button>
                                {levelPath.map((step, index) => {
                                    const current = index === levelPath.length - 1;
                                    const name =
                                        step.label && step.label !== step.operatorId
                                            ? `${step.operatorId} ${step.label}`
                                            : step.operatorId;
                                    return (
                                        <span key={step.operatorId} className="level-path__item">
                                            <span className="level-path__separator" aria-hidden>
                                                ›
                                            </span>
                                            {current ? (
                                                <span
                                                    className="level-path__step level-path__step--current"
                                                    aria-current="location"
                                                >
                                                    {name}
                                                </span>
                                            ) : (
                                                <button
                                                    type="button"
                                                    className="level-path__step"
                                                    onClick={() => setLevelId(step.operatorId)}
                                                >
                                                    {name}
                                                </button>
                                            )}
                                        </span>
                                    );
                                })}
                            </nav>
                        )}
                        <div
                            className="split-pane__diagram"
                            ref={diagramContainerRef}
                            onKeyDown={handleDiagramKeyDown}
                        >
                            <ErrorBoundary componentName="Diagram">
                                <DiagramRenderer
                                    ref={diagramRef}
                                    svgContent={svgContent}
                                    viewport={viewport}
                                    selectedElementId={selectedElementId}
                                    onElementClick={handleElementClick}
                                    onOpenLevel={setLevelId}
                                    onContentBounds={handleContentBounds}
                                    onWheel={handleWheel}
                                    onMouseDown={handleDiagramMouseDown}
                                    onTouchStart={handleTouchStart}
                                    onZoomIn={zoomIn}
                                    onZoomOut={zoomOut}
                                    onSetViewport={setViewport}
                                />
                            </ErrorBoundary>
                            <ViewportControls
                                zoom={viewport.zoom}
                                onZoomIn={zoomIn}
                                onZoomOut={zoomOut}
                                onZoomToFit={handleZoomToFit}
                            />
                        </div>
                        {!loading && <DiagnosticsPanel title="Errors" diagnostics={errors} />}
                        {!loading && (
                            <DiagnosticsPanel title="Warnings" diagnostics={warnings} warning />
                        )}
                    </div>
                </main>
                <ToastContainer />
            </div>
        </EditorProvider>
    );
}
