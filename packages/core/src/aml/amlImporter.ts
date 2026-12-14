/**
 * AutomationML importer for documents modelled with the VDI_FPD domain library
 * (CAEX 3.0), as written by the AutomationML Editor with its FPD plugin, by
 * the fpb-aml-mapper, and by this editor's own exporter.
 *
 * Every FPD_Process becomes a `system` block, except the one this editor's
 * exporter writes around elements that stand outside every system. What the FPD text cannot hold yet
 * is reported as a warning instead of being dropped silently: decomposition
 * (a process that details an operator) and characteristics.
 *
 * Class paths are matched by their class name only, so files that embed the
 * library and files that reference it through an alias read the same. IDs are
 * compared without braces and case, since tools differ in how they write them.
 */

import type { Bounds, FlowType, LayoutPoint, StatePlacement, StateType } from '../models/fpdModel';
import { createModelLayout } from '../models/fpdModel';
import { ProcessModel, createProcessModel } from '../models/processModel';
import { exportText } from '../export/textExporter';
import { KEYWORDS } from '../parser/syntax';
import { XmlElement, parseXml, findChildren } from '../xml/miniXml';
import {
    AML_ORIGIN_ID,
    CROSS_FLOW_ATTRIBUTE,
    NO_SYSTEM_ATTRIBUTE,
    PLACEMENT_ATTRIBUTE,
} from './amlExporter';
import { normalizeAmlId } from './amlIds';

type ElementKind = 'state' | 'processOperator' | 'technicalResource';

const STATE_TYPES: Record<string, StateType> = {
    FPD_Product: 'product',
    FPD_Energy: 'energy',
    FPD_Information: 'information',
};

const FPD_CLASSES = new Set([
    'FPD_Process',
    'FPD_SystemLimit',
    'FPD_ProcessOperator',
    'FPD_TechnicalResource',
    ...Object.keys(STATE_TYPES),
]);

interface PortClass {
    kind: FlowType | 'usage';
    direction: 'out' | 'in' | 'both';
}

const PORT_CLASSES: Record<string, PortClass> = {
    FPD_FlowOut: { kind: 'flow', direction: 'out' },
    FPD_FlowIn: { kind: 'flow', direction: 'in' },
    FPD_ParallelFlowOut: { kind: 'parallelFlow', direction: 'out' },
    FPD_ParallelFlowIn: { kind: 'parallelFlow', direction: 'in' },
    FPD_AlternativeFlowOut: { kind: 'alternativeFlow', direction: 'out' },
    FPD_AlternativeFlowIn: { kind: 'alternativeFlow', direction: 'in' },
    FPD_Usage: { kind: 'usage', direction: 'both' },
};

/** Horizontal gap between two imported processes on the shared drawing surface. */
const PROCESS_GAP = 120;

const PLACEMENTS: ReadonlySet<string> = new Set([
    'boundary',
    'boundary-top',
    'boundary-bottom',
    'boundary-left',
    'boundary-right',
    'internal',
]);

// ---------------------------------------------------------------------------
// CAEX helpers
// ---------------------------------------------------------------------------

/** `Lib/Class`, `alias@Lib/Parent/Class` -> `Class` */
function className(path: string | undefined): string {
    if (!path) return '';
    const slash = path.lastIndexOf('/');
    return slash >= 0 ? path.substring(slash + 1) : path;
}

/** The FPD class of an InternalElement: from its SystemUnitClass, else from its roles. */
function fpdClass(ie: XmlElement): string | undefined {
    const fromClass = className(ie.attrs['RefBaseSystemUnitPath']);
    if (FPD_CLASSES.has(fromClass)) return fromClass;
    for (const role of findChildren(ie, 'RoleRequirements')) {
        const fromRole = className(role.attrs['RefBaseRoleClassPath']);
        if (FPD_CLASSES.has(fromRole)) return fromRole;
    }
    return undefined;
}

function attributeOf(parent: XmlElement | undefined, name: string): XmlElement | undefined {
    return parent?.children.find((c) => c.tag === 'Attribute' && c.attrs['Name'] === name);
}

function valueOf(attr: XmlElement | undefined): string {
    const value = attr?.children.find((c) => c.tag === 'Value');
    return value ? value.text.trim() : '';
}

function numberOf(attr: XmlElement | undefined): number | undefined {
    const text = valueOf(attr);
    if (text === '') return undefined;
    const n = Number(text);
    return Number.isFinite(n) ? n : undefined;
}

