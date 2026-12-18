/** VDI 3682 connection rule validation for Formalized Process Descriptions. */

import type { Diagnostic } from '../models/diagnostic';
import { formatDiagnostic } from '../models/diagnostic';
import type { Flow, Usage } from '../models/fpdModel';
import { ProcessModel } from '../models/processModel';
import { FLOW_OPERATORS, USAGE_OPERATOR } from './syntax';
import { interfaceOf, isDecomposed, levelOf, topLevel } from '../models/levels';

type ElementCategory = 'state' | 'process_operator' | 'technical_resource';

function problem(line: number | undefined, message: string): Diagnostic {
    return { severity: 'warning', message, line };
}

/** A connection as it is written in the text, which is how the reader knows it. */
function flowText(flow: Flow): string {
    return `${flow.sourceRef} ${FLOW_OPERATORS[flow.flowType] ?? FLOW_OPERATORS.flow} ${flow.targetRef}`;
}

function usageText(usage: Usage): string {
    return `${usage.processOperatorRef} ${USAGE_OPERATOR} ${usage.technicalResourceRef}`;
}

export function validateConnections(model: ProcessModel): Diagnostic[] {
    const errors: Diagnostic[] = [];
    const flowProblem = (flow: Flow, message: string): void => {
        errors.push(problem(flow.lineNumber, `Flow ${flowText(flow)}: ${message}`));
    };
    const usageProblem = (usage: Usage, message: string): void => {
        errors.push(problem(usage.lineNumber, `Usage ${usageText(usage)}: ${message}`));
    };

    // Build lookup maps for O(1) access
    const elementCategory = new Map<string, ElementCategory>();
    const elementSystemId = new Map<string, string | undefined>();

    for (const s of model.states) {
        elementCategory.set(s.id, 'state');
        elementSystemId.set(s.id, s.systemId);
    }
    for (const po of model.processOperators) {
        elementCategory.set(po.id, 'process_operator');
        elementSystemId.set(po.id, po.systemId);
    }
    for (const tr of model.technicalResources) {
        elementCategory.set(tr.id, 'technical_resource');
        elementSystemId.set(tr.id, tr.systemId);
    }

    // Track seen flow connections for duplicate detection
    const seenFlows = new Set<string>();

    for (const flow of model.flows) {
        const sourceType = elementCategory.get(flow.sourceRef) ?? null;
        const targetType = elementCategory.get(flow.targetRef) ?? null;

        // Check references exist
        if (sourceType === null) {
            flowProblem(flow, `source '${flow.sourceRef}' not found`);
            continue;
        }
        if (targetType === null) {
            flowProblem(flow, `target '${flow.targetRef}' not found`);
            continue;
        }

        // Check for duplicate flows
        const pair = `${flow.sourceRef}:${flow.targetRef}`;
        if (seenFlows.has(pair)) {
            flowProblem(
                flow,
                `duplicate connection from ` + `'${flow.sourceRef}' to '${flow.targetRef}'`,
            );
        } else {
            seenFlows.add(pair);
        }

        // Validate source-target pairs for flows
        let valid = false;
        if (sourceType === 'state' && targetType === 'state') {
            // State -> State: only allowed as cross-system connection
            const sourceSys = elementSystemId.get(flow.sourceRef);
            const targetSys = elementSystemId.get(flow.targetRef);
            if (
                flow.systemId === undefined &&
                sourceSys !== targetSys &&
                sourceSys !== undefined &&
                targetSys !== undefined
            ) {
                valid = true;
            } else {
                flowProblem(
                    flow,
                    `State -> State connection from ` +
                        `'${flow.sourceRef}' to '${flow.targetRef}' is only allowed ` +
                        `as a cross-system connection (outside system blocks, ` +
                        `between states in different systems)`,
                );
                continue;
            }
        } else if (sourceType === 'state' && targetType === 'process_operator') {
            valid = true;
        } else if (sourceType === 'process_operator' && targetType === 'state') {
            valid = true;
        }

        if (!valid) {
            flowProblem(
                flow,
                `invalid connection from ` +
                    `${sourceType} '${flow.sourceRef}' to ` +
                    `${targetType} '${flow.targetRef}'. ` +
                    `Flows must connect State <-> ProcessOperator`,
            );
            continue;
        }

        // Check for cross-system State <-> ProcessOperator flows
        if (
            model.systemLimits.length > 0 &&
            ((sourceType === 'state' && targetType === 'process_operator') ||
                (sourceType === 'process_operator' && targetType === 'state'))
        ) {
            const sourceSys = elementSystemId.get(flow.sourceRef);
            const targetSys = elementSystemId.get(flow.targetRef);
            if (sourceSys !== undefined && targetSys !== undefined && sourceSys !== targetSys) {
                flowProblem(
                    flow,
                    `cross-system reference from ` +
                        `'${flow.sourceRef}' (system '${sourceSys}') to ` +
                        `'${flow.targetRef}' (system '${targetSys}'). ` +
                        `Use State -> State connections for cross-system linking`,
                );
            }
        }
    }

    // Validate usages
    const seenUsages = new Set<string>();

    for (const usage of model.usages) {
        const poType = elementCategory.get(usage.processOperatorRef) ?? null;
        const trType = elementCategory.get(usage.technicalResourceRef) ?? null;

        if (poType === null) {
            usageProblem(usage, `process operator ` + `'${usage.processOperatorRef}' not found`);
            continue;
        }
        if (trType === null) {
            usageProblem(
                usage,
                `technical resource ` + `'${usage.technicalResourceRef}' not found`,
            );
            continue;
        }

        if (poType !== 'process_operator') {
            usageProblem(usage, `'${usage.processOperatorRef}' ` + `is not a ProcessOperator`);
        }
        if (trType !== 'technical_resource') {
            usageProblem(usage, `'${usage.technicalResourceRef}' ` + `is not a TechnicalResource`);
        }

        // Check for cross-system usages
        if (model.systemLimits.length > 0) {
            const poSys = elementSystemId.get(usage.processOperatorRef);
            const trSys = elementSystemId.get(usage.technicalResourceRef);
            if (poSys !== undefined && trSys !== undefined && poSys !== trSys) {
                usageProblem(
                    usage,
                    `cross-system reference between ` +
                        `'${usage.processOperatorRef}' (system '${poSys}') and ` +
                        `'${usage.technicalResourceRef}' (system '${trSys}'). ` +
                        `TechnicalResources must belong to the same system as ` +
                        `their ProcessOperator`,
                );
            }
        }

        // Check for duplicate usages
        const uPair = `${usage.processOperatorRef}:${usage.technicalResourceRef}`;
        if (seenUsages.has(uPair)) {
            usageProblem(
                usage,
                `duplicate usage between ` +
                    `'${usage.processOperatorRef}' and ` +
                    `'${usage.technicalResourceRef}'`,
            );
        } else {
            seenUsages.add(uPair);
        }
    }

    return errors;
}

