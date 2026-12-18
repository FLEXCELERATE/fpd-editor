/**
 * The names the AutomationML exporter writes and the importer reads: the
 * classes of the VDI_FPD domain library, the attributes of its elements and
 * ports, and the attributes this editor adds for what the library cannot hold.
 */

import type { FlowType, StateType } from '../models/fpdModel';

// ---------------------------------------------------------------------------
// Libraries
// ---------------------------------------------------------------------------

export const SYSTEM_UNIT_LIB = 'VDI_FPD_SystemUnitClassLib';
export const ROLE_LIB = 'VDI_FPD_RoleClassLib';
export const INTERFACE_LIB = 'VDI_FPD_InterfaceClassLib';
export const IDENTIFICATION_TYPE = 'VDI_FPD_AttributeTypeLib/FPD_Identification';
export const CHARACTERISTIC_TYPE = 'VDI_FPD_AttributeTypeLib/FPD_Characteristic';

const BASE_ALIAS = 'AutomationMLBaseLibrariesAMLEd22_11_0';
export const BASE_ROLE = `${BASE_ALIAS}@AutomationMLBaseRoleClassLib/AutomationMLBaseRole`;
export const OBJECT_REFERENCE_TYPES =
    'ObjectReferences@AutomationML_ObjectReferences_AttributeTypeLib';
export const DIAGRAM_TYPES = 'OMG_DD@OMG_DD_AttributeTypeLib';

/** The library files an exported document refers to, with their aliases. */
export const EXTERNAL_REFERENCES: ReadonlyArray<{ path: string; alias: string }> = [
    { path: 'AutomationML_Base_Libraries_AMLEd2_2.11.0.aml', alias: BASE_ALIAS },
    {
        path: 'AutomationML_ObjectReferences_AttributeTypeLib_AMLEd2_1.1.1-beta.aml',
        alias: 'ObjectReferences',
    },
    { path: 'OMG_DD_AttributeTypeLib_v0.1.aml', alias: 'OMG_DD' },
];

/** OriginID of the documents this editor writes. */
export const ORIGIN_ID = 'fpd-editor';

// ---------------------------------------------------------------------------
// Classes
// ---------------------------------------------------------------------------

/** Class names; the same in the system unit class library and the role class library. */
export const PROCESS_CLASS = 'FPD_Process';
export const SYSTEM_LIMIT_CLASS = 'FPD_SystemLimit';
export const PROCESS_OPERATOR_CLASS = 'FPD_ProcessOperator';
export const TECHNICAL_RESOURCE_CLASS = 'FPD_TechnicalResource';

/** The class of each kind of state. */
export const STATE_CLASSES: ReadonlyMap<StateType, string> = new Map<StateType, string>([
    ['product', 'FPD_Product'],
    ['energy', 'FPD_Energy'],
    ['information', 'FPD_Information'],
]);

/** The kind of state a class stands for. */
export const STATE_TYPES: ReadonlyMap<string, StateType> = new Map(
    [...STATE_CLASSES].map(([stateType, cls]) => [cls, stateType]),
);

/** Every class of the library that an InternalElement of a process description can have. */
export const FPD_CLASSES: ReadonlySet<string> = new Set([
    PROCESS_CLASS,
    SYSTEM_LIMIT_CLASS,
    PROCESS_OPERATOR_CLASS,
    TECHNICAL_RESOURCE_CLASS,
    ...STATE_CLASSES.values(),
]);

export type ConnectionKind = FlowType | 'usage';

/** Port class names per connection kind: where it leaves and where it arrives. */
export const PORT_CLASSES: ReadonlyMap<ConnectionKind, { out: string; in: string }> = new Map<
    ConnectionKind,
    { out: string; in: string }
>([
    ['flow', { out: 'FPD_FlowOut', in: 'FPD_FlowIn' }],
    ['parallelFlow', { out: 'FPD_ParallelFlowOut', in: 'FPD_ParallelFlowIn' }],
    ['alternativeFlow', { out: 'FPD_AlternativeFlowOut', in: 'FPD_AlternativeFlowIn' }],
    ['usage', { out: 'FPD_Usage', in: 'FPD_Usage' }],
]);

// ---------------------------------------------------------------------------
// Attributes of the library
// ---------------------------------------------------------------------------

export const IDENTIFICATION = 'Identification';
export const UNIQUE_IDENT = 'uniqueIdent';
export const LONG_NAME = 'longName';
export const SHORT_NAME = 'shortName';
export const VERSION_NUMBER = 'versionNumber';
export const REVISION_NUMBER = 'revisionNumber';

export const CHARACTERISTICS = 'Characteristics';

/**
 * Reference to another object. On a process: the process operator it details.
 * On a state: the state it is another view of.
 */
export const REF_OBJ = 'refObj';
/** On a process operator: the process that details it. */
export const REF_PROCESS = 'refProcess';

/** Bounds of an element: `position` (a point) with `width` and `height`. */
export const VIEW_INFORMATION = 'ViewInformation';
export const POSITION = 'position';
export const WIDTH = 'width';
export const HEIGHT = 'height';
export const X = 'x';
export const Y = 'y';

/** On a port: the point where its connection meets the element. */
export const PORT_COORDINATE = 'PortCoordinate';
/**
 * On the port a connection leaves from: the points between its two ends, as
 * `Waypoint_1`, `Waypoint_2`, … each with a `position`.
 */
export const WAYPOINT_PREFIX = 'Waypoint_';

// ---------------------------------------------------------------------------
// Attributes of this editor
// ---------------------------------------------------------------------------

/**
 * On a state: its `@boundary…`/`@internal` annotation. The VDI_FPD library has
 * no place for it, and the bounds alone do not tell an explicit placement from
 * an automatic one.
 */
export const PLACEMENT_ATTRIBUTE = 'FPDEditor_Placement';

/**
 * On a state that refers to another (`refObj`): the flow the reference stands
 * for. `refObj` says that two states are the same object, not which way it
 * goes, and a reference has no port to carry a path. The value says which way
 * as seen from this state. `Order` is the flow's place among the flows between
 * systems; `Type` is its kind where it is a parallel or an alternative flow;
 * the points of the drawn line follow as `Point_1`, `Point_2`, … from the
 * flow's source to its target.
 */
export const CROSS_FLOW_ATTRIBUTE = 'FPDEditor_Flow';
export const CROSS_FLOW_INCOMING = 'incoming';
export const CROSS_FLOW_OUTGOING = 'outgoing';
export const CROSS_FLOW_ORDER = 'Order';
export const CROSS_FLOW_TYPE = 'Type';
export const CROSS_FLOW_POINT_PREFIX = 'Point_';

/**
 * On the process that collects the elements standing outside every system.
 * AutomationML needs a process around them; the FPD text has none, and the
 * import must not turn that process into a system.
 */
export const NO_SYSTEM_ATTRIBUTE = 'FPDEditor_NoSystem';
