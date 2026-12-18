/**
 * Whole documents through the whole engine: text in, drawing and exports out.
 * Each case is a document that once went wrong between two parts that were
 * fine on their own.
 */

import { describe, expect, it } from 'vitest';
import { FpdService } from '../fpdService';
import { errorsOf, warningsOf } from '../models/diagnostic';

const svc = new FpdService();
const doc = (...lines: string[]): string => ['@startfpd', ...lines, '@endfpd', ''].join('\n');

function overlaps(
    a: { x: number; y: number; width: number; height: number },
    b: { x: number; y: number; width: number; height: number },
): boolean {
    return (
        a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    );
}

describe('technical resources', () => {
    const resources = (source: string) =>
        svc.parse(source).diagram.elements.filter((e) => e.type === 'technicalResource');

    it('puts two resources of one operator side by side', () => {
        const [t1, t2] = resources(
            doc(
                'product P1 "In"',
                'process_operator O1 "Mix"',
                'technical_resource T1 "Mixer"',
                'technical_resource T2 "Pump"',
                'P1 --> O1',
                'O1 <..> T1',
                'O1 <..> T2',
            ),
        );
        expect(overlaps(t1, t2)).toBe(false);
        expect(t1.y).toBe(t2.y);
    });

    it('keeps the resources of operators in one row apart', () => {
        const placed = resources(
            doc(
                'product P1 "In"',
                'process_operator O1 "A"',
                'process_operator O2 "B"',
                'technical_resource T1 "One"',
                'technical_resource T2 "Two"',
                'P1 --> O1',
                'P1 --> O2',
                'O1 <..> T1',
                'O2 <..> T2',
            ),
        );
        expect(placed).toHaveLength(2);
        expect(overlaps(placed[0], placed[1])).toBe(false);
    });
});

describe('ids that are also names of built-in properties', () => {
    const source = doc(
        'title "Names"',
        'product toString "In"',
        'product __proto__ "Out"',
        'process_operator constructor "Work"',
        'technical_resource hasOwnProperty "Tool"',
        'toString --> constructor',
        'constructor --> __proto__',
        'constructor <..> hasOwnProperty',
    );

    it('are drawn like any other', () => {
        const { model, diagram } = svc.parse(source);
        expect(errorsOf(model)).toEqual([]);
        expect(warningsOf(model)).toEqual([]);
        expect(diagram.elements.map((e) => e.id).sort()).toEqual([
            '__proto__',
            'constructor',
            'hasOwnProperty',
            'toString',
        ]);
        expect(diagram.connections).toHaveLength(3);
        expect(svc.renderSvg(source)).toContain('Work');
    });

    it('survive every export and the way back', async () => {
        const text = svc.exportText(source);
        expect(svc.exportText(text)).toBe(text);
        expect(svc.parse(text).model.flows).toHaveLength(2);
        const fromXml = svc.importFile(svc.exportXml(source), 'names.xml');
        expect(errorsOf(fromXml.model)).toEqual([]);
        expect(fromXml.model.flows).toHaveLength(2);
        const fromAml = svc.importFile(svc.exportAml(source), 'names.aml');
        expect(errorsOf(fromAml.model)).toEqual([]);
        expect(fromAml.model.usages).toHaveLength(1);
        expect((await svc.exportPdf(source)).length).toBeGreaterThan(0);
    });

    it('can be pinned in the layout block', () => {
        const pinned = source.replace(
            '@endfpd',
            'layout {\n  constructor 300,200 150,80\n}\n@endfpd',
        );
        const { model, diagram } = svc.parse(pinned);
        expect(errorsOf(model)).toEqual([]);
        expect(diagram.elements.find((e) => e.id === 'constructor')).toMatchObject({
            x: 300,
            y: 200,
        });
        expect(svc.exportText(pinned)).toContain('  constructor 300,200 150,80');
    });
});

describe('labels with quotes and backslashes', () => {
    it('reads what the text export writes', () => {
        const source = doc(
            'product P1 "C:\\temp"',
            'process_operator O1 "say \\"hi\\" \\\\ bye"',
            '',
            'P1 --> O1',
        );
        const { model } = svc.parse(source);
        expect(errorsOf(model)).toEqual([]);
        expect(model.states[0].label).toBe('C:\\temp');
        expect(model.processOperators[0].label).toBe('say "hi" \\ bye');

        // Exporting settles on one spelling and stays there.
        const once = svc.exportText(source);
        expect(once).toContain('product P1 "C:\\\\temp"');
        expect(svc.exportText(once)).toBe(once);
        expect(svc.parse(once).model.states[0].label).toBe('C:\\temp');
    });

    it('takes a quoted label from an XML file into text that parses', () => {
        const xml = svc
            .exportXml(doc('product P1 "x"', 'process_operator O1 "y"', 'P1 --> O1'))
            .replace('longName="x"', 'longName="5 &quot; pipe&#10;second line"');
        const imported = svc.importFile(xml, 'quoted.xml');
        expect(errorsOf(imported.model)).toEqual([]);
        expect(imported.model.states[0].label).toBe('5 " pipe second line');
        expect(imported.model.flows).toHaveLength(1);
    });
});

describe('a flow between systems written inside a system block', () => {
    it('is drawn once', () => {
        const { model, diagram } = svc.parse(
            doc(
                'system "A" {',
                '  product P1 "a"',
                '  process_operator O1 "o"',
                '  product P2 "b"',
                '  P1 --> O1',
                '  O1 --> P2',
                '}',
                'system "B" {',
                '  product P3 "c"',
                '  process_operator O2 "p"',
                '  P3 --> O2',
                '  P2 --> P3',
                '}',
            ),
        );
        const ids = diagram.connections.map((c) => c.id);
        expect(ids).toHaveLength(model.flows.length);
        expect(new Set(ids).size).toBe(ids.length);
        // Where it belongs is still said, with its line and as it is written.
        expect(warningsOf(model)).toEqual([
            expect.stringMatching(/^Line 13: Flow P2 --> P3: State -> State connection/),
        ]);
    });
});

