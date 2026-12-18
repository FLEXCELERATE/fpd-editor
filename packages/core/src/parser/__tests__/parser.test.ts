import { errorsOf, warningsOf } from '../../models/diagnostic';
import { describe, it, expect } from 'vitest';
import { FpdParser } from '../parser';
import { exportText } from '../../export/textExporter';

function parse(source: string) {
    return new FpdParser(source).parse();
}

describe('FpdParser', () => {
    it('parses minimal valid FPD to an empty model with no errors', () => {
        const model = parse('@startfpd\n@endfpd');
        expect(errorsOf(model)).toHaveLength(0);
        expect(model.states).toHaveLength(0);
        expect(model.flows).toHaveLength(0);
    });

    it('parses title', () => {
        const model = parse('@startfpd\ntitle "My Process"\n@endfpd');
        expect(model.title).toBe('My Process');
        expect(errorsOf(model)).toHaveLength(0);
    });

    it('parses product element declaration', () => {
        const model = parse('@startfpd\nproduct p1 "Product One"\n@endfpd');
        expect(model.states).toHaveLength(1);
        expect(model.states[0].id).toBe('p1');
        expect(model.states[0].stateType).toBe('product');
        expect(model.states[0].label).toBe('Product One');
        expect(errorsOf(model)).toHaveLength(0);
    });

    it('parses energy element declaration', () => {
        const model = parse('@startfpd\nenergy e1 "Energy One"\n@endfpd');
        expect(model.states).toHaveLength(1);
        expect(model.states[0].stateType).toBe('energy');
    });

    it('parses information element declaration', () => {
        const model = parse('@startfpd\ninformation i1\n@endfpd');
        expect(model.states).toHaveLength(1);
        expect(model.states[0].stateType).toBe('information');
    });

    it('parses process_operator element declaration', () => {
        const model = parse('@startfpd\nprocess_operator po1 "Operator"\n@endfpd');
        expect(model.processOperators).toHaveLength(1);
        expect(model.processOperators[0].id).toBe('po1');
        expect(model.processOperators[0].label).toBe('Operator');
    });

    it('parses technical_resource element declaration', () => {
        const model = parse('@startfpd\ntechnical_resource tr1 "Resource"\n@endfpd');
        expect(model.technicalResources).toHaveLength(1);
        expect(model.technicalResources[0].id).toBe('tr1');
        expect(model.technicalResources[0].label).toBe('Resource');
    });

    it('uses string literal as label', () => {
        const model = parse('@startfpd\nproduct p1 "Custom Label"\n@endfpd');
        expect(model.states[0].label).toBe('Custom Label');
    });

    it('defaults label to id when no string given', () => {
        const model = parse('@startfpd\nproduct p1\n@endfpd');
        expect(model.states[0].label).toBe('p1');
    });

    it('reports error on duplicate element ID', () => {
        const model = parse('@startfpd\nproduct p1\nproduct p1\n@endfpd');
        expect(errorsOf(model).length).toBeGreaterThan(0);
        expect(errorsOf(model).some((e) => e.includes('Duplicate element ID'))).toBe(true);
    });

    it('parses flow connections (-->) into model.flows', () => {
        const model = parse('@startfpd\nproduct s1\nprocess_operator po1\ns1 --> po1\n@endfpd');
        expect(model.flows).toHaveLength(1);
        expect(model.flows[0].sourceRef).toBe('s1');
        expect(model.flows[0].targetRef).toBe('po1');
        expect(model.flows[0].flowType).toBe('flow');
    });

    it('parses alternative flow connections (-.->) into model.flows', () => {
        const model = parse('@startfpd\nproduct s1\nprocess_operator po1\ns1 -.-> po1\n@endfpd');
        expect(model.flows).toHaveLength(1);
        expect(model.flows[0].flowType).toBe('alternativeFlow');
    });

    it('parses parallel flow connections (==>) into model.flows', () => {
        const model = parse('@startfpd\nproduct s1\nprocess_operator po1\ns1 ==> po1\n@endfpd');
        expect(model.flows).toHaveLength(1);
        expect(model.flows[0].flowType).toBe('parallelFlow');
    });

    it('parses usage connections (<..>) into model.usages', () => {
        const model = parse(
            '@startfpd\nprocess_operator po1\ntechnical_resource tr1\npo1 <..> tr1\n@endfpd',
        );
        expect(model.usages).toHaveLength(1);
        expect(model.usages[0].processOperatorRef).toBe('po1');
        expect(model.usages[0].technicalResourceRef).toBe('tr1');
    });

    it('reports error for undefined element in connection', () => {
        const model = parse('@startfpd\nproduct s1\ns1 --> unknown\n@endfpd');
        expect(errorsOf(model).some((e) => e.includes("'unknown' is not defined"))).toBe(true);
    });

    it('parses system blocks into model.systemLimits', () => {
        const model = parse('@startfpd\nsystem "My System" {\n}\n@endfpd');
        expect(model.systemLimits).toHaveLength(1);
        expect(model.systemLimits[0].label).toBe('My System');
    });

    it('assigns systemId to elements inside system blocks', () => {
        const model = parse(
            '@startfpd\nsystem "Sys" {\nproduct p1\nprocess_operator po1\n}\n@endfpd',
        );
        expect(model.states[0].systemId).toBeDefined();
        expect(model.processOperators[0].systemId).toBeDefined();
        expect(model.states[0].systemId).toBe(model.processOperators[0].systemId);
    });

    it('reports an error for nested system blocks', () => {
        const src = [
            '@startfpd',
            'system "Outer" {',
            '  system "Inner" {',
            '    product p_inner',
            '  }',
            '}',
            '@endfpd',
        ].join('\n');
        const model = parse(src);
        expect(errorsOf(model)).toContain('Line 3: Nested system blocks are not supported');
    });

    it('restores the outer system id after a nested system block ends', () => {
        const src = [
            '@startfpd',
            'system "Outer" {',
            '  product p_before',
            '  system "Inner" {',
            '    product p_inner',
            '  }',
            '  product p_after',
            '}',
            'product p_outside',
            '@endfpd',
        ].join('\n');
        const model = parse(src);

        const outerId = model.systemLimits.find((sl) => sl.label === 'Outer')!.id;
        const pBefore = model.states.find((s) => s.id === 'p_before')!;
        const pAfter = model.states.find((s) => s.id === 'p_after')!;
        const pOutside = model.states.find((s) => s.id === 'p_outside')!;

        // Elements following the inner block still belong to the outer system
        expect(pBefore.systemId).toBe(outerId);
        expect(pAfter.systemId).toBe(outerId);
        // Elements after the outer block belong to no system
        expect(pOutside.systemId).toBeUndefined();
    });

    it('handles elements in system and connections outside', () => {
        const src = [
            '@startfpd',
            'system "Sys" {',
            '  product s1',
            '  process_operator po1',
            '}',
            's1 --> po1',
            '@endfpd',
        ].join('\n');
        const model = parse(src);
        expect(model.states).toHaveLength(1);
        expect(model.processOperators).toHaveLength(1);
        expect(model.flows).toHaveLength(1);
        expect(model.flows[0].systemId).toBeUndefined();
        expect(errorsOf(model)).toHaveLength(0);
    });

    it('reports error for missing @startfpd', () => {
        const model = parse('product p1\n@endfpd');
        expect(errorsOf(model).length).toBeGreaterThan(0);
        expect(errorsOf(model).some((e) => e.includes('Expected START_FPD'))).toBe(true);
    });

    it('reports error for missing @endfpd but model is still valid', () => {
        const model = parse('@startfpd\nproduct p1');
        expect(errorsOf(model).some((e) => e.includes('Missing @endfpd'))).toBe(true);
        // Model still has the parsed element
        expect(model.states).toHaveLength(1);
    });

    it('sets placement annotation on states', () => {
        const model = parse('@startfpd\nproduct p1 @boundary\n@endfpd');
        expect(model.states[0].placement).toBe('boundary');
        expect(errorsOf(model)).toHaveLength(0);
    });

    it('warns when placement annotation is used on non-state element', () => {
        const model = parse('@startfpd\nprocess_operator po1 @boundary\n@endfpd');
        expect(warningsOf(model).length).toBeGreaterThan(0);
        expect(warningsOf(model).some((w) => w.includes('ignored'))).toBe(true);
    });

    it('skips comments', () => {
        const model = parse('@startfpd\n// this is a comment\nproduct p1\n@endfpd');
        expect(model.states).toHaveLength(1);
        expect(errorsOf(model)).toHaveLength(0);
    });

    it('reports error for empty source', () => {
        const model = parse('');
        expect(errorsOf(model).length).toBeGreaterThan(0);
    });

    it('collects multiple errors in a single parse', () => {
        const src = [
            '@startfpd',
            'product p1',
            'product p1', // duplicate ID
            's1 --> s2', // both undefined
            '@endfpd',
        ].join('\n');
        const model = parse(src);
        // Should contain at least 2 distinct errors (duplicate + undefined ref)
        expect(errorsOf(model).length).toBeGreaterThanOrEqual(2);
    });

    it('continues parsing after encountering an unknown keyword', () => {
        const src = [
            '@startfpd',
            'foobar baz', // unknown keyword
            'product p1 "Valid"', // valid element after the error
            '@endfpd',
        ].join('\n');
        const model = parse(src);
        // Parser should recover and still parse the valid product
        expect(model.states).toHaveLength(1);
        expect(model.states[0].id).toBe('p1');
        // But also report the error
        expect(errorsOf(model).length).toBeGreaterThan(0);
    });

    it('recovers after a malformed connection and parses subsequent statements', () => {
        const src = [
            '@startfpd',
            'product p1',
            'process_operator po1',
            'p1 -->', // missing target
            'p1 --> po1', // valid connection
            '@endfpd',
        ].join('\n');
        const model = parse(src);
        // The valid connection should still be parsed
        expect(model.flows.length).toBeGreaterThanOrEqual(1);
        expect(model.flows.some((f) => f.sourceRef === 'p1' && f.targetRef === 'po1')).toBe(true);
        // And the malformed connection should produce an error
        expect(errorsOf(model).length).toBeGreaterThan(0);
    });

    it('surfaces lexer errors for unterminated strings in model.errors', () => {
        const src = ['@startfpd', 'product p1 "oops', 'product p2 "Fine"', '@endfpd'].join('\n');
        const model = parse(src);
        expect(errorsOf(model)).toContain('Line 2: Unterminated string');
        // The truncated string is still used as the label (graceful recovery)
        expect(model.states.map((s) => s.id)).toEqual(['p1', 'p2']);
        expect(model.states[0].label).toBe('oops');
        expect(model.states[1].label).toBe('Fine');
    });

    it('handles system with missing closing brace gracefully', () => {
        const src = [
            '@startfpd',
            'system "Open" {',
            '  product p1',
            // missing closing brace
            '@endfpd',
        ].join('\n');
        const model = parse(src);
        // Should still parse the product inside the system
        expect(model.states).toHaveLength(1);
        // Should report an error about missing brace or @endfpd
        expect(errorsOf(model).length).toBeGreaterThan(0);
    });
});

