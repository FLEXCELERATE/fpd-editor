/** Monaco editor for FPD text: highlighting, completion, problem markers, undo. */

import { useEffect, useRef, forwardRef, useImperativeHandle, useState } from 'react';
import './monacoLoader';
import Editor, { BeforeMount, OnMount } from '@monaco-editor/react';
import type { editor as monacoEditor, IDisposable } from 'monaco-editor';
import type { Diagnostic } from '@fpd-editor/core';
import { FPD_LANGUAGE_ID, fpdLanguageDefinition, fpdLanguageConfiguration } from './fpdLanguage';
import { createFpdCompletionProvider } from './fpdCompletion';
import { initialUndoState, nextUndoState } from './undoState';
import { ui } from '../../theme/designTokens';

const MARKER_OWNER = 'fpd';

interface FpdEditorProps {
    value: string;
    onChange?: (value: string) => void;
    /** The findings to underline in the text. Those without a line are not marked. */
    diagnostics?: readonly Diagnostic[];
    /** Called when cursor position changes, with the current line number. */
    onCursorPositionChange?: (lineNumber: number) => void;
    /** Called when undo or redo becomes possible or impossible. */
    onUndoStateChange?: (state: { canUndo: boolean; canRedo: boolean }) => void;
}

export interface FpdEditorRef {
    scrollToLine: (lineNumber: number) => void;
    undo: () => void;
    redo: () => void;
    /**
     * Close the current undo step. Called before the text is replaced from
     * outside, so that undo takes back the replacement alone and not the typing
     * before it as well.
     */
    pushUndoStop: () => void;
}

const FpdEditor = forwardRef<FpdEditorRef, FpdEditorProps>(
    ({ value, onChange, diagnostics, onCursorPositionChange, onUndoStateChange }, ref) => {
        const editorRef = useRef<monacoEditor.IStandaloneCodeEditor | null>(null);
        const monacoRef = useRef<typeof import('monaco-editor') | null>(null);
        const listenersRef = useRef<IDisposable[]>([]);
        const [mounted, setMounted] = useState(false);

        // Monaco's listeners are registered once, at mount. They read the
        // callbacks from refs so that they always call the current ones.
        const onCursorPositionChangeRef = useRef(onCursorPositionChange);
        onCursorPositionChangeRef.current = onCursorPositionChange;
        const onUndoStateChangeRef = useRef(onUndoStateChange);
        onUndoStateChangeRef.current = onUndoStateChange;

        useImperativeHandle(ref, () => ({
            scrollToLine: (lineNumber: number) => {
                const editor = editorRef.current;
                const model = editor?.getModel();
                if (!editor || !model) return;

                const line = Math.min(Math.max(lineNumber, 1), model.getLineCount());
                editor.revealLineInCenter(line);
                editor.setSelection({
                    startLineNumber: line,
                    startColumn: 1,
                    endLineNumber: line,
                    endColumn: model.getLineMaxColumn(line),
                });
                editor.focus();
            },
            undo: () => editorRef.current?.trigger('toolbar', 'undo', null),
            redo: () => editorRef.current?.trigger('toolbar', 'redo', null),
            pushUndoStop: () => {
                editorRef.current?.pushUndoStop();
            },
        }));

        const handleBeforeMount: BeforeMount = (monaco) => {
            monaco.languages.register({ id: FPD_LANGUAGE_ID });
            monaco.languages.setMonarchTokensProvider(FPD_LANGUAGE_ID, fpdLanguageDefinition);
            monaco.languages.setLanguageConfiguration(FPD_LANGUAGE_ID, fpdLanguageConfiguration);
            monaco.languages.registerCompletionItemProvider(
                FPD_LANGUAGE_ID,
                createFpdCompletionProvider(monaco),
            );
        };

        const handleMount: OnMount = (editor, monaco) => {
            editorRef.current = editor;
            monacoRef.current = monaco;
            setMounted(true);
            editor.focus();

            listenersRef.current.push(
                editor.onDidChangeCursorPosition((e) => {
                    onCursorPositionChangeRef.current?.(e.position.lineNumber);
                }),
            );

            const model = editor.getModel();
            if (model) {
                let undoState = initialUndoState(model.getAlternativeVersionId());
                listenersRef.current.push(
                    model.onDidChangeContent((e) => {
                        const next = nextUndoState(undoState, {
                            version: model.getAlternativeVersionId(),
                            isUndoing: e.isUndoing,
                            isRedoing: e.isRedoing,
                        });
                        const changed =
                            next.canUndo !== undoState.canUndo ||
                            next.canRedo !== undoState.canRedo;
                        undoState = next;
                        if (changed) {
                            onUndoStateChangeRef.current?.({
                                canUndo: next.canUndo,
                                canRedo: next.canRedo,
                            });
                        }
                    }),
                );
            }
        };

        useEffect(() => {
            return () => {
                listenersRef.current.forEach((listener) => listener.dispose());
                listenersRef.current = [];
            };
        }, []);

        // Underline the findings. The parser reports them a moment after the
        // text changed, so a position can lie beyond the text as it is now.
        useEffect(() => {
            const monaco = monacoRef.current;
            const model = editorRef.current?.getModel();
            if (!mounted || !monaco || !model) return;

            const markers: monacoEditor.IMarkerData[] = [];
            for (const diagnostic of diagnostics ?? []) {
                if (diagnostic.line === undefined || diagnostic.line > model.getLineCount()) {
                    continue;
                }
                const line = Math.max(diagnostic.line, 1);
                const endColumn = model.getLineMaxColumn(line);
                // The column is where the statement in question starts.
                const startColumn = Math.min(
                    diagnostic.column ?? model.getLineFirstNonWhitespaceColumn(line),
                    endColumn,
                );
                markers.push({
                    severity:
                        diagnostic.severity === 'error'
                            ? monaco.MarkerSeverity.Error
                            : monaco.MarkerSeverity.Warning,
                    message: diagnostic.message,
                    startLineNumber: line,
                    startColumn: Math.max(startColumn, 1),
                    endLineNumber: line,
                    endColumn,
                });
            }
            monaco.editor.setModelMarkers(model, MARKER_OWNER, markers);
        }, [diagnostics, mounted]);

        return (
            <Editor
                value={value}
                language={FPD_LANGUAGE_ID}
                theme="vs-dark"
                beforeMount={handleBeforeMount}
                onMount={handleMount}
                onChange={(v) => onChange?.(v ?? '')}
                options={{
                    minimap: { enabled: false },
                    fontSize: ui.editorFontSize,
                    lineNumbers: 'on',
                    scrollBeyondLastLine: false,
                    wordWrap: 'on',
                    automaticLayout: true,
                    tabSize: 2,
                }}
            />
        );
    },
);

FpdEditor.displayName = 'FpdEditor';

export default FpdEditor;
