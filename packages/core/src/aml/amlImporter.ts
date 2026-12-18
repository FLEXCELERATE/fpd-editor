/**
 * AutomationML importer for documents modelled with the VDI_FPD domain library
 * (CAEX 3.0), as written by the AutomationML Editor with its FPD plugin, by
 * the fpb-aml-mapper, and by this editor's own exporter.
 *
 * Every FPD_Process becomes a `system` block, except the one this editor's
 * exporter writes around elements that stand outside every system, and except
 * a process that details a process operator: that one becomes the block of its
 * operator. The states such a sub-process shares with the outer level stand in
 * it as copies; they are led back to the state they are a view of. What could
 * not be taken over is reported as a warning instead of being dropped silently.
 */

import type {
    Characteristic,
    FlowType,
    LayoutPoint,
    StatePlacement,
    StateType,
} from '../models/fpdModel';
import { ProcessModel, createProcessModel } from '../models/processModel';
import { exportText } from '../export/textExporter';
import {
    FLOW_OPERATORS,
    GENERATED_SYSTEM_PREFIX,
    STATE_PLACEMENTS,
    isElementId,
} from '../parser/syntax';
import { dict } from '../utils';
import { XmlElement, parseXml, findChildren } from '../xml/miniXml';
import { readCharacteristics, sameCharacteristics } from './amlCharacteristics';
import { normalizeAmlId } from './amlIds';
import { buildLayout } from './amlImportLayout';
import type {
    CrossFlowNote,
    CrossPath,
    ElementKind,
    ImportedElement,
    ImportedPort,
    ImportedProcess,
    PortClass,
} from './amlImportTypes';
import { ProcessTree, findProcesses } from './amlProcessTree';
import {
    CROSS_FLOW_ATTRIBUTE,
    CROSS_FLOW_INCOMING,
    CROSS_FLOW_ORDER,
    CROSS_FLOW_OUTGOING,
    CROSS_FLOW_POINT_PREFIX,
    CROSS_FLOW_TYPE,
    IDENTIFICATION,
    LONG_NAME,
    NO_SYSTEM_ATTRIBUTE,
    ORIGIN_ID,
    PLACEMENT_ATTRIBUTE,
    PORT_CLASSES,
    PORT_COORDINATE,
    PROCESS_CLASS,
    PROCESS_OPERATOR_CLASS,
    REVISION_NUMBER,
    SHORT_NAME,
    STATE_TYPES,
    SYSTEM_LIMIT_CLASS,
    VERSION_NUMBER,
    WAYPOINT_PREFIX,
} from './amlVocabulary';
import {
    attributeOf,
    boundsOf,
    className,
    cleanLabel,
    fpdClass,
    hasRefObj,
    numberOf,
    numberedPoints,
    pointOf,
    refObjOf,
    valueOf,
} from './caexReader';

/** What each port class says about the connection end it holds. */
const PORTS_BY_CLASS: ReadonlyMap<string, PortClass> = new Map(
    [...PORT_CLASSES].flatMap(([kind, classes]): Array<[string, PortClass]> =>
        classes.out === classes.in
            ? [[classes.out, { kind, direction: 'both' }]]
            : [
                  [classes.out, { kind, direction: 'out' }],
                  [classes.in, { kind, direction: 'in' }],
              ],
    ),
);

/** First letter of the generated id of each kind of state. */
const STATE_ID_PREFIXES: ReadonlyMap<StateType, string> = new Map<StateType, string>([
    ['product', 'P'],
    ['energy', 'E'],
    ['information', 'I'],
]);

/** The kind of element a class stands for, and the prefix of its generated ids. */
function kindOf(cls: string): { kind: ElementKind; prefix: string } {
    const stateType = STATE_TYPES.get(cls);
    if (stateType !== undefined) {
        return { kind: 'state', prefix: STATE_ID_PREFIXES.get(stateType)! };
    }
    return cls === PROCESS_OPERATOR_CLASS
        ? { kind: 'processOperator', prefix: 'PO' }
        : { kind: 'technicalResource', prefix: 'TR' };
}