describe('layout block', () => {
    const parse = (lines: string[]) =>
        new FpdParser(['@startfpd', ...lines, '@endfpd'].join('\n')).parse();

    const BODY = [
        'system "Reactor" {',
        '  product P1 "In"',
        '  product P2 "Out"',
        '  process_operator PO1 "React"',
        '  technical_resource TR1 "Tank"',
        '  P1 --> PO1',
        '  PO1 --> P2',
        '  PO1 <..> TR1',
        '}',
    ];

    it('pins elements, systems and connection paths', () => {
        const model = parse([
            ...BODY,
            'layout {',
            '  system "Reactor" 100,100 600,400',
            '  P1 75.5,-20 50,50',
            '  P1 --> PO1 100,30 100,90 260,90',
            '  PO1 <..> TR1 400 200 520 200',
            '}',
        ]);
        expect(errorsOf(model)).toEqual([]);
        expect(model.layout).toEqual({
            systems: { system_1: { x: 100, y: 100, width: 600, height: 400 } },
            elements: { P1: { x: 75.5, y: -20, width: 50, height: 50 } },
            connections: {
                flow_1: [
                    [100, 30],
                    [100, 90],
                    [260, 90],
                ],
                usage_1: [
                    [400, 200],
                    [520, 200],
                ],
            },
        });
    });

    it('leaves the model without layout when there is no block', () => {
        expect(parse(BODY).layout).toBeUndefined();
    });

    it('may stand before the elements it refers to', () => {
        const model = parse(['layout {', '  P1 10,10 50,50', '}', ...BODY]);
        expect(errorsOf(model)).toEqual([]);
        expect(model.layout?.elements['P1']).toEqual({ x: 10, y: 10, width: 50, height: 50 });
    });

    it('reports entries that refer to nothing or are incomplete', () => {
        const model = parse([
            ...BODY,
            'layout {',
            '  P9 10,10 50,50',
            '  P1 10,10 50',
            '  P2 10,10 0,50',
            '  P2 --> PO1 1,2 3,4',
            '  P1 --> PO1 1,2 3',
            '  system "Nowhere" 0,0 10,10',
            '}',
        ]);
        expect(errorsOf(model)).toEqual([
            "Line 12: Element 'P9' is not defined",
            "Line 13: Element 'P1' needs x,y and a positive width,height",
            "Line 14: Element 'P2' needs x,y and a positive width,height",
            "Line 15: Connection 'P2 --> PO1' is not defined",
            "Line 16: Connection 'P1 --> PO1' needs at least two x,y points",
            'Line 17: System "Nowhere" is not defined',
        ]);
    });

    it('does not disturb identifiers that contain digits', () => {
        const model = parse(['product P1 "a"', 'process_operator PO12 "b"', 'P1 --> PO12']);
        expect(errorsOf(model)).toEqual([]);
        expect(model.flows).toHaveLength(1);
    });
});

