import { errorsOf, warningsOf } from '../../models/diagnostic';
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FpdService } from '../../fpdService';
import { FpdParser } from '../../parser/parser';
import { computeLayout } from '../../services/layout';
import { detectFormat } from '../../import/xmlImporter';
import { parseXml, findChildren, type XmlElement } from '../../xml/miniXml';
import { buildAml, exportAml } from '../amlExporter';
import { computeRouting } from '../../services/routing';
import { importAml } from '../amlImporter';

const svc = new FpdService();
const NOW = new Date('2026-01-02T03:04:05Z');

function fixture(name: string): string {
    return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf-8');
}

function example(name: string): string {
    return readFileSync(
        fileURLToPath(new URL(`../../../../../docs/examples/${name}`, import.meta.url)),
        'utf-8',
    );
}

function toAml(source: string): string {
    const model = new FpdParser(source).parse();
    expect(errorsOf(model)).toEqual([]);
    return exportAml(model, computeLayout(model), { now: NOW });
}

/** All descendants with the given tag. */
function all(root: XmlElement, tag: string): XmlElement[] {
    const found: XmlElement[] = [];
    const walk = (e: XmlElement): void => {
        if (e.tag === tag) found.push(e);
        e.children.forEach(walk);
    };
    walk(root);
    return found;
}

const SIMPLE = [
    '@startfpd',
    'title "Bohren"',
    'system "Bohren" {',
    '  product P1 "Werkstück ohne Bohrung"',
    '  product P2 "Werkstück mit Loch"',
    '  energy E1 "Strom"',
    '  process_operator PO1 "Bohren"',
    '  technical_resource TR1 "Bohrmaschine"',
    '  P1 --> PO1',
    '  E1 --> PO1',
    '  PO1 --> P2',
    '  PO1 <..> TR1',
    '}',
    '@endfpd',
].join('\n');

