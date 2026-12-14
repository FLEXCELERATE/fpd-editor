import { describe, it, expect } from 'vitest';
import { FpdParser } from '../../parser/parser';
import { exportText } from '../../export/textExporter';
import { computeLayout } from '../../services/layout';
import { validateModel } from '../../parser/validator';
import { FpdService } from '../../fpdService';
import { boundaryStates, interfaceOf, isDecomposed, levelOf, topLevel } from '../levels';

const DECOMPOSED = [
    '@startfpd',
    'title "Dosing"',
    'system "Module" {',
    '  product P1 "Medium" @boundary-top',
    '  product P7 "Stored Medium"',
    '  information I1 "Level"',
    '  process_operator O1 "Storing" {',
    '    product Z1 "Filled Tank"',
    '    process_operator O1a "Filling"',
    '    process_operator O1b "Holding" {',
    '      product Z2 "Settled Medium"',
    '      process_operator O1b1 "Settling"',
    '      process_operator O1b2 "Releasing"',
    '      Z1 --> O1b1',
    '      O1b1 --> Z2',
    '      Z2 --> O1b2',
    '      O1b2 --> P7',
    '    }',
    '    technical_resource T1 "Tank"',
    '',
    '    P1 --> O1a',
    '    I1 --> O1a',
    '    O1a --> Z1',
    '    Z1 --> O1b',
    '    O1b --> P7',
    '    O1a <..> T1',
    '  }',
    '  process_operator O2 "Transporting"',
    '',
    '  P1 --> O1',
    '  I1 --> O1',
    '  O1 --> P7',
    '  P7 --> O2',
    '}',
    '@endfpd',
].join('\n');

const parse = (source: string) => new FpdParser(source).parse();
const lines = (...body: string[]): string => ['@startfpd', ...body, '@endfpd'].join('\n');

describe('sub-process syntax', () => {
    it('reads the block after a process operator as its sub-process', () => {
        const model = parse(DECOMPOSED);
        expect(model.errors).toEqual([]);
        expect(model.subProcesses).toEqual([
            { operatorId: 'O1', lineNumber: 7 },
            { operatorId: 'O1b', lineNumber: 10 },
        ]);
        const home = (id: string): string | undefined =>
            [...model.states, ...model.processOperators, ...model.technicalResources].find(
                (el) => el.id === id,
            )!.systemId;
        expect(home('O1')).toBe('system_1');
        expect(home('Z1')).toBe('O1');
        expect(home('O1a')).toBe('O1');
        expect(home('T1')).toBe('O1');
        expect(home('O1b1')).toBe('O1b');
        // What follows the block belongs to the system again.
        expect(home('O2')).toBe('system_1');
        const after = model.flows.find((f) => f.sourceRef === 'P7' && f.targetRef === 'O2')!;
        expect(after.systemId).toBe('system_1');
        expect(model.flows.filter((f) => f.systemId === 'O1')).toHaveLength(5);
        expect(model.usages[0].systemId).toBe('O1');
    });

    it('leaves a model without blocks as it was', () => {
        const model = parse(lines('product P1 "A"', 'process_operator O1 "X"', 'P1 --> O1'));
        expect(model.subProcesses).toBeUndefined();
        expect(isDecomposed(model)).toBe(false);
        expect(topLevel(model)).toBe(model);
    });

    it('accepts an empty block: a sub-process still to be filled', () => {
        const model = parse(lines('product P1 "A"', 'process_operator O1 "X" {', '}', 'P1 --> O1'));
        expect(model.errors).toEqual([]);
        expect(model.subProcesses).toEqual([{ operatorId: 'O1', lineNumber: 3 }]);
        expect(validateModel(model)).toEqual([]);
    });

    it('reports a missing closing brace and a system inside a block', () => {
        expect(parse(lines('process_operator O1 "X" {', 'product Z "Z"')).errors).toEqual([
            `Line 2: Missing '}' for process operator 'O1' ("X")`,
        ]);
        const model = parse(
            lines(
                'process_operator O1 "X" {',
                '  system "S" {',
                '    product Q "Q"',
                '  }',
                '  product Z "Z"',
                '}',
            ),
        );
        expect(model.errors).toEqual([
            "Line 3: A system cannot be declared inside process operator 'O1'",
        ]);
        expect(model.states.map((s) => s.id)).toEqual(['Z']);
    });

    it('writes the block back and reads the same model again', () => {
        const model = parse(DECOMPOSED);
        const text = exportText(model);
        expect(text).toContain('  process_operator O1 "Storing" {\n    product Z1 "Filled Tank"');
        expect(text).toContain('    process_operator O1b "Holding" {\n      product Z2');
        const again = parse(text);
        expect(again.errors).toEqual([]);
        const shape = (m: typeof model) => ({
            subs: m.subProcesses!.map((s) => s.operatorId),
            elements: [...m.states, ...m.processOperators, ...m.technicalResources]
                .map((el) => `${el.id}@${el.systemId}`)
                .sort(),
            flows: m.flows.map((f) => `${f.sourceRef}>${f.targetRef}@${f.systemId}`).sort(),
            usages: m.usages.map(
                (u) => `${u.processOperatorRef}~${u.technicalResourceRef}@${u.systemId}`,
            ),
        });
        expect(shape(again)).toEqual(shape(model));
        expect(exportText(again)).toBe(text);
    });
});