const PLACEMENTS: ReadonlySet<string> = new Set(STATE_PLACEMENTS);
const FLOW_TYPES: ReadonlySet<string> = new Set(Object.keys(FLOW_OPERATORS));

/** What the steps of an import share: the model being built and what was read so far. */
interface ImportState {
    tree: ProcessTree;
    ids: ElementIds;
    model: ProcessModel;
    /** In the order of `tree.processNodes`, which is the order the FPD text is written in. */
    processes: ImportedProcess[];
    /** The first element with each AML id. */
    elementByAmlId: Map<string, ImportedElement>;
    portById: Map<string, ImportedPort>;
    /** Links that were skipped, each with its reason. */
    warnings: string[];
    /** Names of the sub-processes that became systems of their own. */
    looseSubProcesses: string[];
    /** Element id -> its characteristics, for comparing with those on its copies. */
    characteristics: Map<string, Characteristic[]>;
    /** How many copies of a state carry other characteristics than the state. */
    differingCopies: number;
    /** How many links join an FPD element with something outside the FPD model. */
    foreignLinks: number;
}

// ---------------------------------------------------------------------------
// Step 1: the document
// ---------------------------------------------------------------------------

function readDocument(content: string): XmlElement {
    let root: XmlElement;
    try {
        root = parseXml(content);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(`Invalid AutomationML: ${msg}`);
    }
    if (root.tag !== 'CAEXFile') {
        throw new Error('Invalid AutomationML: root element is not CAEXFile');
    }
    return root;
}

/** The file header of a document that this editor's exporter wrote. */
function ownOrigin(root: XmlElement): XmlElement | undefined {
    return findChildren(root, 'SourceDocumentInformation').find(
        (info) => info.attrs['OriginID'] === ORIGIN_ID,
    );
}

// ---------------------------------------------------------------------------
// Step 2: ids for the FPD text
// ---------------------------------------------------------------------------

function shortNameOf(ie: XmlElement): string {
    return valueOf(attributeOf(attributeOf(ie, IDENTIFICATION), SHORT_NAME));
}

/**
 * The short names of all elements that are elements of their own. A boundary
 * state of a sub-process is a copy of a state of the parent and carries its
 * short name; it does not count here.
 */
function collectShortNames(tree: ProcessTree): string[] {
    const shortNames: string[] = [];
    for (const processNode of tree.processNodes) {
        for (const ie of findChildren(processNode, 'InternalElement')) {
            const cls = fpdClass(ie);
            if (
                cls !== undefined &&
                cls !== PROCESS_CLASS &&
                cls !== SYSTEM_LIMIT_CLASS &&
                !tree.isBoundaryCopy(processNode, ie) &&
                tree.viewOf(processNode, ie) === undefined
            ) {
                shortNames.push(shortNameOf(ie));
            }
        }
    }
    return shortNames;
}

/**
 * Gives every element its id in the FPD text. The short names serve as ids
 * when all of them can: ids the parser accepts, no two alike. Otherwise every
 * element gets a generated id (P1, PO1, ...), so a document does not end up
 * with a mix of both.
 */
class ElementIds {
    private readonly useShortNames: boolean;
    private readonly used: Set<string>;
    private readonly counters = dict<number>();

    constructor(shortNames: string[]) {
        this.useShortNames =
            shortNames.every(isElementId) && new Set(shortNames).size === shortNames.length;
        this.used = new Set(this.useShortNames ? shortNames : []);
    }

    /**
     * @param prefix - Start of a generated id: the letters of the element's kind.
     * @param copyIn - For a boundary state that stays an element of its own:
     *   the name of its sub-process, which is attached to its short name.
     */
    make(shortName: string, prefix: string, copyIn?: string): string {
        if (!this.useShortNames) {
            this.counters[prefix] = (this.counters[prefix] ?? 0) + 1;
            return `${prefix}${this.counters[prefix]}`;
        }
        if (copyIn === undefined) {
            return shortName;
        }
        // The short name of a copy is not among the checked ones: make an
        // identifier of it, whatever it is, so the search below always ends.
        const clean = (text: string): string => text.replace(/[^\p{L}0-9_]/gu, '_');
        const stem = clean(shortName) || prefix;
        const base = `${/^[\p{L}_]/u.test(stem) ? '' : '_'}${stem}_${clean(copyIn)}`;
        let id = base;
        for (let n = 2; this.used.has(id) || !isElementId(id); n++) id = `${base}_${n}`;
        this.used.add(id);
        return id;
    }
}

