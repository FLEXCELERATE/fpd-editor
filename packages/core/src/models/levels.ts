/**
 * Levels of a decomposed process description.
 *
 * A process operator can be detailed by a sub-process: the block written after
 * it. What is declared in that block belongs to the sub-process (its `systemId`
 * is the operator's id); the states the operator consumes and produces are used
 * in it under their own ids and are the same objects on both levels.
 *
 * Each level is a diagram of its own. The functions here cut one level out of
 * the model as a model that everything else can treat like any other.
 */

import { Flow, ProcessOperator, State } from './fpdModel';
import { ProcessModel } from './processModel';

/** Ids of the operators that have a sub-process. */
export function subProcessIds(model: ProcessModel): Set<string> {
    return new Set((model.subProcesses ?? []).map((sub) => sub.operatorId));
}

/** Whether the model has more than its top level. */
export function isDecomposed(model: ProcessModel): boolean {
    return (model.subProcesses ?? []).length > 0;
}

/**
 * The top level: everything that is not inside a sub-process. Returns the model
 * itself when nothing is decomposed.
 */
export function topLevel(model: ProcessModel): ProcessModel {
    if (!isDecomposed(model)) {
        return model;
    }
    const inner = subProcessIds(model);
    const outside = (item: { systemId?: string }): boolean =>
        item.systemId === undefined || !inner.has(item.systemId);
    return {
        ...model,
        states: model.states.filter(outside),
        processOperators: model.processOperators.filter(outside),
        technicalResources: model.technicalResources.filter(outside),
        flows: model.flows.filter(outside),
        usages: model.usages.filter(outside),
        subProcesses: undefined,
    };
}

/** The flows through which an operator consumes and produces on its own level. */
function ownFlows(model: ProcessModel, operator: ProcessOperator): Flow[] {
    return model.flows.filter(
        (f) =>
            f.systemId === operator.systemId &&
            (f.sourceRef === operator.id || f.targetRef === operator.id),
    );
}

/** Ids of the states an operator consumes and produces, on its own level. */
export function interfaceOf(
    model: ProcessModel,
    operatorId: string,
): { inputs: Set<string>; outputs: Set<string> } {
    const inputs = new Set<string>();
    const outputs = new Set<string>();
    const operator = model.processOperators.find((po) => po.id === operatorId);
    if (operator) {
        const states = new Set(model.states.map((s) => s.id));
        for (const flow of ownFlows(model, operator)) {
            if (flow.targetRef === operator.id && states.has(flow.sourceRef)) {
                inputs.add(flow.sourceRef);
            }
            if (flow.sourceRef === operator.id && states.has(flow.targetRef)) {
                outputs.add(flow.targetRef);
            }
        }
    }
    return { inputs, outputs };
}

/**
 * The boundary states of a sub-process: states of an outer level that its
 * connections use, in the order of the model.
 */
export function boundaryStates(model: ProcessModel, operatorId: string): State[] {
    const used = new Set<string>();
    for (const flow of model.flows) {
        if (flow.systemId === operatorId) {
            used.add(flow.sourceRef);
            used.add(flow.targetRef);
        }
    }
    return model.states.filter((s) => s.systemId !== operatorId && used.has(s.id));
}

/**
 * One sub-process as a model of its own: a single system named after the
 * operator, holding what is declared in the block plus the boundary states.
 * Returns undefined when the operator has no sub-process.
 */
export function levelOf(model: ProcessModel, operatorId: string): ProcessModel | undefined {
    const operator = model.processOperators.find((po) => po.id === operatorId);
    if (!operator || !subProcessIds(model).has(operatorId)) {
        return undefined;
    }
    const inside = (item: { systemId?: string }): boolean => item.systemId === operatorId;
    const innerOperators = new Set(model.processOperators.filter(inside).map((po) => po.id));
    const nested = (model.subProcesses ?? []).filter((sub) => innerOperators.has(sub.operatorId));
    // On this level a boundary state is placed by what happens to it here, not
    // by the annotation it carries where it is declared.
    const boundary = boundaryStates(model, operatorId).map((state) => ({
        ...state,
        systemId: operatorId,
        placement: undefined,
    }));
    return {
        title: operator.label,
        systemLimits: [
            {
                id: operatorId,
                identification: { uniqueIdent: operatorId, longName: operator.label },
                label: operator.label,
                lineNumber: operator.lineNumber,
            },
        ],
        states: [...boundary, ...model.states.filter(inside)],
        processOperators: model.processOperators.filter(inside),
        technicalResources: model.technicalResources.filter(inside),
        flows: model.flows.filter(inside),
        usages: model.usages.filter(inside),
        // Kept so that a drawing of this level can mark the operators that are
        // detailed further; `topLevel` of this model is the level itself.
        subProcesses: nested.length > 0 ? nested : undefined,
        layout: model.layout?.levels?.[operatorId],
        errors: [],
        warnings: [],
    };
}

/** One step on the way from the top level down to a sub-process. */
export interface LevelStep {
    operatorId: string;
    label: string;
    lineNumber?: number;
}

/**
 * The operators to open, outermost first, to reach the sub-process of
 * `operatorId`. Empty when the operator has no sub-process.
 */
export function levelPath(model: ProcessModel, operatorId: string): LevelStep[] {
    const withSub = subProcessIds(model);
    const path: LevelStep[] = [];
    let id: string | undefined = operatorId;
    while (id !== undefined && withSub.has(id)) {
        const operator: ProcessOperator | undefined = model.processOperators.find(
            (po) => po.id === id,
        );
        if (!operator || path.some((step) => step.operatorId === operator.id)) {
            break;
        }
        path.unshift({
            operatorId: operator.id,
            label: operator.label,
            lineNumber: operator.lineNumber,
        });
        id = operator.systemId;
    }
    return path.length > 0 && path[path.length - 1].operatorId === operatorId ? path : [];
}
