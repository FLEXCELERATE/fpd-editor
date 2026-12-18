/**
 * AutomationML exporter for the VDI_FPD domain library (CAEX 3.0).
 *
 * The output follows the library and the conventions of its reference mapper
 * (https://github.com/hsu-aut/fpb-aml-mapper), so the AutomationML Editor and
 * its FPD plugin read it like their own files:
 *
 * - all systems keep the coordinates of the one drawing they share
 * - one FPD_Process per system, each in an InstanceHierarchy of its own: the
 *   FPD plugin shows one diagram per hierarchy, starting from its first process
 *   and following decomposition, so a second independent process in the same
 *   hierarchy would not be shown
 * - the system limit is a sibling of the elements, not their container
 * - a connection is an InternalLink of the process between two typed ports
 *   (FPD_FlowOut -> FPD_FlowIn, likewise parallel and alternative; FPD_Usage on
 *   both ends with the process operator on side A), one port per connection end
 * - geometry: ViewInformation on elements, PortCoordinate on ports, and the
 *   points in between as Waypoint_n on the port the connection leaves from
 * - a cross-system flow, which CAEX links cannot express, becomes a refObj on
 *   the target state that points to the source state: both are the same object
 * - a sub-process is an FPD_Process of its own in the hierarchy of the process
 *   it belongs to: its refObj names the process operator it details, and that
 *   operator's refProcess names it. The states of the outer level that it uses
 *   stand in it as copies (same identification, an id of their own) whose
 *   refObj names the state they are a view of
 *
 * Each process has its own coordinate space in AutomationML.
 */

import type {
    Bounds,
    Characteristic,
    Flow,
    LayoutPoint,
    ProcessOperator,
    State,
    SystemLimit,
    TechnicalResource,
} from '../models/fpdModel';
import type { ProcessModel } from '../models/processModel';
import { boundaryStates, subProcessIds } from '../models/levels';
import { computeLevelLayout, type DiagramLayout } from '../services/layout';
import { computeRouting } from '../services/routing';
import { escapeXml } from '../utils';
import { characteristicsNode } from './amlCharacteristics';
import { uuidV5 } from './amlIds';
import { VDI_FPD_LIBRARIES_XML } from './amlLibraries';
import {
    BASE_ROLE,
    CROSS_FLOW_ATTRIBUTE,
    CROSS_FLOW_INCOMING,
    CROSS_FLOW_ORDER,
    CROSS_FLOW_OUTGOING,
    CROSS_FLOW_POINT_PREFIX,
    CROSS_FLOW_TYPE,
    EXTERNAL_REFERENCES,
    INTERFACE_LIB,
    NO_SYSTEM_ATTRIBUTE,
    ORIGIN_ID,
    PLACEMENT_ATTRIBUTE,
    PORT_CLASSES,
    PORT_COORDINATE,
    PROCESS_CLASS,
    PROCESS_OPERATOR_CLASS,
    REF_OBJ,
    REF_PROCESS,
    ROLE_LIB,
    STATE_CLASSES,
    SYSTEM_LIMIT_CLASS,
    SYSTEM_UNIT_LIB,
    TECHNICAL_RESOURCE_CLASS,
    WAYPOINT_PREFIX,
    type ConnectionKind,
} from './amlVocabulary';
import {
    type Node,
    attribute,
    identification,
    node,
    oneLine,
    point,
    reference,
    roles,
    serialize,
    textNode,
    viewInformation,
    waypoint,
} from './caexWriter';

export interface AmlExportOptions {
    /** Written as LastWritingDateTime; defaults to the current time. */
    now?: Date;
    /** Written as FileName of the CAEX file. */
    fileName?: string;
}

export interface AmlExportResult {
    xml: string;
    /** What could not be expressed in AutomationML. */
    warnings: string[];
}

type AnyElement = State | ProcessOperator | TechnicalResource;

/**
 * A level is a system, a sub-process (named by the id of the operator it
 * details), or undefined for what stands outside every system.
 */
type Level = string | undefined;

