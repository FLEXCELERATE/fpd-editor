import { formatDiagnostic } from '../../models/diagnostic';
import { describe, it, expect } from 'vitest';
import { validateConnections, validateConnectivity } from '../validator';
import { FpdParser } from '../parser';
import { createProcessModel } from '../../models/processModel';
import type {
    State,
    ProcessOperator,
    TechnicalResource,
    Flow,
    Usage,
    SystemLimit,
} from '../../models/fpdModel';

function makeState(id: string, systemId?: string): State {
    return {
        id,
        stateType: 'product',
        identification: { uniqueIdent: id, longName: id },
        label: id,
        systemId,
    };
}

function makePO(id: string, systemId?: string): ProcessOperator {
    return {
        id,
        identification: { uniqueIdent: id, longName: id },
        label: id,
        systemId,
    };
}

function makeTR(id: string, systemId?: string): TechnicalResource {
    return {
        id,
        identification: { uniqueIdent: id, longName: id },
        label: id,
        systemId,
    };
}

function makeFlow(id: string, sourceRef: string, targetRef: string, systemId?: string): Flow {
    return { id, sourceRef, targetRef, flowType: 'flow', systemId };
}

function makeUsage(id: string, poRef: string, trRef: string, systemId?: string): Usage {
    return { id, processOperatorRef: poRef, technicalResourceRef: trRef, systemId };
}

function makeSystem(id: string, label: string): SystemLimit {
    return { id, identification: { uniqueIdent: id, longName: label }, label };
}