describe('levels', () => {
    const model = parse(DECOMPOSED);

    it('cuts out the top level', () => {
        const top = topLevel(model);
        expect(top.states.map((s) => s.id)).toEqual(['P1', 'P7', 'I1']);
        expect(top.processOperators.map((po) => po.id)).toEqual(['O1', 'O2']);
        expect(top.technicalResources).toEqual([]);
        expect(top.flows).toHaveLength(4);
        expect(model.states).toHaveLength(5); // the model itself is untouched
    });

    it('knows what an operator consumes and produces', () => {
        const { inputs, outputs } = interfaceOf(model, 'O1');
        expect([...inputs]).toEqual(['P1', 'I1']);
        expect([...outputs]).toEqual(['P7']);
        // One level down, the interface is read on that level.
        const inner = interfaceOf(model, 'O1b');
        expect([...inner.inputs]).toEqual(['Z1']);
        expect([...inner.outputs]).toEqual(['P7']);
    });

    it('cuts out a sub-process with its boundary states', () => {
        expect(boundaryStates(model, 'O1').map((s) => s.id)).toEqual(['P1', 'P7', 'I1']);
        const level = levelOf(model, 'O1')!;
        expect(level.title).toBe('Storing');
        expect(level.systemLimits.map((sl) => [sl.id, sl.label])).toEqual([['O1', 'Storing']]);
        expect(level.states.map((s) => s.id)).toEqual(['P1', 'P7', 'I1', 'Z1']);
        expect(level.states.every((s) => s.systemId === 'O1')).toBe(true);
        // The annotation of the outer level does not apply here.
        expect(level.states.find((s) => s.id === 'P1')!.placement).toBeUndefined();
        expect(level.processOperators.map((po) => po.id)).toEqual(['O1a', 'O1b']);
        expect(level.technicalResources.map((tr) => tr.id)).toEqual(['T1']);
        expect(level.flows).toHaveLength(5);

        const deeper = levelOf(model, 'O1b')!;
        expect(deeper.states.map((s) => s.id)).toEqual(['P7', 'Z1', 'Z2']);
        expect(levelOf(model, 'O2')).toBeUndefined();
    });

    it('draws the top level, and each sub-process as a diagram of its own', () => {
        const top = computeLayout(model);
        expect(top.elements.map((el) => el.id).sort()).toEqual(['I1', 'O1', 'O2', 'P1', 'P7']);
        const level = computeLayout(levelOf(model, 'O1')!);
        expect(level.elements.map((el) => el.id).sort()).toEqual(
            ['I1', 'O1a', 'O1b', 'P1', 'P7', 'T1', 'Z1'].sort(),
        );
        expect(level.systemLimits).toHaveLength(1);
    });

    it('is free of warnings', () => {
        expect(new FpdService().parse(DECOMPOSED).model.warnings).toEqual([]);
    });
});

describe('sub-process rules', () => {
    const check = (...inner: string[]): string[] =>
        validateModel(
            parse(
                lines(
                    'product P1 "In"',
                    'product P2 "Out"',
                    'product P3 "Other"',
                    'process_operator O1 "X" {',
                    ...inner,
                    '}',
                    'process_operator O2 "Y"',
                    'P1 --> O1',
                    'O1 --> P2',
                    'P2 --> O2',
                    'O2 --> P3',
                ),
            ),
        );

    it('accepts a sub-process that uses exactly what its operator consumes and produces', () => {
        expect(check('process_operator A "A"', 'P1 --> A', 'A --> P2')).toEqual([]);
    });

    it('rejects a state the operator neither consumes nor produces', () => {
        expect(check('process_operator A "A"', 'P1 --> A', 'A --> P2', 'A --> P3')).toEqual([
            "Line 9: 'P3' is declared outside 'O1'; inside 'O1' only the states it consumes or produces can be used",
        ]);
    });

    it('rejects the wrong direction', () => {
        expect(check('process_operator A "A"', 'P2 --> A', 'A --> P1')).toEqual([
            "Line 7: 'O1' produces 'P2'; inside 'O1' it can only be the result of a process operator",
            "Line 8: 'O1' consumes 'P1'; inside 'O1' it can only go into a process operator",
        ]);
    });

    it('allows both directions for a state the operator consumes and produces', () => {
        const problems = validateModel(
            parse(
                lines(
                    'product C "Catalyst"',
                    'process_operator O1 "X" {',
                    '  process_operator A "A"',
                    '  C --> A',
                    '  A --> C',
                    '}',
                    'C --> O1',
                    'O1 --> C',
                ),
            ),
        );
        expect(problems).toEqual([]);
    });

    it('warns when an input or output is left out', () => {
        expect(check('process_operator A "A"', 'product Z "Z"', 'P1 --> A', 'A --> Z')).toEqual([
            "Line 5: 'O1' produces 'P2', which its sub-process does not produce",
        ]);
    });

    it('rejects a technical resource of the outer level', () => {
        const problems = validateModel(
            parse(
                lines(
                    'product P1 "In"',
                    'technical_resource T "T"',
                    'process_operator O1 "X" {',
                    '  process_operator A "A"',
                    '  P1 --> A',
                    '  A <..> T',
                    '}',
                    'P1 --> O1',
                    'O1 <..> T',
                ),
            ),
        );
        expect(problems).toEqual([
            "Line 7: 'T' is declared outside 'O1'; inside 'O1' only the states it consumes or produces can be used",
        ]);
    });
});
