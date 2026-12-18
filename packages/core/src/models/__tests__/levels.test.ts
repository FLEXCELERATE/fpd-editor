import { errorsOf, formatDiagnostic, warningsOf } from '../diagnostic';
import { describe, it, expect } from 'vitest';
import type { ProcessModel } from '../processModel';
import { FpdParser } from '../../parser/parser';
import { exportText } from '../../export/textExporter';
import { computeAllLayouts, computeLayout, computeLevelLayout } from '../../services/layout';
import { PDFDocument } from 'pdf-lib';
import { renderSvg } from '../../services/svgRenderer';
import { validateModel } from '../../parser/validator';
import { FpdService } from '../../fpdService';
import { computeRouting } from '../../services/routing';
import { createModelLayout } from '../fpdModel';
import type { ModelLayout } from '../fpdModel';
import type { DiagramLayout } from '../../services/layout';
import { boundaryStates, interfaceOf, isDecomposed, levelOf, levelPath, topLevel } from '../levels';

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
        expect(errorsOf(model)).toEqual([]);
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
        expect(errorsOf(model)).toEqual([]);
        expect(model.subProcesses).toEqual([{ operatorId: 'O1', lineNumber: 3 }]);
        expect(validateModel(model)).toEqual([]);
    });

    it('reports a missing closing brace and a system inside a block', () => {
        expect(errorsOf(parse(lines('process_operator O1 "X" {', 'product Z "Z"')))).toEqual([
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
        expect(errorsOf(model)).toEqual([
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
        expect(errorsOf(again)).toEqual([]);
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
        expect(warningsOf(new FpdService().parse(DECOMPOSED).model)).toEqual([]);
    });
});

const problemsOf = (model: ProcessModel): string[] => validateModel(model).map(formatDiagnostic);

describe('sub-process rules', () => {
    const check = (...inner: string[]): string[] =>
        problemsOf(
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
        const problems = problemsOf(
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
        const problems = problemsOf(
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

describe('layout of a sub-process', () => {
    const model = parse(DECOMPOSED);

    it('places the boundary states on the frame, by our placement rule', () => {
        const diagram = computeLayout(levelOf(model, 'O1')!);
        const frame = diagram.systemLimits[0];
        const el = (id: string) => diagram.elements.find((e) => e.id === id)!;
        const centre = (id: string) => ({
            x: el(id).x + el(id).width / 2,
            y: el(id).y + el(id).height / 2,
        });
        // Product in: top edge. Product out: bottom edge. Information in: left edge.
        expect(centre('P1').y).toBeCloseTo(frame.y, 1);
        expect(centre('P7').y).toBeCloseTo(frame.y + frame.height, 1);
        expect(centre('I1').x).toBeCloseTo(frame.x, 1);
        // What is declared inside lies inside.
        expect(el('Z1').y).toBeGreaterThan(frame.y);
        expect(el('Z1').y + el('Z1').height).toBeLessThan(frame.y + frame.height);
    });

    const pinned = (source: string, ...layout: string[]) =>
        parse(source.replace('@endfpd', ['layout {', ...layout, '}', '@endfpd'].join('\n')));

    it('reads a section per sub-process from the layout block', () => {
        const m = pinned(
            DECOMPOSED,
            '  P1 100,25 50,50',
            '  O1 {',
            '    O1 350,50 650,700',
            '    P1 400,25 50,50',
            '    Z1 500,300 50,50',
            '    P1 --> O1a 425,75 425,200',
            '    O1b {',
            '      Z1 40,40 50,50',
            '    }',
            '  }',
        );
        expect(errorsOf(m)).toEqual([]);
        // The same state has a place on each level.
        expect(m.layout!.elements['P1']).toEqual({ x: 100, y: 25, width: 50, height: 50 });
        const level = m.layout!.levels!['O1'];
        expect(level.systems['O1']).toEqual({ x: 350, y: 50, width: 650, height: 700 });
        expect(level.elements['P1']).toEqual({ x: 400, y: 25, width: 50, height: 50 });
        expect(level.elements['Z1']).toEqual({ x: 500, y: 300, width: 50, height: 50 });
        expect(Object.values(level.connections)).toEqual([
            [
                [425, 75],
                [425, 200],
            ],
        ]);
        expect(m.layout!.levels!['O1b'].elements['Z1']).toEqual({
            x: 40,
            y: 40,
            width: 50,
            height: 50,
        });

        // The drawing of the level uses them; the top level is not affected.
        const diagram = computeLayout(levelOf(m, 'O1')!);
        expect(diagram.systemLimits[0]).toMatchObject({ x: 350, y: 50, width: 650, height: 700 });
        expect(diagram.elements.find((e) => e.id === 'P1')).toMatchObject({ x: 400, y: 25 });
        expect(computeLayout(m).elements.find((e) => e.id === 'P1')).toMatchObject({
            x: 100,
            y: 25,
        });
    });

    it('reports entries that stand in the wrong place', () => {
        const errors = (...layout: string[]) => errorsOf(pinned(DECOMPOSED, ...layout));
        expect(errors('  Z1 10,10 50,50')).toEqual([
            "Line 36: Element 'Z1' belongs to the sub-process of 'O1'; its entry goes into 'O1 { … }'",
        ]);
        expect(errors('  O1 {', '    O2 10,10 50,50', '  }')).toEqual([
            "Line 37: Element 'O2' is not part of the sub-process of 'O1'",
        ]);
        expect(errors('  O2 {', '    P7 10,10 50,50', '  }')).toEqual([
            "Line 36: 'O2' has no sub-process to lay out",
        ]);
        expect(errors('  O1 {', '    O1 10,10 0,50', '  }')).toEqual([
            "Line 37: The frame of 'O1' needs x,y and a positive width,height",
        ]);
        expect(
            errorsOf(
                parse(DECOMPOSED.replace('@endfpd', 'layout {\n  O1 {\n    Z1 1,1 5,5\n@endfpd')),
            ),
        ).toEqual([
            "Line 36: Missing '}' for 'O1' in layout",
            "Line 35: Missing '}' for layout block",
        ]);
    });

    it('keeps every level of a fully pinned drawing through the text', () => {
        // Pin everything as it is drawn, on every level.
        const pin = (diagram: DiagramLayout, frameId?: string): ModelLayout => {
            const part = createModelLayout();
            for (const e of diagram.elements) {
                part.elements[e.id] = { x: e.x, y: e.y, width: e.width, height: e.height };
            }
            for (const sl of diagram.systemLimits) {
                part.systems[frameId ?? sl.id] = {
                    x: sl.x,
                    y: sl.y,
                    width: sl.width,
                    height: sl.height,
                };
            }
            for (const r of computeRouting(diagram.elements, diagram.connections)) {
                part.connections[r.conn.id] = r.points.map(([x, y]) => [x, y]);
            }
            return part;
        };
        const drawn = parse(DECOMPOSED);
        const layout = pin(computeLayout(drawn));
        layout.levels = {
            O1: pin(computeLayout(levelOf(drawn, 'O1')!), 'O1'),
            O1b: pin(computeLayout(levelOf(drawn, 'O1b')!), 'O1b'),
        };
        drawn.layout = layout;

        const text = exportText(drawn);
        expect(text).toContain('\n  O1 {\n    O1 ');
        expect(text).toContain('\n    O1b {\n      O1b ');
        const again = parse(text);
        expect(errorsOf(again)).toEqual([]);
        expect(exportText(again)).toBe(text);

        // Same drawings as before, on each level.
        const boxes = (d: DiagramLayout) =>
            d.elements.map((e) => [e.id, Math.round(e.x), Math.round(e.y)]).sort();
        expect(boxes(computeLayout(again))).toEqual(boxes(computeLayout(parse(DECOMPOSED))));
        for (const id of ['O1', 'O1b']) {
            expect(boxes(computeLayout(levelOf(again, id)!))).toEqual(
                boxes(computeLayout(levelOf(parse(DECOMPOSED), id)!)),
            );
        }
    });
});

describe('drawing of a level', () => {
    const model = new FpdParser(DECOMPOSED).parse();

    it('marks the operators that have a sub-process', () => {
        const top = computeLayout(model);
        const o1 = top.elements.find((e) => e.id === 'O1');
        expect(o1?.decomposed).toBe(true);
        expect(top.elements.filter((e) => e.decomposed).map((e) => e.id)).toEqual(['O1']);
        const svg = renderSvg(top);
        expect(svg).toMatch(/data-element-id="O1"[^>]*data-decomposed="true"/);
        expect(svg.match(/data-decomposition-mark/g)).toHaveLength(1);
    });

    it('draws a sub-process and marks what is detailed further in it', () => {
        const level = computeLevelLayout(model, 'O1');
        expect(level).toBeDefined();
        const ids = level!.elements.map((e) => e.id);
        expect(ids).toContain('O1a');
        expect(ids).toContain('O1b');
        expect(ids).not.toContain('O1');
        expect(level!.elements.filter((e) => e.decomposed).map((e) => e.id)).toEqual(['O1b']);
        expect(level!.systemLimits.map((s) => s.id)).toEqual(['O1']);
    });

    it('has no drawing for an operator without a sub-process', () => {
        expect(computeLevelLayout(model, 'O1a')).toBeUndefined();
        expect(computeLevelLayout(model, 'nope')).toBeUndefined();
    });

    it('names the way down to a level', () => {
        expect(levelPath(model, 'O1').map((s) => s.operatorId)).toEqual(['O1']);
        expect(levelPath(model, 'O1b').map((s) => s.operatorId)).toEqual(['O1', 'O1b']);
        expect(levelPath(model, 'O1a')).toEqual([]);
        const service = new FpdService();
        expect(service.level(model)?.path).toEqual([]);
        expect(service.level(model, 'O1b')?.path.map((s) => s.label)).toHaveLength(2);
        expect(service.level(model, 'O1a')).toBeUndefined();
    });
});

describe('exports of a decomposed model', () => {
    const service = new FpdService();

    it('lists the drawings of all levels, outer before inner', () => {
        const model = new FpdParser(DECOMPOSED).parse();
        expect(computeAllLayouts(model).map((level) => level.operatorId)).toEqual([
            undefined,
            'O1',
            'O1b',
        ]);
    });

    it('writes a PDF with one page per level, or one level alone', async () => {
        const pages = async (bytes: Uint8Array): Promise<number> =>
            (await PDFDocument.load(bytes)).getPageCount();
        expect(await pages(await service.exportPdf(DECOMPOSED))).toBe(3);
        expect(await pages(await service.exportPdf(DECOMPOSED, undefined, 'O1b'))).toBe(1);
        await expect(service.exportPdf(DECOMPOSED, undefined, 'O1a')).rejects.toThrow(
            "'O1a' is not a process operator with a sub-process",
        );
    });

    it('draws one level as SVG', () => {
        expect(service.exportSvg(DECOMPOSED)).toContain('data-element-id="O1"');
        const inner = service.exportSvg(DECOMPOSED, 'O1');
        expect(inner).toContain('data-element-id="O1a"');
        expect(inner).not.toContain('data-element-id="O1"');
        expect(() => service.exportSvg(DECOMPOSED, 'nope')).toThrow('sub-process');
    });

    it('says that VDI 3682 XML holds the top level only', () => {
        const { xml, warnings } = service.buildXml(DECOMPOSED);
        expect(warnings).toEqual([
            "Sub-processes are not written to VDI 3682 XML: the file holds the top level only, without the detail of 'O1', 'O1b'",
        ]);
        expect(xml).not.toContain('O1a');
        expect(service.buildXml('@startfpd\nproduct P1 "a"\n@endfpd').warnings).toEqual([]);
    });
});