// ---------------------------------------------------------------------------
// Step 3: processes, elements and ports
// ---------------------------------------------------------------------------

function register(state: ImportState, element: ImportedElement): void {
    element.process.elements.push(element);
    if (element.amlId && !state.elementByAmlId.has(element.amlId)) {
        state.elementByAmlId.set(element.amlId, element);
    }
}

function readPorts(ie: XmlElement, element: ImportedElement, state: ImportState): void {
    for (const iface of findChildren(ie, 'ExternalInterface')) {
        const port = PORTS_BY_CLASS.get(className(iface.attrs['RefBaseClassPath']));
        const portId = normalizeAmlId(iface.attrs['ID']);
        if (!port || !portId) {
            continue;
        }
        state.portById.set(portId, {
            element,
            port,
            coordinate: pointOf(attributeOf(iface, PORT_COORDINATE)),
            waypoints: numberedPoints(iface, WAYPOINT_PREFIX),
        });
    }
}

/**
 * Start a process and enter it in the model: as the block of the operator it
 * details, as a system, or as nothing for the elements outside every system.
 */
function openProcess(processNode: XmlElement, state: ImportState): ImportedProcess {
    const { model } = state;
    const name = cleanLabel(processNode.attrs['Name'] ?? '') || 'Process';
    const isSubProcess = hasRefObj(processNode);
    const outsideSystems =
        !isSubProcess && valueOf(attributeOf(processNode, NO_SYSTEM_ATTRIBUTE)) === 'true';
    const details = refObjOf(processNode);
    // The operator is read already: its process comes earlier in the order.
    const operator = state.tree.detailsKnownOperator(processNode)
        ? state.elementByAmlId.get(details)
        : undefined;
    // An operator has one sub-process: the first that names it.
    const detailed =
        isSubProcess &&
        operator?.kind === 'processOperator' &&
        !(model.subProcesses ?? []).some((sub) => sub.operatorId === operator.id)
            ? operator
            : undefined;

    let systemId: string | undefined;
    if (detailed) {
        systemId = detailed.id;
        (model.subProcesses ??= []).push({ operatorId: detailed.id });
    } else {
        if (!outsideSystems) {
            systemId = `${GENERATED_SYSTEM_PREFIX}${model.systemLimits.length + 1}`;
            model.systemLimits.push({
                id: systemId,
                identification: { uniqueIdent: systemId, longName: name },
                label: name,
            });
        }
        if (isSubProcess) {
            state.looseSubProcesses.push(name);
        }
    }
    const process: ImportedProcess = {
        systemId,
        name,
        isSubProcess,
        details,
        outer: detailed?.process,
        elements: [],
        paths: new Map(),
        pathMissing: false,
    };
    state.processes.push(process);
    return process;
}

/**
 * A copy of a state of an outer level: its ports and its place in this drawing
 * count, the state itself is the one it is a view of.
 */
function readCopy(
    ie: XmlElement,
    original: ImportedElement,
    process: ImportedProcess,
    state: ImportState,
): void {
    const copy: ImportedElement = {
        id: original.id,
        amlId: normalizeAmlId(ie.attrs['ID']),
        kind: 'state',
        process,
        bounds: boundsOf(ie),
        refObj: '',
        isCopy: true,
    };
    register(state, copy);
    readPorts(ie, copy, state);
    // A copy may repeat the characteristics of its state. Where it says
    // something else, that is lost: the state is one object.
    const onCopy = readCharacteristics(ie, original.id);
    if (
        onCopy.length > 0 &&
        !sameCharacteristics(onCopy, state.characteristics.get(original.id) ?? [])
    ) {
        state.differingCopies++;
    }
}

