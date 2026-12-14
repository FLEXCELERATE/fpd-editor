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
    expect(model.errors).toEqual([]);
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
        expect(original.errors).toEqual([]);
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

    for (const name of ['dosing-module.fpd', 'manufacturing-line.fpd']) {
        it(`keeps ${name} through fpd -> aml -> fpd`, () => {
            const source = example(name);
            const imported = svc.importFile(svc.exportAml(source), 'export.aml');
            expect(imported.model.errors).toEqual([]);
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
            expect(next.model.errors).toEqual([]);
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
        ['Showcase-A-WaermetauscherMitRegelung.aml', 4],
        ['Showcase-B-PharmaChargeUndReinigung.aml', undefined],
        ['Showcase-C-CncRobotikMontage.aml', undefined],
    ])('reads %s of the reference mapper', (name, processCount) => {
        const { model, source, warnings } = importAml(fixture(name));
        if (processCount !== undefined) {
            expect(model.systemLimits).toHaveLength(processCount);
        }
        expect(model.states.length).toBeGreaterThan(5);
        expect(model.processOperators.length).toBeGreaterThan(2);
        expect(model.flows.length).toBeGreaterThan(5);
        expect(warnings.some((w) => w.startsWith('Decomposition is not supported yet'))).toBe(true);
        // These files carry no positions, so the layout stays automatic.
        expect(model.layout).toBeUndefined();

        // The generated text is valid FPD and describes the same model.
        const reparsed = svc.parse(source);
        expect(reparsed.model.errors).toEqual([]);
        // (the text groups states by type, so compare regardless of order)
        expect(reparsed.model.states.map((s) => s.id).sort()).toEqual(
            model.states.map((s) => s.id).sort(),
        );
        expect(reparsed.model.flows).toHaveLength(model.flows.length);
        expect(reparsed.model.usages).toHaveLength(model.usages.length);
    });

    it('reads the usage and the links of Showcase A', () => {
        const { model, warnings } = importAml(fixture('Showcase-A-WaermetauscherMitRegelung.aml'));
        expect(model.systemLimits.map((s) => s.label)).toEqual([
            'Wärmetauschen',
            'Druckregelung',
            'Heizmedium aufbereiten',
            'Wärmeübertragen',
        ]);
        const label = (id: string): string =>
            [...model.states, ...model.processOperators, ...model.technicalResources].find(
                (e) => e.id === id,
            )!.label;
        expect(
            model.usages.map((u) => [label(u.processOperatorRef), label(u.technicalResourceRef)]),
        ).toEqual([['Wärmeübertragen', 'Temperatursensor']]);
        expect(warnings).toContain(
            '2 link(s) to elements outside the process description were not imported',
        );
        expect(warnings.some((w) => w.startsWith('Characteristics are not supported yet'))).toBe(
            true,
        );
    });

    it('reads a decomposed model drawn in the AutomationML Editor, with its layout', () => {
        const { model, source, warnings } = importAml(fixture('editor-decomposition.aml'));
        expect(model.title).toBe('Demo_IH');
        expect(model.systemLimits.map((s) => s.label)).toEqual(['Demo', 'stp1_a', 'stp1']);
        expect(model.flows.filter((f) => f.flowType === 'alternativeFlow')).toHaveLength(4);
        expect(warnings.some((w) => w.startsWith('Decomposition is not supported yet'))).toBe(true);

        // The editor placed everything, so the drawing is taken over ...
        expect(model.layout).toBeDefined();
        // (the process that stands for itself comes first and keeps its place)
        const top = model.processOperators.find((po) => po.label === 'stp1')!;
        expect(model.layout!.elements[top.id]).toEqual({ x: 255, y: 290, width: 150, height: 80 });
        // ... each process in its own area, side by side.
        const limits = model.systemLimits.map((s) => model.layout!.systems[s.id]);
        expect(limits[0].x + limits[0].width).toBeLessThan(limits[1].x);
        expect(limits[1].x + limits[1].width).toBeLessThan(limits[2].x);

        const reparsed = svc.parse(source);
        expect(reparsed.model.errors).toEqual([]);
        expect(reparsed.model.layout).toEqual(model.layout);
    });

    it('reads a sub-process added in the AutomationML Editor to one of our exports', () => {
        // Our dosing module export, in which the FPD plugin decomposed the
        // operator O1: a second process with copies of the nine states O1
        // consumes and produces, and nothing else yet.
        const { model, source } = importAml(fixture('editor-loose-decomposition.aml'));
        expect(model.systemLimits.map((s) => s.label)).toEqual(['DosingModule_v01', 'O1']);

        // The short names stay the ids; the copies get the sub-process's name.
        const ids = model.states.map((s) => s.id);
        expect(ids).toContain('P7');
        expect(ids.filter((id) => id.endsWith('_O1')).sort()).toEqual(
            ['I1', 'I2', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'].map((id) => `${id}_O1`),
        );

        // What O1 consumes goes into the sub-process, what it produces comes back.
        const between = model.flows
            .filter((f) => f.sourceRef.endsWith('_O1') || f.targetRef.endsWith('_O1'))
            .map((f) => `${f.sourceRef}>${f.targetRef}`)
            .sort();
        expect(between).toEqual(
            [
                'I1>I1_O1',
                'I2>I2_O1',
                'P1>P1_O1',
                'P2>P2_O1',
                'P3>P3_O1',
                'P4>P4_O1',
                'P5_O1>P5',
                'P6_O1>P6',
                'P7_O1>P7',
            ].sort(),
        );

        // Our process stays where it was drawn; the sub-process, which has a
        // coordinate space of its own, is put next to it.
        const [main, sub] = model.systemLimits.map((s) => model.layout!.systems[s.id]);
        expect(main).toEqual({ x: 17.5, y: 110, width: 602.5, height: 1201 });
        expect(sub.x).toBeGreaterThan(main.x + main.width);
        expect(svc.parse(source).model.errors).toEqual([]);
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

    it('ends on a sub-process whose boundary state has a short name that is no identifier', () => {
        // The copies of the parent's states carry the parent's short names; the
        // id of a copy is built from it whatever it looks like.
        const shortNameOfCopy = (value: string): string => {
            const aml = fixture('editor-loose-decomposition.aml');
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
            expect(svc.parse(source).model.errors).toEqual([]);
        }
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
        const imported = svc.importFile(fixture('editor-decomposition.aml'), 'x.aml');
        expect(
            imported.importWarnings.some((w) => w.startsWith('Decomposition is not supported yet')),
        ).toBe(true);
        for (const w of imported.importWarnings) expect(imported.model.warnings).toContain(w);
        // Parsing the generated text cannot find them again.
        const reparsed = svc.parse(imported.source).model.warnings;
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
        expect(imported.model.errors).toEqual([]);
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
        expect(imported.model.errors).toEqual([]);
        expect(imported.model.systemLimits.map((s) => s.label)).toEqual(['A']);
        expect(imported.model.states.find((s) => s.id === 'P0')!.systemId).toBeUndefined();
        expect(imported.model.flows.map((f) => `${f.sourceRef}>${f.targetRef}`).sort()).toEqual([
            'P0>P1',
            'PO1>P1',
        ]);
    });

    it('routes a line between two systems anew when one of them was moved', () => {
        // One of our exports, in which system B then became a sub-process: it is
        // a diagram of its own and is put next to A, away from the saved line.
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
            `><Value>${operator.attrs['ID']}</Value></Attribute>` +
            aml.slice(empty + 2);

        const untouched = importAml(aml).model;
        const crossIds = (m: typeof untouched): string[] =>
            m.flows.filter((f) => f.systemId === undefined).map((f) => f.id);
        expect(crossIds(untouched).every((id) => untouched.layout!.connections[id])).toBe(true);

        const { model, warnings } = importAml(moved);
        expect(warnings.some((w) => w.startsWith('Decomposition is not supported yet'))).toBe(true);
        expect(model.layout).toBeDefined();
        expect(crossIds(model).length).toBeGreaterThan(0);
        for (const id of crossIds(model)) expect(model.layout!.connections[id]).toBeUndefined();
    });
});
