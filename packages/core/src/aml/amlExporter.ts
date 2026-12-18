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
    CharacteristicValue,
    Flow,
    Identification,
    ProcessOperator,
    State,
    SystemLimit,
    TechnicalResource,
} from '../models/fpdModel';
import type { ProcessModel } from '../models/processModel';
import { boundaryStates, subProcessIds } from '../models/levels';
import { computeLevelLayout, type DiagramLayout } from '../services/layout';
import { computeRouting, type Point } from '../services/routing';
import { escapeXml } from '../utils';
import { uuidV5 } from './amlIds';
import { VDI_FPD_LIBRARIES_XML } from './amlLibraries';

// ---------------------------------------------------------------------------
// Library paths
// ---------------------------------------------------------------------------

const BASE_ALIAS = 'AutomationMLBaseLibrariesAMLEd22_11_0';
const BASE_ROLE = `${BASE_ALIAS}@AutomationMLBaseRoleClassLib/AutomationMLBaseRole`;
const OBJECT_REFS = 'ObjectReferences@AutomationML_ObjectReferences_AttributeTypeLib';
const DD = 'OMG_DD@OMG_DD_AttributeTypeLib';

export const AML_EXTERNAL_REFERENCES: ReadonlyArray<{ path: string; alias: string }> = [
    { path: 'AutomationML_Base_Libraries_AMLEd2_2.11.0.aml', alias: BASE_ALIAS },
    {
        path: 'AutomationML_ObjectReferences_AttributeTypeLib_AMLEd2_1.1.1-beta.aml',
        alias: 'ObjectReferences',
    },
    { path: 'OMG_DD_AttributeTypeLib_v0.1.aml', alias: 'OMG_DD' },
];

/** OriginID of the documents this exporter writes. */
export const AML_ORIGIN_ID = 'fpd-editor';

/**
 * Attribute of our own on a state: its `@boundary…`/`@internal` annotation. The
 * VDI_FPD library has no place for it, and the bounds alone do not tell an
 * explicit placement from an automatic one.
 */
export const PLACEMENT_ATTRIBUTE = 'FPDEditor_Placement';

/**
 * Attribute of our own on a state that refers to another (`refObj`): the flow
 * the reference stands for. `refObj` says that two states are the same object,
 * not which way it goes, and a reference has no port to carry a path. The value
 * is `incoming` or `outgoing` as seen from this state. `Order` is the flow's
 * place among the flows between systems; `Type` is its kind where it is a
 * parallel or an alternative flow; the points of the drawn line follow as
 * `Point_n`, from the flow's source to its target.
 */
export const CROSS_FLOW_ATTRIBUTE = 'FPDEditor_Flow';

/**
 * Attribute of our own on the process that collects the elements standing
 * outside every system. AutomationML needs a process around them; the FPD text
 * has none, and the import must not turn that process into a system.
 */
export const NO_SYSTEM_ATTRIBUTE = 'FPDEditor_NoSystem';

const SUC = 'VDI_FPD_SystemUnitClassLib';
const ROLE = 'VDI_FPD_RoleClassLib';
const IFACE = 'VDI_FPD_InterfaceClassLib';
const IDENTIFICATION_TYPE = 'VDI_FPD_AttributeTypeLib/FPD_Identification';
const CHARACTERISTIC_TYPE = 'VDI_FPD_AttributeTypeLib/FPD_Characteristic';

const STATE_CLASS: Record<string, string> = {
    product: 'FPD_Product',
    energy: 'FPD_Energy',
    information: 'FPD_Information',
};

/** Port class names per connection kind: where it leaves and where it arrives. */
const PORTS: Record<string, { out: string; in: string }> = {
    flow: { out: 'FPD_FlowOut', in: 'FPD_FlowIn' },
    parallelFlow: { out: 'FPD_ParallelFlowOut', in: 'FPD_ParallelFlowIn' },
    alternativeFlow: { out: 'FPD_AlternativeFlowOut', in: 'FPD_AlternativeFlowIn' },
    usage: { out: 'FPD_Usage', in: 'FPD_Usage' },
};

/** Distance of a process's content from the origin of its own coordinate space. */

// ---------------------------------------------------------------------------
// XML tree
// ---------------------------------------------------------------------------

