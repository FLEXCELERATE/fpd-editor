/** Container model for a complete VDI 3682 process description. */

import type { Diagnostic } from './diagnostic';
import {
    Characteristic,
    Flow,
    ModelLayout,
    ProcessOperator,
    State,
    SubProcess,
    SystemLimit,
    TechnicalResource,
    Usage,
} from './fpdModel';

export interface ProcessModel {
    title: string;
    systemLimits: SystemLimit[];
    states: State[];
    processOperators: ProcessOperator[];
    technicalResources: TechnicalResource[];
    flows: Flow[];
    usages: Usage[];
    /** Operators detailed by a sub-process; absent when nothing is decomposed (see models/levels). */
    subProcesses?: SubProcess[];
    /** Characteristics of elements (`characteristic` statements); absent when there are none. */
    characteristics?: Characteristic[];
    /** Geometry pinned by the document (the `layout` block); absent when everything is automatic. */
    layout?: ModelLayout;
    /** Errors and warnings; see `errorsOf`, `warningsOf` and `hasErrors`. */
    diagnostics: Diagnostic[];
}

export function createProcessModel(): ProcessModel {
    return {
        title: 'Untitled Process',
        systemLimits: [],
        states: [],
        processOperators: [],
        technicalResources: [],
        flows: [],
        usages: [],
        diagnostics: [],
    };
}