/** A flow or usage inside one process: a link between two ports. */
interface Connection {
    id: string;
    kind: ConnectionKind;
    sourceId: string;
    targetId: string;
}

/** A flow between two systems, as the state that refers to the other end carries it. */
interface CrossFlow {
    flow: Flow;
    /** Whether the referring state is the flow's source. */
    outgoing: boolean;
    /** Place of the flow among the flows between systems, from 1. */
    order: number;
}

/** One FPD_Process to write. */
interface ProcessDef {
    level: Level;
    /** The system limit of the model; a sub-process and the process around loose elements have none. */
    limit: SystemLimit | undefined;
    name: string;
    /** The operator a sub-process details. */
    details?: ProcessOperator;
}

/** A process with a hierarchy of its own, and the sub-processes filed under it. */
interface HierarchyDef {
    process: ProcessDef;
    /** Sub-processes of the operators of the process, each followed by its own. */
    subProcesses: ProcessDef[];
}

/** What the steps after the collecting ones need to write a process. */
interface ExportContext {
    ids: Guids;
    levels: Levels;
    connections: ReadonlyMap<Level, Connection[]>;
    /** Referring state id -> the flow between systems its refObj stands for. */
    crossFlows: ReadonlyMap<string, CrossFlow>;
    geometry: Geometry;
    /** Element id -> its characteristics. */
    characteristics: ReadonlyMap<string, Characteristic[]>;
}

// ---------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------

/**
 * The GUIDs of a document. Each is derived from the document title and what it
 * names, so the same document gives the same file on every export.
 */
class Guids {
    constructor(private readonly title: string) {}

    private guid(...parts: string[]): string {
        return uuidV5([this.title, ...parts].join('\n'));
    }

    /** An element where it is declared. */
    element(id: string): string {
        return this.guid('element', id);
    }

    /** The copy of a state in the sub-process of `operatorId`. */
    copy(stateId: string, operatorId: string): string {
        return this.guid('element', stateId, 'in', operatorId);
    }

    /** The n-th characteristic (from 1) of an element. */
    characteristic(elementId: string, n: number): string {
        return this.guid('characteristic', elementId, String(n));
    }

    subProcess(operatorId: string): string {
        return this.guid('subProcess', operatorId);
    }

    process(proc: ProcessDef): string {
        return proc.details
            ? this.subProcess(proc.details.id)
            : this.guid('process', proc.level ?? '');
    }

    systemLimit(proc: ProcessDef): string {
        return proc.details
            ? this.guid('systemLimit', 'subProcess', proc.details.id)
            : this.guid('systemLimit', proc.level ?? '');
    }

    hierarchy(level: Level): string {
        return this.guid('hierarchy', level ?? '');
    }

    port(connectionId: string, end: 'out' | 'in'): string {
        return this.guid('port', connectionId, end);
    }

    link(connectionId: string): string {
        return this.guid('link', connectionId);
    }
}

// ---------------------------------------------------------------------------
// Step 1: where each element stands
// ---------------------------------------------------------------------------

/** The elements of the model, the level each is declared on, and the copies in sub-processes. */
class Levels {
    /** Ids of the operators that have a sub-process. */
    readonly subProcesses: Set<string>;
    readonly elements: AnyElement[];
    private readonly knownSystems: Set<string>;
    private readonly elementById: Map<string, AnyElement>;
    private readonly stateIds: Set<string>;
    private readonly operatorIds: Set<string>;
    private readonly declaredOn: Map<string, Level>;
    /** Operator id -> the states of an outer level its sub-process uses. */
    private readonly borrowed = new Map<string, State[]>();

    constructor(
        model: ProcessModel,
        private readonly ids: Guids,
    ) {
        this.subProcesses = subProcessIds(model);
        this.knownSystems = new Set(model.systemLimits.map((sl) => sl.id));
        this.elements = [...model.states, ...model.processOperators, ...model.technicalResources];
        this.elementById = new Map(this.elements.map((el) => [el.id, el]));
        this.stateIds = new Set(model.states.map((s) => s.id));
        this.operatorIds = new Set(model.processOperators.map((po) => po.id));
        this.declaredOn = new Map(this.elements.map((el) => [el.id, this.levelOf(el)]));
        for (const operatorId of this.subProcesses) {
            this.borrowed.set(operatorId, boundaryStates(model, operatorId));
        }
    }