function readCrossFlowNote(ie: XmlElement): CrossFlowNote | undefined {
    const note = attributeOf(ie, CROSS_FLOW_ATTRIBUTE);
    const direction = valueOf(note);
    if (!note || (direction !== CROSS_FLOW_INCOMING && direction !== CROSS_FLOW_OUTGOING)) {
        return undefined;
    }
    const flowType = valueOf(attributeOf(note, CROSS_FLOW_TYPE));
    return {
        outgoing: direction === CROSS_FLOW_OUTGOING,
        order: numberOf(attributeOf(note, CROSS_FLOW_ORDER)),
        flowType: FLOW_TYPES.has(flowType) ? (flowType as FlowType) : 'flow',
        path: numberedPoints(note, CROSS_FLOW_POINT_PREFIX),
    };
}

/** Enter a state, process operator or technical resource in the model. */
function addToModel(
    ie: XmlElement,
    cls: string,
    id: string,
    process: ImportedProcess,
    model: ProcessModel,
): void {
    const ident = attributeOf(ie, IDENTIFICATION);
    const shortName = valueOf(attributeOf(ident, SHORT_NAME));
    const label =
        cleanLabel(valueOf(attributeOf(ident, LONG_NAME))) ||
        cleanLabel(ie.attrs['Name'] ?? '') ||
        cleanLabel(shortName);
    const base = {
        id,
        identification: {
            uniqueIdent: id,
            longName: label || id,
            shortName: shortName || undefined,
            versionNumber: valueOf(attributeOf(ident, VERSION_NUMBER)) || undefined,
            revisionNumber: valueOf(attributeOf(ident, REVISION_NUMBER)) || undefined,
        },
        label: label || id,
        systemId: process.systemId,
    };
    const stateType = STATE_TYPES.get(cls);
    if (stateType !== undefined) {
        const placement = valueOf(attributeOf(ie, PLACEMENT_ATTRIBUTE));
        model.states.push({
            ...base,
            stateType,
            ...(PLACEMENTS.has(placement) ? { placement: placement as StatePlacement } : {}),
        });
    } else if (cls === PROCESS_OPERATOR_CLASS) {
        model.processOperators.push(base);
    } else {
        model.technicalResources.push(base);
    }
}

/** Read an element of its own: into the model, with its ports. */
function readElement(
    processNode: XmlElement,
    ie: XmlElement,
    cls: string,
    process: ImportedProcess,
    state: ImportState,
): void {
    const { kind, prefix } = kindOf(cls);
    // A boundary state that is no view of a state around it stays an element
    // of its own, named after its sub-process.
    const keptCopy =
        state.tree.isBoundaryCopy(processNode, ie) &&
        state.tree.viewOf(processNode, ie) === undefined;
    const id = state.ids.make(shortNameOf(ie), prefix, keptCopy ? process.name : undefined);
    addToModel(ie, cls, id, process, state.model);

    const element: ImportedElement = {
        id,
        amlId: normalizeAmlId(ie.attrs['ID']),
        kind,
        process,
        bounds: boundsOf(ie),
        refObj: kind === 'state' ? refObjOf(ie) : '',
    };
    const crossFlow = readCrossFlowNote(ie);
    if (crossFlow) element.crossFlow = crossFlow;
    register(state, element);

    const characteristics = readCharacteristics(ie, id);
    if (characteristics.length > 0) {
        state.characteristics.set(id, characteristics);
        (state.model.characteristics ??= []).push(...characteristics);
    }
    readPorts(ie, element, state);
}

function readProcess(processNode: XmlElement, state: ImportState): void {
    const process = openProcess(processNode, state);
    for (const ie of findChildren(processNode, 'InternalElement')) {
        const cls = fpdClass(ie);
        if (cls === SYSTEM_LIMIT_CLASS) {
            if (process.systemId !== undefined) {
                process.limitBounds ??= boundsOf(ie);
            }
            continue;
        }
        if (cls === undefined || cls === PROCESS_CLASS) {
            continue;
        }
        // Only the block of an operator holds copies of states around it.
        const viewed = process.outer ? state.tree.viewOf(processNode, ie) : undefined;
        const original = viewed !== undefined ? state.elementByAmlId.get(viewed) : undefined;
        if (original?.kind === 'state') {
            readCopy(ie, original, process, state);
        } else {
            readElement(processNode, ie, cls, process, state);
        }
    }
}

