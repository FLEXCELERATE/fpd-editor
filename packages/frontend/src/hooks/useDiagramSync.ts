/** Hook that links the editor's cursor to the element drawn for its line. */

import { useMemo, useState } from 'react';
import type { ProcessModel } from '@fpd-editor/core';

interface UseDiagramSyncResult {
    /** The id of the element or connection declared on each line of the text. */
    lineToElement: Map<number, string>;
    /** The element the cursor is on, which the diagram highlights. */
    selectedElementId: string | null;
    setSelectedElementId: (id: string | null) => void;
}

export function useDiagramSync(model: ProcessModel | null): UseDiagramSyncResult {
    const [selectedElementId, setSelectedElementId] = useState<string | null>(null);

    const lineToElement = useMemo(() => {
        const mapping = new Map<number, string>();
        if (!model) return mapping;

        const declared = [
            ...model.states,
            ...model.processOperators,
            ...model.technicalResources,
            ...model.flows,
            ...model.usages,
        ];
        for (const item of declared) {
            if (item.lineNumber !== undefined) {
                mapping.set(item.lineNumber, item.id);
            }
        }
        return mapping;
    }, [model]);

    return { lineToElement, selectedElementId, setSelectedElementId };
}
