/**
 * Layout engine that computes x,y positions for VDI 3682 process diagrams.
 *
 * A model has one drawing per level: the top level, and one for every operator
 * that is detailed by a sub-process. A level is laid out in two stages (see the
 * modules under `layout/`):
 *
 * `layoutLevel` (levelLayout.ts) collects the systems of the level, lays each
 * out on its own, packs the systems side by side, adds the flows between
 * systems and applies the geometry the document pins.
 *
 * `layoutSystem` (systemLayout.ts) draws one system top to bottom: it ranks the
 * operators into rows, classifies the states (boundary top/bottom/left/right,
 * internal, disconnected), fixes row and band positions, places the operators,
 * the internal states, the boundary states on the system limit, the technical
 * resources and the disconnected elements, and creates the connections.
 */

import { ProcessModel } from '../models/processModel';
import { levelOf, subProcessIds, topLevel } from '../models/levels';
import { layoutLevel } from './layout/levelLayout';
import { DiagramLayout, LayoutConfig } from './layout/types';

export { createLayoutConfig } from './layout/types';
export type {
    DiagramLayout,
    LayoutConfig,
    LayoutConnection,
    LayoutElement,
    SystemLimitRect,
} from './layout/types';

/**
 * Lay out one level of the model: its top level. A sub-process is drawn with
 * `computeLevelLayout`. Operators that have a sub-process are marked.
 */
export function computeLayout(model: ProcessModel, config?: LayoutConfig): DiagramLayout {
    const detailed = subProcessIds(model);
    const diagram = layoutLevel(topLevel(model), config);
    for (const element of diagram.elements) {
        if (element.type === 'processOperator' && detailed.has(element.id)) {
            element.decomposed = true;
        }
    }
    return diagram;
}

/**
 * Lay out the sub-process of one operator. Undefined when the operator has
 * none.
 */
export function computeLevelLayout(
    model: ProcessModel,
    operatorId: string,
    config?: LayoutConfig,
): DiagramLayout | undefined {
    const level = levelOf(model, operatorId);
    return level ? computeLayout(level, config) : undefined;
}

/**
 * The drawings of all levels: the top level first, then every sub-process, an
 * outer one before those inside it. `operatorId` is undefined for the top level.
 */
export function computeAllLayouts(
    model: ProcessModel,
    config?: LayoutConfig,
): Array<{ operatorId?: string; diagram: DiagramLayout }> {
    const all: Array<{ operatorId?: string; diagram: DiagramLayout }> = [
        { diagram: computeLayout(model, config) },
    ];
    const detailed = subProcessIds(model);
    const seen = new Set<string>();
    const below = (level: string | undefined): void => {
        for (const po of model.processOperators) {
            const outer =
                po.systemId !== undefined && detailed.has(po.systemId) ? po.systemId : undefined;
            if (!detailed.has(po.id) || outer !== level || seen.has(po.id)) {
                continue;
            }
            seen.add(po.id);
            const diagram = computeLevelLayout(model, po.id, config);
            if (diagram) all.push({ operatorId: po.id, diagram });
            below(po.id);
        }
    };
    below(undefined);
    return all;
}
