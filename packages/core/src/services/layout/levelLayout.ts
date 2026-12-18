/**
 * Layout of one level of the model: every system laid out on its own, the
 * systems packed next to each other, the flows between systems added, and the
 * geometry the document pins laid over the result.
 */

import { dict } from '../../utils';
import { Flow } from '../../models/fpdModel';
import { ProcessModel } from '../../models/processModel';
import { layoutSystem } from './systemLayout';
import { ElementPos, PackedSystems, SystemResult, packSystems } from './systemPacking';
import {
    DiagramLayout,
    LayoutConfig,
    LayoutConnection,
    LayoutElement,
    SystemLimitRect,
    createLayoutConfig,
} from './types';

/** Label of the frame around the elements that stand outside every system. */
const UNNAMED_SYSTEM_LABEL = 'System';

interface SystemRef {
    /** Undefined for the elements that stand outside every system. */
    sid: string | undefined;
    label: string;
}

/**
 * The systems to draw, in order: the declared ones, then those that are only
 * named by an element, then the unnamed one for elements outside every system.
 * An empty model still gets the unnamed system.
 */
function collectSystems(model: ProcessModel): SystemRef[] {
    const ids: (string | undefined)[] = [];
    const labels = new Map<string | undefined, string>();
    for (const sl of model.systemLimits) {
        ids.push(sl.id);
        labels.set(sl.id, sl.label);
    }

    const seen = new Set<string | undefined>(ids);
    const members = [...model.states, ...model.processOperators, ...model.technicalResources];
    for (const { systemId } of members) {
        if (systemId !== undefined && !seen.has(systemId)) {
            ids.push(systemId);
            labels.set(systemId, systemId);
            seen.add(systemId);
        }
    }

    if (ids.length === 0 || members.some((m) => m.systemId === undefined)) {
        ids.push(undefined);
        labels.set(undefined, UNNAMED_SYSTEM_LABEL);
    }

    return ids.map((sid) => ({ sid, label: labels.get(sid) ?? UNNAMED_SYSTEM_LABEL }));
}

/**
 * The flows whose two ends belong to different systems. Such a flow is drawn
 * once, between the systems, wherever in the document it is written. A flow
 * between two elements outside every system is not one of them.
 */
function findCrossSystemFlows(model: ProcessModel): Flow[] {
    const systemOf: Record<string, string | undefined> = dict();
    for (const e of model.states) {
        systemOf[e.id] = e.systemId;
    }
    for (const e of model.processOperators) {
        systemOf[e.id] = e.systemId;
    }
    for (const e of model.technicalResources) {
        systemOf[e.id] = e.systemId;
    }
    return model.flows.filter((f) => systemOf[f.sourceRef] !== systemOf[f.targetRef]);
}

/** State id -> system id, for the states inside a system. */
function stateSystemLookup(model: ProcessModel): Record<string, string> {
    const stateSystem: Record<string, string> = dict();
    for (const s of model.states) {
        if (s.systemId !== undefined) {
            stateSystem[s.id] = s.systemId;
        }
    }
    return stateSystem;
}

/** Lay out every system on its own, all from the same origin. Systems without elements are left out. */
function layoutSystemsAtOrigin(
    model: ProcessModel,
    systems: SystemRef[],
    crossSystemFlows: Flow[],
    config: LayoutConfig,
): SystemResult[] {
    const crossing = new Set(crossSystemFlows);
    // A connection belongs to the system of its elements, wherever it is
    // written: `P1 --> O1` after the block of their system connects them too.
    const home = new Map<string, string | undefined>();
    for (const el of [...model.states, ...model.processOperators, ...model.technicalResources]) {
        home.set(el.id, el.systemId);
    }
    const systemOf = (a: string, b: string, written: string | undefined): string | undefined =>
        home.has(a) && home.has(b) && home.get(a) === home.get(b) ? home.get(a) : written;
    const results: SystemResult[] = [];
    for (const { sid, label } of systems) {
        const inSystem = <T extends { systemId?: string }>(items: T[]): T[] =>
            items.filter((item) => item.systemId === sid);
        const states = inSystem(model.states);
        const processOperators = inSystem(model.processOperators);
        const technicalResources = inSystem(model.technicalResources);
        if (
            states.length === 0 &&
            processOperators.length === 0 &&
            technicalResources.length === 0
        ) {
            continue;
        }

        const layout = layoutSystem(
            {
                states,
                processOperators,
                technicalResources,
                flows: model.flows.filter(
                    (f) =>
                        !crossing.has(f) && systemOf(f.sourceRef, f.targetRef, f.systemId) === sid,
                ),
                usages: model.usages.filter(
                    (u) =>
                        systemOf(u.processOperatorRef, u.technicalResourceRef, u.systemId) === sid,
                ),
            },
            config,
        );
        results.push({ sid, label, ...layout });
    }
    return results;
}

