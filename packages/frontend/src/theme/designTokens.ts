/**
 * Design tokens of the app around the diagram. The colours, fonts and strokes
 * of the diagram itself come from `@fpd-editor/core`.
 */

import { COLORS } from '@fpd-editor/core';

export const ui = {
    /** Text shown where the diagram would be while there is none. */
    placeholderText: '#888',
    /** The diagram is drawn for a white sheet, in the preview as in the exports. */
    diagramBackground: COLORS.white,
    /** Font size of the editor and of the placeholder text. */
    editorFontSize: 14,
} as const;
