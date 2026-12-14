/** Container model for a complete VDI 3682 process description. */

import {
    Flow,
    ModelLayout,
    ProcessOperator,
    State,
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
    /** Geometry pinned by the document (the `layout` block); absent when everything is automatic. */
    layout?: ModelLayout;
    errors: string[];
    warnings: string[];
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
        errors: [],
        warnings: [],
    };
}
