/** Public types of the layout engine. Import them from `services/layout`. */

export interface LayoutConfig {
    padding: number;
    hGap: number;
    vGap: number;
    systemLimitPadding: number;
    resourceOffsetX: number;
}

const DEFAULT_PADDING = 40;
const DEFAULT_H_GAP = 40;
const DEFAULT_V_GAP = 80;
const DEFAULT_SYSTEM_LIMIT_PADDING = 50;
const DEFAULT_RESOURCE_OFFSET_X = 40;

export function createLayoutConfig(): LayoutConfig {
    return {
        padding: DEFAULT_PADDING,
        hGap: DEFAULT_H_GAP,
        vGap: DEFAULT_V_GAP,
        systemLimitPadding: DEFAULT_SYSTEM_LIMIT_PADDING,
        resourceOffsetX: DEFAULT_RESOURCE_OFFSET_X,
    };
}

export interface LayoutElement {
    id: string;
    type: string;
    label: string;
    x: number;
    y: number;
    width: number;
    height: number;
    stateType?: string;
    lineNumber?: number;
    /**
     * Which lane the state's label sits in, counted upwards from the shape.
     * Boundary states of one operator stand at a tight pitch so they all stay on
     * the system limit; their labels are wider than that pitch, so they are dealt
     * across lanes instead. Undefined or 0 means directly above the shape.
     */
    labelRow?: number;
    /** A process operator that is detailed by a sub-process. */
    decomposed?: boolean;
}

export interface LayoutConnection {
    id: string;
    sourceId: string;
    targetId: string;
    flowType?: string;
    isUsage: boolean;
    isCrossSystem?: boolean;
    sourceSide?: string;
    targetSide?: string;
    lineNumber?: number;
    /**
     * A path fixed by the document (the `layout` block). When present the router
     * leaves the connection alone and draws exactly these points.
     */
    waypoints?: Array<[number, number]>;
}

export interface SystemLimitRect {
    id?: string;
    label?: string;
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface DiagramLayout {
    elements: LayoutElement[];
    connections: LayoutConnection[];
    systemLimits: SystemLimitRect[];
    systemLimit: SystemLimitRect | null;
}