/** Move every system by its offset and collect elements, connections and system limits. */
function assembleSystems(
    systems: SystemResult[],
    offsets: PackedSystems['offsets'],
): { elements: LayoutElement[]; connections: LayoutConnection[]; systemLimits: SystemLimitRect[] } {
    const elements: LayoutElement[] = [];
    const connections: LayoutConnection[] = [];
    const systemLimits: SystemLimitRect[] = [];

    for (const system of systems) {
        const [dx, dy] = offsets.get(system.sid) ?? [0, 0];
        for (const el of system.elements) {
            elements.push({ ...el, x: el.x + dx, y: el.y + dy });
        }
        connections.push(...system.connections);

        const sl = system.bounds;
        if (sl !== null) {
            systemLimits.push({
                x: sl.x + dx,
                y: sl.y + dy,
                width: sl.width,
                height: sl.height,
                id: system.sid,
                label: system.label,
            });
        }
    }
    return { elements, connections, systemLimits };
}

/** Each element once: the first occurrence of an id is kept. */
function deduplicateElements(elements: LayoutElement[]): LayoutElement[] {
    const seen = new Set<string>();
    return elements.filter((el) => {
        if (seen.has(el.id)) {
            return false;
        }
        seen.add(el.id);
        return true;
    });
}

/**
 * The side a cross-system flow leaves its source state on: sideways when the
 * state stands in the left or right third of its system, downwards otherwise.
 */
function crossSystemSourceSide(
    stateId: string,
    stateSystem: Record<string, string>,
    systemBounds: Record<string, SystemLimitRect>,
    elementPos: Record<string, ElementPos>,
): string {
    const sysId = stateSystem[stateId];
    if (!sysId) {
        return 'bottom';
    }
    const bounds = systemBounds[sysId];
    const pos = elementPos[stateId];
    if (!bounds || !pos) {
        return 'bottom';
    }
    const elCx = pos.x + pos.w / 2;
    const thirdW = bounds.width / 3;
    if (elCx < bounds.x + thirdW) {
        return 'left';
    }
    if (elCx > bounds.x + bounds.width - thirdW) {
        return 'right';
    }
    return 'bottom';
}

/** The connections for the flows between systems; they enter their target from above. */
function createCrossSystemConnections(
    crossSystemFlows: Flow[],
    stateSystem: Record<string, string>,
    systemLimits: SystemLimitRect[],
    elementPos: Record<string, ElementPos>,
): LayoutConnection[] {
    const systemBounds: Record<string, SystemLimitRect> = dict();
    for (const sl of systemLimits) {
        if (sl.id !== undefined) {
            systemBounds[sl.id] = sl;
        }
    }
    return crossSystemFlows.map((flow) => ({
        id: flow.id,
        sourceId: flow.sourceRef,
        targetId: flow.targetRef,
        flowType: flow.flowType,
        isUsage: false,
        isCrossSystem: true,
        lineNumber: flow.lineNumber,
        sourceSide: crossSystemSourceSide(flow.sourceRef, stateSystem, systemBounds, elementPos),
        targetSide: 'top',
    }));
}

/**
 * Overlay the geometry the document pins (`model.layout`) on the computed
 * layout. Whatever the document does not mention keeps its computed place, so a
 * partly pinned diagram still comes out complete.
 */
function applyPinnedLayout(diagram: DiagramLayout, model: ProcessModel): DiagramLayout {
    const pinned = model.layout;
    if (!pinned) {
        return diagram;
    }

    const elements = diagram.elements.map((el) => {
        const b = pinned.elements[el.id];
        return b ? { ...el, x: b.x, y: b.y, width: b.width, height: b.height } : el;
    });

    const systemLimits = diagram.systemLimits.map((sl) => {
        const b = sl.id !== undefined ? pinned.systems[sl.id] : undefined;
        return b ? { ...sl, x: b.x, y: b.y, width: b.width, height: b.height } : sl;
    });

    const connections = diagram.connections.map((conn) => {
        const points = pinned.connections[conn.id];
        return points && points.length >= 2
            ? { ...conn, waypoints: points.map(([x, y]) => [x, y] as [number, number]) }
            : conn;
    });

    return {
        elements,
        connections,
        systemLimits,
        systemLimit: systemLimits.length > 0 ? systemLimits[0] : null,
    };
}

/** Lay out one level of the model. The phases run top to bottom. */
export function layoutLevel(model: ProcessModel, config?: LayoutConfig): DiagramLayout {
    const cfg = config ?? createLayoutConfig();

    // Collect the systems and the flows that run between them.
    const systemRefs = collectSystems(model);
    const crossSystemFlows = findCrossSystemFlows(model);
    const stateSystem = stateSystemLookup(model);

    // Lay each system out at the origin, then pack the systems side by side.
    const systems = layoutSystemsAtOrigin(model, systemRefs, crossSystemFlows, cfg);
    const packed = packSystems(systems, crossSystemFlows, stateSystem, cfg);
    const { elements, connections, systemLimits } = assembleSystems(systems, packed.offsets);

    // Flows between systems.
    connections.push(
        ...createCrossSystemConnections(
            crossSystemFlows,
            stateSystem,
            systemLimits,
            packed.elementPos,
        ),
    );

    // Geometry pinned by the document.
    return applyPinnedLayout(
        {
            elements: deduplicateElements(elements),
            connections,
            systemLimits,
            systemLimit: systemLimits.length > 0 ? systemLimits[0] : null,
        },
        model,
    );
}