    /** The level an element is declared on; undefined where its system is not known. */
    levelOf(el: { systemId?: string }): Level {
        return el.systemId !== undefined &&
            (this.knownSystems.has(el.systemId) || this.subProcesses.has(el.systemId))
            ? el.systemId
            : undefined;
    }

    levelOfId(id: string): Level {
        return this.declaredOn.get(id);
    }

    has(id: string): boolean {
        return this.elementById.has(id);
    }

    labelOf(id: string): string {
        return this.elementById.get(id)!.label;
    }

    isState(id: string): boolean {
        return this.stateIds.has(id);
    }

    isOperator(id: string): boolean {
        return this.operatorIds.has(id);
    }

    /** The states of an outer level that the sub-process of `operatorId` uses. */
    borrowedBy(operatorId: string): State[] {
        return this.borrowed.get(operatorId) ?? [];
    }

    private isCopiedInto(stateId: string, level: Level): boolean {
        return level !== undefined && this.borrowedBy(level).some((s) => s.id === stateId);
    }

    /** Whether an element stands on a level: declared there, or copied into it. */
    standsOn(id: string, level: Level): boolean {
        return this.declaredOn.get(id) === level || this.isCopiedInto(id, level);
    }

    /** The AutomationML id of an element as it stands on a level. */
    idOn(id: string, level: Level): string {
        return this.isCopiedInto(id, level) ? this.ids.copy(id, level!) : this.ids.element(id);
    }

    /**
     * What a copy on `level` is a view of: the same state on the nearest outer
     * level that has it, a copy itself where that level is a sub-process too.
     */
    viewedBy(stateId: string, level: string): string {
        const seen = new Set<string>([level]);
        // The level around a sub-process is the one its operator is declared on.
        let outer = this.declaredOn.get(level);
        while (outer !== undefined && this.subProcesses.has(outer) && !seen.has(outer)) {
            if (this.standsOn(stateId, outer)) {
                return this.idOn(stateId, outer);
            }
            seen.add(outer);
            outer = this.declaredOn.get(outer);
        }
        return this.ids.element(stateId);
    }
}

// ---------------------------------------------------------------------------
// Step 2: connections, inside a process or between two systems
// ---------------------------------------------------------------------------

interface SortedConnections {
    byLevel: Map<Level, Connection[]>;
    crossFlows: Map<string, CrossFlow>;
}

function addConnection(sorted: SortedConnections, level: Level, connection: Connection): void {
    const list = sorted.byLevel.get(level);
    if (list) list.push(connection);
    else sorted.byLevel.set(level, [connection]);
}

function describeFlow(f: Flow): string {
    return `'${f.sourceRef}' to '${f.targetRef}'`;
}

function connectionOf(flow: Flow): Connection {
    return {
        id: flow.id,
        kind: flow.flowType || 'flow',
        sourceId: flow.sourceRef,
        targetId: flow.targetRef,
    };
}

/**
 * Note a flow between two states of different systems as a reference between
 * them. The receiving state refers to the one it receives. Where it already
 * refers elsewhere, the giving state refers to the receiving one.
 */
function addCrossFlow(crossFlows: Map<string, CrossFlow>, flow: Flow, warnings: string[]): void {
    if (!crossFlows.has(flow.targetRef)) {
        crossFlows.set(flow.targetRef, { flow, outgoing: false, order: crossFlows.size + 1 });
    } else if (!crossFlows.has(flow.sourceRef)) {
        crossFlows.set(flow.sourceRef, { flow, outgoing: true, order: crossFlows.size + 1 });
    } else {
        warnings.push(
            `Flow ${describeFlow(flow)} is not exported: both states already refer to ` +
                `a state of another system, and AutomationML allows one such reference`,
        );
    }
}