/**
 * Elements that take part in no flow and no usage. Such an element says nothing
 * about the process; it is usually a leftover or a connection still to be drawn.
 */
export function validateConnectivity(model: ProcessModel): Diagnostic[] {
    const connected = new Set<string>();
    for (const flow of model.flows) {
        connected.add(flow.sourceRef);
        connected.add(flow.targetRef);
    }
    for (const usage of model.usages) {
        connected.add(usage.processOperatorRef);
        connected.add(usage.technicalResourceRef);
    }

    const STATE_NAMES: Record<string, string> = {
        product: 'Product',
        energy: 'Energy',
        information: 'Information',
    };
    const elements: { id: string; kind: string; lineNumber?: number }[] = [
        ...model.states.map((s) => ({ ...s, kind: STATE_NAMES[s.stateType] ?? 'State' })),
        ...model.processOperators.map((po) => ({ ...po, kind: 'Process operator' })),
        ...model.technicalResources.map((tr) => ({ ...tr, kind: 'Technical resource' })),
    ];

    return elements
        .filter((el) => !connected.has(el.id))
        .sort((a, b) => (a.lineNumber ?? Infinity) - (b.lineNumber ?? Infinity))
        .map((el) =>
            problem(el.lineNumber, `${el.kind} '${el.id}' is not connected to any other element`),
        );
}

/**
 * Rules for sub-processes: what a block after a process operator may use of
 * the level around it.
 */