function pointOf(attr: XmlElement | undefined): LayoutPoint | undefined {
    const x = numberOf(attributeOf(attr, 'x'));
    const y = numberOf(attributeOf(attr, 'y'));
    return x !== undefined && y !== undefined ? [x, y] : undefined;
}

function boundsOf(ie: XmlElement): Bounds | undefined {
    const view = attributeOf(ie, 'ViewInformation');
    const position = pointOf(attributeOf(view, 'position'));
    const width = numberOf(attributeOf(view, 'width'));
    const height = numberOf(attributeOf(view, 'height'));
    if (!position || width === undefined || height === undefined || width <= 0 || height <= 0) {
        return undefined;
    }
    return { x: position[0], y: position[1], width, height };
}

/** Labels are single-line in the FPD text and cannot contain a double quote. */
/** The points of the attributes `<prefix>1`, `<prefix>2`, … of `parent`, in order. */
function numbered(parent: XmlElement, prefix: string): LayoutPoint[] {
    return parent.children
        .filter(
            (c) =>
                c.tag === 'Attribute' &&
                (c.attrs['Name'] ?? '').startsWith(prefix) &&
                /^\d+$/.test(c.attrs['Name'].substring(prefix.length)),
        )
        .map((c) => ({
            index: Number(c.attrs['Name'].substring(prefix.length)),
            point: pointOf(attributeOf(c, 'position')),
        }))
        .sort((a, b) => a.index - b.index)
        .map((w) => w.point)
        .filter((p): p is LayoutPoint => p !== undefined);
}

/**
 * Direction of the flow that a `refObj` between two states stands for, where the
 * document does not say. The referring state normally receives the object. It
 * hands it back to the state it refers to when it is purely an output of its own
 * process, and that process is a sub-process or the other state is not likewise
 * purely an output.
 */
function handsBack(
    referrer: { produced: boolean; consumed: boolean },
    origin: { produced: boolean; consumed: boolean },
    referrerInSubProcess: boolean,
): boolean {
    const pureOutput = (s: { produced: boolean; consumed: boolean }): boolean =>
        s.produced && !s.consumed;
    return pureOutput(referrer) && (referrerInSubProcess || !pureOutput(origin));
}

