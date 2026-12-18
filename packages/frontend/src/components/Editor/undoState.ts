/**
 * Whether the editor has something to undo or redo, for the toolbar buttons.
 * Monaco keeps the undo stack but does not say in its public API whether the
 * stack is empty. It does give every state of the text a version id that comes
 * back when the state is reached again by undo or redo, and that is enough.
 */

export interface UndoState {
    canUndo: boolean;
    canRedo: boolean;
    /** Version of the text the editor started with: nothing is left to undo there. */
    initialVersion: number;
    /** Version after the latest edit: nothing is left to redo there. */
    latestVersion: number;
}

export interface TextChange {
    /** `getAlternativeVersionId()` of the text model after the change. */
    version: number;
    isUndoing: boolean;
    isRedoing: boolean;
}

export function initialUndoState(version: number): UndoState {
    return { canUndo: false, canRedo: false, initialVersion: version, latestVersion: version };
}

export function nextUndoState(state: UndoState, change: TextChange): UndoState {
    if (change.isUndoing) {
        return { ...state, canUndo: change.version !== state.initialVersion, canRedo: true };
    }
    if (change.isRedoing) {
        return { ...state, canUndo: true, canRedo: change.version !== state.latestVersion };
    }
    // An edit drops what could have been redone.
    return { ...state, canUndo: true, canRedo: false, latestVersion: change.version };
}
