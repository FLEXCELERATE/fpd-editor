/**
 * What the AutomationML importer reads from a document before it becomes a
 * model: processes, their elements, and the ports of those.
 */

import type { Bounds, FlowType, LayoutPoint } from '../models/fpdModel';
import type { ConnectionKind } from './amlVocabulary';

export type ElementKind = 'state' | 'processOperator' | 'technicalResource';

/** What a port class says about the connection end it holds. */
export interface PortClass {
    kind: ConnectionKind;
    direction: 'out' | 'in' | 'both';
}

/** Our own note on a `refObj` between two states: the flow it stands for. */
export interface CrossFlowNote {
    /** Whether the referring state is the flow's source. */
    outgoing: boolean;
    order?: number;
    flowType: FlowType;
    path: LayoutPoint[];
}

export interface ImportedElement {
    /** Id in the FPD text. */
    id: string;
    amlId: string;
    kind: ElementKind;
    process: ImportedProcess;
    bounds?: Bounds;
    /** refObj of a state: the AML id of the object this state is another view of. */
    refObj: string;
    /**
     * A state of a sub-process that is a view of a state of an outer level. It
     * is no element of its own: `id` is the id of the state it stands for.
     */
    isCopy?: boolean;
    crossFlow?: CrossFlowNote;
}

export interface ImportedProcess {
    /** Undefined for the elements that stand outside every system. */
    systemId: string | undefined;
    name: string;
    isSubProcess: boolean;
    /** AML id of the process operator a sub-process details. */
    details: string;
    /**
     * The process around a sub-process whose operator is part of the document.
     * Such a sub-process becomes the block of that operator, and its `systemId`
     * is the operator's id.
     */
    outer?: ImportedProcess;
    limitBounds?: Bounds;
    elements: ImportedElement[];
    /** Connection id -> path in the process's own coordinates. */
    paths: Map<string, LayoutPoint[]>;
    /** Whether a connection of this process came without a complete path. */
    pathMissing: boolean;
}

export interface ImportedPort {
    element: ImportedElement;
    port: PortClass;
    coordinate?: LayoutPoint;
    /** The points between the two ends, on the port the connection leaves from. */
    waypoints: LayoutPoint[];
}

/** The drawn line of a flow between two processes. */
export interface CrossPath {
    path: LayoutPoint[];
    /** The processes of the two states the flow joins. */
    ends: ImportedProcess[];
}