describe('layout block: the word, numbers and items written alike', () => {
    const read = (lines: string[]) =>
        new FpdParser(['@startfpd', ...lines, '@endfpd'].join('\n')).parse();

    it('keeps `layout` usable as an element id', () => {
        const model = read([
            'product layout "Layout plan"',
            'process_operator PO1 "Build"',
            'layout --> PO1',
            'layout {',
            '  layout 10,20 50,50',
            '  layout --> PO1 1,2 3,4',
            '}',
        ]);
        expect(errorsOf(model)).toEqual([]);
        expect(model.states.map((s) => s.id)).toEqual(['layout']);
        expect(model.flows).toHaveLength(1);
        expect(model.layout!.elements['layout']).toEqual({ x: 10, y: 20, width: 50, height: 50 });
        expect(model.layout!.connections[model.flows[0].id]).toEqual([
            [1, 2],
            [3, 4],
        ]);
    });

    it('still rejects a layout block inside a system', () => {
        const model = read(['system "A" {', '  product P1 "a"', '  layout {', '  }', '}']);
        expect(errorsOf(model)).toEqual(['Line 4: layout cannot be used inside a system block']);
    });

    it('reads numbers with nothing before or after the dot', () => {
        const model = read(['product P1 "a"', 'layout {', '  P1 .5,1. -.25,4', '}']);
        // The width is negative, so the entry is refused; the numbers are what counts here.
        expect(errorsOf(model)).toEqual([
            "Line 4: Element 'P1' needs x,y and a positive width,height",
        ]);
        const ok = read(['product P1 "a"', 'layout {', '  P1 .5,1. 3.,4', '}']);
        expect(errorsOf(ok)).toEqual([]);
        expect(ok.layout!.elements['P1']).toEqual({ x: 0.5, y: 1, width: 3, height: 4 });
        const negative = read(['product P1 "a"', 'layout {', '  P1 -.5,-1. 3,4', '}']);
        expect(negative.layout!.elements['P1']).toEqual({ x: -0.5, y: -1, width: 3, height: 4 });
    });

    it('does not take the dots of a usage for part of a number', () => {
        const model = read([
            'process_operator PO1 "a"',
            'technical_resource TR1 "b"',
            'PO1 <..> TR1',
        ]);
        expect(errorsOf(model)).toEqual([]);
        expect(model.usages).toHaveLength(1);
    });

    const TWINS = [
        'system "A" {',
        '  product P1 "a"',
        '  process_operator PO1 "b"',
        '  P1 --> PO1',
        '  P1 --> PO1',
        '}',
        'system "A" {',
        '  product P2 "c"',
        '}',
    ];

    it('pins the system and the connection an entry names with #n', () => {
        const model = read([
            ...TWINS,
            'layout {',
            '  system "A" #2 500,0 100,100',
            '  P1 --> PO1 #2 1,2 3,4',
            '}',
        ]);
        expect(errorsOf(model)).toEqual([]);
        expect(model.layout!.systems).toEqual({
            system_2: { x: 500, y: 0, width: 100, height: 100 },
        });
        expect(model.layout!.connections).toEqual({
            flow_2: [
                [1, 2],
                [3, 4],
            ],
        });
    });

    it('takes entries without #n in the order of the document, and reports a missing one', () => {
        const model = read([
            ...TWINS,
            'layout {',
            '  system "A" 0,0 100,100',
            '  system "A" 500,0 100,100',
            '  system "A" #3 900,0 100,100',
            '  system "A" #1 900,0 100,100',
            '}',
        ]);
        expect(Object.keys(model.layout!.systems)).toEqual(['system_1', 'system_2']);
        expect(errorsOf(model)).toEqual([
            'Line 14: System "A" #3 is not defined',
            'Line 15: System "A" #1 is not defined',
        ]);
    });

    it('writes #n where an earlier item of the same name has no entry, and reads it back', () => {
        const model = read(TWINS);
        model.layout = {
            elements: {},
            systems: { system_2: { x: 500, y: 0, width: 100, height: 100 } },
            connections: {
                flow_2: [
                    [1, 2],
                    [3, 4],
                ],
            },
        };
        const text = exportText(model);
        expect(text).toContain('  system "A" #2 500,0 100,100');
        expect(text).toContain('  P1 --> PO1 #2 1,2 3,4');
        const again = new FpdParser(text).parse();
        expect(errorsOf(again)).toEqual([]);
        expect(again.layout).toEqual(model.layout);

        // With every twin pinned, no number is needed.
        model.layout.systems['system_1'] = { x: 0, y: 0, width: 100, height: 100 };
        model.layout.connections['flow_1'] = model.layout.connections['flow_2'];
        expect(exportText(model)).not.toContain('#');
    });
});
