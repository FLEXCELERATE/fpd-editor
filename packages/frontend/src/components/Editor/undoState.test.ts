import { initialUndoState, nextUndoState } from './undoState';

const edit = (version: number) => ({ version, isUndoing: false, isRedoing: false });
const undo = (version: number) => ({ version, isUndoing: true, isRedoing: false });
const redo = (version: number) => ({ version, isUndoing: false, isRedoing: true });

describe('undo state', () => {
    it('has nothing to undo or redo at the start', () => {
        expect(initialUndoState(1)).toMatchObject({ canUndo: false, canRedo: false });
    });

    it('can undo after an edit, until the first text is back', () => {
        let state = nextUndoState(initialUndoState(1), edit(2));
        state = nextUndoState(state, edit(3));
        expect(state).toMatchObject({ canUndo: true, canRedo: false });

        state = nextUndoState(state, undo(2));
        expect(state).toMatchObject({ canUndo: true, canRedo: true });
        state = nextUndoState(state, undo(1));
        expect(state).toMatchObject({ canUndo: false, canRedo: true });
    });

    it('can redo until the latest text is back', () => {
        let state = nextUndoState(initialUndoState(1), edit(2));
        state = nextUndoState(state, edit(3));
        state = nextUndoState(state, undo(2));
        state = nextUndoState(state, undo(1));

        state = nextUndoState(state, redo(2));
        expect(state).toMatchObject({ canUndo: true, canRedo: true });
        state = nextUndoState(state, redo(3));
        expect(state).toMatchObject({ canUndo: true, canRedo: false });
    });

    it('has nothing to redo after an edit that follows an undo', () => {
        let state = nextUndoState(initialUndoState(1), edit(2));
        state = nextUndoState(state, undo(1));
        state = nextUndoState(state, edit(3));
        expect(state).toMatchObject({ canUndo: true, canRedo: false });
        state = nextUndoState(state, undo(1));
        state = nextUndoState(state, redo(3));
        expect(state).toMatchObject({ canUndo: true, canRedo: false });
    });
});