function sortFlow(flow: Flow, levels: Levels, sorted: SortedConnections, warnings: string[]): void {
    if (!levels.has(flow.sourceRef) || !levels.has(flow.targetRef)) {
        return;
    }
    if (flow.systemId !== undefined && levels.subProcesses.has(flow.systemId)) {
        // A connection of a sub-process: between what is declared in it and
        // the states of the outer level, which stand in it as copies.
        const level = flow.systemId;
        if (levels.standsOn(flow.sourceRef, level) && levels.standsOn(flow.targetRef, level)) {
            addConnection(sorted, level, connectionOf(flow));
        } else {
            warnings.push(
                `Flow ${describeFlow(flow)} is not exported: the sub-process of '${level}' ` +
                    `can only use its own elements and states of the outer level`,
            );
        }
        return;
    }
    const sourceLevel = levels.levelOfId(flow.sourceRef);
    if (sourceLevel === levels.levelOfId(flow.targetRef)) {
        addConnection(sorted, sourceLevel, connectionOf(flow));
    } else if (levels.isState(flow.sourceRef) && levels.isState(flow.targetRef)) {
        addCrossFlow(sorted.crossFlows, flow, warnings);
    } else {
        warnings.push(
            `Flow ${describeFlow(flow)} is not exported: AutomationML connects two systems ` +
                `only through states`,
        );
    }
}

/**
 * Sort the flows and usages of the model by the process whose links they
 * become. A flow between two systems becomes a reference instead. What
 * AutomationML cannot express is reported in `warnings`.
 */
function sortConnections(
    model: ProcessModel,
    levels: Levels,
    warnings: string[],
): SortedConnections {
    const sorted: SortedConnections = { byLevel: new Map(), crossFlows: new Map() };
    for (const flow of model.flows) {
        sortFlow(flow, levels, sorted, warnings);
    }
    for (const usage of model.usages) {
        const po = usage.processOperatorRef;
        const tr = usage.technicalResourceRef;
        if (!levels.has(po) || !levels.has(tr)) {
            continue;
        }
        if (levels.levelOfId(po) !== levels.levelOfId(tr)) {
            warnings.push(`Usage '${po}' to '${tr}' is not exported: it crosses two systems`);
            continue;
        }
        // The process operator is side A by convention, however it was written.
        const operatorFirst = levels.isOperator(po) || !levels.isOperator(tr);
        addConnection(sorted, levels.levelOfId(po), {
            id: usage.id,
            kind: 'usage',
            sourceId: operatorFirst ? po : tr,
            targetId: operatorFirst ? tr : po,
        });
    }
    return sorted;
}

// ---------------------------------------------------------------------------
// Step 3: geometry
// ---------------------------------------------------------------------------

/**
 * Where everything is drawn. The top level is one drawing; every sub-process is
 * a drawing of its own, in which the states of the outer level have a place of
 * their own too.
 */
class Geometry {
    private readonly elementBounds = new Map<string, Bounds>();
    /** A drawing without systems has one frame around everything, without an id. */
    private readonly systemBounds = new Map<Level, Bounds>();
    private readonly paths = new Map<string, LayoutPoint[]>();

    constructor(private readonly subProcesses: ReadonlySet<string>) {}

    private key(elementId: string, level: Level): string {
        return level !== undefined && this.subProcesses.has(level)
            ? `${level}\n${elementId}`
            : elementId;
    }

    /** Take over a drawing: that of the sub-process `level`, or the top level's. */
    take(drawing: DiagramLayout, level?: string): void {
        for (const el of drawing.elements) {
            this.elementBounds.set(this.key(el.id, level), {
                x: el.x,
                y: el.y,
                width: el.width,
                height: el.height,
            });
        }
        for (const sl of drawing.systemLimits) {
            this.systemBounds.set(sl.id, { x: sl.x, y: sl.y, width: sl.width, height: sl.height });
        }
        for (const routed of computeRouting(drawing.elements, drawing.connections)) {
            if (routed.points.length >= 2) {
                this.paths.set(routed.conn.id, routed.points);
            }
        }
    }