interface Node {
    tag: string;
    attrs: Array<[string, string | undefined]>;
    children: Node[];
    text?: string;
}

function node(
    tag: string,
    attrs: Array<[string, string | undefined]>,
    children: Node[] = [],
): Node {
    return { tag, attrs, children };
}

function serialize(n: Node, indent: string, out: string[]): void {
    const attrs = n.attrs
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => ` ${k}="${escapeXml(v!)}"`)
        .join('');
    if (n.text !== undefined) {
        out.push(`${indent}<${n.tag}${attrs}>${escapeXml(n.text)}</${n.tag}>`);
    } else if (n.children.length === 0) {
        out.push(`${indent}<${n.tag}${attrs} />`);
    } else {
        out.push(`${indent}<${n.tag}${attrs}>`);
        for (const child of n.children) {
            serialize(child, indent + '  ', out);
        }
        out.push(`${indent}</${n.tag}>`);
    }
}

/** A CAEX attribute; `value` and `children` are both optional. */
function attribute(
    name: string,
    dataType: string,
    refType?: string,
    value?: string,
    children: Node[] = [],
): Node {
    const n = node(
        'Attribute',
        [
            ['Name', name],
            ['AttributeDataType', dataType],
            ['RefAttributeType', refType],
        ],
        [],
    );
    if (value !== undefined && value !== '') {
        n.children.push({ tag: 'Value', attrs: [], children: [], text: value });
    }
    n.children.push(...children);
    return n;
}

/** Coordinates with at most two decimals and no trailing zeros. */
function num(value: number): string {
    return String(Math.round(value * 100) / 100);
}

function double(name: string, value: number | undefined): Node {
    return attribute(name, 'xs:double', undefined, value === undefined ? undefined : num(value));
}

function point(name: string, p: Point | undefined): Node {
    return attribute(name, 'xs:string', `${DD}/DD_Point`, undefined, [
        double('x', p?.[0]),
        double('y', p?.[1]),
    ]);
}

function identification(
    ident: Identification | undefined,
    uniqueIdent: string,
    longName: string,
    shortName: string,
): Node {
    const text = (name: string, value: string | undefined): Node =>
        attribute(name, 'xs:string', undefined, value);
    return attribute('Identification', 'xs:string', IDENTIFICATION_TYPE, undefined, [
        text('uniqueIdent', uniqueIdent),
        text('longName', longName),
        text('shortName', shortName),
        text('versionNumber', ident?.versionNumber ?? '1.0'),
        text('revisionNumber', ident?.revisionNumber ?? '0'),
    ]);
}

/**
 * The `Characteristics` container of an element. Each characteristic is an
 * attribute of the library's FPD_Characteristic type; several limits or actual
 * values are numbered from the second one on, as CAEX wants sibling names
 * unique (`validityLimit`, `validityLimit_2`).
 */
function characteristicsNode(list: Characteristic[], uniqueIdent: (index: number) => string): Node {
    const text = (name: string, value: string | undefined): Node =>
        attribute(name, 'xs:string', undefined, value);
    const nth = (name: string, i: number): string => (i === 0 ? name : `${name}_${i + 1}`);
    const valueNode = (name: string, v: CharacteristicValue | undefined): Node =>
        attribute(name, 'xs:string', undefined, undefined, [
            text('value', v?.value),
            text('unit', v?.unit),
        ]);
    return attribute(
        'Characteristics',
        'xs:string',
        undefined,
        undefined,
        list.map((c, i) =>
            attribute(`Characteristic_${i + 1}`, 'xs:string', CHARACTERISTIC_TYPE, undefined, [
                attribute('Category', 'xs:string', IDENTIFICATION_TYPE, undefined, [
                    text('uniqueIdent', c.category.uniqueIdent || uniqueIdent(i)),
                    text('longName', c.category.longName),
                    text('shortName', c.category.shortName),
                    text('versionNumber', c.category.versionNumber ?? '1.0'),
                    text('revisionNumber', c.category.revisionNumber ?? '0'),
                ]),
                attribute('DescriptiveElement', 'xs:string', undefined, undefined, [
                    text('valueDeterminationProcess', c.valueDeterminationProcess),
                    text('representivity', c.representivity),
                    valueNode('setpointValue', c.setpoint),
                    attribute(
                        'validityLimits',
                        'xs:string',
                        undefined,
                        undefined,
                        (c.validityLimits ?? []).map((limit, n) =>
                            attribute(nth('validityLimit', n), 'xs:string', undefined, undefined, [
                                text('limitType', limit.limitType),
                                attribute(
                                    'from',
                                    'xs:double',
                                    undefined,
                                    limit.from === undefined ? undefined : String(limit.from),
                                ),
                                attribute(
                                    'to',
                                    'xs:double',
                                    undefined,
                                    limit.to === undefined ? undefined : String(limit.to),
                                ),
                            ]),
                        ),
                    ),
                    attribute(
                        'actualValues',
                        'xs:string',
                        undefined,
                        undefined,
                        (c.actualValues ?? []).map((actual, n) =>
                            valueNode(nth('actualValue', n), actual),
                        ),
                    ),
                ]),
                attribute('RelationalElement', 'xs:string', undefined, undefined, [
                    text('view', c.view),
                    text('model', c.model),
                    text('regulationsForRelationalGeneration', c.regulations),
                ]),
            ]),
        ),
    );
}

