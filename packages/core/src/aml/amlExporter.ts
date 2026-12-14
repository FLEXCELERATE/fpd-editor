/**
 * AutomationML exporter for the VDI_FPD domain library (CAEX 3.0).
 *
 * The output follows the library and the conventions of its reference mapper
 * (https://github.com/hsu-aut/fpb-aml-mapper), so the AutomationML Editor and
 * its FPD plugin read it like their own files:
 *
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
 *
 * Each process has its own coordinate space in AutomationML.
 */

import type {
    Bounds,
    Flow,
    Identification,
    ProcessOperator,
    State,
    SystemLimit,
    TechnicalResource,
} from '../models/fpdModel';
import type { ProcessModel } from '../models/processModel';
import type { DiagramLayout } from '../services/layout';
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

const SUC = 'VDI_FPD_SystemUnitClassLib';
const ROLE = 'VDI_FPD_RoleClassLib';
const IFACE = 'VDI_FPD_InterfaceClassLib';
const IDENTIFICATION_TYPE = 'VDI_FPD_AttributeTypeLib/FPD_Identification';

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
const PROCESS_ORIGIN = 40;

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
    const knownSystems = new Set(model.systemLimits.map((sl) => sl.id));
    const systemOf = (el: { systemId?: string }): string | undefined =>
        el.systemId !== undefined && knownSystems.has(el.systemId) ? el.systemId : undefined;

    const elements: AnyElement[] = [
        ...model.states,
        ...model.processOperators,
        ...model.technicalResources,
    ];
    const elementById = new Map<string, AnyElement>(elements.map((el) => [el.id, el]));
    const operatorIds = new Set(model.processOperators.map((po) => po.id));
    const stateById = new Map<string, State>(model.states.map((s) => [s.id, s]));
    const elementSystem = new Map<string, string | undefined>(
        elements.map((el) => [el.id, systemOf(el)]),
    );

    // --- Connections: inside a process, or between two systems ---
    const connectionsBySystem = new Map<string | undefined, Connection[]>();
    const addConnection = (system: string | undefined, c: Connection): void => {
        const list = connectionsBySystem.get(system);
        if (list) list.push(c);
        else connectionsBySystem.set(system, [c]);
    };
    /** Target state id -> source state id of the cross-system flow into it. */
    const sameObject = new Map<string, string>();

    const describe = (f: Flow): string => `'${f.sourceRef}' to '${f.targetRef}'`;
    for (const flow of model.flows) {
        if (!elementById.has(flow.sourceRef) || !elementById.has(flow.targetRef)) {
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
            if (sameObject.has(flow.targetRef)) {
                warnings.push(
                    `Flow ${describe(flow)} is not exported: '${flow.targetRef}' already ` +
                        `refers to '${sameObject.get(flow.targetRef)}' in another system`,
                );
            } else {
                sameObject.set(flow.targetRef, flow.sourceRef);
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
    const elementBounds = new Map<string, Bounds>();
    const systemBounds = new Map<string | undefined, Bounds>();
    const paths = new Map<string, Point[]>();
    if (diagram) {
        for (const el of diagram.elements) {
            elementBounds.set(el.id, { x: el.x, y: el.y, width: el.width, height: el.height });
        }
        for (const sl of diagram.systemLimits) {
            systemBounds.set(sl.id, { x: sl.x, y: sl.y, width: sl.width, height: sl.height });
        }
        for (const routed of computeRouting(diagram.elements, diagram.connections)) {
            if (routed.points.length >= 2) {
                paths.set(routed.conn.id, routed.points);
            }
        }
    }

    // --- Processes: one per system, plus one for elements outside any system ---
    interface ProcessDef {
        system: string | undefined;
        limit: SystemLimit | undefined;
        name: string;
    }
    const processes: ProcessDef[] = model.systemLimits.map((sl) => ({
        system: sl.id,
        limit: sl,
        name: oneLine(sl.label) || 'Process',
    }));
    if (elements.some((el) => systemOf(el) === undefined)) {
        processes.push({ system: undefined, limit: undefined, name: oneLine(title) });
    }
    if (processes.length === 0) {
        processes.push({ system: undefined, limit: undefined, name: oneLine(title) });
    }
    const systemKey = (system: string | undefined): string => system ?? '';

    const processNodes: Node[] = [];
    const processNames: string[] = [];
    for (const proc of processes) {
        processNames.push(proc.name);
        const members = elements.filter((el) => systemOf(el) === proc.system);
        const connections = connectionsBySystem.get(proc.system) ?? [];

        // Move the process into its own coordinate space. A single process keeps
        // its coordinates, so a document survives the round trip unchanged; with
        // several, each starts near its own origin.
        let dx = 0;
        let dy = 0;
        const limitBounds = systemBounds.get(proc.system);
        {
            const xs: number[] = [];
            const ys: number[] = [];
            const add = (x: number, y: number): void => {
                xs.push(x);
                ys.push(y);
            };
            if (limitBounds) add(limitBounds.x, limitBounds.y);
            for (const el of members) {
                const b = elementBounds.get(el.id);
                if (b) add(b.x, b.y);
            }
            for (const c of connections) {
                for (const [x, y] of paths.get(c.id) ?? []) add(x, y);
            }
            if (xs.length > 0) {
                const minX = Math.min(...xs);
                const minY = Math.min(...ys);
                if (processes.length > 1) {
                    dx = PROCESS_ORIGIN - minX;
                    dy = PROCESS_ORIGIN - minY;
                } else {
                    dx = minX < 0 ? -minX : 0;
                    dy = minY < 0 ? -minY : 0;
                }
            }
        }
        const moved = (b: Bounds | undefined): Bounds | undefined =>
            b ? { x: b.x + dx, y: b.y + dy, width: b.width, height: b.height } : undefined;
        const movedPoint = (p: Point): Point => [p[0] + dx, p[1] + dy];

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
            const path = paths.get(c.id)?.map(movedPoint);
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

        const children: Node[] = [reference('refObj', 'refAbstractObj')];

        // System limit
        const limitId = guid('systemLimit', systemKey(proc.system));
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
                    viewInformation(moved(limitBounds)),
                    ...roles(`${ROLE}/FPD_SystemLimit`),
                ],
            ),
        );

        // Elements
        for (const el of members) {
            const id = guid('element', el.id);
            const name = oneLine(el.label) || el.id;
            const shortName = el.identification.shortName ?? el.id;
            const body: Node[] = [
                identification(el.identification, id, name, shortName),
                attribute('Characteristics', 'xs:string'),
                viewInformation(moved(elementBounds.get(el.id))),
            ];
            let className: string;
            let roleNodes: Node[];
            if (stateById.has(el.id)) {
                const state = el as State;
                className = STATE_CLASS[state.stateType] ?? 'FPD_Product';
                const origin = sameObject.get(el.id);
                body.push(
                    reference(
                        'refObj',
                        'refBaseObj',
                        origin !== undefined ? guid('element', origin) : undefined,
                    ),
                );
                roleNodes =
                    className === 'FPD_Product'
                        ? roles(`${ROLE}/${className}`, `${BASE_ROLE}/Product`)
                        : roles(`${ROLE}/${className}`);
            } else if (operatorIds.has(el.id)) {
                className = 'FPD_ProcessOperator';
                body.push(reference('refProcess', 'refDetailObj'));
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

        processNodes.push(
            node(
                'InternalElement',
                [
                    ['Name', proc.name],
                    ['ID', guid('process', systemKey(proc.system))],
                    ['RefBaseSystemUnitPath', `${SUC}/FPD_Process`],
                ],
                children,
            ),
        );
    }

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
    const usedNames = new Set<string>();
    processNodes.forEach((processNode, i) => {
        let name = processes.length === 1 ? oneLine(title) : processNames[i];
        for (let n = 2; usedNames.has(name); n++) {
            name = `${processNames[i]} (${n})`;
        }
        usedNames.add(name);
        const hierarchy = node(
            'InstanceHierarchy',
            [
                ['Name', name],
                ['ID', guid('hierarchy', systemKey(processes[i].system))],
            ],
            [{ tag: 'Version', attrs: [], children: [], text: '1.0.0' }, processNode],
        );
        serialize(hierarchy, '  ', lines);
    });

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
