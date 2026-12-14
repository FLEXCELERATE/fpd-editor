/**
 * AutomationML importer for documents modelled with the VDI_FPD domain library
 * (CAEX 3.0), as written by the AutomationML Editor with its FPD plugin, by
 * the fpb-aml-mapper, and by this editor's own exporter.
 *
 * Every FPD_Process becomes a `system` block. What the FPD text cannot hold yet
 * is reported as a warning instead of being dropped silently: decomposition
 * (a process that details an operator) and characteristics.
 *
 * Class paths are matched by their class name only, so files that embed the
 * library and files that reference it through an alias read the same. IDs are
 * compared without braces and case, since tools differ in how they write them.
 */

import type { Bounds, FlowType, LayoutPoint, StateType } from '../models/fpdModel';
import { createModelLayout } from '../models/fpdModel';
import { ProcessModel, createProcessModel } from '../models/processModel';
import { exportText } from '../export/textExporter';
import { KEYWORDS } from '../parser/syntax';
import { XmlElement, parseXml, findChildren } from '../xml/miniXml';
import { AML_ORIGIN_ID } from './amlExporter';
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
}

interface ImportedProcess {
    systemId: string;
    name: string;
    isSubProcess: boolean;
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

    // --- Ids for the FPD text ---
    // The short names serve as ids when all of them can: valid identifiers, no
    // two alike. Otherwise every element gets a generated id (P1, PO1, ...), so
    // a document does not end up with a mix of both.
    const isIdentifier = (text: string): boolean =>
        /^[\p{L}_][\p{L}0-9_]*$/u.test(text) && !KEYWORDS.has(text);
    const shortNames: string[] = [];
    for (const processNode of processNodes) {
        for (const ie of findChildren(processNode, 'InternalElement')) {
            const cls = fpdClass(ie);
            if (cls !== undefined && cls !== 'FPD_Process' && cls !== 'FPD_SystemLimit') {
                shortNames.push(
                    valueOf(attributeOf(attributeOf(ie, 'Identification'), 'shortName')),
                );
            }
        }
    }
    const useShortNames =
        shortNames.every(isIdentifier) && new Set(shortNames).size === shortNames.length;
    const counters: Record<string, number> = {};
    const makeId = (shortName: string, prefix: string): string => {
        if (useShortNames) {
            return shortName;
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

    processNodes.forEach((processNode, index) => {
        const name = cleanLabel(processNode.attrs['Name'] ?? '') || 'Process';
        const process: ImportedProcess = {
            systemId: `system_${index + 1}`,
            name,
            isSubProcess: valueOf(attributeOf(processNode, 'refObj')) !== '',
            elements: [],
            paths: new Map(),
            pathMissing: false,
        };
        processes.push(process);
        if (process.isSubProcess) {
            subProcessNames.push(name);
        }
        model.systemLimits.push({
            id: process.systemId,
            identification: { uniqueIdent: process.systemId, longName: name },
            label: name,
        });

        for (const ie of findChildren(processNode, 'InternalElement')) {
            const cls = fpdClass(ie);
            if (cls === 'FPD_SystemLimit') {
                process.limitBounds ??= boundsOf(ie);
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
            const id = makeId(shortName, prefix);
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
                model.states.push({ ...base, stateType: STATE_TYPES[cls] });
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
                const waypoints = iface.children
                    .filter((c) => c.tag === 'Attribute' && /^Waypoint_\d+$/.test(c.attrs['Name']))
                    .map((c) => ({
                        index: Number(c.attrs['Name'].substring('Waypoint_'.length)),
                        point: pointOf(attributeOf(c, 'position')),
                    }))
                    .sort((a, b) => a.index - b.index)
                    .map((w) => w.point)
                    .filter((p): p is LayoutPoint => p !== undefined);
                portById.set(portId, {
                    element,
                    port,
                    coordinate: pointOf(attributeOf(iface, 'PortCoordinate')),
                    waypoints,
                });
            }
        }
    });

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
    const hasIncoming = new Set(model.flows.map((f) => f.targetRef));
    const hasOutgoing = new Set(model.flows.map((f) => f.sourceRef));
    for (const process of processes) {
        for (const element of process.elements) {
            if (!element.refObj) continue;
            const origin = elementByAmlId.get(element.refObj);
            if (!origin || origin.kind !== 'state' || origin.process === process) {
                continue;
            }
            // The referring state is the one that receives the object. Only the
            // output of a sub-process hands it back to the state it refers to.
            const handsBack =
                process.isSubProcess && hasIncoming.has(element.id) && !hasOutgoing.has(element.id);
            const [sourceRef, targetRef] = handsBack
                ? [element.id, origin.id]
                : [origin.id, element.id];
            model.flows.push({
                id: `flow_${++flowCount}`,
                sourceRef,
                targetRef,
                flowType: 'flow',
            });
        }
    }

    // --- Geometry: only when the document places everything ---
    const placed = processes.every(
        (p) => p.elements.every((el) => el.bounds !== undefined) && !p.pathMissing,
    );
    const hasGeometry = processes.some((p) => p.elements.length > 0);
    if (placed && hasGeometry) {
        const layout = createModelLayout();
        let nextX: number | undefined;
        let top: number | undefined;
        for (const process of processes) {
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
            if (xs.length === 0) continue;
            const minX = Math.min(...xs);
            const minY = Math.min(...ys);

            // Each process has its own coordinate space; put them side by side.
            const dx = nextX === undefined ? 0 : nextX - minX;
            const dy = top === undefined ? 0 : top - minY;
            top ??= minY;
            nextX = Math.max(...xs) + dx + PROCESS_GAP;

            const move = (b: Bounds): Bounds => ({ ...b, x: b.x + dx, y: b.y + dy });
            if (process.limitBounds) {
                layout.systems[process.systemId] = move(process.limitBounds);
            }
            for (const el of process.elements) {
                layout.elements[el.id] = move(el.bounds!);
            }
            for (const [id, path] of process.paths) {
                layout.connections[id] = path.map(([x, y]) => [x + dx, y + dy] as LayoutPoint);
            }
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