export function validateDecomposition(model: ProcessModel): Diagnostic[] {
    const problems: Diagnostic[] = [];
    const homes = new Map<string, string | undefined>();
    const states = new Set<string>();
    for (const s of model.states) {
        homes.set(s.id, s.systemId);
        states.add(s.id);
    }
    for (const po of model.processOperators) homes.set(po.id, po.systemId);
    for (const tr of model.technicalResources) homes.set(tr.id, tr.systemId);

    for (const sub of model.subProcesses ?? []) {
        const op = sub.operatorId;
        const { inputs, outputs } = interfaceOf(model, op);
        const usedInside = new Set<string>();
        const reported = new Set<string>();
        const once = (key: string, line: number | undefined, message: string): void => {
            if (!reported.has(key)) {
                reported.add(key);
                problems.push(problem(line, message));
            }
        };

        const flows = model.flows.filter((f) => f.systemId === op);
        for (const flow of flows) {
            for (const [id, isSource] of [
                [flow.sourceRef, true],
                [flow.targetRef, false],
            ] as const) {
                if (!homes.has(id) || homes.get(id) === op) {
                    continue; // unknown (reported elsewhere) or declared in this block
                }
                usedInside.add(id);
                if (!states.has(id) || (!inputs.has(id) && !outputs.has(id))) {
                    once(
                        `outside:${id}`,
                        flow.lineNumber,
                        `'${id}' is declared outside '${op}'; inside ` +
                            `'${op}' only the states it consumes or produces can be used`,
                    );
                } else if (isSource && !inputs.has(id)) {
                    once(
                        `source:${id}`,
                        flow.lineNumber,
                        `'${op}' produces '${id}'; inside '${op}' it ` +
                            `can only be the result of a process operator`,
                    );
                } else if (!isSource && !outputs.has(id)) {
                    once(
                        `target:${id}`,
                        flow.lineNumber,
                        `'${op}' consumes '${id}'; inside '${op}' it ` +
                            `can only go into a process operator`,
                    );
                }
            }
        }
        for (const usage of model.usages.filter((u) => u.systemId === op)) {
            for (const id of [usage.processOperatorRef, usage.technicalResourceRef]) {
                if (homes.has(id) && homes.get(id) !== op) {
                    once(
                        `outside:${id}`,
                        usage.lineNumber,
                        `'${id}' is declared outside '${op}'; inside ` +
                            `'${op}' only the states it consumes or produces can be used`,
                    );
                }
            }
        }

        // A sub-process that says anything has to account for everything its
        // operator consumes and produces. An empty one is still to be filled.
        if (flows.length > 0) {
            for (const id of inputs) {
                if (!usedInside.has(id)) {
                    problems.push(
                        problem(
                            sub.lineNumber,
                            `'${op}' consumes '${id}', which its sub-process does not use`,
                        ),
                    );
                }
            }
            for (const id of outputs) {
                if (!usedInside.has(id)) {
                    problems.push(
                        problem(
                            sub.lineNumber,
                            `'${op}' produces '${id}', which its sub-process does not produce`,
                        ),
                    );
                }
            }
        }
    }
    return problems;
}

/** Every check of this module, on every level of the model. */
export function validateModel(model: ProcessModel): Diagnostic[] {
    if (!isDecomposed(model)) {
        return [...validateConnections(model), ...validateConnectivity(model)];
    }
    const problems = [...validateConnections(topLevel(model))];
    for (const sub of model.subProcesses ?? []) {
        const level = levelOf(model, sub.operatorId);
        if (level) {
            // What a block uses of the outer level without being allowed to is
            // reported by validateDecomposition, not as "not found" here.
            const here = new Set(
                [...level.states, ...level.processOperators, ...level.technicalResources].map(
                    (el) => el.id,
                ),
            );
            level.flows = level.flows.filter((f) => here.has(f.sourceRef) && here.has(f.targetRef));
            level.usages = level.usages.filter(
                (u) => here.has(u.processOperatorRef) && here.has(u.technicalResourceRef),
            );
            problems.push(...validateConnections(level));
        }
    }
    problems.push(...validateDecomposition(model), ...validateConnectivity(model));
    // A finding that two checks make is reported once.
    const seen = new Set<string>();
    return problems.filter((p) => {
        const text = formatDiagnostic(p);
        return !seen.has(text) && seen.add(text) !== undefined;
    });
}