// ---------------------------------------------------------------------------
// Step 4: links become flows and usages
// ---------------------------------------------------------------------------

function collectLinks(root: XmlElement): XmlElement[] {
    const links: XmlElement[] = [];
    const collect = (parent: XmlElement): void => {
        links.push(...findChildren(parent, 'InternalLink'));
        for (const ie of findChildren(parent, 'InternalElement')) {
            collect(ie);
        }
    };
    for (const hierarchy of findChildren(root, 'InstanceHierarchy')) {
        collect(hierarchy);
    }
    return links;
}

/** Whether `outer` stands around the sub-process `process`, however far out. */
function isOuterOf(outer: ImportedProcess, process: ImportedProcess): boolean {
    for (let p = process.outer; p; p = p.outer) {
        if (p === outer) return true;
    }
    return false;
}

/**
 * The process a link belongs to. A link normally stays inside one process. One
 * that joins a state with an element of a sub-process further in belongs to
 * that sub-process: it uses the state of the outer level directly, without a
 * copy of it (`reachesOut`). Undefined for any other link between two processes.
 */
function processOfLink(
    a: ImportedPort,
    b: ImportedPort,
): { process: ImportedProcess; reachesOut: boolean } | undefined {
    if (a.element.process === b.element.process) {
        return { process: a.element.process, reachesOut: false };
    }
    const inner = [a, b].find((end) => {
        const other = end === a ? b : a;
        return (
            other.element.kind === 'state' && isOuterOf(other.element.process, end.element.process)
        );
    });
    return inner ? { process: inner.element.process, reachesOut: true } : undefined;
}

/**
 * Enter the connection between two ports of the same kind in the model.
 *
 * @returns Its id; undefined when it was skipped: a second link for the same
 *   connection, or a usage that does not join an operator and a resource.
 */
function addConnection(
    linkName: string,
    from: ImportedPort,
    to: ImportedPort,
    process: ImportedProcess,
    seen: Set<string>,
    state: ImportState,
): string | undefined {
    const { model } = state;
    const kind = from.port.kind;
    if (kind === 'usage') {
        const operator = [from, to].find((p) => p.element.kind === 'processOperator');
        const resource = [from, to].find((p) => p.element.kind === 'technicalResource');
        if (!operator || !resource) {
            state.warnings.push(
                `Link '${linkName}' skipped: a usage joins a process operator and a technical resource`,
            );
            return undefined;
        }
        const key = `${process.systemId ?? ''}: ${operator.element.id} <..> ${resource.element.id}`;
        if (seen.has(key)) return undefined;
        seen.add(key);
        const id = `usage_${model.usages.length + 1}`;
        model.usages.push({
            id,
            processOperatorRef: operator.element.id,
            technicalResourceRef: resource.element.id,
            systemId: process.systemId,
        });
        return id;
    }
    const key = `${process.systemId ?? ''}: ${from.element.id} ${kind} ${to.element.id}`;
    if (seen.has(key)) return undefined;
    seen.add(key);
    const id = `flow_${model.flows.length + 1}`;
    model.flows.push({
        id,
        sourceRef: from.element.id,
        targetRef: to.element.id,
        flowType: kind,
        systemId: process.systemId,
    });
    return id;
}

function readLink(link: XmlElement, seen: Set<string>, state: ImportState): void {
    const a = state.portById.get(normalizeAmlId(link.attrs['RefPartnerSideA']));
    const b = state.portById.get(normalizeAmlId(link.attrs['RefPartnerSideB']));
    const linkName = link.attrs['Name'] ?? '';
    if (!a && !b) {
        return; // a link of some other model in the same document
    }
    if (!a || !b) {
        state.foreignLinks++;
        return;
    }
    if (a.port.kind !== b.port.kind) {
        state.warnings.push(`Link '${linkName}' skipped: it joins ports of different kinds`);
        return;
    }
    const owner = processOfLink(a, b);
    if (!owner) {
        state.warnings.push(`Link '${linkName}' skipped: it joins two processes`);
        return;
    }
    // Side A is where the connection leaves; tolerate files that swap the sides.
    const swapped = a.port.direction === 'in' && b.port.direction === 'out';
    const [from, to] = swapped ? [b, a] : [a, b];
    const connectionId = addConnection(linkName, from, to, owner.process, seen, state);
    if (connectionId === undefined) {
        return;
    }
    // The ends of a link that reaches out lie in two drawings: no path.
    if (from.coordinate && to.coordinate && !owner.reachesOut) {
        owner.process.paths.set(connectionId, [from.coordinate, ...from.waypoints, to.coordinate]);
    } else {
        owner.process.pathMissing = true;
    }
}