    boundsOf(elementId: string, level: Level): Bounds | undefined {
        return this.elementBounds.get(this.key(elementId, level));
    }

    limitOf(level: Level): Bounds | undefined {
        return this.systemBounds.get(level);
    }

    pathOf(connectionId: string): LayoutPoint[] | undefined {
        return this.paths.get(connectionId);
    }
}

/** Without a diagram the file carries no geometry at all. */
function collectGeometry(
    model: ProcessModel,
    diagram: DiagramLayout | undefined,
    subProcesses: ReadonlySet<string>,
): Geometry {
    const geometry = new Geometry(subProcesses);
    if (diagram) {
        geometry.take(diagram);
        for (const operatorId of subProcesses) {
            const drawing = computeLevelLayout(model, operatorId);
            if (drawing) geometry.take(drawing, operatorId);
        }
    }
    return geometry;
}

// ---------------------------------------------------------------------------
// Step 4: the processes to write
// ---------------------------------------------------------------------------

/** The sub-processes of the operators declared on `level`, each followed by its own. */
function subProcessesOf(
    model: ProcessModel,
    levels: Levels,
    level: Level,
    seen: ReadonlySet<string> = new Set(),
): ProcessDef[] {
    const found: ProcessDef[] = [];
    for (const po of model.processOperators) {
        if (!levels.subProcesses.has(po.id) || levels.levelOf(po) !== level || seen.has(po.id)) {
            continue;
        }
        found.push(
            { level: po.id, limit: undefined, name: oneLine(po.label) || po.id, details: po },
            ...subProcessesOf(model, levels, po.id, new Set([...seen, po.id])),
        );
    }
    return found;
}

/** One process per system, plus one for the elements outside every system. */
function listProcesses(model: ProcessModel, levels: Levels, title: string): HierarchyDef[] {
    const hierarchies: HierarchyDef[] = model.systemLimits.map((sl) => ({
        process: { level: sl.id, limit: sl, name: oneLine(sl.label) || 'Process' },
        subProcesses: subProcessesOf(model, levels, sl.id),
    }));
    const looseElements = levels.elements.some((el) => levels.levelOf(el) === undefined);
    if (looseElements || hierarchies.length === 0) {
        hierarchies.push({
            process: { level: undefined, limit: undefined, name: oneLine(title) },
            subProcesses: subProcessesOf(model, levels, undefined),
        });
    }
    return hierarchies;
}

// ---------------------------------------------------------------------------
// Step 5: ports and links of a process
// ---------------------------------------------------------------------------

/** The ports of the elements of one process: one per connection end. */
class Ports {
    private readonly byElement = new Map<string, Node[]>();
    /** Ports per element and class, to number their names. */
    private readonly counts = new Map<string, number>();

    constructor(private readonly ids: Guids) {}

    /** Add a port to an element and return its id. */
    add(
        elementId: string,
        className: string,
        connectionId: string,
        end: 'out' | 'in',
        children: Node[],
    ): string {
        const key = `${elementId}\n${className}`;
        const count = (this.counts.get(key) ?? 0) + 1;
        this.counts.set(key, count);
        const id = this.ids.port(connectionId, end);
        const portNode = node(
            'ExternalInterface',
            [
                ['Name', count === 1 ? className : `${className}_${count}`],
                ['ID', id],
                ['RefBaseClassPath', `${INTERFACE_LIB}/${className}`],
            ],
            children,
        );
        const list = this.byElement.get(elementId);
        if (list) list.push(portNode);
        else this.byElement.set(elementId, [portNode]);
        return id;
    }

    of(elementId: string): Node[] {
        return this.byElement.get(elementId) ?? [];
    }
}

