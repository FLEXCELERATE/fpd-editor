/** Data models for VDI 3682 Formalized Process Description elements. */

import { dict } from '../utils';

export const STATE_TYPES = ['product', 'energy', 'information'] as const;
export type StateType = (typeof STATE_TYPES)[number];

export type StatePlacement =
    | 'boundary'
    | 'boundary-top'
    | 'boundary-bottom'
    | 'boundary-left'
    | 'boundary-right'
    | 'internal';

export const FLOW_TYPES = ['flow', 'alternativeFlow', 'parallelFlow'] as const;
export type FlowType = (typeof FLOW_TYPES)[number];

export interface Identification {
    uniqueIdent: string;
    longName?: string;
    shortName?: string;
    versionNumber?: string;
    revisionNumber?: string;
}

export interface State {
    id: string;
    stateType: StateType;
    identification: Identification;
    label: string;
    placement?: StatePlacement;
    lineNumber?: number;
    systemId?: string;
}

export interface ProcessOperator {
    id: string;
    identification: Identification;
    label: string;
    lineNumber?: number;
    systemId?: string;
}

export interface TechnicalResource {
    id: string;
    identification: Identification;
    label: string;
    lineNumber?: number;
    systemId?: string;
}

export interface Flow {
    id: string;
    sourceRef: string;
    targetRef: string;
    flowType: FlowType;
    lineNumber?: number;
    systemId?: string;
}

export interface Usage {
    id: string;
    processOperatorRef: string;
    technicalResourceRef: string;
    lineNumber?: number;
    systemId?: string;
}

/** A value with its unit, as text: the standard does not restrict what a value is. */
export interface CharacteristicValue {
    value: string;
    unit?: string;
}

/** A range in which a characteristic is valid; either side may be open. */
export interface ValidityLimit {
    limitType?: string;
    from?: number;
    to?: number;
}

/**
 * A characteristic of a state, process operator or technical resource
 * (VDI 3682 Part 2): what it is (`category`), its values (the descriptive
 * element) and how it relates to other things (the relational element).
 * `category.uniqueIdent` is empty unless the document names one.
 */
export interface Characteristic {
    /** Id of the element it belongs to. */
    elementRef: string;
    category: Identification;
    valueDeterminationProcess?: string;
    representivity?: string;
    setpoint?: CharacteristicValue;
    validityLimits?: ValidityLimit[];
    actualValues?: CharacteristicValue[];
    view?: string;
    model?: string;
    regulations?: string;
    lineNumber?: number;
}

/**
 * The sub-process that details a process operator (the block written after it).
 * Its elements and connections carry the operator's id as `systemId`.
 */
export interface SubProcess {
    operatorId: string;
    lineNumber?: number;
}

export interface SystemLimit {
    id: string;
    identification: Identification;
    label: string;
    lineNumber?: number;
}

/** A rectangle on the drawing surface: top-left corner plus size. */
export interface Bounds {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** A point on the drawing surface as `[x, y]`. */
export type LayoutPoint = [number, number];

/**
 * Geometry that is fixed by the document instead of computed by the layout
 * engine. Everything in here is optional per item: whatever has no entry is
 * placed and routed automatically.
 */
export interface ModelLayout {
    /** Element id -> bounds. */
    elements: Record<string, Bounds>;
    /** System limit id -> bounds. */
    systems: Record<string, Bounds>;
    /** Flow or usage id -> full path, first point at the source, last at the target. */
    connections: Record<string, LayoutPoint[]>;
    /**
     * Operator id -> geometry of its sub-process, which is a drawing of its own.
     * A boundary state has a place on every level it appears on; the frame of
     * the sub-process is `systems[operatorId]` in here.
     */
    levels?: Record<string, ModelLayout>;
}

export function createModelLayout(): ModelLayout {
    return { elements: dict(), systems: dict(), connections: dict() };
}