function readLinks(root: XmlElement, state: ImportState): void {
    const { processes, portById } = state;
    // Connections follow the order of their processes (the sort is stable), which
    // is the order the FPD text is written in. A link between two processes
    // goes with the later one: sub-processes come after the processes around them.
    const processRank = (link: XmlElement): number => {
        const ends = [link.attrs['RefPartnerSideA'], link.attrs['RefPartnerSideB']]
            .map((id) => portById.get(normalizeAmlId(id)))
            .filter((port): port is ImportedPort => port !== undefined);
        return ends.length > 0
            ? Math.max(...ends.map((port) => processes.indexOf(port.element.process)))
            : processes.length;
    };
    const links = collectLinks(root).sort((x, y) => processRank(x) - processRank(y));
    const seen = new Set<string>();
    for (const link of links) {
        readLink(link, seen, state);
    }
}

// ---------------------------------------------------------------------------
// Step 5: the same state in two processes (refObj) becomes a cross-system flow
// ---------------------------------------------------------------------------

interface StateUse {
    /** Whether a flow of its process ends in the state. */
    produced: boolean;
    /** Whether a flow of its process starts from the state. */
    consumed: boolean;
}

/**
 * Direction of the flow that a `refObj` between two states stands for, where the
 * document does not say. The referring state normally receives the object. It
 * hands it back to the state it refers to when it is purely an output of its own
 * process, and that process is a sub-process or the other state is not likewise
 * purely an output.
 */
function handsBack(referrer: StateUse, origin: StateUse, referrerInSubProcess: boolean): boolean {
    const pureOutput = (s: StateUse): boolean => s.produced && !s.consumed;
    return pureOutput(referrer) && (referrerInSubProcess || !pureOutput(origin));
}

interface CrossingFlow {
    sourceRef: string;
    targetRef: string;
    order?: number;
    flowType: FlowType;
    path?: LayoutPoint[];
    ends: ImportedProcess[];
}

/** The flows that the references between states of different processes stand for. */
function findCrossingFlows(state: ImportState): CrossingFlow[] {
    const { model, elementByAmlId } = state;
    const hasIncoming = new Set(model.flows.map((f) => f.targetRef));
    const hasOutgoing = new Set(model.flows.map((f) => f.sourceRef));
    const inside = new Set(model.flows.map((f) => `${f.sourceRef}>${f.targetRef}`));
    const use = (id: string): StateUse => ({
        produced: hasIncoming.has(id),
        consumed: hasOutgoing.has(id),
    });
    const crossing: CrossingFlow[] = [];
    for (const process of state.processes) {
        for (const element of process.elements) {
            if (!element.refObj) continue;
            const origin = elementByAmlId.get(element.refObj);
            if (!origin || origin.kind !== 'state' || origin.process === process) {
                continue;
            }
            // A sub-process returns what its process operator produces and receives
            // what that operator consumes; this holds even while it is still empty.
            const operator = elementByAmlId.get(process.details);
            const made = operator !== undefined && inside.has(`${operator.id}>${origin.id}`);
            const taken = operator !== undefined && inside.has(`${origin.id}>${operator.id}`);
            const back = element.crossFlow
                ? element.crossFlow.outgoing
                : made !== taken
                  ? made
                  : handsBack(use(element.id), use(origin.id), process.isSubProcess);
            const [sourceRef, targetRef] = back ? [element.id, origin.id] : [origin.id, element.id];
            crossing.push({
                sourceRef,
                targetRef,
                order: element.crossFlow?.order,
                flowType: element.crossFlow?.flowType ?? 'flow',
                path: element.crossFlow?.path,
                ends: [process, origin.process],
            });
        }
    }
    return crossing;
}

