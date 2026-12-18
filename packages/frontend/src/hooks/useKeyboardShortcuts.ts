/** Hook that sets up the keyboard shortcuts that work outside the text editor. */

import { useEffect } from 'react';

interface UseKeyboardShortcutsOptions {
    onUndo: () => void;
    onRedo: () => void;
    onZoomIn: () => void;
    onZoomOut: () => void;
    onResetViewport: () => void;
}

export function useKeyboardShortcuts({
    onUndo,
    onRedo,
    onZoomIn,
    onZoomOut,
    onResetViewport,
}: UseKeyboardShortcutsOptions): void {
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const key = e.key.toLowerCase();
            // Ctrl on Windows and Linux, Cmd on macOS.
            const modifierKey = e.ctrlKey || e.metaKey;

            // The text editor handles undo and redo itself while it has the focus.
            const activeEl = document.activeElement;
            const isEditorFocused = activeEl?.closest('.monaco-editor') != null;

            // Ctrl/Cmd with +, - and 0 zoom the page in every browser. Taking
            // them over everywhere would be an accessibility problem, so they
            // zoom the diagram only while the focus is in the diagram pane.
            const isDiagramFocused = activeEl?.closest('.split-pane__preview') != null;

            if (modifierKey && !isEditorFocused && key === 'z' && !e.shiftKey) {
                e.preventDefault();
                onUndo();
            } else if (modifierKey && !isEditorFocused && key === 'z' && e.shiftKey) {
                e.preventDefault();
                onRedo();
            } else if (modifierKey && isDiagramFocused && (key === '=' || key === '+')) {
                e.preventDefault();
                onZoomIn();
            } else if (modifierKey && isDiagramFocused && key === '-') {
                e.preventDefault();
                onZoomOut();
            } else if (modifierKey && isDiagramFocused && key === '0') {
                e.preventDefault();
                onResetViewport();
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onUndo, onRedo, onZoomIn, onZoomOut, onResetViewport]);
}