/** The InternalLink of a connection; its two ports are added to `ports`. */
function linkNode(c: Connection, ports: Ports, ctx: ExportContext): Node {
    const classes = PORT_CLASSES.get(c.kind) ?? PORT_CLASSES.get('flow')!;
    const path = ctx.geometry.pathOf(c.id);
    // The port the connection leaves from carries the points between its ends.
    const out = ports.add(c.sourceId, classes.out, c.id, 'out', [
        point(PORT_COORDINATE, path?.[0]),
        ...(path ?? []).slice(1, -1).map((p, i) => waypoint(`${WAYPOINT_PREFIX}${i + 1}`, p)),
    ]);
    const into = ports.add(c.targetId, classes.in, c.id, 'in', [
        point(PORT_COORDINATE, path?.[path.length - 1]),
    ]);
    const sourceName = oneLine(ctx.levels.labelOf(c.sourceId)).replace(/ /g, '');
    const targetName = oneLine(ctx.levels.labelOf(c.targetId)).replace(/ /g, '');
    return node('InternalLink', [
        ['RefPartnerSideA', out],
        ['RefPartnerSideB', into],
        ['Name', `${sourceName}${c.kind === 'usage' ? '_uses_' : '_to_'}${targetName}`],
        ['ID', ctx.ids.link(c.id)],
    ]);
}

// ---------------------------------------------------------------------------
// Step 6: elements of a process
// ---------------------------------------------------------------------------

function internalElement(name: string, id: string, className: string, children: Node[]): Node {
    return node(
        'InternalElement',
        [
            ['Name', name],
            ['ID', id],
            ['RefBaseSystemUnitPath', `${SYSTEM_UNIT_LIB}/${className}`],
        ],
        children,
    );
}

function systemLimitNode(proc: ProcessDef, ctx: ExportContext): Node {
    const id = ctx.ids.systemLimit(proc);
    const name = proc.limit ? oneLine(proc.limit.label) || proc.name : proc.name;
    return internalElement(`SystemLimit_${proc.name.replace(/ /g, '')}`, id, SYSTEM_LIMIT_CLASS, [
        identification(proc.limit?.identification, id, name, name),
        viewInformation(ctx.geometry.limitOf(proc.level)),
        ...roles(`${ROLE_LIB}/${SYSTEM_LIMIT_CLASS}`),
    ]);
}

/** The note on a referring state about the flow its reference stands for. */
function crossFlowAttribute(cross: CrossFlow, geometry: Geometry): Node {
    const { flow } = cross;
    return attribute(
        CROSS_FLOW_ATTRIBUTE,
        'xs:string',
        undefined,
        cross.outgoing ? CROSS_FLOW_OUTGOING : CROSS_FLOW_INCOMING,
        [
            attribute(CROSS_FLOW_ORDER, 'xs:int', undefined, String(cross.order)),
            ...(flow.flowType && flow.flowType !== 'flow'
                ? [attribute(CROSS_FLOW_TYPE, 'xs:string', undefined, flow.flowType)]
                : []),
            ...(geometry.pathOf(flow.id) ?? []).map((p, i) =>
                waypoint(`${CROSS_FLOW_POINT_PREFIX}${i + 1}`, p),
            ),
        ],
    );
}

/** What an element has besides identification, view and ports, by its kind. */
interface ElementParts {
    className: string;
    attributes: Node[];
    roles: Node[];
}

/**
 * A copy is a view of the state on the outer level. Where it is declared, a
 * state says how it is placed and refers to the state that a flow between
 * systems joins it with.
 */
function stateParts(state: State, level: Level, isCopy: boolean, ctx: ExportContext): ElementParts {
    const className = STATE_CLASSES.get(state.stateType) ?? STATE_CLASSES.get('product')!;
    const attributes: Node[] = [];
    const cross = isCopy ? undefined : ctx.crossFlows.get(state.id);
    const otherEnd = cross
        ? cross.outgoing
            ? cross.flow.targetRef
            : cross.flow.sourceRef
        : undefined;
    if (state.placement !== undefined && !isCopy) {
        attributes.push(attribute(PLACEMENT_ATTRIBUTE, 'xs:string', undefined, state.placement));
    }
    attributes.push(
        reference(
            REF_OBJ,
            'refBaseObj',
            isCopy
                ? ctx.levels.viewedBy(state.id, level!)
                : otherEnd !== undefined
                  ? ctx.ids.element(otherEnd)
                  : undefined,
        ),
    );
    if (cross) {
        attributes.push(crossFlowAttribute(cross, ctx.geometry));
    }
    return {
        className,
        attributes,
        roles:
            className === STATE_CLASSES.get('product')
                ? roles(`${ROLE_LIB}/${className}`, `${BASE_ROLE}/Product`)
                : roles(`${ROLE_LIB}/${className}`),
    };
}