describe('a declaration that is refused', () => {
    it('takes its block with it', () => {
        const { model } = svc.parse(
            doc(
                'product P1 "a"',
                'process_operator O1 "o"',
                'process_operator O1 "again" {',
                '  process_operator O1a "x"',
                '  P1 --> O1a',
                '}',
                'P1 --> O1',
            ),
        );
        expect(errorsOf(model)).toEqual(["Line 4: Duplicate element ID 'O1'"]);
        expect(model.processOperators.map((po) => po.id)).toEqual(['O1']);
        expect(model.flows).toHaveLength(1);
    });

    it('covers the ids the editor gives to systems', () => {
        const { model } = svc.parse(
            doc('system "A" {', '  product system_1 "a"', '  process_operator O1 "o"', '}'),
        );
        expect(errorsOf(model)).toEqual([
            "Line 3: 'system_1' cannot be used as an element ID: the editor numbers the " +
                'systems of a document this way',
        ]);
    });
});

describe('VDI 3682 XML', () => {
    it('turns ids that FPD text cannot hold into ones it can', () => {
        const xml = svc
            .exportXml(
                doc(
                    'product P1 "In"',
                    'product P2 "Out"',
                    'process_operator O1 "Work"',
                    'technical_resource T1 "Tool"',
                    'P1 --> O1',
                    'O1 --> P2',
                    'O1 <..> T1',
                ),
            )
            .replace(/"P1"/g, '"a-1"')
            .replace(/"P2"/g, '"4711"')
            .replace(/"O1"/g, '"product"')
            .replace(/"T1"/g, '"a_1"');
        const imported = svc.importFile(xml, 'ids.xml');
        expect(errorsOf(imported.model)).toEqual([]);
        expect(imported.model.states.map((s) => s.id)).toEqual(['a_1_2', '_4711']);
        expect(imported.model.processOperators.map((po) => po.id)).toEqual(['product_2']);
        expect(imported.model.technicalResources.map((tr) => tr.id)).toEqual(['a_1']);
        expect(imported.model.flows.map((f) => `${f.sourceRef}>${f.targetRef}`)).toEqual([
            'a_1_2>product_2',
            'product_2>_4711',
        ]);
        expect(imported.model.usages).toHaveLength(1);
        expect(imported.importWarnings).toEqual([
            "3 element ID(s) cannot be written in FPD text and were changed, for example 'a-1' to 'a_1_2'",
        ]);
        expect(imported.model.diagnostics.filter((d) => d.fromImport)).toHaveLength(1);
    });

    it('says that it holds one system limit only', () => {
        const { warnings } = svc.buildXml(
            doc(
                'system "A" {',
                '  product P1 "a"',
                '  process_operator O1 "o"',
                '  P1 --> O1',
                '}',
                'system "B" {',
                '  product P2 "b"',
                '  process_operator O2 "p"',
                '  P2 --> O2',
                '}',
            ),
        );
        expect(warnings).toEqual([
            'VDI 3682 XML holds one system limit: the elements of all 2 systems are written ' +
                'into "A", and the names of "B" are not written',
        ]);
    });
});

describe('connections and systems', () => {
    it('draws a flow that is written after the block of its elements', () => {
        const { diagram } = svc.parse(
            doc(
                'system "A" {',
                '  product P1 "In"',
                '  process_operator O1 "Do"',
                '  product P2 "Out"',
                '  O1 --> P2',
                '}',
                'P1 --> O1',
            ),
        );
        expect(diagram.connections.map((c) => `${c.sourceId}>${c.targetId}`).sort()).toEqual([
            'O1>P2',
            'P1>O1',
        ]);
        // P1 takes its place at the operator, not in the row of loose elements.
        const at = (id: string) => diagram.elements.find((e) => e.id === id)!;
        expect(at('P1').y).toBeLessThan(at('O1').y);
    });

    it('keeps the next system clear of a technical resource', () => {
        const { diagram } = svc.parse(
            doc(
                'system "A" {',
                '  product P1 "In"',
                '  process_operator O1 "Do"',
                '  technical_resource T1 "Tool"',
                '  P1 --> O1',
                '  O1 <..> T1',
                '}',
                'system "B" {',
                '  product Q1 "In"',
                '  process_operator R1 "Do"',
                '  Q1 --> R1',
                '}',
            ),
        );
        const resource = diagram.elements.find((e) => e.id === 'T1')!;
        for (const other of diagram.elements.filter((e) => e.id !== 'T1')) {
            expect(overlaps(resource, other), other.id).toBe(false);
        }
        const limitOfB = diagram.systemLimits[1];
        expect(overlaps(resource, limitOfB)).toBe(false);
    });

    it('gives a flow between systems its line', () => {
        const { diagram } = svc.parse(
            doc(
                'system "A" {',
                '  product P1 "a"',
                '  process_operator O1 "o"',
                '  product P2 "b"',
                '  P1 --> O1',
                '  O1 --> P2',
                '}',
                'system "B" {',
                '  product P3 "c"',
                '  process_operator O2 "p"',
                '  P3 --> O2',
                '}',
                'P2 --> P3',
            ),
        );
        expect(diagram.connections.find((c) => c.isCrossSystem)).toMatchObject({ lineNumber: 14 });
    });
});