describe('validateConnections', () => {
    it('returns no errors for an empty model', () => {
        const model = createProcessModel();
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors).toHaveLength(0);
    });

    it('accepts State -> ProcessOperator flow', () => {
        const model = createProcessModel();
        model.states.push(makeState('s1'));
        model.processOperators.push(makePO('po1'));
        model.flows.push(makeFlow('f1', 's1', 'po1'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors).toHaveLength(0);
    });

    it('accepts ProcessOperator -> State flow', () => {
        const model = createProcessModel();
        model.processOperators.push(makePO('po1'));
        model.states.push(makeState('s1'));
        model.flows.push(makeFlow('f1', 'po1', 's1'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors).toHaveLength(0);
    });

    it('rejects State -> State within same system', () => {
        const model = createProcessModel();
        model.systemLimits.push(makeSystem('sys1', 'System 1'));
        model.states.push(makeState('s1', 'sys1'));
        model.states.push(makeState('s2', 'sys1'));
        model.flows.push(makeFlow('f1', 's1', 's2', 'sys1'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.some((e) => e.includes('State -> State'))).toBe(true);
    });

    it('accepts State -> State cross-system (outside system block)', () => {
        const model = createProcessModel();
        model.systemLimits.push(makeSystem('sys1', 'System 1'));
        model.systemLimits.push(makeSystem('sys2', 'System 2'));
        model.states.push(makeState('s1', 'sys1'));
        model.states.push(makeState('s2', 'sys2'));
        // systemId undefined means the flow is declared outside a system block
        model.flows.push(makeFlow('f1', 's1', 's2', undefined));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors).toHaveLength(0);
    });

    it('rejects ProcessOperator -> TechnicalResource flow', () => {
        const model = createProcessModel();
        model.processOperators.push(makePO('po1'));
        model.technicalResources.push(makeTR('tr1'));
        model.flows.push(makeFlow('f1', 'po1', 'tr1'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.some((e) => e.includes('invalid connection'))).toBe(true);
    });

    it('reports duplicate flow', () => {
        const model = createProcessModel();
        model.states.push(makeState('s1'));
        model.processOperators.push(makePO('po1'));
        model.flows.push(makeFlow('f1', 's1', 'po1'));
        model.flows.push(makeFlow('f2', 's1', 'po1'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors.some((e) => e.includes('duplicate connection'))).toBe(true);
    });

    it('accepts usage between ProcessOperator and TechnicalResource', () => {
        const model = createProcessModel();
        model.processOperators.push(makePO('po1'));
        model.technicalResources.push(makeTR('tr1'));
        model.usages.push(makeUsage('u1', 'po1', 'tr1'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors).toHaveLength(0);
    });

    it('rejects usage with wrong types', () => {
        const model = createProcessModel();
        model.states.push(makeState('s1'));
        model.technicalResources.push(makeTR('tr1'));
        model.usages.push(makeUsage('u1', 's1', 'tr1'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.some((e) => e.includes('is not a ProcessOperator'))).toBe(true);
    });

    it('rejects cross-system usage', () => {
        const model = createProcessModel();
        model.systemLimits.push(makeSystem('sys1', 'System 1'));
        model.systemLimits.push(makeSystem('sys2', 'System 2'));
        model.processOperators.push(makePO('po1', 'sys1'));
        model.technicalResources.push(makeTR('tr1', 'sys2'));
        model.usages.push(makeUsage('u1', 'po1', 'tr1'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors.some((e) => e.includes('cross-system reference'))).toBe(true);
    });

    it('reports duplicate usage', () => {
        const model = createProcessModel();
        model.processOperators.push(makePO('po1'));
        model.technicalResources.push(makeTR('tr1'));
        model.usages.push(makeUsage('u1', 'po1', 'tr1'));
        model.usages.push(makeUsage('u2', 'po1', 'tr1'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors.some((e) => e.includes('duplicate usage'))).toBe(true);
    });

    it('rejects usage where processOperatorRef points to a State', () => {
        const model = createProcessModel();
        model.states.push(makeState('s1'));
        model.technicalResources.push(makeTR('tr1'));
        // s1 is a State, not a ProcessOperator
        model.usages.push(makeUsage('u1', 's1', 'tr1'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.some((e) => e.includes('is not a ProcessOperator'))).toBe(true);
    });

    it('rejects usage where technicalResourceRef points to a ProcessOperator', () => {
        const model = createProcessModel();
        model.processOperators.push(makePO('po1'));
        model.processOperators.push(makePO('po2'));
        // po2 is a PO, not a TechnicalResource
        model.usages.push(makeUsage('u1', 'po1', 'po2'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.some((e) => e.includes('is not a TechnicalResource'))).toBe(true);
    });

    it('reports error when flow references a non-existent source', () => {
        const model = createProcessModel();
        model.processOperators.push(makePO('po1'));
        model.flows.push(makeFlow('f1', 'ghost', 'po1'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.some((e) => e.includes('ghost'))).toBe(true);
    });

    it('reports error when flow references a non-existent target', () => {
        const model = createProcessModel();
        model.states.push(makeState('s1'));
        model.flows.push(makeFlow('f1', 's1', 'ghost'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.some((e) => e.includes('ghost'))).toBe(true);
    });

    it('reports error when usage references a non-existent PO', () => {
        const model = createProcessModel();
        model.technicalResources.push(makeTR('tr1'));
        model.usages.push(makeUsage('u1', 'ghost_po', 'tr1'));
        const errors = validateConnections(model).map(formatDiagnostic);
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.some((e) => e.includes('ghost_po'))).toBe(true);
    });
});

describe('validateConnectivity', () => {
    const check = (lines: string[]): string[] =>
        validateConnectivity(
            new FpdParser(['@startfpd', ...lines, '@endfpd'].join('\n')).parse(),
        ).map(formatDiagnostic);

    it('accepts a model in which every element is connected', () => {
        expect(
            check([
                'product P1 "Raw"',
                'product P2 "Done"',
                'process_operator PO1 "Cut"',
                'technical_resource TR1 "Laser"',
                'P1 --> PO1',
                'PO1 --> P2',
                'PO1 <..> TR1',
            ]),
        ).toEqual([]);
    });

    it('reports elements without any flow or usage, with their line', () => {
        expect(
            check([
                'product P1 "Raw"',
                'energy E1 "Power"',
                'process_operator PO1 "Cut"',
                'process_operator PO2 "Idle"',
                'technical_resource TR1 "Laser"',
                'P1 --> PO1',
            ]),
        ).toEqual([
            "Line 3: Energy 'E1' is not connected to any other element",
            "Line 5: Process operator 'PO2' is not connected to any other element",
            "Line 6: Technical resource 'TR1' is not connected to any other element",
        ]);
    });

    it('counts a flow between two systems as a connection', () => {
        expect(
            check([
                'system "A" {',
                '  product P1 "Part"',
                '}',
                'system "B" {',
                '  product P2 "Part"',
                '}',
                'P1 --> P2',
            ]),
        ).toEqual([]);
    });
});