function partsOf(el: AnyElement, level: Level, isCopy: boolean, ctx: ExportContext): ElementParts {
    if (ctx.levels.isState(el.id)) {
        return stateParts(el as State, level, isCopy, ctx);
    }
    if (ctx.levels.isOperator(el.id)) {
        return {
            className: PROCESS_OPERATOR_CLASS,
            attributes: [
                reference(
                    REF_PROCESS,
                    'refDetailObj',
                    ctx.levels.subProcesses.has(el.id) ? ctx.ids.subProcess(el.id) : undefined,
                ),
            ],
            roles: roles(`${ROLE_LIB}/${PROCESS_OPERATOR_CLASS}`, `${BASE_ROLE}/Process`),
        };
    }
    return {
        className: TECHNICAL_RESOURCE_CLASS,
        attributes: [],
        roles: roles(`${ROLE_LIB}/${TECHNICAL_RESOURCE_CLASS}`, `${BASE_ROLE}/Resource`),
    };
}

function elementNode(
    el: AnyElement,
    level: Level,
    isCopy: boolean,
    ports: Ports,
    ctx: ExportContext,
): Node {
    const id = ctx.levels.idOn(el.id, level);
    const name = oneLine(el.label) || el.id;
    const parts = partsOf(el, level, isCopy, ctx);
    return internalElement(name, id, parts.className, [
        identification(el.identification, id, name, el.identification.shortName ?? el.id),
        // A copy shows a state of an outer level; its characteristics stand
        // at the state itself.
        characteristicsNode(isCopy ? [] : (ctx.characteristics.get(el.id) ?? []), (i) =>
            ctx.ids.characteristic(el.id, i + 1),
        ),
        viewInformation(ctx.geometry.boundsOf(el.id, level)),
        ...parts.attributes,
        ...ports.of(el.id),
        ...parts.roles,
    ]);
}

// ---------------------------------------------------------------------------
// Step 7: processes, hierarchies and the document
// ---------------------------------------------------------------------------

function processNode(proc: ProcessDef, ctx: ExportContext): Node {
    const level = proc.level;
    // The links come first: they give the elements their ports.
    const ports = new Ports(ctx.ids);
    const links = (ctx.connections.get(level) ?? []).map((c) => linkNode(c, ports, ctx));

    const children: Node[] = [
        reference(
            REF_OBJ,
            'refAbstractObj',
            proc.details ? ctx.ids.element(proc.details.id) : undefined,
        ),
    ];
    if (proc.limit === undefined && !proc.details) {
        children.push(attribute(NO_SYSTEM_ATTRIBUTE, 'xs:boolean', undefined, 'true'));
    }
    children.push(systemLimitNode(proc, ctx));
    // A sub-process starts with the states of the outer level it uses.
    const borrowed = proc.details ? ctx.levels.borrowedBy(proc.details.id) : [];
    for (const state of borrowed) {
        children.push(elementNode(state, level, true, ports, ctx));
    }
    for (const el of ctx.levels.elements) {
        if (ctx.levels.levelOf(el) === level) {
            children.push(elementNode(el, level, false, ports, ctx));
        }
    }
    children.push(...links);
    children.push(...roles(`${ROLE_LIB}/${PROCESS_CLASS}`, `${BASE_ROLE}/Structure`));

    return internalElement(proc.name, ctx.ids.process(proc), PROCESS_CLASS, children);
}

/**
 * A single process is filed under the document's title, several under their
 * own names (made unique, as hierarchy names must be). The sub-processes follow
 * their process in its hierarchy: the FPD plugin finds them from there by
 * following the decomposition.
 */