function viewInformation(b: Bounds | undefined): Node {
    return attribute('ViewInformation', 'xs:string', `${DD}/DD_Bounds`, undefined, [
        point('position', b ? [b.x, b.y] : undefined),
        double('width', b?.width),
        double('height', b?.height),
    ]);
}

function reference(name: string, refKind: string, target?: string): Node {
    return attribute(name, 'xs:IDREF', `${OBJECT_REFS}/${refKind}`, target);
}

function roles(...paths: string[]): Node[] {
    return paths.map((p) => node('RoleRequirements', [['RefBaseRoleClassPath', p]]));
}

/** Names of InternalElements and links are single-line in CAEX tools. */
function oneLine(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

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

interface Connection {
    id: string;
    kind: string;
    sourceId: string;
    targetId: string;
}

interface Port {
    node: Node;
    id: string;
}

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
    const guid = (...parts: string[]): string => uuidV5([title, ...parts].join('\n'));

    // --- Which system does each element belong to? ---
    // A level is a system, a sub-process (named by the id of the operator it
    // details), or undefined for what stands outside every system.
    const subProcesses = subProcessIds(model);
    const knownSystems = new Set(model.systemLimits.map((sl) => sl.id));
    const systemOf = (el: { systemId?: string }): string | undefined =>
        el.systemId !== undefined &&
        (knownSystems.has(el.systemId) || subProcesses.has(el.systemId))
            ? el.systemId
            : undefined;

    const elements: AnyElement[] = [
        ...model.states,
        ...model.processOperators,
        ...model.technicalResources,
    ];
    const elementById = new Map<string, AnyElement>(elements.map((el) => [el.id, el]));
    const characteristicsOf = new Map<string, Characteristic[]>();
    for (const c of model.characteristics ?? []) {
        const list = characteristicsOf.get(c.elementRef);
        if (list) list.push(c);
        else characteristicsOf.set(c.elementRef, [c]);
    }
    const operatorIds = new Set(model.processOperators.map((po) => po.id));
    const stateById = new Map<string, State>(model.states.map((s) => [s.id, s]));
    const elementSystem = new Map<string, string | undefined>(
        elements.map((el) => [el.id, systemOf(el)]),
    );

    // --- Sub-processes: the states of an outer level each one uses ---
    const copies = new Map<string, State[]>();
    for (const operatorId of subProcesses) {
        copies.set(operatorId, boundaryStates(model, operatorId));
    }
    const isCopiedInto = (stateId: string, level: string | undefined): boolean =>
        level !== undefined && (copies.get(level) ?? []).some((s) => s.id === stateId);
    /** Whether an element stands on a level: declared there, or copied into it. */
    const standsOn = (id: string, level: string | undefined): boolean =>
        elementSystem.get(id) === level || isCopiedInto(id, level);
    /** The AutomationML id of an element as it stands on a level. */
    const idOn = (id: string, level: string | undefined): string =>
        isCopiedInto(id, level) ? guid('element', id, 'in', level!) : guid('element', id);
    /** The level around a sub-process: the one its operator is declared on. */
    const outerLevel = (operatorId: string): string | undefined => elementSystem.get(operatorId);
    /**
     * What a copy on `level` is a view of: the same state on the nearest outer
     * level that has it, a copy itself where that level is a sub-process too.
     */
    const viewedBy = (stateId: string, level: string): string => {
        const seen = new Set<string>([level]);
        let outer = outerLevel(level);
        while (outer !== undefined && subProcesses.has(outer) && !seen.has(outer)) {
            if (standsOn(stateId, outer)) {
                return idOn(stateId, outer);
            }
            seen.add(outer);
            outer = outerLevel(outer);
        }
        return guid('element', stateId);
    };

    // --- Connections: inside a process, or between two systems ---
    const connectionsBySystem = new Map<string | undefined, Connection[]>();
    const addConnection = (system: string | undefined, c: Connection): void => {
        const list = connectionsBySystem.get(system);
        if (list) list.push(c);
        else connectionsBySystem.set(system, [c]);
    };
    /**
     * Referring state id -> the cross-system flow its refObj stands for. The
     * other end of that flow is the state it refers to.
     */
    const sameObject = new Map<string, { flow: Flow; outgoing: boolean; order: number }>();

    const describe = (f: Flow): string => `'${f.sourceRef}' to '${f.targetRef}'`;
    for (const flow of model.flows) {
        if (!elementById.has(flow.sourceRef) || !elementById.has(flow.targetRef)) {
            continue;
        }
        if (flow.systemId !== undefined && subProcesses.has(flow.systemId)) {
            // A connection of a sub-process: between what is declared in it and
            // the states of the outer level, which stand in it as copies.
            const level = flow.systemId;
            if (standsOn(flow.sourceRef, level) && standsOn(flow.targetRef, level)) {
                addConnection(level, {
                    id: flow.id,
                    kind: flow.flowType || 'flow',
                    sourceId: flow.sourceRef,
                    targetId: flow.targetRef,
                });
            } else {
                warnings.push(
                    `Flow ${describe(flow)} is not exported: the sub-process of '${level}' ` +
                        `can only use its own elements and states of the outer level`,
                );
            }
            continue;
        }
        const sourceSystem = elementSystem.get(flow.sourceRef);
        const targetSystem = elementSystem.get(flow.targetRef);
        if (sourceSystem === targetSystem) {
            addConnection(sourceSystem, {
                id: flow.id,
                kind: flow.flowType || 'flow',
                sourceId: flow.sourceRef,
                targetId: flow.targetRef,
            });
        } else if (stateById.has(flow.sourceRef) && stateById.has(flow.targetRef)) {
            // The receiving state refers to the one it receives. Where it already
            // refers elsewhere, the giving state refers to the receiving one.
            if (!sameObject.has(flow.targetRef)) {
                sameObject.set(flow.targetRef, {
                    flow,
                    outgoing: false,
                    order: sameObject.size + 1,
                });
            } else if (!sameObject.has(flow.sourceRef)) {
                sameObject.set(flow.sourceRef, {
                    flow,
                    outgoing: true,
                    order: sameObject.size + 1,
                });
            } else {
                warnings.push(
                    `Flow ${describe(flow)} is not exported: both states already refer to ` +
                        `a state of another system, and AutomationML allows one such reference`,
                );
            }
        } else {
            warnings.push(
                `Flow ${describe(flow)} is not exported: AutomationML connects two systems ` +
                    `only through states`,
            );
        }
    }
    for (const usage of model.usages) {
        const po = usage.processOperatorRef;
        const tr = usage.technicalResourceRef;
        if (!elementById.has(po) || !elementById.has(tr)) {
            continue;
        }
        if (elementSystem.get(po) !== elementSystem.get(tr)) {
            warnings.push(`Usage '${po}' to '${tr}' is not exported: it crosses two systems`);
            continue;
        }
        // The process operator is side A by convention, however it was written.
        const operatorFirst = operatorIds.has(po) || !operatorIds.has(tr);
        addConnection(elementSystem.get(po), {
            id: usage.id,
            kind: 'usage',
            sourceId: operatorFirst ? po : tr,
            targetId: operatorFirst ? tr : po,
        });
    }

    // --- Geometry ---
    // The top level is one drawing; every sub-process is a drawing of its own,
    // in which the states of the outer level have a place of their own too.
    const elementBounds = new Map<string, Bounds>();
    const systemBounds = new Map<string | undefined, Bounds>();
    const paths = new Map<string, Point[]>();
    const boundsKey = (id: string, level: string | undefined): string =>
        level !== undefined && subProcesses.has(level) ? `${level}\n${id}` : id;
    const takeGeometry = (drawing: DiagramLayout, level?: string): void => {
        for (const el of drawing.elements) {
            elementBounds.set(boundsKey(el.id, level), {
                x: el.x,
                y: el.y,
                width: el.width,
                height: el.height,
            });
        }
        for (const sl of drawing.systemLimits) {
            systemBounds.set(sl.id, { x: sl.x, y: sl.y, width: sl.width, height: sl.height });
        }
        for (const routed of computeRouting(drawing.elements, drawing.connections)) {
            if (routed.points.length >= 2) {
                paths.set(routed.conn.id, routed.points);
            }
        }
    };
    if (diagram) {
        takeGeometry(diagram);
        for (const operatorId of subProcesses) {
            const drawing = computeLevelLayout(model, operatorId);
            if (drawing) takeGeometry(drawing, operatorId);
        }
    }

    // --- Processes: one per system, plus one for elements outside any system ---
    interface ProcessDef {
        system: string | undefined;
        limit: SystemLimit | undefined;
        name: string;
        /** The operator a sub-process details. */
        details?: ProcessOperator;
        /** Sub-processes of the operators of this process, and theirs. */
        subProcesses: ProcessDef[];
    }
    const subProcessesOf = (
        level: string | undefined,
        seen: ReadonlySet<string> = new Set(),
    ): ProcessDef[] => {
        const found: ProcessDef[] = [];
        for (const po of model.processOperators) {
            if (!subProcesses.has(po.id) || systemOf(po) !== level || seen.has(po.id)) {
                continue;
            }
            const below = subProcessesOf(po.id, new Set([...seen, po.id]));
            found.push(
                {
                    system: po.id,
                    limit: undefined,
                    name: oneLine(po.label) || po.id,
                    details: po,
                    subProcesses: [],
                },
                ...below,
            );
        }
        return found;
    };
    const processes: ProcessDef[] = model.systemLimits.map((sl) => ({
        system: sl.id,
        limit: sl,
        name: oneLine(sl.label) || 'Process',
        subProcesses: subProcessesOf(sl.id),
    }));
    if (elements.some((el) => systemOf(el) === undefined) || processes.length === 0) {
        processes.push({
            system: undefined,
            limit: undefined,
            name: oneLine(title),
            subProcesses: subProcessesOf(undefined),
        });
    }
    const systemKey = (system: string | undefined): string => system ?? '';
    const processId = (proc: ProcessDef): string =>
        proc.details
            ? guid('subProcess', proc.details.id)
            : guid('process', systemKey(proc.system));

    const buildProcess = (proc: ProcessDef): Node => {
        const level = proc.system;
        // A sub-process starts with the states of the outer level it uses.
        const borrowed = proc.details ? (copies.get(proc.details.id) ?? []) : [];
        const members: AnyElement[] = [
            ...borrowed,
            ...elements.filter((el) => systemOf(el) === proc.system),
        ];
        const isBorrowed = (el: AnyElement): boolean => borrowed.includes(el as State);
        const connections = connectionsBySystem.get(proc.system) ?? [];

        const limitBounds = systemBounds.get(proc.system);
        // Ports: one per connection end, numbered per element and class.
        const ports = new Map<string, Node[]>();
        const portNames = new Map<string, number>();
        const makePort = (
            elementId: string,
            className: string,
            connectionId: string,
            end: 'out' | 'in',
            children: Node[],
        ): Port => {
            const key = `${elementId}\n${className}`;
            const count = (portNames.get(key) ?? 0) + 1;
            portNames.set(key, count);
            const id = guid('port', connectionId, end);
            const portNode = node(
                'ExternalInterface',
                [
                    ['Name', count === 1 ? className : `${className}_${count}`],
                    ['ID', id],
                    ['RefBaseClassPath', `${IFACE}/${className}`],
                ],
                children,
            );
            const list = ports.get(elementId);
            if (list) list.push(portNode);
            else ports.set(elementId, [portNode]);
            return { node: portNode, id };
        };

        const linkNodes: Node[] = [];
        for (const c of connections) {
            const classes = PORTS[c.kind] ?? PORTS.flow;
            const path = paths.get(c.id);
            const outChildren = [point('PortCoordinate', path?.[0])];
            if (path) {
                path.slice(1, -1).forEach((p, i) => {
                    outChildren.push(
                        attribute(
                            `Waypoint_${i + 1}`,
                            'xs:string',
                            `${DD}/DD_Waypoint`,
                            undefined,
                            [point('position', p)],
                        ),
                    );
                });
            }
            const out = makePort(c.sourceId, classes.out, c.id, 'out', outChildren);
            const into = makePort(c.targetId, classes.in, c.id, 'in', [
                point('PortCoordinate', path?.[path.length - 1]),
            ]);

            const sourceName = oneLine(elementById.get(c.sourceId)!.label).replace(/ /g, '');
            const targetName = oneLine(elementById.get(c.targetId)!.label).replace(/ /g, '');
            linkNodes.push(
                node('InternalLink', [
                    ['RefPartnerSideA', out.id],
                    ['RefPartnerSideB', into.id],
                    ['Name', `${sourceName}${c.kind === 'usage' ? '_uses_' : '_to_'}${targetName}`],
                    ['ID', guid('link', c.id)],
                ]),
            );
        }

        const children: Node[] = [
            reference(
                'refObj',
                'refAbstractObj',
                proc.details ? guid('element', proc.details.id) : undefined,
            ),
        ];
        if (proc.limit === undefined && !proc.details) {
            children.push(attribute(NO_SYSTEM_ATTRIBUTE, 'xs:boolean', undefined, 'true'));
        }

        // System limit
        const limitId = proc.details
            ? guid('systemLimit', 'subProcess', proc.details.id)
            : guid('systemLimit', systemKey(proc.system));
        const limitName = proc.limit ? oneLine(proc.limit.label) || proc.name : proc.name;
        children.push(
            node(
                'InternalElement',
                [
                    ['Name', `SystemLimit_${proc.name.replace(/ /g, '')}`],
                    ['ID', limitId],
                    ['RefBaseSystemUnitPath', `${SUC}/FPD_SystemLimit`],
                ],
                [
                    identification(proc.limit?.identification, limitId, limitName, limitName),
                    viewInformation(limitBounds),
                    ...roles(`${ROLE}/FPD_SystemLimit`),
                ],
            ),
        );

        // Elements
        for (const el of members) {
            const copy = isBorrowed(el);
            const id = idOn(el.id, level);
            const name = oneLine(el.label) || el.id;
            const shortName = el.identification.shortName ?? el.id;
            const body: Node[] = [
                identification(el.identification, id, name, shortName),
                // A copy shows a state of an outer level; its characteristics
                // stand at the state itself.
                characteristicsNode(copy ? [] : (characteristicsOf.get(el.id) ?? []), (i) =>
                    guid('characteristic', el.id, String(i + 1)),
                ),
                viewInformation(elementBounds.get(boundsKey(el.id, level))),
            ];
            let className: string;
            let roleNodes: Node[];
            if (stateById.has(el.id)) {
                const state = el as State;
                className = STATE_CLASS[state.stateType] ?? 'FPD_Product';
                // A copy is a view of the state on the outer level; where it is
                // declared, a state refers to the one a flow between systems
                // joins it with, and says how it is placed.
                const same = copy ? undefined : sameObject.get(el.id);
                const origin = same
                    ? same.outgoing
                        ? same.flow.targetRef
                        : same.flow.sourceRef
                    : undefined;
                if (state.placement !== undefined && !copy) {
                    body.push(
                        attribute(PLACEMENT_ATTRIBUTE, 'xs:string', undefined, state.placement),
                    );
                }
                body.push(
                    reference(
                        'refObj',
                        'refBaseObj',
                        copy
                            ? viewedBy(el.id, level!)
                            : origin !== undefined
                              ? guid('element', origin)
                              : undefined,
                    ),
                );
                if (same) {
                    body.push(
                        attribute(
                            CROSS_FLOW_ATTRIBUTE,
                            'xs:string',
                            undefined,
                            same.outgoing ? 'outgoing' : 'incoming',
                            [
                                attribute('Order', 'xs:int', undefined, String(same.order)),
                                ...(same.flow.flowType && same.flow.flowType !== 'flow'
                                    ? [
                                          attribute(
                                              'Type',
                                              'xs:string',
                                              undefined,
                                              same.flow.flowType,
                                          ),
                                      ]
                                    : []),
                                ...(paths.get(same.flow.id) ?? []).map((p, i) =>
                                    attribute(
                                        `Point_${i + 1}`,
                                        'xs:string',
                                        `${DD}/DD_Waypoint`,
                                        undefined,
                                        [point('position', p)],
                                    ),
                                ),
                            ],
                        ),
                    );
                }
                roleNodes =
                    className === 'FPD_Product'
                        ? roles(`${ROLE}/${className}`, `${BASE_ROLE}/Product`)
                        : roles(`${ROLE}/${className}`);
            } else if (operatorIds.has(el.id)) {
                className = 'FPD_ProcessOperator';
                body.push(
                    reference(
                        'refProcess',
                        'refDetailObj',
                        subProcesses.has(el.id) ? guid('subProcess', el.id) : undefined,
                    ),
                );
                roleNodes = roles(`${ROLE}/${className}`, `${BASE_ROLE}/Process`);
            } else {
                className = 'FPD_TechnicalResource';
                roleNodes = roles(`${ROLE}/${className}`, `${BASE_ROLE}/Resource`);
            }
            children.push(
                node(
                    'InternalElement',
                    [
                        ['Name', name],
                        ['ID', id],
                        ['RefBaseSystemUnitPath', `${SUC}/${className}`],
                    ],
                    [...body, ...(ports.get(el.id) ?? []), ...roleNodes],
                ),
            );
        }

        children.push(...linkNodes);
        children.push(...roles(`${ROLE}/FPD_Process`, `${BASE_ROLE}/Structure`));

        return node(
            'InternalElement',
            [
                ['Name', proc.name],
                ['ID', processId(proc)],
                ['RefBaseSystemUnitPath', `${SUC}/FPD_Process`],
            ],
            children,
        );
    };

    // --- Document ---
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
        `  <SourceDocumentInformation OriginName="FPD Editor" OriginID="${AML_ORIGIN_ID}" ` +
            `OriginVersion="1.0" LastWritingDateTime="${(options.now ?? new Date()).toISOString()}" ` +
            `OriginProjectTitle="${escapeXml(oneLine(title))}" ` +
            `OriginVendor="FLEXCELERATE Solutions" ` +
            `OriginVendorURL="https://github.com/FLEXCELERATE/fpd-editor" />`,
    );
    for (const ref of AML_EXTERNAL_REFERENCES) {
        lines.push(
            `  <ExternalReference Path="${escapeXml(ref.path)}" Alias="${escapeXml(ref.alias)}" />`,
        );
    }

    // A single process is filed under the document's title, several under their
    // own names (made unique, as hierarchy names must be).
    // The sub-processes follow their process in its hierarchy: the FPD plugin
    // finds them from there by following the decomposition.
    const usedNames = new Set<string>();
    for (const proc of processes) {
        let name = processes.length === 1 ? oneLine(title) : proc.name;
        for (let n = 2; usedNames.has(name); n++) {
            name = `${proc.name} (${n})`;
        }
        usedNames.add(name);
        const hierarchy = node(
            'InstanceHierarchy',
            [
                ['Name', name],
                ['ID', guid('hierarchy', systemKey(proc.system))],
            ],
            [
                { tag: 'Version', attrs: [], children: [], text: '1.0.0' },
                buildProcess(proc),
                ...proc.subProcesses.map(buildProcess),
            ],
        );
        serialize(hierarchy, '  ', lines);
    }

    lines.push(VDI_FPD_LIBRARIES_XML);
    lines.push('</CAEXFile>');
    lines.push('');

    return { xml: lines.join('\n'), warnings };
}

/** Convert a ProcessModel to AutomationML and return the document text. */
export function exportAml(
    model: ProcessModel,
    diagram?: DiagramLayout,
    options: AmlExportOptions = {},
): string {
    return buildAml(model, diagram, options).xml;
}