describe('AutomationML export', () => {
    it('writes one FPD_Process with system limit, elements, ports and links', () => {
        const root = parseXml(toAml(SIMPLE));
        expect(root.tag).toBe('CAEXFile');
        expect(root.attrs['SchemaVersion']).toBe('3.0');

        const hierarchies = findChildren(root, 'InstanceHierarchy');
        expect(hierarchies).toHaveLength(1);
        expect(hierarchies[0].attrs['Name']).toBe('Bohren');

        const processes = findChildren(hierarchies[0], 'InternalElement');
        expect(processes).toHaveLength(1);
        expect(processes[0].attrs['RefBaseSystemUnitPath']).toBe(
            'VDI_FPD_SystemUnitClassLib/FPD_Process',
        );

        const classes = findChildren(processes[0], 'InternalElement').map(
            (ie) => ie.attrs['RefBaseSystemUnitPath'].split('/')[1],
        );
        expect(classes).toEqual([
            'FPD_SystemLimit',
            'FPD_Product',
            'FPD_Product',
            'FPD_Energy',
            'FPD_ProcessOperator',
            'FPD_TechnicalResource',
        ]);

        // Links belong to the process and join an outgoing with an incoming port.
        const links = findChildren(processes[0], 'InternalLink');
        expect(links.map((l) => l.attrs['Name'])).toEqual([
            'WerkstückohneBohrung_to_Bohren',
            'Strom_to_Bohren',
            'Bohren_to_WerkstückmitLoch',
            'Bohren_uses_Bohrmaschine',
        ]);
        const portClass = new Map(
            all(processes[0], 'ExternalInterface').map((p) => [
                p.attrs['ID'],
                p.attrs['RefBaseClassPath'],
            ]),
        );
        expect(portClass.get(links[0].attrs['RefPartnerSideA'])).toBe(
            'VDI_FPD_InterfaceClassLib/FPD_FlowOut',
        );
        expect(portClass.get(links[0].attrs['RefPartnerSideB'])).toBe(
            'VDI_FPD_InterfaceClassLib/FPD_FlowIn',
        );
        expect(portClass.get(links[3].attrs['RefPartnerSideA'])).toBe(
            'VDI_FPD_InterfaceClassLib/FPD_Usage',
        );

        // One port per connection end, numbered per class.
        const operator = findChildren(processes[0], 'InternalElement')[4];
        expect(findChildren(operator, 'ExternalInterface').map((p) => p.attrs['Name'])).toEqual([
            'FPD_FlowIn',
            'FPD_FlowIn_2',
            'FPD_FlowOut',
            'FPD_Usage',
        ]);
    });

    it('embeds the VDI_FPD libraries and references the three external ones', () => {
        const root = parseXml(toAml(SIMPLE));
        expect(findChildren(root, 'ExternalReference').map((r) => r.attrs['Alias'])).toEqual([
            'AutomationMLBaseLibrariesAMLEd22_11_0',
            'ObjectReferences',
            'OMG_DD',
        ]);
        expect(findChildren(root, 'InterfaceClassLib')[0].attrs['Name']).toBe(
            'VDI_FPD_InterfaceClassLib',
        );
        expect(findChildren(root, 'RoleClassLib')[0].attrs['Name']).toBe('VDI_FPD_RoleClassLib');
        expect(findChildren(root, 'SystemUnitClassLib')[0].attrs['Name']).toBe(
            'VDI_FPD_SystemUnitClassLib',
        );
        expect(findChildren(root, 'AttributeTypeLib')[0].attrs['Name']).toBe(
            'VDI_FPD_AttributeTypeLib',
        );
    });

    it('uses every class path it writes only if the embedded library defines it', () => {
        const root = parseXml(toAml(example('manufacturing-line.fpd')));
        const defined = new Set<string>();
        for (const [lib, cls] of [
            ['SystemUnitClassLib', 'SystemUnitClass'],
            ['RoleClassLib', 'RoleClass'],
            ['InterfaceClassLib', 'InterfaceClass'],
        ]) {
            for (const l of findChildren(root, lib)) {
                for (const c of findChildren(l, cls)) {
                    defined.add(`${l.attrs['Name']}/${c.attrs['Name']}`);
                }
            }
        }
        const hierarchy = root;
        const used = [
            ...all(hierarchy, 'InternalElement').map((e) => e.attrs['RefBaseSystemUnitPath']),
            ...all(hierarchy, 'ExternalInterface').map((e) => e.attrs['RefBaseClassPath']),
            ...all(hierarchy, 'RoleRequirements').map((e) => e.attrs['RefBaseRoleClassPath']),
        ].filter((path) => !path.includes('@'));
        expect(used.length).toBeGreaterThan(0);
        for (const path of used) {
            expect(defined, path).toContain(path);
        }
    });

    it('gives every element a unique ID and is reproducible', () => {
        const aml = toAml(example('manufacturing-line.fpd'));
        expect(toAml(example('manufacturing-line.fpd'))).toBe(aml);
        const hierarchy = parseXml(aml);
        const ids = [
            ...findChildren(hierarchy, 'InstanceHierarchy'),
            ...all(hierarchy, 'InternalElement'),
            ...all(hierarchy, 'ExternalInterface'),
            ...all(hierarchy, 'InternalLink'),
        ].map((e) => e.attrs['ID']);
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('writes geometry: bounds, port coordinates and waypoints', () => {
        const original = new FpdParser(SIMPLE).parse();
        const diagram = computeLayout(original);
        const { model } = importAml(exportAml(original, diagram, { now: NOW }));
        expect(model.layout).toBeDefined();

        // Coordinates are written as drawn, without moving anything.
        for (const el of diagram.elements) {
            expect(model.layout!.elements[el.id], el.id).toEqual({
                x: el.x,
                y: el.y,
                width: el.width,
                height: el.height,
            });
        }
        const limit = diagram.systemLimits[0];
        expect(model.layout!.systems['system_1']).toEqual({
            x: limit.x,
            y: limit.y,
            width: limit.width,
            height: limit.height,
        });

        // Every connection carries its whole path, end to end.
        const paths = Object.values(model.layout!.connections);
        expect(paths).toHaveLength(4);
        for (const path of paths) {
            expect(path.length).toBeGreaterThanOrEqual(2);
        }
    });

    it('keeps several systems where they are drawn, and explicit placements', () => {
        const source = [
            '@startfpd',
            'title "Zwei Systeme"',
            'system "A" {',
            '  product P1 "Roh" @boundary-top',
            '  product P2 "Halbzeug"',
            '  process_operator PO1 "Fertigen"',
            '  P1 --> PO1',
            '  PO1 --> P2',
            '}',
            'system "B" {',
            '  product P3 "Halbzeug" @boundary-left',
            '  product P4 "Teil" @internal',
            '  process_operator PO2 "Montieren"',
            '  P3 --> PO2',
            '  PO2 --> P4',
            '}',
            '@endfpd',
        ].join('\n');
        const original = new FpdParser(source).parse();
        const diagram = computeLayout(original);
        const { model } = importAml(exportAml(original, diagram, { now: NOW }));

        // Written with two decimals, otherwise as drawn.
        for (const el of diagram.elements) {
            expect(model.layout!.elements[el.id].x, el.id).toBeCloseTo(el.x, 2);
            expect(model.layout!.elements[el.id].y, el.id).toBeCloseTo(el.y, 2);
        }
        diagram.systemLimits.forEach((limit, i) => {
            expect(model.layout!.systems[`system_${i + 1}`].x).toBeCloseTo(limit.x, 2);
            expect(model.layout!.systems[`system_${i + 1}`].y).toBeCloseTo(limit.y, 2);
        });
        expect(model.states.map((st) => [st.id, st.placement])).toEqual([
            ['P1', 'boundary-top'],
            ['P2', undefined],
            ['P3', 'boundary-left'],
            ['P4', 'internal'],
        ]);
    });

    it('keeps two cross-system flows into the same state', () => {
        const source = [
            '@startfpd',
            'title "Drei Systeme"',
            'system "A" {',
            '  product P1 "Roh A"',
            '  product P2 "Teil A"',
            '  process_operator PO1 "Fertigen A"',
            '  P1 --> PO1',
            '  PO1 --> P2',
            '}',
            'system "B" {',
            '  product P3 "Roh B"',
            '  product P4 "Teil B"',
            '  process_operator PO2 "Fertigen B"',
            '  P3 --> PO2',
            '  PO2 --> P4',
            '}',
            'system "C" {',
            '  product P5 "Teil"',
            '  product P6 "Baugruppe"',
            '  process_operator PO3 "Montieren"',
            '  P5 --> PO3',
            '  PO3 --> P6',
            '}',
            'P2 --> P5',
            'P4 --> P5',
            '@endfpd',
        ].join('\n');
        const original = new FpdParser(source).parse();
        expect(errorsOf(original)).toEqual([]);
        const { xml, warnings } = buildAml(original, undefined, { now: NOW });
        expect(warnings).toEqual([]);

        // P5 can refer to one state only; the second flow is carried by its source.
        const back = importAml(xml);
        expect(back.warnings).toEqual([]);
        const crossing = (m: typeof original): string[] =>
            m.flows
                .filter((f) => f.sourceRef.startsWith('P') && f.targetRef.startsWith('P'))
                .filter((f) => !f.sourceRef.startsWith('PO') && !f.targetRef.startsWith('PO'))
                .map((f) => `${f.sourceRef}>${f.targetRef}`)
                .sort();
        expect(crossing(back.model)).toEqual(['P2>P5', 'P4>P5']);
        expect(crossing(back.model)).toEqual(crossing(original));

        // With a drawing, the lines between the systems are kept as well.
        const diagram = computeLayout(original);
        const drawn = importAml(exportAml(original, diagram, { now: NOW })).model;
        const lines = computeRouting(diagram.elements, diagram.connections).filter(
            (r) => r.conn.isCrossSystem,
        );
        expect(lines).toHaveLength(2);
        for (const line of lines) {
            const flow = drawn.flows.find(
                (f) => f.sourceRef === line.conn.sourceId && f.targetRef === line.conn.targetId,
            )!;
            const kept = drawn.layout!.connections[flow.id];
            expect(kept).toHaveLength(line.points.length);
            kept.forEach(([x, y], i) => {
                expect(x).toBeCloseTo(line.points[i][0], 2);
                expect(y).toBeCloseTo(line.points[i][1], 2);
            });
        }
    });

    it('expresses a cross-system flow as refObj on the target state', () => {
        const source = [
            '@startfpd',
            'title "Zwei Systeme"',
            'system "A" {',
            '  product P1 "Roh"',
            '  product P2 "Halbzeug"',
            '  process_operator PO1 "Fertigen"',
            '  P1 --> PO1',
            '  PO1 --> P2',
            '}',
            'system "B" {',
            '  product P3 "Halbzeug"',
            '  product P4 "Fertigteil"',
            '  process_operator PO2 "Montieren"',
            '  P3 --> PO2',
            '  PO2 --> P4',
            '}',
            'P2 --> P3',
            '@endfpd',
        ].join('\n');
        const model = new FpdParser(source).parse();
        const { xml, warnings } = buildAml(model, computeLayout(model), { now: NOW });
        expect(warnings).toEqual([]);

        // Each system is a process in a hierarchy of its own.
        const hierarchy = parseXml(xml);
        const hierarchies = findChildren(hierarchy, 'InstanceHierarchy');
        expect(hierarchies.map((h) => h.attrs['Name'])).toEqual(['A', 'B']);
        expect(
            hierarchies.map((h) => findChildren(h, 'InternalElement').map((p) => p.attrs['Name'])),
        ).toEqual([['A'], ['B']]);
        const shortName = (e: XmlElement): string | undefined => {
            const ident = findChildren(e, 'Attribute').find(
                (a) => a.attrs['Name'] === 'Identification',
            );
            const short = ident?.children.find((a) => a.attrs['Name'] === 'shortName');
            return short ? findChildren(short, 'Value')[0]?.text : undefined;
        };
        const byName = (name: string): XmlElement =>
            all(hierarchy, 'InternalElement').find((e) => shortName(e) === name)!;
        const refObj = findChildren(byName('P3'), 'Attribute').find(
            (a) => a.attrs['Name'] === 'refObj',
        )!;
        expect(refObj.attrs['RefAttributeType']).toBe(
            'ObjectReferences@AutomationML_ObjectReferences_AttributeTypeLib/refBaseObj',
        );
        expect(findChildren(refObj, 'Value')[0].text).toBe(byName('P2').attrs['ID']);
        // No link joins the two processes.
        for (const h of hierarchies) {
            const own = all(h, 'ExternalInterface').map((p) => p.attrs['ID']);
            const used = all(h, 'InternalLink').flatMap((l) => [
                l.attrs['RefPartnerSideA'],
                l.attrs['RefPartnerSideB'],
            ]);
            expect(used).toHaveLength(4);
            expect(own).toEqual(expect.arrayContaining(used));
        }

        // ... and comes back as the same flow.
        const back = importAml(xml).model;
        expect(back.title).toBe('Zwei Systeme');
        expect(back.flows.filter((f) => f.systemId === undefined)).toEqual([
            expect.objectContaining({ sourceRef: 'P2', targetRef: 'P3', flowType: 'flow' }),
        ]);
    });
});

describe('AutomationML round trip', () => {
    const shape = (source: string) => {
        const { model } = svc.parse(source);
        return {
            title: model.title,
            systems: model.systemLimits.map((s) => s.label),
            states: model.states.map((s) => [s.id, s.stateType, s.label, s.systemId]),
            operators: model.processOperators.map((s) => [s.id, s.label, s.systemId]),
            resources: model.technicalResources.map((s) => [s.id, s.label, s.systemId]),
            flows: model.flows
                .map((f) => [f.sourceRef, f.flowType, f.targetRef, f.systemId])
                .sort(),
            usages: model.usages
                .map((u) => [u.processOperatorRef, u.technicalResourceRef, u.systemId])
                .sort(),
        };
    };

    for (const name of [
        'dosing-module.fpd',
        'manufacturing-line.fpd',
        'dosing-module-decomposed.fpd',
        'dosing-module-three-levels.fpd',
        'heating-characteristics.fpd',
    ]) {
        it(`keeps ${name} through fpd -> aml -> fpd`, () => {
            const source = example(name);
            const imported = svc.importFile(svc.exportAml(source), 'export.aml');
            expect(errorsOf(imported.model)).toEqual([]);
            expect(shape(imported.source)).toEqual(shape(source));
        });

        it(`keeps the drawing of ${name}: aml -> fpd -> aml is stable`, () => {
            const first = svc.importFile(svc.exportAml(example(name)), 'a.aml');
            const second = svc.importFile(svc.exportAml(first.source), 'b.aml');
            expect(second.source).toBe(first.source);
            expect(first.source).toContain('layout {');
            // The text re-read gives the drawing the import produced.
            const box = (d: typeof first.diagram) =>
                d.elements.map((e) => [e.id, e.x, e.y, e.width, e.height]);
            expect(box(svc.parse(first.source).diagram)).toEqual(box(first.diagram));
        });
    }

    // Files of other tools lose what we do not model yet on the first import.
    // What was imported then stays as it is, however often it goes round.
    it.each([
        'Showcase-A-WaermetauscherMitRegelung.aml',
        'Showcase-B-PharmaChargeUndReinigung.aml',
        'Showcase-C-CncRobotikMontage.aml',
        'editor-decomposition.aml',
        'editor-loose-decomposition.aml',
    ])('keeps %s unchanged from its first import on', (name) => {
        const strip = (aml: string): string => aml.replace(/LastWritingDateTime="[^"]*"/, '');
        const imported = svc.importFile(fixture(name), name);
        const flows = (source: string): string[] =>
            svc.parse(source).model.flows.map((f) => `${f.sourceRef}>${f.targetRef}`);

        let source = imported.source;
        let aml = svc.exportAml(source);
        for (let round = 0; round < 3; round++) {
            const next = svc.importFile(aml, 'x.aml');
            expect(errorsOf(next.model)).toEqual([]);
            expect(flows(next.source).sort()).toEqual(flows(imported.source).sort());
            if (round > 0) {
                expect(next.source).toBe(source);
                expect(strip(svc.exportAml(next.source))).toBe(strip(aml));
            }
            source = next.source;
            aml = svc.exportAml(source);
        }
    });
});

describe('AutomationML import', () => {
    it.each([
        ['Showcase-A-WaermetauscherMitRegelung.aml', 1, 3],
        ['Showcase-B-PharmaChargeUndReinigung.aml', undefined, undefined],
        ['Showcase-C-CncRobotikMontage.aml', 2, 3],
    ])('reads %s of the reference mapper', (name, processCount, subProcessCount) => {
        const { model, source, warnings } = importAml(fixture(name));
        if (processCount !== undefined) {
            expect(model.systemLimits).toHaveLength(processCount);
        }
        expect(model.states.length).toBeGreaterThan(5);
        expect(model.processOperators.length).toBeGreaterThan(2);
        expect(model.flows.length).toBeGreaterThan(5);
        // The processes that detail an operator became the block of that operator.
        expect((model.subProcesses ?? []).length).toBeGreaterThan(0);
        if (subProcessCount !== undefined) {
            expect(model.subProcesses).toHaveLength(subProcessCount);
        }
        expect(warnings.filter((w) => w.includes('sub-process'))).toEqual([]);
        // These files carry no positions, so the layout stays automatic.
        expect(model.layout).toBeUndefined();

        // The generated text is valid FPD and describes the same model.
        const reparsed = svc.parse(source);
        expect(errorsOf(reparsed.model)).toEqual([]);
        expect(reparsed.model.subProcesses?.map((sub) => sub.operatorId).sort()).toEqual(
            model.subProcesses?.map((sub) => sub.operatorId).sort(),
        );
        // (the text groups states by type, so compare regardless of order)
        expect(reparsed.model.states.map((s) => s.id).sort()).toEqual(
            model.states.map((s) => s.id).sort(),
        );
        expect(reparsed.model.flows).toHaveLength(model.flows.length);
        expect(reparsed.model.usages).toHaveLength(model.usages.length);
    });

    it('reads the usage and the links of Showcase A', () => {
        const { model, warnings } = importAml(fixture('Showcase-A-WaermetauscherMitRegelung.aml'));
        expect(model.systemLimits.map((s) => s.label)).toEqual(['Wärmetauschen']);
        const label = (id: string): string =>
            [...model.states, ...model.processOperators, ...model.technicalResources].find(
                (e) => e.id === id,
            )!.label;
        expect(
            model.usages.map((u) => [label(u.processOperatorRef), label(u.technicalResourceRef)]),
        ).toEqual([['Wärmeübertragen', 'Temperatursensor']]);
        // Three levels below the process, each the block of its operator.
        const operator = (id: string) => model.processOperators.find((po) => po.id === id)!;
        expect(
            model.subProcesses!.map((sub) => {
                const po = operator(sub.operatorId);
                const outer = model.processOperators.find((o) => o.id === po.systemId);
                return [po.label, outer?.label ?? 'top'];
            }),
        ).toEqual([
            ['Wärmeübertragen', 'top'],
            ['Heizmedium aufbereiten', 'Wärmeübertragen'],
            ['Druckregelung', 'Heizmedium aufbereiten'],
        ]);
        // A state of the outer level is the same state inside, not a copy of it.
        const hot = model.states.filter((s) => s.label === 'Heißes Medium');
        expect(hot).toHaveLength(1);
        expect(model.flows.filter((f) => f.sourceRef === hot[0].id).map((f) => f.systemId)).toEqual(
            ['system_1', ...model.subProcesses!.map((sub) => sub.operatorId)],
        );
        expect(warnings).toContain(
            '2 link(s) to elements outside the process description were not imported',
        );
        // Characteristics come along: six in this file, at four operators and two states.
        expect(model.characteristics).toHaveLength(6);
        expect(warnings.some((w) => /characteristic/i.test(w))).toBe(false);
    });

    it('reads a decomposed model drawn in the AutomationML Editor, with its layout', () => {
        const { model, source, warnings } = importAml(fixture('editor-decomposition.aml'));
        expect(model.title).toBe('Demo_IH');
        expect(warnings).toEqual([]);
        // One system; the two processes that detail an operator are its blocks.
        expect(model.systemLimits.map((s) => s.label)).toEqual(['Demo']);
        expect(model.subProcesses!.map((sub) => sub.operatorId)).toEqual(['stp1', 'stp1_a']);
        expect(model.processOperators.map((po) => [po.id, po.systemId])).toEqual([
            ['stp1', 'system_1'],
            ['stp1_b', 'stp1'],
            ['stp1_a', 'stp1'],
            ['stp1_a_2', 'stp1_a'],
            ['stp1_a_1', 'stp1_a'],
        ]);
        // The copies of the two states in the sub-process are the states themselves.
        expect(model.states.map((s) => s.id).sort()).toEqual(['inputMaterial', 'outputmaterial']);
        expect(model.flows.filter((f) => f.flowType === 'alternativeFlow')).toHaveLength(4);
        expect(
            model.flows
                .filter((f) => f.systemId === 'stp1')
                .map((f) => `${f.sourceRef}>${f.targetRef}`),
        ).toEqual([
            'inputMaterial>stp1_a',
            'inputMaterial>stp1_b',
            'stp1_a>outputmaterial',
            'stp1_b>outputmaterial',
        ]);
        // The inner sub-process has no copies: its links reach out to the copies
        // one level up, and are connections of the inner sub-process all the same.
        expect(
            model.flows
                .filter((f) => f.systemId === 'stp1_a')
                .map((f) => `${f.sourceRef}>${f.targetRef}`)
                .sort(),
        ).toEqual([
            'inputMaterial>stp1_a_1',
            'inputMaterial>stp1_a_2',
            'stp1_a_1>outputmaterial',
            'stp1_a_2>outputmaterial',
        ]);

        // The editor placed everything, so the drawing is taken over: the top
        // level, and the sub-process as a drawing of its own, where the two
        // states have a place of their own.
        const layout = model.layout!;
        expect(layout.elements['stp1']).toEqual({ x: 255, y: 290, width: 150, height: 80 });
        const level = layout.levels!['stp1'];
        expect(level.systems['stp1']).toEqual({ x: 350, y: 50, width: 650, height: 700 });
        expect(level.elements['stp1_a']).toEqual({ x: 395, y: 310, width: 150, height: 80 });
        expect(level.elements['inputMaterial']).toEqual({ x: 650, y: 25, width: 50, height: 50 });
        expect(Object.keys(level.connections)).toHaveLength(4);
        // A link that reaches out has its ends in two drawings: that level is
        // arranged anew.
        expect(layout.levels!['stp1_a']).toBeUndefined();

        // The text holds all of it. (It numbers the connections in its own
        // order, block by block, so the two are compared as text.)
        const reparsed = svc.parse(source);
        expect(errorsOf(reparsed.model)).toEqual([]);
        expect(svc.exportText(source)).toBe(source);
        expect(reparsed.model.layout!.levels!['stp1'].elements).toEqual(level.elements);
        expect(Object.keys(reparsed.model.layout!.levels!['stp1'].connections)).toHaveLength(4);
        // Every level can be drawn.
        for (const sub of reparsed.model.subProcesses!) {
            expect(svc.level(reparsed.model, sub.operatorId)!.diagram.elements.length).toBe(4);
        }
    });

    it('reads a sub-process added in the AutomationML Editor to one of our exports', () => {
        // Our dosing module export, in which the FPD plugin decomposed the
        // operator O1: a second process with copies of the nine states O1
        // consumes and produces, and nothing else yet.
        const { model, source, warnings } = importAml(fixture('editor-loose-decomposition.aml'));
        expect(warnings).toEqual([]);
        expect(model.systemLimits.map((s) => s.label)).toEqual(['DosingModule_v01']);
        expect(model.subProcesses).toEqual([{ operatorId: 'O1' }]);

        // The copies are the states of the process; nothing is added for them.
        expect(model.states).toHaveLength(27);
        expect(model.states.filter((s) => s.systemId === 'O1')).toEqual([]);
        expect(model.flows.filter((f) => f.systemId === 'O1')).toEqual([]);
        expect(source).toMatch(/process_operator O1 "Storing" \{\s*\}/);

        // Our process stays where it was drawn; of the sub-process, which is
        // still empty, the frame is kept.
        expect(model.layout!.systems['system_1']).toEqual({
            x: 17.5,
            y: 110,
            width: 602.5,
            height: 1201,
        });
        expect(Object.keys(model.layout!.levels!['O1'].elements)).toEqual([]);
        expect(model.layout!.levels!['O1'].systems['O1']).toBeDefined();
        const reparsed = svc.parse(source).model;
        expect(errorsOf(reparsed)).toEqual([]);
        expect(reparsed.subProcesses?.map((sub) => sub.operatorId)).toEqual(['O1']);
        expect(reparsed.layout).toEqual(model.layout);
    });

    it('accepts IDs in braces, aliased class paths and swapped link sides', () => {
        const aml = toAml(SIMPLE)
            .replace(/ ID="([0-9a-f-]{36})"/g, ' ID="{$1}"')
            .replace(
                /RefPartnerSideA="([^"]+)" RefPartnerSideB="([^"]+)"/g,
                (_m, a, b) => `RefPartnerSideA="${String(b).toUpperCase()}" RefPartnerSideB="${a}"`,
            )
            .replace(/"VDI_FPD_(SystemUnitClassLib|InterfaceClassLib)\//g, '"FPD@VDI_FPD_$1/');
        const { model } = importAml(aml);
        expect(model.flows.map((f) => [f.sourceRef, f.targetRef])).toEqual([
            ['P1', 'PO1'],
            ['E1', 'PO1'],
            ['PO1', 'P2'],
        ]);
        expect(model.usages.map((u) => [u.processOperatorRef, u.technicalResourceRef])).toEqual([
            ['PO1', 'TR1'],
        ]);
    });

    it('rejects documents without an FPD process', () => {
        expect(() => importAml('<CAEXFile><InstanceHierarchy Name="x"/></CAEXFile>')).toThrow(
            /No FPD process found/,
        );
        expect(() => importAml('<project/>')).toThrow(/root element is not CAEXFile/);
    });

    it('is recognised by extension and by content', () => {
        expect(detectFormat('plant.aml', '')).toBe('aml');
        expect(
            detectFormat('plant.xml', '<?xml version="1.0"?>\n<CAEXFile SchemaVersion="3.0">'),
        ).toBe('aml');
        expect(detectFormat('plant.xml', '<fpb:project/>')).toBe('xml');
        expect(detectFormat('upload', '﻿<CAEXFile>')).toBe('aml');
    });

    it('imports large documents quickly', () => {
        const started = Date.now();
        importAml(fixture('Showcase-C-CncRobotikMontage.aml'));
        expect(Date.now() - started).toBeLessThan(2000);
    });
});

describe('AutomationML: what must not get lost or stuck', () => {
    const wrap = (lines: string[]): string => ['@startfpd', ...lines, '@endfpd'].join('\n');

    /** Lets every sub-process name an operator the document does not have. */
    const withoutOperator = (aml: string): string => {
        const processes = all(parseXml(aml), 'InternalElement').filter((ie) =>
            (ie.attrs['RefBaseSystemUnitPath'] ?? '').endsWith('/FPD_Process'),
        );
        let changed = aml;
        for (const processNode of processes) {
            const refObj = findChildren(processNode, 'Attribute').find(
                (a) => a.attrs['Name'] === 'refObj',
            );
            const value = refObj ? findChildren(refObj, 'Value')[0]?.text.trim() : '';
            if (value) {
                expect(changed).toContain(`<Value>${value}</Value>`);
                changed = changed
                    .split(`<Value>${value}</Value>`)
                    .join('<Value>{00000000-0000-4000-8000-000000000000}</Value>');
            }
        }
        return changed;
    };

    it('keeps a sub-process without its operator as a system of its own', () => {
        const { model, source, warnings } = importAml(
            withoutOperator(fixture('editor-loose-decomposition.aml')),
        );
        expect(model.subProcesses ?? []).toEqual([]);
        expect(model.systemLimits.map((s) => s.label)).toEqual(['DosingModule_v01', 'O1']);
        expect(warnings.some((w) => w.includes("sub-process(es) ('O1')"))).toBe(true);
        // The short names stay the ids; the copies get the sub-process's name.
        const ids = model.states.map((s) => s.id);
        expect(ids.filter((id) => id.endsWith('_O1')).sort()).toEqual(
            ['I1', 'I2', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'].map((id) => `${id}_O1`),
        );
        // Our process stays where it was drawn; the sub-process, which has a
        // coordinate space of its own, is put next to it.
        const [main, sub] = model.systemLimits.map((s) => model.layout!.systems[s.id]);
        expect(main).toEqual({ x: 17.5, y: 110, width: 602.5, height: 1201 });
        expect(sub.x).toBeGreaterThan(main.x + main.width);
        expect(errorsOf(svc.parse(source).model)).toEqual([]);
    });

    it('ends on a sub-process whose boundary state has a short name that is no identifier', () => {
        // The copies of the parent's states carry the parent's short names; the
        // id of a copy is built from it whatever it looks like.
        // (a sub-process whose operator the document does not have: it stays a
        // system of its own, and so do its copies)
        const shortNameOfCopy = (value: string): string => {
            const aml = withoutOperator(fixture('editor-loose-decomposition.aml'));
            // The sub-process stands first in this file.
            const copy = aml.indexOf('<Value>P7</Value>');
            expect(copy).toBeLessThan(aml.lastIndexOf('<Value>P7</Value>'));
            return aml.slice(0, copy) + `<Value>${value}</Value>` + aml.slice(copy + 17);
        };
        for (const [shortName, id] of [
            ['P-7', 'P_7_O1'],
            ['7', '_7_O1'],
            ['', 'P_O1'],
        ]) {
            const { model, source } = importAml(shortNameOfCopy(shortName));
            expect(model.states.map((s) => s.id)).toContain(id);
            expect(errorsOf(svc.parse(source).model)).toEqual([]);
        }
    });

    /** SIMPLE as AutomationML, with another short name for the state P1. */
    const withShortName = (shortName: string): string => {
        const aml = toAml(SIMPLE);
        expect(aml.split('<Value>P1</Value>')).toHaveLength(2);
        return aml.replace('<Value>P1</Value>', `<Value>${shortName}</Value>`);
    };

    it('does not take over a short name that the parser reserves for systems', () => {
        // `system_1` is no id an element can have: every element gets a generated one.
        const { model, source, warnings } = importAml(withShortName('system_1'));
        expect(model.states.map((s) => s.id)).toEqual(['P1', 'P2', 'E1']);
        expect(model.states[0].identification.shortName).toBe('system_1');
        expect(model.processOperators.map((po) => po.id)).toEqual(['PO1']);
        expect(warnings).toEqual([]);
        const parsed = svc.parse(source).model;
        expect(errorsOf(parsed)).toEqual([]);
        expect(parsed.states.map((s) => s.id)).toEqual(['P1', 'P2', 'E1']);
        expect(parsed.flows).toHaveLength(model.flows.length);
    });

    it('takes over short names that are properties of every object', () => {
        for (const shortName of ['constructor', 'toString', '__proto__']) {
            const { model, source, warnings } = importAml(withShortName(shortName));
            expect(model.states.map((s) => s.id)).toEqual([shortName, 'P2', 'E1']);
            expect(warnings).toEqual([]);
            const parsed = svc.parse(source).model;
            expect(errorsOf(parsed)).toEqual([]);
            expect(parsed.states.map((s) => s.id)).toEqual([shortName, 'P2', 'E1']);
            expect(parsed.flows.map((f) => `${f.sourceRef}>${f.targetRef}`)).toEqual(
                model.flows.map((f) => `${f.sourceRef}>${f.targetRef}`),
            );
            // The drawing came along under these ids.
            expect(model.layout?.elements[shortName]).toBeDefined();
        }
    });

    it('does not build a reserved id for the copy of a state', () => {
        // A sub-process called "1" whose boundary state has the short name
        // "system": short name and process name together would give `system_1`.
        const aml = withoutOperator(fixture('editor-loose-decomposition.aml'));
        const copy = aml.indexOf('<Value>P7</Value>');
        const renamed = (
            aml.slice(0, copy) +
            '<Value>system</Value>' +
            aml.slice(copy + 17)
        ).replace(/(<InternalElement Name=")O1("[^>]*FPD_Process")/, '$11$2');
        const { model, source } = importAml(renamed);
        expect(model.systemLimits.map((s) => s.label)).toEqual(['DosingModule_v01', '1']);
        const ids = model.states.map((s) => s.id);
        expect(ids).not.toContain('system_1');
        expect(ids).toContain('system_1_2');
        expect(errorsOf(svc.parse(source).model)).toEqual([]);
    });

    it('does not take a class called like a property of every object for a port or an element', () => {
        const aml = toAml(SIMPLE)
            .replace(
                /RefBaseClassPath="VDI_FPD_InterfaceClassLib\/FPD_Flow(In|Out)"/g,
                'RefBaseClassPath="Other/constructor"',
            )
            .replace(
                'RefBaseSystemUnitPath="VDI_FPD_SystemUnitClassLib/FPD_TechnicalResource"',
                'RefBaseSystemUnitPath="Other/toString"',
            )
            .replace('RefBaseRoleClassPath="VDI_FPD_RoleClassLib/FPD_TechnicalResource"', '');
        const { model, warnings } = importAml(aml);
        expect(model.flows).toEqual([]);
        expect(model.technicalResources).toEqual([]);
        // The usage has lost its resource; the flows are links of another model now.
        expect(model.usages).toEqual([]);
        expect(warnings).toEqual([
            '1 link(s) to elements outside the process description were not imported',
        ]);
    });

    const CROSS = wrap([
        'title "Cross"',
        'system "A" {',
        '  product P1 "a"',
        '  product P3 "c"',
        '  process_operator PO1 "x"',
        '  PO1 --> P1',
        '  PO1 --> P3',
        '}',
        'system "B" {',
        '  product P2 "b"',
        '  product P4 "d"',
        '  process_operator PO2 "y"',
        '  P2 --> PO2',
        '  P4 --> PO2',
        '}',
        'P1 ==> P2',
        'P3 -.-> P4',
    ]);

    it('keeps the kind of a parallel or alternative flow between two systems', () => {
        const kinds = (source: string): string[] =>
            svc
                .parse(source)
                .model.flows.filter((f) => f.systemId === undefined)
                .map((f) => `${f.sourceRef} ${f.flowType} ${f.targetRef}`);
        const imported = svc.importFile(svc.exportAml(CROSS), 'x.aml');
        expect(kinds(imported.source)).toEqual(['P1 parallelFlow P2', 'P3 alternativeFlow P4']);
        expect(imported.source).toContain('P1 ==> P2');
        expect(imported.source).toContain('P3 -.-> P4');
    });

    it('hands out the warnings of an export through the service', () => {
        // Each state can refer to one other; the fourth flow has no place left.
        const source = wrap([
            'system "A" {',
            '  product P1 "a"',
            '  product P3 "c"',
            '  process_operator PO1 "x"',
            '  PO1 --> P1',
            '  PO1 --> P3',
            '}',
            'system "B" {',
            '  product P2 "b"',
            '  product P4 "d"',
            '  process_operator PO2 "y"',
            '  P2 --> PO2',
            '  P4 --> PO2',
            '}',
            'P1 --> P2',
            'P3 --> P2',
            'P1 --> P4',
            'P3 --> P4',
        ]);
        const { xml, warnings } = svc.buildAml(source, 'x.aml');
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain("Flow 'P3' to 'P4' is not exported");
        const undated = (aml: string): string => aml.replace(/LastWritingDateTime="[^"]*"/, '');
        expect(undated(xml)).toBe(undated(svc.exportAml(source, 'x.aml')));
        expect(svc.buildAml(CROSS).warnings).toEqual([]);
    });

    it('hands out the warnings of an import apart from those of the text', () => {
        const imported = svc.importFile(
            fixture('Showcase-A-WaermetauscherMitRegelung.aml'),
            'x.aml',
        );
        expect(imported.importWarnings).toEqual([
            '2 link(s) to elements outside the process description were not imported',
        ]);
        for (const w of imported.importWarnings) expect(warningsOf(imported.model)).toContain(w);
        // Parsing the generated text cannot find them again.
        const reparsed = warningsOf(svc.parse(imported.source).model);
        for (const w of imported.importWarnings) expect(reparsed).not.toContain(w);
        expect(svc.importFile(SIMPLE, 'x.fpd').importWarnings).toEqual([]);
    });

    it('brings a model without system blocks back without one', () => {
        const source = wrap([
            'title "NoSys"',
            'product P1 "a"',
            'product P2 "b"',
            'process_operator PO1 "x"',
            'technical_resource TR1 "t"',
            'P1 --> PO1',
            'PO1 --> P2',
            'PO1 <..> TR1',
        ]);
        const imported = svc.importFile(svc.exportAml(source), 'x.aml');
        expect(errorsOf(imported.model)).toEqual([]);
        expect(imported.model.systemLimits).toEqual([]);
        expect(imported.source).not.toContain('system "');
        expect(imported.model.states.map((s) => [s.id, s.systemId])).toEqual([
            ['P1', undefined],
            ['P2', undefined],
        ]);
        // ... and the drawing with it, stable from then on.
        expect(imported.source).toContain('layout {');
        expect(svc.importFile(svc.exportAml(imported.source), 'y.aml').source).toBe(
            imported.source,
        );
    });

    it('keeps elements outside the systems outside, next to a real system', () => {
        const source = wrap([
            'title "Mixed"',
            'product P0 "outside"',
            'system "A" {',
            '  product P1 "a"',
            '  process_operator PO1 "x"',
            '  PO1 --> P1',
            '}',
            'P0 --> P1',
        ]);
        const imported = svc.importFile(svc.exportAml(source), 'x.aml');
        expect(errorsOf(imported.model)).toEqual([]);
        expect(imported.model.systemLimits.map((s) => s.label)).toEqual(['A']);
        expect(imported.model.states.find((s) => s.id === 'P0')!.systemId).toBeUndefined();
        expect(imported.model.flows.map((f) => `${f.sourceRef}>${f.targetRef}`).sort()).toEqual([
            'P0>P1',
            'PO1>P1',
        ]);
    });

    it('routes a line between two systems anew when one of them was moved', () => {
        // One of our exports, in which system B then became a sub-process of an
        // operator the document does not have: it is a diagram of its own and is
        // put next to A, away from the saved line.
        const aml = svc.exportAml(CROSS);
        const root = parseXml(aml);
        const processes = all(root, 'InternalElement').filter((ie) =>
            (ie.attrs['RefBaseSystemUnitPath'] ?? '').endsWith('/FPD_Process'),
        );
        const operator = all(processes[0], 'InternalElement').find((ie) =>
            (ie.attrs['RefBaseSystemUnitPath'] ?? '').endsWith('/FPD_ProcessOperator'),
        )!;
        // The process-level refObj is the first attribute of the process node.
        const marker = `Name="B" ID="${processes[1].attrs['ID']}"`;
        const at = aml.indexOf(marker);
        expect(at).toBeGreaterThan(0);
        const empty = aml.indexOf('/>', at);
        const moved =
            aml.slice(0, empty) +
            `><Value>${operator.attrs['ID'].replace(/^..../, 'ffff')}</Value></Attribute>` +
            aml.slice(empty + 2);

        const untouched = importAml(aml).model;
        const crossIds = (m: typeof untouched): string[] =>
            m.flows.filter((f) => f.systemId === undefined).map((f) => f.id);
        expect(crossIds(untouched).every((id) => untouched.layout!.connections[id])).toBe(true);

        const { model, warnings } = importAml(moved);
        expect(warnings.some((w) => w.includes("sub-process(es) ('B')"))).toBe(true);
        expect(model.layout).toBeDefined();
        expect(crossIds(model).length).toBeGreaterThan(0);
        for (const id of crossIds(model)) expect(model.layout!.connections[id]).toBeUndefined();
    });
});

describe('AutomationML: sub-processes', () => {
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
        '    I1 ==> O1a',
        '    O1a --> Z1',
        '    Z1 --> O1b',
        '    O1b --> P7',
        '    O1a <..> T1',
        '  }',
        '  process_operator O2 "Dosing"',
        '  product P8 "Dosed Medium"',
        '  P1 --> O1',
        '  I1 ==> O1',
        '  O1 --> P7',
        '  P7 --> O2',
        '  O2 --> P8',
        '}',
        '@endfpd',
    ].join('\n');

    const attr = (ie: XmlElement, name: string): string => {
        const a = findChildren(ie, 'Attribute').find((c) => c.attrs['Name'] === name);
        return (a ? findChildren(a, 'Value')[0]?.text : undefined)?.trim() ?? '';
    };
    const cls = (ie: XmlElement): string =>
        (ie.attrs['RefBaseSystemUnitPath'] ?? '').split('/').pop() ?? '';
    const shortName = (ie: XmlElement): string => {
        const ident = findChildren(ie, 'Attribute').find(
            (c) => c.attrs['Name'] === 'Identification',
        )!;
        return attr(ident, 'shortName');
    };

    it('writes a sub-process as a process that names its operator, with copies of the outer states', () => {
        const result = svc.buildAml(DECOMPOSED);
        expect(result.warnings).toEqual([]);
        const root = parseXml(result.xml);

        // All of it in one hierarchy: the process first, then what details it.
        const hierarchies = findChildren(root, 'InstanceHierarchy');
        expect(hierarchies).toHaveLength(1);
        const processes = findChildren(hierarchies[0], 'InternalElement');
        expect(processes.map(cls)).toEqual(['FPD_Process', 'FPD_Process', 'FPD_Process']);
        expect(processes.map((p) => p.attrs['Name'])).toEqual(['Module', 'Storing', 'Holding']);
        const [top, storing, holding] = processes;
        const child = (process: XmlElement, name: string): XmlElement =>
            findChildren(process, 'InternalElement').find((ie) => shortName(ie) === name)!;

        // Operator and sub-process name each other.
        expect(attr(top, 'refObj')).toBe('');
        expect(attr(storing, 'refObj')).toBe(child(top, 'O1').attrs['ID']);
        expect(attr(child(top, 'O1'), 'refProcess')).toBe(storing.attrs['ID']);
        expect(attr(holding, 'refObj')).toBe(child(storing, 'O1b').attrs['ID']);
        expect(attr(child(storing, 'O1b'), 'refProcess')).toBe(holding.attrs['ID']);
        expect(attr(child(top, 'O2'), 'refProcess')).toBe('');
        expect(attr(child(storing, 'O1a'), 'refProcess')).toBe('');

        // The sub-process holds what is declared in it and the outer states it
        // uses: copies with an id of their own that name the state they show.
        const names = (process: XmlElement): string[] =>
            findChildren(process, 'InternalElement')
                .filter((ie) => cls(ie) !== 'FPD_SystemLimit')
                .map(shortName)
                .sort();
        expect(names(top)).toEqual(['I1', 'O1', 'O2', 'P1', 'P7', 'P8']);
        expect(names(storing)).toEqual(['I1', 'O1a', 'O1b', 'P1', 'P7', 'T1', 'Z1']);
        expect(names(holding)).toEqual(['O1b1', 'O1b2', 'P7', 'Z1', 'Z2']);
        for (const id of ['P1', 'P7', 'I1']) {
            expect(child(storing, id).attrs['ID']).not.toBe(child(top, id).attrs['ID']);
            expect(attr(child(storing, id), 'refObj')).toBe(child(top, id).attrs['ID']);
            expect(child(storing, id).attrs['Name']).toBe(child(top, id).attrs['Name']);
        }
        // One level further in, a copy shows what stands one level out: the
        // state declared there, or its copy there.
        expect(attr(child(holding, 'Z1'), 'refObj')).toBe(child(storing, 'Z1').attrs['ID']);
        expect(attr(child(holding, 'P7'), 'refObj')).toBe(child(storing, 'P7').attrs['ID']);
        expect(attr(child(storing, 'Z1'), 'refObj')).toBe('');
        // How a state is placed is said where it is declared only.
        expect(attr(child(top, 'P1'), 'FPDEditor_Placement')).toBe('boundary-top');
        expect(attr(child(storing, 'P1'), 'FPDEditor_Placement')).toBe('');

        // Every link stays inside its process, and every id is used once.
        const ids = all(root, 'InternalElement')
            .map((ie) => ie.attrs['ID'])
            .concat(all(root, 'ExternalInterface').map((p) => p.attrs['ID']));
        expect(new Set(ids).size).toBe(ids.length);
        for (const process of processes) {
            const ports = new Set(all(process, 'ExternalInterface').map((p) => p.attrs['ID']));
            const links = findChildren(process, 'InternalLink');
            for (const link of links) {
                expect(ports.has(link.attrs['RefPartnerSideA'])).toBe(true);
                expect(ports.has(link.attrs['RefPartnerSideB'])).toBe(true);
            }
        }
        expect(processes.map((p) => findChildren(p, 'InternalLink').length)).toEqual([5, 6, 4]);

        // Every level is drawn: a frame and a place for each element.
        for (const process of processes) {
            for (const ie of findChildren(process, 'InternalElement')) {
                const view = findChildren(ie, 'Attribute').find(
                    (c) => c.attrs['Name'] === 'ViewInformation',
                )!;
                expect(Number(attr(view, 'width'))).toBeGreaterThan(0);
            }
        }
    });

    it('brings a decomposed model back as it was', () => {
        const model = (source: string) => {
            const m = svc.parse(source).model;
            expect(errorsOf(m)).toEqual([]);
            return {
                title: m.title,
                systems: m.systemLimits.map((s) => s.label),
                subProcesses: m.subProcesses?.map((s) => s.operatorId).sort(),
                states: m.states
                    .map((s) => [s.id, s.label, s.stateType, s.systemId, s.placement])
                    .sort(),
                operators: m.processOperators.map((s) => [s.id, s.label, s.systemId]).sort(),
                resources: m.technicalResources.map((s) => [s.id, s.label, s.systemId]),
                flows: m.flows
                    .map((f) => [f.sourceRef, f.flowType, f.targetRef, f.systemId])
                    .sort(),
                usages: m.usages.map((u) => [
                    u.processOperatorRef,
                    u.technicalResourceRef,
                    u.systemId,
                ]),
            };
        };
        const first = svc.importFile(svc.exportAml(DECOMPOSED), 'a.aml');
        expect(first.importWarnings).toEqual([]);
        expect(model(first.source)).toEqual(model(DECOMPOSED));

        // The drawing of every level comes back as it was exported ...
        const original = svc.parse(DECOMPOSED).model;
        const imported = svc.parse(first.source).model;
        const boxes = (m: typeof original, level?: string) =>
            svc
                .level(m, level)!
                // (coordinates are written with two decimals)
                .diagram.elements.map((e) => [
                    e.id,
                    ...[e.x, e.y, e.width, e.height].map((n) => Math.round(n * 100) / 100),
                ])
                .sort();
        for (const level of [undefined, 'O1', 'O1b']) {
            expect(boxes(imported, level)).toEqual(boxes(original, level));
        }
        expect(first.source).toMatch(/layout \{[\s\S]*\n  O1 \{[\s\S]*\n    O1b \{/);

        // ... and stays, however often it goes round.
        const strip = (aml: string): string => aml.replace(/LastWritingDateTime="[^"]*"/, '');
        const second = svc.importFile(svc.exportAml(first.source), 'b.aml');
        expect(second.source).toBe(first.source);
        expect(strip(svc.exportAml(second.source))).toBe(strip(svc.exportAml(first.source)));
    });
});
