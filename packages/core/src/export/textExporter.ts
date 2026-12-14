/** Text exporter that converts ProcessModel back to FPD text syntax. */

import { Bounds, ModelLayout, StateType, createModelLayout } from '../models/fpdModel';
import { ProcessModel } from '../models/processModel';
import { subProcessIds } from '../models/levels';

const FLOW_TYPE_OPERATORS: Record<string, string> = {
    flow: '-->',
    alternativeFlow: '-.->',
    parallelFlow: '==>',
};

const STATE_TYPE_KEYWORDS: Record<string, string> = {
    product: 'product',
    energy: 'energy',
    information: 'information',
};

function escapeLabel(label: string): string {
    return label.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function exportStateLine(
    state: { id: string; label: string; placement?: string },
    keyword: string,
): string {
    const label = state.label || state.id;
    let line = `${keyword} ${state.id} "${escapeLabel(label)}"`;
    if (state.placement !== undefined) {
        line += ` @${state.placement}`;
    }
    return line;
}

/** Element declarations belonging to one system (or to none, for `undefined`). */
function exportDeclarations(
    model: ProcessModel,
    systemId: string | undefined,
    indent: string,
): string[] {
    const lines: string[] = [];

    // States grouped by type
    const stateTypes: StateType[] = ['product', 'energy', 'information'];
    for (const stateType of stateTypes) {
        const keyword = STATE_TYPE_KEYWORDS[stateType];
        for (const state of model.states) {
            if (state.stateType === stateType && state.systemId === systemId) {
                lines.push(indent + exportStateLine(state, keyword));
            }
        }
    }

    // Process operators, each with its sub-process as a block
    const decomposed = subProcessIds(model);
    for (const po of model.processOperators) {
        if (po.systemId === systemId) {
            const label = po.label || po.id;
            const line = `${indent}process_operator ${po.id} "${escapeLabel(label)}"`;
            if (decomposed.has(po.id)) {
                lines.push(
                    `${line} {`,
                    ...exportElementsForSystem(model, po.id, `${indent}  `),
                    `${indent}}`,
                );
            } else {
                lines.push(line);
            }
        }
    }

    // Technical resources
    for (const tr of model.technicalResources) {
        if (tr.systemId === systemId) {
            const label = tr.label || tr.id;
            lines.push(`${indent}technical_resource ${tr.id} "${escapeLabel(label)}"`);
        }
    }

    return lines;
}

/** Flows and usages belonging to one system (or to none, for `undefined`). */
function exportConnections(
    model: ProcessModel,
    systemId: string | undefined,
    indent: string,
): string[] {
    const lines: string[] = [];

    // Flows
    for (const flow of model.flows) {
        if (flow.systemId === systemId) {
            const flowType = flow.flowType || 'flow';
            const operator = FLOW_TYPE_OPERATORS[flowType] || '-->';
            lines.push(`${indent}${flow.sourceRef} ${operator} ${flow.targetRef}`);
        }
    }

    // Usages
    for (const usage of model.usages) {
        if (usage.systemId === systemId) {
            lines.push(`${indent}${usage.processOperatorRef} <..> ${usage.technicalResourceRef}`);
        }
    }

    return lines;
}

function exportElementsForSystem(
    model: ProcessModel,
    systemId: string | undefined,
    indent: string,
): string[] {
    const declarations = exportDeclarations(model, systemId, indent);
    const connections = exportConnections(model, systemId, indent);
    if (declarations.length > 0 && connections.length > 0) {
        return [...declarations, '', ...connections];
    }
    return [...declarations, ...connections];
}

/** Coordinates with at most two decimals and no trailing zeros. */
function num(value: number): string {
    return String(Math.round(value * 100) / 100);
}

/**
 * The `layout` block: pinned geometry, in the order the parser will meet the
 * items again. Identical connections and equally named systems are told apart
 * by that order; where an earlier one of them has no entry, the entry says
 * which one it is (`#2`).
 */
function exportLayout(model: ProcessModel): string[] {
    const layout = model.layout;
    if (!layout) {
        return [];
    }
    const entries: string[] = [];
    // Per label or connection text: how many there are so far, and how many of
    // them got an entry. The parser hands an entry without `#n` to the first one
    // that has none yet.
    const seen = new Map<string, { all: number; written: number }>();
    const count = (key: string): { all: number; written: number } => {
        const c = seen.get(key) ?? { all: 0, written: 0 };
        seen.set(key, c);
        c.all++;
        return c;
    };
    const ordinal = (c: { all: number; written: number }): string =>
        ++c.written === c.all ? '' : ` #${c.all}`;
    const systemOrder: (string | undefined)[] = [
        ...model.systemLimits.map((sl) => sl.id),
        undefined,
    ];

    for (const sl of model.systemLimits) {
        const b = layout.systems[sl.id];
        const c = count(`system ${sl.label}`);
        if (b) {
            entries.push(
                `  system "${escapeLabel(sl.label)}"${ordinal(c)} ${num(b.x)},${num(b.y)} ${num(b.width)},${num(b.height)}`,
            );
        }
    }

    // In the order the declarations are written: states by type, then process
    // operators, then technical resources. Re-reading the text gives that order.
    const elements = [
        ...(['product', 'energy', 'information'] as StateType[]).flatMap((stateType) =>
            model.states.filter((s) => s.stateType === stateType),
        ),
        ...model.states.filter((s) => !['product', 'energy', 'information'].includes(s.stateType)),
        ...model.processOperators,
        ...model.technicalResources,
    ];
    const box = (b: Bounds): string => `${num(b.x)},${num(b.y)} ${num(b.width)},${num(b.height)}`;
    const path = (part: ModelLayout, id: string): string | undefined => {
        const points = part.connections[id];
        if (!points || points.length < 2) {
            return undefined;
        }
        return points.map(([x, y]) => `${num(x)},${num(y)}`).join(' ');
    };
    /** Entries for the elements and connections that carry `systemId`. */
    const entriesOf = (
        part: ModelLayout,
        systemId: string | undefined,
        indent: string,
    ): string[] => {
        const out: string[] = [];
        for (const flow of model.flows) {
            if (flow.systemId !== systemId) continue;
            const operator = FLOW_TYPE_OPERATORS[flow.flowType || 'flow'] || '-->';
            const text = `${flow.sourceRef} ${operator} ${flow.targetRef}`;
            const c = count(text);
            const p = path(part, flow.id);
            if (p !== undefined) {
                out.push(`${indent}${text}${ordinal(c)} ${p}`);
            }
        }
        for (const usage of model.usages) {
            if (usage.systemId !== systemId) continue;
            const text = `${usage.processOperatorRef} <..> ${usage.technicalResourceRef}`;
            const c = count(text);
            const p = path(part, usage.id);
            if (p !== undefined) {
                out.push(`${indent}${text}${ordinal(c)} ${p}`);
            }
        }
        return out;
    };

    for (const systemId of systemOrder) {
        for (const el of elements) {
            const b = layout.elements[el.id];
            if (b && el.systemId === systemId) {
                entries.push(`  ${el.id} ${box(b)}`);
            }
        }
    }
    for (const systemId of systemOrder) {
        entries.push(...entriesOf(layout, systemId, '  '));
    }

    // One section per sub-process, nested like the blocks they lay out: the
    // frame, the boundary states, what is declared inside, the connections.
    const subProcesses = subProcessIds(model);
    const levelSection = (operatorId: string, indent: string): string[] => {
        const part = layout.levels?.[operatorId] ?? createModelLayout();
        const inner = `${indent}  `;
        const body: string[] = [];
        const frame = part.systems[operatorId];
        if (frame) {
            body.push(`${inner}${operatorId} ${box(frame)}`);
        }
        for (const el of elements) {
            const b = part.elements[el.id];
            if (b && el.systemId !== operatorId) body.push(`${inner}${el.id} ${box(b)}`);
        }
        for (const el of elements) {
            const b = part.elements[el.id];
            if (b && el.systemId === operatorId) body.push(`${inner}${el.id} ${box(b)}`);
        }
        body.push(...entriesOf(part, operatorId, inner));
        for (const po of model.processOperators) {
            if (po.systemId === operatorId && subProcesses.has(po.id)) {
                body.push(...levelSection(po.id, inner));
            }
        }
        return body.length > 0 ? [`${indent}${operatorId} {`, ...body, `${indent}}`] : [];
    };
    for (const po of model.processOperators) {
        if (subProcesses.has(po.id) && !subProcesses.has(po.systemId ?? '')) {
            entries.push(...levelSection(po.id, '  '));
        }
    }

    if (entries.length === 0) {
        return [];
    }
    return ['layout {', ...entries, '}'];
}

export function exportText(model: ProcessModel): string {
    const lines: string[] = [];
    lines.push('@startfpd');

    if (model.title) {
        lines.push(`title "${escapeLabel(model.title)}"`);
    }

    lines.push('');

    if (model.systemLimits.length > 0) {
        // Multi-system export: wrap elements in system blocks.
        //
        // Elements that belong to no system are written at the top level. They
        // used to be dropped here — only cross-system *flows* were emitted — so
        // exporting a document whose states sit outside a system block silently
        // destroyed it: the declarations vanished, and re-reading the file then
        // dropped the flows that referenced them too. Declarations come first so
        // the system blocks below can refer to them.
        const looseDeclarations = exportDeclarations(model, undefined, '');
        if (looseDeclarations.length > 0) {
            lines.push(...looseDeclarations);
            lines.push('');
        }

        for (const sl of model.systemLimits) {
            lines.push(`system "${escapeLabel(sl.label)}" {`);
            const systemLines = exportElementsForSystem(model, sl.id, '  ');
            lines.push(...systemLines);
            lines.push('}');
            lines.push('');
        }

        // Cross-system flows and usages.
        const looseConnections = exportConnections(model, undefined, '');
        if (looseConnections.length > 0) {
            lines.push(...looseConnections);
            lines.push('');
        }
    } else {
        // Flat export (no systems)
        const flatLines = exportElementsForSystem(model, undefined, '');
        lines.push(...flatLines);
        lines.push('');
    }

    const layoutLines = exportLayout(model);
    if (layoutLines.length > 0) {
        lines.push(...layoutLines);
        lines.push('');
    }

    lines.push('@endfpd');
    lines.push('');

    return lines.join('\n');
}