/**
 * Enter the flows between processes in the model, after all others.
 *
 * @returns Flow id -> the drawn line, for the flows that come with one.
 */
function addCrossingFlows(state: ImportState): Map<string, CrossPath> {
    const { model } = state;
    const crossing = findCrossingFlows(state);
    // Which of the two states carries the reference must not decide the order of
    // the flows: ours say where they stood, the others follow their states.
    const position = new Map<string, number>();
    for (const process of state.processes) {
        for (const element of process.elements) {
            if (!element.isCopy) position.set(element.id, position.size);
        }
    }
    const rank = (id: string): number => position.get(id) ?? 0;
    crossing.sort(
        (a, b) =>
            (a.order ?? Infinity) - (b.order ?? Infinity) ||
            rank(a.targetRef) - rank(b.targetRef) ||
            rank(a.sourceRef) - rank(b.sourceRef),
    );
    const crossPaths = new Map<string, CrossPath>();
    for (const { sourceRef, targetRef, flowType, path, ends } of crossing) {
        const id = `flow_${model.flows.length + 1}`;
        if (path && path.length >= 2) crossPaths.set(id, { path, ends });
        model.flows.push({ id, sourceRef, targetRef, flowType });
    }
    return crossPaths;
}

// ---------------------------------------------------------------------------
// Step 6: what was left behind
// ---------------------------------------------------------------------------

function collectWarnings(state: ImportState): string[] {
    const warnings = [...state.warnings];
    const loose = state.looseSubProcesses;
    if (loose.length > 0) {
        warnings.push(
            `${loose.length} sub-process(es) ` +
                `(${loose.map((n) => `'${n}'`).join(', ')}) were imported as separate ` +
                `systems: the process operator they detail is not a process operator of this ` +
                `document, or already has a sub-process`,
        );
    }
    if (state.differingCopies > 0) {
        warnings.push(
            `${state.differingCopies} state(s) carry other characteristics in a sub-process ` +
                `than on the level they come from: those of the sub-process were not imported`,
        );
    }
    if (state.foreignLinks > 0) {
        warnings.push(
            `${state.foreignLinks} link(s) to elements outside the process description ` +
                `were not imported`,
        );
    }
    return warnings;
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/** Whether the text is a CAEX / AutomationML document. */
export function isAmlContent(content: string): boolean {
    return /<CAEXFile[\s>]/.test(content.slice(0, 4096));
}

/**
 * Import an AutomationML document.
 *
 * @returns The parsed model, the FPD source text generated from it, and
 *   warnings about content that could not be taken over.
 */
export function importAml(content: string): {
    model: ProcessModel;
    source: string;
    warnings: string[];
} {
    const root = readDocument(content);
    const { processNodes, hierarchyName } = findProcesses(root);
    if (processNodes.length === 0) {
        throw new Error(
            'No FPD process found: the document contains no element of class FPD_Process ' +
                '(VDI_FPD_SystemUnitClassLib)',
        );
    }
    // Our own exports spread the systems over several hierarchies and keep the
    // document title in the file header; elsewhere the hierarchy is the title.
    const origin = ownOrigin(root);
    const model = createProcessModel();
    model.title =
        cleanLabel(origin?.attrs['OriginProjectTitle'] ?? '') ||
        cleanLabel(hierarchyName ?? '') ||
        'Untitled Process';

    const tree = new ProcessTree(processNodes);
    const state: ImportState = {
        tree,
        ids: new ElementIds(collectShortNames(tree)),
        model,
        processes: [],
        elementByAmlId: new Map(),
        portById: new Map(),
        warnings: [],
        looseSubProcesses: [],
        characteristics: new Map(),
        differingCopies: 0,
        foreignLinks: 0,
    };
    for (const processNode of tree.processNodes) {
        readProcess(processNode, state);
    }
    readLinks(root, state);
    const crossPaths = addCrossingFlows(state);
    // Our own exports draw all processes on one shared surface.
    const layout = buildLayout(state.processes, model.flows, crossPaths, origin !== undefined);
    if (layout) model.layout = layout;

    return { model, source: exportText(model), warnings: collectWarnings(state) };
}
