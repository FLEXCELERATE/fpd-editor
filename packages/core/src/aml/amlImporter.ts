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
 *
 * Class paths are matched by their class name only, so files that embed the
 * library and files that reference it through an alias read the same. IDs are
 * compared without braces and case, since tools differ in how they write them.
 */

import type {
    Bounds,
    Characteristic,
    CharacteristicValue,
    FlowType,
    LayoutPoint,
    StatePlacement,
    StateType,
    ValidityLimit,
} from '../models/fpdModel';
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

/**
 * The characteristics in the `Characteristics` container of an element. One
 * that says nothing at all (a template left empty) is skipped.
 */
function characteristicsOf(ie: XmlElement, elementRef: string): Characteristic[] {
    const text = (parent: XmlElement | undefined, name: string): string | undefined =>
        cleanLabel(valueOf(attributeOf(parent, name))) || undefined;
    const valueOfNode = (node: XmlElement): CharacteristicValue | undefined => {
        const value = text(node, 'value');
        const unit = text(node, 'unit');
        return value === undefined && unit === undefined
            ? undefined
            : { value: value ?? '', ...(unit !== undefined ? { unit } : {}) };
    };
    const named = (parent: XmlElement | undefined, name: string): XmlElement[] =>
        (parent?.children ?? []).filter(
            (c) => c.tag === 'Attribute' && (c.attrs['Name'] ?? '').startsWith(name),
        );

    const out: Characteristic[] = [];
    for (const node of named(attributeOf(ie, 'Characteristics'), '')) {
        const category = attributeOf(node, 'Category');
        const descriptive = attributeOf(node, 'DescriptiveElement');
        const relational = attributeOf(node, 'RelationalElement');
        const version = text(category, 'versionNumber');
        const revision = text(category, 'revisionNumber');
        const setpointNode = attributeOf(descriptive, 'setpointValue');
        const limits: ValidityLimit[] = [];
        for (const l of named(attributeOf(descriptive, 'validityLimits'), 'validityLimit')) {
            const limit: ValidityLimit = {
                limitType: text(l, 'limitType'),
                from: numberOf(attributeOf(l, 'from')),
                to: numberOf(attributeOf(l, 'to')),
            };
            if (Object.values(limit).some((v) => v !== undefined)) limits.push(limit);
        }
        const actuals = named(attributeOf(descriptive, 'actualValues'), 'actualValue')
            .map(valueOfNode)
            .filter((v): v is CharacteristicValue => v !== undefined);
        const c: Characteristic = {
            elementRef,
            // The id of the characteristic is written anew on export, like the
            // ids of the elements; the defaults of version and revision likewise.
            category: {
                uniqueIdent: '',
                longName: text(category, 'longName') ?? '',
                shortName: text(category, 'shortName'),
                versionNumber: version === '1.0' ? undefined : version,
                revisionNumber: revision === '0' ? undefined : revision,
            },
            valueDeterminationProcess: text(descriptive, 'valueDeterminationProcess'),
            representivity: text(descriptive, 'representivity'),
            setpoint: setpointNode ? valueOfNode(setpointNode) : undefined,
            validityLimits: limits.length > 0 ? limits : undefined,
            actualValues: actuals.length > 0 ? actuals : undefined,
            view: text(relational, 'view'),
            model: text(relational, 'model'),
            regulations: text(relational, 'regulationsForRelationalGeneration'),
        };
        const says = [
            c.category.longName,
            c.category.shortName,
            c.valueDeterminationProcess,
            c.representivity,
            c.setpoint,
            c.validityLimits,
            c.actualValues,
            c.view,
            c.model,
            c.regulations,
        ];
        if (says.some((v) => v !== undefined && v !== '')) out.push(c);
    }
    return out;
}

