/** Main toolbar with title, undo and redo, import, export and the parse status. */

import { ExportMenu } from './ExportMenu';
import { ImportButton } from './ImportButton';
import { useEditorContext } from '../../context/EditorContext';

interface ToolbarProps {
    /** `importWarnings`: what the file held that could not be taken over. */
    onImport: (source: string, importWarnings: string[]) => void;
    onUndo: () => void;
    onRedo: () => void;
    canUndo: boolean;
    canRedo: boolean;
    getSvgElement?: () => SVGSVGElement | null;
    processTitle?: string;
    /** The process operator whose sub-process the diagram shows, if not the top level. */
    levelId?: string;
}

export function Toolbar({
    onImport,
    onUndo,
    onRedo,
    canUndo,
    canRedo,
    getSvgElement,
    processTitle,
    levelId,
}: ToolbarProps) {
    const { loading, hasErrors } = useEditorContext();

    return (
        <nav className="toolbar" aria-label="FPD Editor toolbar">
            <span className="toolbar__title">FPD Editor</span>
            <div className="toolbar__actions">
                <button
                    className="toolbar__button"
                    onClick={onUndo}
                    disabled={!canUndo}
                    title="Undo (Ctrl+Z / Cmd+Z)"
                    aria-label="Undo"
                >
                    ↶ Undo
                </button>
                <button
                    className="toolbar__button"
                    onClick={onRedo}
                    disabled={!canRedo}
                    title="Redo (Ctrl+Shift+Z / Cmd+Shift+Z)"
                    aria-label="Redo"
                >
                    ↷ Redo
                </button>
                <ImportButton onImport={onImport} />
                <ExportMenu
                    getSvgElement={getSvgElement}
                    processTitle={processTitle}
                    levelId={levelId}
                />
            </div>
            <div className="toolbar__spacer" />
            {loading && (
                <span className="toolbar__status">
                    <span className="toolbar__spinner" />
                    Parsing…
                </span>
            )}
            {hasErrors && !loading && (
                <span className="toolbar__status toolbar__status--error">⚠ Parse error</span>
            )}
        </nav>
    );
}