function hierarchyNodes(hierarchies: HierarchyDef[], title: string, ctx: ExportContext): Node[] {
    const usedNames = new Set<string>();
    return hierarchies.map(({ process, subProcesses }) => {
        let name = hierarchies.length === 1 ? oneLine(title) : process.name;
        for (let n = 2; usedNames.has(name); n++) {
            name = `${process.name} (${n})`;
        }
        usedNames.add(name);
        return node(
            'InstanceHierarchy',
            [
                ['Name', name],
                ['ID', ctx.ids.hierarchy(process.level)],
            ],
            [
                textNode('Version', '1.0.0'),
                processNode(process, ctx),
                ...subProcesses.map((sub) => processNode(sub, ctx)),
            ],
        );
    });
}

/** The CAEX file: header, hierarchies, and the embedded VDI_FPD libraries. */
function serializeDocument(title: string, hierarchies: Node[], options: AmlExportOptions): string {
    const fileName = options.fileName ?? 'fpd-export.aml';
    const lines: string[] = [];
    lines.push('<?xml version="1.0" encoding="utf-8"?>');
    lines.push(
        `<CAEXFile SchemaVersion="3.0" FileName="${escapeXml(fileName)}" ` +
            `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ` +
            `xmlns="http://www.dke.de/CAEX" ` +
            `xsi:schemaLocation="http://www.dke.de/CAEX CAEX_ClassModel_V.3.0.xsd">`,
    );
    lines.push('  <SuperiorStandardVersion>AutomationML 2.1</SuperiorStandardVersion>');
    lines.push(
        `  <SourceDocumentInformation OriginName="FPD Editor" OriginID="${ORIGIN_ID}" ` +
            `OriginVersion="1.0" LastWritingDateTime="${(options.now ?? new Date()).toISOString()}" ` +
            `OriginProjectTitle="${escapeXml(oneLine(title))}" ` +
            `OriginVendor="FLEXCELERATE Solutions" ` +
            `OriginVendorURL="https://github.com/FLEXCELERATE/fpd-editor" />`,
    );
    for (const ref of EXTERNAL_REFERENCES) {
        lines.push(
            `  <ExternalReference Path="${escapeXml(ref.path)}" Alias="${escapeXml(ref.alias)}" />`,
        );
    }
    for (const hierarchy of hierarchies) {
        serialize(hierarchy, '  ', lines);
    }
    lines.push(VDI_FPD_LIBRARIES_XML);
    lines.push('</CAEXFile>');
    lines.push('');
    return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/**
 * Convert a ProcessModel to AutomationML.
 *
 * @param diagram - The layout to write as geometry. Without it the file carries
 *   no positions and the reading tool arranges the diagram itself.
 */
export function buildAml(
    model: ProcessModel,
    diagram?: DiagramLayout,
    options: AmlExportOptions = {},
): AmlExportResult {
    const warnings: string[] = [];
    const title = model.title || 'Untitled Process';

    const ids = new Guids(title);
    const levels = new Levels(model, ids);
    const { byLevel, crossFlows } = sortConnections(model, levels, warnings);
    const geometry = collectGeometry(model, diagram, levels.subProcesses);
    const processes = listProcesses(model, levels, title);

    const characteristics = new Map<string, Characteristic[]>();
    for (const c of model.characteristics ?? []) {
        const list = characteristics.get(c.elementRef);
        if (list) list.push(c);
        else characteristics.set(c.elementRef, [c]);
    }
    const ctx: ExportContext = {
        ids,
        levels,
        connections: byLevel,
        crossFlows,
        geometry,
        characteristics,
    };
    const hierarchies = hierarchyNodes(processes, title, ctx);
    return { xml: serializeDocument(title, hierarchies, options), warnings };
}

/** Convert a ProcessModel to AutomationML and return the document text. */
export function exportAml(
    model: ProcessModel,
    diagram?: DiagramLayout,
    options: AmlExportOptions = {},
): string {
    return buildAml(model, diagram, options).xml;
}