/** Two lists of characteristics that say the same, whatever element they name. */
function sameCharacteristics(a: Characteristic[], b: Characteristic[]): boolean {
    const plain = (list: Characteristic[]): string =>
        JSON.stringify(list.map((c) => ({ ...c, elementRef: '' })));
    return plain(a) === plain(b);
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
    /**
     * A state of a sub-process that is a view of a state of an outer level. It
     * is no element of its own: `id` is the id of the state it stands for.
     */
    isCopy?: boolean;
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

    // Where each element stands, to follow the references between processes
    // before anything is read: a sub-process names the operator it details.
    const homeOf = new Map<string, { processNode: XmlElement; cls: string }>();
    for (const processNode of processNodes) {
        for (const ie of findChildren(processNode, 'InternalElement')) {
            const cls = fpdClass(ie);
            const amlId = normalizeAmlId(ie.attrs['ID']);
            if (cls !== undefined && amlId && !homeOf.has(amlId)) {
                homeOf.set(amlId, { processNode, cls });
            }
        }
    }
    /** The process around a sub-process, when the operator it details is known. */
    const outerNode = (processNode: XmlElement): XmlElement | undefined => {
        const home = homeOf.get(normalizeAmlId(valueOf(attributeOf(processNode, 'refObj'))));
        return home?.cls === 'FPD_ProcessOperator' && home.processNode !== processNode
            ? home.processNode
            : undefined;
    };
    /** How many processes stand around one; undefined where they form a ring. */
    const depthOf = (processNode: XmlElement): number | undefined => {
        const seen = new Set<XmlElement>([processNode]);
        let depth = 0;
        for (let outer = outerNode(processNode); outer; outer = outerNode(outer)) {
            if (seen.has(outer)) return undefined;
            seen.add(outer);
            depth++;
        }
        return depth;
    };
    /** Whether `outer` stands around `processNode`, however far out. */
    const isAround = (outer: XmlElement, processNode: XmlElement): boolean => {
        if (depthOf(processNode) === undefined) return false;
        for (let node = outerNode(processNode); node; node = outerNode(node)) {
            if (node === outer) return true;
        }
        return false;
    };

    // Processes that stand for themselves come first, the sub-processes that
    // detail one of their operators after them, outer before inner (the sort is
    // stable). Sub-processes without a known operator come last.
    // An operator has one sub-process: the first that names it.
    const firstFor = new Map<string, XmlElement>();
    for (const processNode of processNodes) {
        const details = normalizeAmlId(valueOf(attributeOf(processNode, 'refObj')));
        if (details && !firstFor.has(details)) firstFor.set(details, processNode);
    }
    const sortRank = (processNode: XmlElement): number => {
        const details = normalizeAmlId(valueOf(attributeOf(processNode, 'refObj')));
        if (details === '') return 0;
        const depth = depthOf(processNode);
        return depth === undefined || depth === 0 || firstFor.get(details) !== processNode
            ? Infinity
            : depth;
    };
    processNodes.sort((a, b) => {
        const [ra, rb] = [sortRank(a), sortRank(b)];
        return ra === rb ? 0 : ra - rb;
    });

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
    /**
     * A state of a sub-process that is a view of a state of a process around it:
     * the AML id of that state. Such a copy is no element of its own.
     */
    const viewOf = (processNode: XmlElement, ie: XmlElement): string | undefined => {
        const cls = fpdClass(ie);
        if (cls === undefined || !(cls in STATE_TYPES) || sortRank(processNode) === Infinity) {
            return undefined;
        }
        const target = normalizeAmlId(valueOf(attributeOf(ie, 'refObj')));
        const home = homeOf.get(target);
        return home && home.cls in STATE_TYPES && isAround(home.processNode, processNode)
            ? target
            : undefined;
    };
    const shortNames: string[] = [];
    for (const processNode of processNodes) {
        for (const ie of findChildren(processNode, 'InternalElement')) {
            const cls = fpdClass(ie);
            if (
                cls !== undefined &&
                cls !== 'FPD_Process' &&
                cls !== 'FPD_SystemLimit' &&
                !isBoundaryCopy(processNode, ie) &&
                viewOf(processNode, ie) === undefined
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
    const characteristicsByElement = new Map<string, Characteristic[]>();
    let differingCopies = 0;
    const subProcessNames: string[] = [];

    const readPorts = (ie: XmlElement, element: ImportedElement): void => {
        for (const iface of findChildren(ie, 'ExternalInterface')) {
            const port = PORT_CLASSES[className(iface.attrs['RefBaseClassPath'])];
            const portId = normalizeAmlId(iface.attrs['ID']);
            if (!port || !portId) {
                continue;
            }
            portById.set(portId, {
                element,
                port,
                coordinate: pointOf(attributeOf(iface, 'PortCoordinate')),
                waypoints: numbered(iface, 'Waypoint_'),
            });
        }
    };

    let systemCount = 0;
    for (const processNode of processNodes) {
        const name = cleanLabel(processNode.attrs['Name'] ?? '') || 'Process';
        const isSubProcess = isSubProcessNode(processNode);
        const outsideSystems =
            !isSubProcess && valueOf(attributeOf(processNode, NO_SYSTEM_ATTRIBUTE)) === 'true';
        const details = normalizeAmlId(valueOf(attributeOf(processNode, 'refObj')));
        // The operator was read before: its process comes earlier in the order.
        const operator = Number.isFinite(sortRank(processNode))
            ? elementByAmlId.get(details)
            : undefined;
        const detailed =
            isSubProcess &&
            operator?.kind === 'processOperator' &&
            !(model.subProcesses ?? []).some((sub) => sub.operatorId === operator.id)
                ? operator
                : undefined;
        const process: ImportedProcess = {
            systemId: detailed
                ? detailed.id
                : outsideSystems
                  ? undefined
                  : `system_${++systemCount}`,
            name,
            isSubProcess,
            details,
            outer: detailed?.process,
            elements: [],
            paths: new Map(),
            pathMissing: false,
        };
        processes.push(process);
        if (detailed) {
            (model.subProcesses ??= []).push({ operatorId: detailed.id });
        } else if (process.isSubProcess) {
            subProcessNames.push(name);
        }
        if (process.systemId !== undefined && !detailed) {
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

            // A copy of a state of an outer level: its ports and its place in
            // this drawing count, the state itself is the one it is a view of.
            const viewed = detailed ? viewOf(processNode, ie) : undefined;
            const original = viewed !== undefined ? elementByAmlId.get(viewed) : undefined;
            if (original?.kind === 'state') {
                const copy: ImportedElement = {
                    id: original.id,
                    amlId: normalizeAmlId(ie.attrs['ID']),
                    kind: 'state',
                    process,
                    bounds: boundsOf(ie),
                    refObj: '',
                    isCopy: true,
                };
                process.elements.push(copy);
                if (copy.amlId && !elementByAmlId.has(copy.amlId)) {
                    elementByAmlId.set(copy.amlId, copy);
                }
                readPorts(ie, copy);
                // A copy may repeat the characteristics of its state. Where it
                // says something else, that is lost: the state is one object.
                const onCopy = characteristicsOf(ie, original.id);
                if (
                    onCopy.length > 0 &&
                    !sameCharacteristics(onCopy, characteristicsByElement.get(original.id) ?? [])
                ) {
                    differingCopies++;
                }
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
                isBoundaryCopy(processNode, ie) && viewOf(processNode, ie) === undefined
                    ? process.name
                    : undefined,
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

            const characteristics = characteristicsOf(ie, id);
            if (characteristics.length > 0) {
                characteristicsByElement.set(id, characteristics);
                (model.characteristics ??= []).push(...characteristics);
            }

            readPorts(ie, element);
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

    /** Whether `outer` stands around the sub-process `process`, however far out. */
    const isOuterOf = (outer: ImportedProcess, process: ImportedProcess): boolean => {
        for (let p = process.outer; p; p = p.outer) {
            if (p === outer) return true;
        }
        return false;
    };

    // Connections follow the order of their processes (the sort is stable), which
    // is the order the FPD text is written in.
    const processRank = (link: XmlElement): number => {
        const ends = [link.attrs['RefPartnerSideA'], link.attrs['RefPartnerSideB']]
            .map((id) => portById.get(normalizeAmlId(id)))
            .filter((port): port is ImportedPort => port !== undefined);
        // Sub-processes come after the processes around them.
        return ends.length > 0
            ? Math.max(...ends.map((port) => processes.indexOf(port.element.process)))
            : processes.length;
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
        // A link normally stays inside one process. One that joins a state with
        // an element of a sub-process further in belongs to that sub-process: it
        // uses the state of the outer level directly, without a copy of it.
        let process = a.element.process;
        let reachesOut = false;
        if (a.element.process !== b.element.process) {
            const inner = [a, b].find((end) => {
                const other = end === a ? b : a;
                return (
                    other.element.kind === 'state' &&
                    isOuterOf(other.element.process, end.element.process)
                );
            });
            if (!inner) {
                warnings.push(`Link '${linkName}' skipped: it joins two processes`);
                continue;
            }
            process = inner.element.process;
            reachesOut = true;
        }

        // Side A is where the connection leaves; tolerate files that swap the sides.
        let from = a;
        let to = b;
        if (a.port.direction === 'in' && b.port.direction === 'out') {
            from = b;
            to = a;
        }
        // The ends of a link that reaches out lie in two drawings: no path.
        const path: LayoutPoint[] | undefined =
            from.coordinate && to.coordinate && !reachesOut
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
            const key = `${process.systemId ?? ''}: ${operator.element.id} <..> ${resource.element.id}`;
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
            const key = `${process.systemId ?? ''}: ${from.element.id} ${a.port.kind} ${to.element.id}`;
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
        for (const element of process.elements) {
            if (!element.isCopy) position.set(element.id, position.size);
        }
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
    // A copy that no connection of its sub-process uses is not drawn there.
    const connected = new Set<string>();
    for (const flow of model.flows) {
        connected.add(`${flow.systemId ?? ''}\n${flow.sourceRef}`);
        connected.add(`${flow.systemId ?? ''}\n${flow.targetRef}`);
    }
    const drawn = (process: ImportedProcess, el: ImportedElement): boolean =>
        !el.isCopy || connected.has(`${process.systemId ?? ''}\n${el.id}`);
    const complete = (p: ImportedProcess): boolean =>
        p.elements.every((el) => !drawn(p, el) || el.bounds !== undefined) && !p.pathMissing;
    // The processes that share the top level are placed together or not at all;
    // the block of an operator is a drawing of its own and is kept when complete.
    const placed = processes.every((p) => p.outer !== undefined || complete(p));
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
            if (process.outer ? !complete(process) : !placed) return undefined;
            if (process.limitBounds) extend(process.limitBounds);
            for (const el of process.elements) {
                if (drawn(process, el)) extend(el.bounds!);
            }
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
            if (!extent || !stays(process) || process.outer) return;
            nextX = Math.max(nextX ?? -Infinity, extent.maxX + PROCESS_GAP);
            top = Math.min(top ?? Infinity, extent.minY);
        });
        processes.forEach((process, index) => {
            const extent = extents[index];
            if (!extent) return;
            if (process.outer && process.systemId !== undefined) {
                // The block of an operator is a drawing of its own, kept as it is.
                const level = createModelLayout();
                if (process.limitBounds) {
                    level.systems[process.systemId] = process.limitBounds;
                }
                for (const el of process.elements) {
                    if (drawn(process, el)) level.elements[el.id] = el.bounds!;
                }
                for (const [id, path] of process.paths) {
                    level.connections[id] = path;
                }
                (layout.levels ??= {})[process.systemId] = level;
                return;
            }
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
            `${subProcessNames.length} sub-process(es) ` +
                `(${subProcessNames.map((n) => `'${n}'`).join(', ')}) were imported as separate ` +
                `systems: the process operator they detail is not a process operator of this ` +
                `document, or already has a sub-process`,
        );
    }
    if (differingCopies > 0) {
        warnings.push(
            `${differingCopies} state(s) carry other characteristics in a sub-process than on ` +
                `the level they come from: those of the sub-process were not imported`,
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