function cleanLabel(text: string): string {
    return text.replace(/\s+/g, ' ').replace(/"/g, "'").trim();
}

// ---------------------------------------------------------------------------
// Intermediate records
// ---------------------------------------------------------------------------

interface ImportedElement {
    id: string;
    amlId: string;
    kind: ElementKind;
    process: ImportedProcess;
    bounds?: Bounds;
    /** refObj of a state: the object this state is another view of. */
    refObj: string;
    /** Our own note on that reference: direction and drawn line of the flow. */
    crossFlow?: { outgoing: boolean; order?: number; flowType: FlowType; path: LayoutPoint[] };
}

const FLOW_TYPES: ReadonlySet<string> = new Set(['flow', 'parallelFlow', 'alternativeFlow']);

interface ImportedProcess {
    /** Undefined for the elements that stand outside every system. */
    systemId: string | undefined;
    name: string;
    isSubProcess: boolean;
    /** AML id of the process operator a sub-process details. */
    details: string;
    limitBounds?: Bounds;
    elements: ImportedElement[];
    /** Connection id -> path in the process's own coordinates. */
    paths: Map<string, LayoutPoint[]>;
    /** Whether a connection of this process came without a complete path. */
    pathMissing: boolean;
}

interface ImportedPort {
    element: ImportedElement;
    port: PortClass;
    coordinate?: LayoutPoint;
    waypoints: LayoutPoint[];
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

    const model = createProcessModel();
    const warnings: string[] = [];

    // --- Collect the processes, wherever they sit in the hierarchies ---
    const processNodes: XmlElement[] = [];
    let title: string | undefined;
    const collect = (parent: XmlElement, hierarchyName: string): void => {
        for (const ie of findChildren(parent, 'InternalElement')) {
            if (fpdClass(ie) === 'FPD_Process') {
                processNodes.push(ie);
                title ??= hierarchyName;
            }
            collect(ie, hierarchyName);
        }
    };
    for (const hierarchy of findChildren(root, 'InstanceHierarchy')) {
        collect(hierarchy, hierarchy.attrs['Name'] ?? '');
    }
    if (processNodes.length === 0) {
        throw new Error(
            'No FPD process found: the document contains no element of class FPD_Process ' +
                '(VDI_FPD_SystemUnitClassLib)',
        );
    }
    // Our own exports spread the systems over several hierarchies and keep the
    // document title in the file header; elsewhere the hierarchy is the title.
    const origin = findChildren(root, 'SourceDocumentInformation').find(
        (info) => info.attrs['OriginID'] === AML_ORIGIN_ID,
    );
    model.title =
        cleanLabel(origin?.attrs['OriginProjectTitle'] ?? '') ||
        cleanLabel(title ?? '') ||
        'Untitled Process';

    // Processes that stand for themselves come first, the sub-processes that
    // detail one of their operators after them (the sort is stable).
    processNodes.sort(
        (a, b) =>
            Number(valueOf(attributeOf(a, 'refObj')) !== '') -
            Number(valueOf(attributeOf(b, 'refObj')) !== ''),
    );

    // --- Ids for the FPD text ---
    // The short names serve as ids when all of them can: valid identifiers, no
    // two alike. Otherwise every element gets a generated id (P1, PO1, ...), so
    // a document does not end up with a mix of both.
    // A boundary state of a sub-process is a copy of a state of the parent and
    // carries its short name; it does not count here and gets the short name
    // with the sub-process's name attached.
    const isIdentifier = (text: string): boolean =>
        /^[\p{L}_][\p{L}0-9_]*$/u.test(text) && !KEYWORDS.has(text);
    const isSubProcessNode = (processNode: XmlElement): boolean =>
        valueOf(attributeOf(processNode, 'refObj')) !== '';
    const isBoundaryCopy = (processNode: XmlElement, ie: XmlElement): boolean =>
        isSubProcessNode(processNode) && valueOf(attributeOf(ie, 'refObj')) !== '';
    const shortNames: string[] = [];
    for (const processNode of processNodes) {
        for (const ie of findChildren(processNode, 'InternalElement')) {
            const cls = fpdClass(ie);
            if (
                cls !== undefined &&
                cls !== 'FPD_Process' &&
                cls !== 'FPD_SystemLimit' &&
                !isBoundaryCopy(processNode, ie)
            ) {
                shortNames.push(
                    valueOf(attributeOf(attributeOf(ie, 'Identification'), 'shortName')),
                );
            }
        }
    }
    const useShortNames =
        shortNames.every(isIdentifier) && new Set(shortNames).size === shortNames.length;
    const counters: Record<string, number> = {};
    const usedIds = new Set<string>(useShortNames ? shortNames : []);
    const makeId = (shortName: string, prefix: string, copyIn?: string): string => {
        if (useShortNames && copyIn === undefined) {
            return shortName;
        }
        if (useShortNames) {
            // The short name of a copy was not checked above: make an identifier
            // of it, whatever it is, so the search below always ends.
            const clean = (text: string): string => text.replace(/[^\p{L}0-9_]/gu, '_');
            const stem = clean(shortName) || prefix;
            const base = `${/^[\p{L}_]/u.test(stem) ? '' : '_'}${stem}_${clean(copyIn!)}`;
            let id = base;
            for (let n = 2; usedIds.has(id) || KEYWORDS.has(id); n++) id = `${base}_${n}`;
            usedIds.add(id);
            return id;
        }
        counters[prefix] = (counters[prefix] ?? 0) + 1;
        return `${prefix}${counters[prefix]}`;
    };

    // --- Elements and ports ---
    const processes: ImportedProcess[] = [];
    const elementByAmlId = new Map<string, ImportedElement>();
    const portById = new Map<string, ImportedPort>();
    let withCharacteristics = 0;
    const subProcessNames: string[] = [];

    let systemCount = 0;
    for (const processNode of processNodes) {
        const name = cleanLabel(processNode.attrs['Name'] ?? '') || 'Process';
        const isSubProcess = isSubProcessNode(processNode);
        const outsideSystems =
            !isSubProcess && valueOf(attributeOf(processNode, NO_SYSTEM_ATTRIBUTE)) === 'true';
        const process: ImportedProcess = {
            systemId: outsideSystems ? undefined : `system_${++systemCount}`,
            name,
            isSubProcess,
            details: normalizeAmlId(valueOf(attributeOf(processNode, 'refObj'))),
            elements: [],
            paths: new Map(),
            pathMissing: false,
        };
        processes.push(process);
        if (process.isSubProcess) {
            subProcessNames.push(name);
        }
        if (process.systemId !== undefined) {
            model.systemLimits.push({
                id: process.systemId,
                identification: { uniqueIdent: process.systemId, longName: name },
                label: name,
            });
        }

        for (const ie of findChildren(processNode, 'InternalElement')) {
            const cls = fpdClass(ie);
            if (cls === 'FPD_SystemLimit') {
                if (process.systemId !== undefined) {
                    process.limitBounds ??= boundsOf(ie);
                }
                continue;
            }
            if (cls === undefined || cls === 'FPD_Process') {
                continue;
            }

            const ident = attributeOf(ie, 'Identification');
            const shortName = valueOf(attributeOf(ident, 'shortName'));
            const longName = valueOf(attributeOf(ident, 'longName'));
            const label =
                cleanLabel(longName) || cleanLabel(ie.attrs['Name'] ?? '') || cleanLabel(shortName);
            const versionNumber = valueOf(attributeOf(ident, 'versionNumber')) || undefined;
            const revisionNumber = valueOf(attributeOf(ident, 'revisionNumber')) || undefined;

            let kind: ElementKind;
            let prefix: string;
            if (cls in STATE_TYPES) {
                kind = 'state';
                prefix = cls === 'FPD_Product' ? 'P' : cls === 'FPD_Energy' ? 'E' : 'I';
            } else if (cls === 'FPD_ProcessOperator') {
                kind = 'processOperator';
                prefix = 'PO';
            } else {
                kind = 'technicalResource';
                prefix = 'TR';
            }
            const id = makeId(
                shortName,
                prefix,
                isBoundaryCopy(processNode, ie) ? process.name : undefined,
            );
            const identification = {
                uniqueIdent: id,
                longName: label || id,
                shortName: shortName || undefined,
                versionNumber,
                revisionNumber,
            };
            const base = {
                id,
                identification,
                label: label || id,
                systemId: process.systemId,
            };
            if (kind === 'state') {
                const placement = valueOf(attributeOf(ie, PLACEMENT_ATTRIBUTE));
                model.states.push({
                    ...base,
                    stateType: STATE_TYPES[cls],
                    ...(PLACEMENTS.has(placement)
                        ? { placement: placement as StatePlacement }
                        : {}),
                });
            } else if (kind === 'processOperator') {
                model.processOperators.push(base);
            } else {
                model.technicalResources.push(base);
            }

            const element: ImportedElement = {
                id,
                amlId: normalizeAmlId(ie.attrs['ID']),
                kind,
                process,
                bounds: boundsOf(ie),
                refObj: kind === 'state' ? normalizeAmlId(valueOf(attributeOf(ie, 'refObj'))) : '',
            };
            const crossFlow = attributeOf(ie, CROSS_FLOW_ATTRIBUTE);
            const direction = valueOf(crossFlow);
            if (crossFlow && (direction === 'incoming' || direction === 'outgoing')) {
                const flowType = valueOf(attributeOf(crossFlow, 'Type'));
                element.crossFlow = {
                    outgoing: direction === 'outgoing',
                    order: numberOf(attributeOf(crossFlow, 'Order')),
                    flowType: FLOW_TYPES.has(flowType) ? (flowType as FlowType) : 'flow',
                    path: numbered(crossFlow, 'Point_'),
                };
            }
            process.elements.push(element);
            if (element.amlId && !elementByAmlId.has(element.amlId)) {
                elementByAmlId.set(element.amlId, element);
            }

            const characteristics = attributeOf(ie, 'Characteristics');
            if (characteristics?.children.some((c) => c.tag === 'Attribute')) {
                withCharacteristics++;
            }

            for (const iface of findChildren(ie, 'ExternalInterface')) {
                const port = PORT_CLASSES[className(iface.attrs['RefBaseClassPath'])];
                const portId = normalizeAmlId(iface.attrs['ID']);
                if (!port || !portId) {
                    continue;
                }
                const waypoints = numbered(iface, 'Waypoint_');
                portById.set(portId, {
                    element,
                    port,
                    coordinate: pointOf(attributeOf(iface, 'PortCoordinate')),
                    waypoints,
                });
            }
        }
    }

    // --- Connections ---
    let flowCount = 0;
    let usageCount = 0;
    let foreignLinks = 0;
    const seenConnections = new Set<string>();

    const links: XmlElement[] = [];
    const collectLinks = (parent: XmlElement): void => {
        links.push(...findChildren(parent, 'InternalLink'));
        for (const ie of findChildren(parent, 'InternalElement')) {
            collectLinks(ie);
        }
    };
    for (const hierarchy of findChildren(root, 'InstanceHierarchy')) {
        collectLinks(hierarchy);
    }

    // Connections follow the order of their processes (the sort is stable), which
    // is the order the FPD text is written in.
    const processRank = (link: XmlElement): number => {
        const port =
            portById.get(normalizeAmlId(link.attrs['RefPartnerSideA'])) ??
            portById.get(normalizeAmlId(link.attrs['RefPartnerSideB']));
        return port ? processes.indexOf(port.element.process) : processes.length;
    };
    links.sort((x, y) => processRank(x) - processRank(y));

    for (const link of links) {
        const a = portById.get(normalizeAmlId(link.attrs['RefPartnerSideA']));
        const b = portById.get(normalizeAmlId(link.attrs['RefPartnerSideB']));
        const linkName = link.attrs['Name'] ?? '';
        if (!a && !b) {
            continue; // a link of some other model in the same document
        }
        if (!a || !b) {
            foreignLinks++; // an FPD element linked to something outside the FPD model
            continue;
        }
        if (a.port.kind !== b.port.kind) {
            warnings.push(`Link '${linkName}' skipped: it joins ports of different kinds`);
            continue;
        }
        if (a.element.process !== b.element.process) {
            warnings.push(`Link '${linkName}' skipped: it joins two processes`);
            continue;
        }
        const process = a.element.process;

        // Side A is where the connection leaves; tolerate files that swap the sides.
        let from = a;
        let to = b;
        if (a.port.direction === 'in' && b.port.direction === 'out') {
            from = b;
            to = a;
        }
        const path: LayoutPoint[] | undefined =
            from.coordinate && to.coordinate
                ? [from.coordinate, ...from.waypoints, to.coordinate]
                : undefined;

        let connectionId: string;
        if (a.port.kind === 'usage') {
            const operator = [a, b].find((p) => p.element.kind === 'processOperator');
            const resource = [a, b].find((p) => p.element.kind === 'technicalResource');
            if (!operator || !resource) {
                warnings.push(
                    `Link '${linkName}' skipped: a usage joins a process operator and a technical resource`,
                );
                continue;
            }
            const key = `${operator.element.id} <..> ${resource.element.id}`;
            if (seenConnections.has(key)) continue;
            seenConnections.add(key);
            connectionId = `usage_${++usageCount}`;
            model.usages.push({
                id: connectionId,
                processOperatorRef: operator.element.id,
                technicalResourceRef: resource.element.id,
                systemId: process.systemId,
            });
        } else {
            const key = `${from.element.id} ${a.port.kind} ${to.element.id}`;
            if (seenConnections.has(key)) continue;
            seenConnections.add(key);
            connectionId = `flow_${++flowCount}`;
            model.flows.push({
                id: connectionId,
                sourceRef: from.element.id,
                targetRef: to.element.id,
                flowType: a.port.kind,
                systemId: process.systemId,
            });
        }
        if (path) {
            process.paths.set(connectionId, path);
        } else {
            process.pathMissing = true;
        }
    }

    // --- The same state in two processes (refObj) becomes a cross-system flow ---
    const crossPaths = new Map<string, { path: LayoutPoint[]; ends: ImportedProcess[] }>();
    const hasIncoming = new Set(model.flows.map((f) => f.targetRef));
    const hasOutgoing = new Set(model.flows.map((f) => f.sourceRef));
    const inside = new Set(model.flows.map((f) => `${f.sourceRef}>${f.targetRef}`));
    const position = new Map<string, number>();
    for (const process of processes) {
        for (const element of process.elements) position.set(element.id, position.size);
    }
    const crossing: {
        sourceRef: string;
        targetRef: string;
        order?: number;
        flowType: FlowType;
        path?: LayoutPoint[];
        ends: ImportedProcess[];
    }[] = [];
    for (const process of processes) {
        for (const element of process.elements) {
            if (!element.refObj) continue;
            const origin = elementByAmlId.get(element.refObj);
            if (!origin || origin.kind !== 'state' || origin.process === process) {
                continue;
            }
            const use = (id: string): { produced: boolean; consumed: boolean } => ({
                produced: hasIncoming.has(id),
                consumed: hasOutgoing.has(id),
            });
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
    // Which of the two states carries the reference must not decide the order of
    // the flows: ours say where they stood, the others follow their states.
    const rank = (id: string): number => position.get(id) ?? 0;
    crossing.sort(
        (a, b) =>
            (a.order ?? Infinity) - (b.order ?? Infinity) ||
            rank(a.targetRef) - rank(b.targetRef) ||
            rank(a.sourceRef) - rank(b.sourceRef),
    );
    for (const { sourceRef, targetRef, flowType, path, ends } of crossing) {
        const id = `flow_${++flowCount}`;
        if (path && path.length >= 2) crossPaths.set(id, { path, ends });
        model.flows.push({ id, sourceRef, targetRef, flowType });
    }

    // --- Geometry: only when the document places everything ---
    const placed = processes.every(
        (p) => p.elements.every((el) => el.bounds !== undefined) && !p.pathMissing,
    );
    const hasGeometry = processes.some((p) => p.elements.length > 0);
    if (placed && hasGeometry) {
        const layout = createModelLayout();
        // Extent of each process in its own coordinates.
        const extents = processes.map((process) => {
            const xs: number[] = [];
            const ys: number[] = [];
            const extend = (b: Bounds): void => {
                xs.push(b.x, b.x + b.width);
                ys.push(b.y, b.y + b.height);
            };
            if (process.limitBounds) extend(process.limitBounds);
            for (const el of process.elements) extend(el.bounds!);
            for (const path of process.paths.values()) {
                for (const [x, y] of path) {
                    xs.push(x);
                    ys.push(y);
                }
            }
            return xs.length === 0
                ? undefined
                : {
                      minX: Math.min(...xs),
                      maxX: Math.max(...xs),
                      minY: Math.min(...ys),
                      maxY: Math.max(...ys),
                  };
        });
        // Our own exports draw all processes on one shared surface: they stay
        // where they are. Elsewhere each process is a diagram with a coordinate
        // space of its own, and they are put side by side.
        const sharedSurface = origin !== undefined;
        // A sub-process is always a diagram of its own, wherever the file is from.
        const stays = (process: ImportedProcess): boolean => sharedSurface && !process.isSubProcess;
        let nextX: number | undefined;
        let top: number | undefined;
        processes.forEach((process, index) => {
            const extent = extents[index];
            if (!extent || !stays(process)) return;
            nextX = Math.max(nextX ?? -Infinity, extent.maxX + PROCESS_GAP);
            top = Math.min(top ?? Infinity, extent.minY);
        });
        processes.forEach((process, index) => {
            const extent = extents[index];
            if (!extent) return;
            let dx = 0;
            let dy = 0;
            if (!stays(process)) {
                dx = nextX === undefined ? 0 : nextX - extent.minX;
                dy = top === undefined ? 0 : top - extent.minY;
                top ??= extent.minY;
                nextX = extent.maxX + dx + PROCESS_GAP;
            }

            const move = (b: Bounds): Bounds => ({ ...b, x: b.x + dx, y: b.y + dy });
            if (process.limitBounds && process.systemId !== undefined) {
                layout.systems[process.systemId] = move(process.limitBounds);
            }
            for (const el of process.elements) {
                layout.elements[el.id] = move(el.bounds!);
            }
            for (const [id, path] of process.paths) {
                layout.connections[id] = path.map(([x, y]) => [x + dx, y + dy] as LayoutPoint);
            }
        });
        // A line between two processes only makes sense where neither was moved;
        // otherwise it is routed anew.
        for (const [id, { path, ends }] of crossPaths) {
            if (ends.every(stays)) layout.connections[id] = path;
        }
        model.layout = layout;
    }

    // --- What was left behind ---
    if (subProcessNames.length > 0) {
        warnings.push(
            `Decomposition is not supported yet: ${subProcessNames.length} sub-process(es) ` +
                `(${subProcessNames.map((n) => `'${n}'`).join(', ')}) were imported as separate ` +
                `systems, without the link to the process operator they detail`,
        );
    }
    if (withCharacteristics > 0) {
        warnings.push(
            `Characteristics are not supported yet: those of ${withCharacteristics} element(s) ` +
                `were not imported`,
        );
    }
    if (foreignLinks > 0) {
        warnings.push(
            `${foreignLinks} link(s) to elements outside the process description were not imported`,
        );
    }

    const source = exportText(model);
    return { model, source, warnings };
}
