import { errorsOf } from '../diagnostic';
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FpdService } from '../../fpdService';
import { FpdParser } from '../../parser/parser';
import { exportText } from '../../export/textExporter';
import { importAml } from '../../aml/amlImporter';
import { parseXml, type XmlElement } from '../../xml/miniXml';

const svc = new FpdService();

function fixture(name: string): string {
    return readFileSync(
        fileURLToPath(new URL(`../../aml/__tests__/fixtures/${name}`, import.meta.url)),
        'utf-8',
    );
}

const SOURCE = `@startfpd
title "Heating"

product P1 "Cold water"
product P2 "Hot water"
process_operator O1 "Heating"
technical_resource T1 "Heater"

characteristic P2 "Temperature" = 80 "°C"
characteristic O1 "Heating rate" = 5 "K/min" {
  short "HeatRate"
  version "2.1"
  revision "3"
  determination "Specification"
  representivity "Setpoint"
  limit "operating range" from 0 to 10
  limit to 12.5
  actual 4.8 "K/min"
  actual "4.9" "K/min"
  view "Process"
  model "Linear"
  regulation "DIN 1234"
}
characteristic T1 "Mode" = "automatic"
characteristic T1 "Note"

P1 --> O1
O1 --> P2
O1 <..> T1

@endfpd
`;

describe('characteristics in the FPD text', () => {
    it('reads the short and the long form', () => {
        const model = new FpdParser(SOURCE).parse();
        expect(errorsOf(model)).toEqual([]);
        expect(model.characteristics).toEqual([
            {
                elementRef: 'P2',
                category: { uniqueIdent: '', longName: 'Temperature' },
                setpoint: { value: '80', unit: '°C' },
                lineNumber: 9,
            },
            {
                elementRef: 'O1',
                category: {
                    uniqueIdent: '',
                    longName: 'Heating rate',
                    shortName: 'HeatRate',
                    versionNumber: '2.1',
                    revisionNumber: '3',
                },
                setpoint: { value: '5', unit: 'K/min' },
                valueDeterminationProcess: 'Specification',
                representivity: 'Setpoint',
                validityLimits: [{ limitType: 'operating range', from: 0, to: 10 }, { to: 12.5 }],
                actualValues: [
                    { value: '4.8', unit: 'K/min' },
                    { value: '4.9', unit: 'K/min' },
                ],
                view: 'Process',
                model: 'Linear',
                regulations: 'DIN 1234',
                lineNumber: 10,
            },
            {
                elementRef: 'T1',
                category: { uniqueIdent: '', longName: 'Mode' },
                setpoint: { value: 'automatic' },
                lineNumber: 24,
            },
            {
                elementRef: 'T1',
                category: { uniqueIdent: '', longName: 'Note' },
                lineNumber: 25,
            },
        ]);
    });

    it('writes them back as they were read', () => {
        const text = exportText(new FpdParser(SOURCE).parse());
        expect(text).toContain('characteristic P2 "Temperature" = 80 "°C"');
        expect(text).toContain('  limit "operating range" from 0 to 10\n  limit to 12.5');
        expect(text).toContain('  actual 4.8 "K/min"\n  actual 4.9 "K/min"');
        expect(text).toContain('characteristic T1 "Mode" = "automatic"\ncharacteristic T1 "Note"');
        // Writing the text that was read back gives the same text again.
        expect(exportText(new FpdParser(text).parse())).toBe(text);
    });

    it('says that the VDI 3682 XML leaves them out', () => {
        expect(svc.buildXml(SOURCE).warnings).toEqual([
            'Characteristics are not written to VDI 3682 XML: 4 characteristic(s) were left out',
        ]);
    });

    it('leaves a model without characteristics as it was', () => {
        const model = new FpdParser('@startfpd\nproduct P1 "A"\n@endfpd').parse();
        expect('characteristics' in model).toBe(false);
    });

    it('keeps `characteristic` usable as an element id', () => {
        const model = new FpdParser(
            '@startfpd\nproduct characteristic "A"\nprocess_operator O1 "B"\n' +
                'characteristic --> O1\ncharacteristic characteristic "Colour" = "red"\n@endfpd',
        ).parse();
        expect(errorsOf(model)).toEqual([]);
        expect(model.flows).toHaveLength(1);
        expect(model.characteristics).toHaveLength(1);
    });

    it('may stand in front of the element it describes, and inside blocks', () => {
        const model = new FpdParser(
            '@startfpd\nsystem "S" {\n  characteristic O1a "Speed" = 3\n  product P1 "A"\n' +
                '  product P2 "B"\n  process_operator O1 "X" {\n    process_operator O1a "Y"\n' +
                '    characteristic P1 "Mass" = 2 "kg"\n    P1 --> O1a\n    O1a --> P2\n  }\n' +
                '  P1 --> O1\n  O1 --> P2\n}\n@endfpd',
        ).parse();
        expect(errorsOf(model)).toEqual([]);
        expect(model.characteristics!.map((c) => c.elementRef)).toEqual(['O1a', 'P1']);
        // Each one is written on the level its element is declared on.
        const text = exportText(model);
        expect(text).toMatch(/process_operator O1a "Y"\n\n {4}characteristic O1a "Speed" = 3\n/);
        expect(text).toMatch(/\n {2}characteristic P1 "Mass" = 2 "kg"\n/);
        expect(exportText(new FpdParser(text).parse())).toBe(text);
    });

    it('reports an unknown element and an unknown field', () => {
        const model = new FpdParser(
            '@startfpd\nproduct P1 "A"\ncharacteristic P9 "T" = 1\n' +
                'characteristic P1 "T" = 1 {\n  colour "red"\n  limit from x\n}\n@endfpd',
        ).parse();
        expect(errorsOf(model)).toEqual([
            "Line 5: Unknown field 'colour' in a characteristic",
            "Line 6: Expected a number after 'from'",
            "Line 3: Element 'P9' of the characteristic is not defined",
        ]);
        expect(model.characteristics).toHaveLength(1);
    });

    it('quotes a value the lexer would not read back as a number', () => {
        const model = new FpdParser(
            '@startfpd\nproduct P1 "A"\ncharacteristic P1 "T" = "1e-7" "m"\n' +
                'characteristic P1 "U" = "ca. 5"\n@endfpd',
        ).parse();
        const text = exportText(model);
        expect(text).toContain('characteristic P1 "T" = "1e-7" "m"');
        expect(text).toContain('characteristic P1 "U" = "ca. 5"');
    });
});

describe('characteristics in AutomationML', () => {
    const attr = (parent: XmlElement | undefined, name: string): XmlElement | undefined =>
        parent?.children.find((c) => c.tag === 'Attribute' && c.attrs['Name'] === name);
    const value = (node: XmlElement | undefined): string =>
        node?.children.find((c) => c.tag === 'Value')?.text ?? '';
    const find = (root: XmlElement, name: string): XmlElement | undefined => {
        if (
            root.tag === 'InternalElement' &&
            root.attrs['Name'] === name &&
            !/FPD_(Process|SystemLimit)$/.test(root.attrs['RefBaseSystemUnitPath'] ?? '')
        ) {
            return root;
        }
        for (const c of root.children) {
            const hit = find(c, name);
            if (hit) return hit;
        }
        return undefined;
    };

    it('writes them after the library', () => {
        const root = parseXml(svc.exportAml(SOURCE));
        const list = attr(find(root, 'Heating'), 'Characteristics')!;
        expect(list.children.map((c) => c.attrs['Name'])).toEqual(['Characteristic_1']);
        const c = list.children[0];
        expect(c.attrs['RefAttributeType']).toBe('VDI_FPD_AttributeTypeLib/FPD_Characteristic');
        const category = attr(c, 'Category');
        expect(value(attr(category, 'longName'))).toBe('Heating rate');
        expect(value(attr(category, 'shortName'))).toBe('HeatRate');
        expect(value(attr(category, 'versionNumber'))).toBe('2.1');
        expect(value(attr(category, 'uniqueIdent'))).toMatch(/^[0-9a-f-]{36}$/);
        const descriptive = attr(c, 'DescriptiveElement');
        expect(value(attr(attr(descriptive, 'setpointValue'), 'unit'))).toBe('K/min');
        const limits = attr(descriptive, 'validityLimits')!;
        expect(limits.children.map((l) => l.attrs['Name'])).toEqual([
            'validityLimit',
            'validityLimit_2',
        ]);
        expect(value(attr(limits.children[0], 'to'))).toBe('10');
        expect(value(attr(limits.children[1], 'from'))).toBe('');
        expect(
            attr(descriptive, 'actualValues')!.children.map((a) => value(attr(a, 'value'))),
        ).toEqual(['4.8', '4.9']);
        expect(
            value(attr(attr(c, 'RelationalElement'), 'regulationsForRelationalGeneration')),
        ).toBe('DIN 1234');
        // An element without characteristics keeps the empty container.
        expect(attr(find(root, 'Cold water'), 'Characteristics')!.children).toEqual([]);
    });

    it('keeps them through fpd -> aml -> fpd', () => {
        const strip = (source: string): unknown =>
            new FpdParser(source).parse().characteristics!.map((c) => ({ ...c, lineNumber: 0 }));
        const imported = svc.importFile(svc.exportAml(SOURCE), 'export.aml');
        expect(imported.importWarnings).toEqual([]);
        expect(strip(imported.source)).toEqual(strip(SOURCE));
        // And the text is stable from the first import on.
        const again = svc.importFile(svc.exportAml(imported.source), 'again.aml');
        expect(again.source).toBe(imported.source);
    });

    it('reads those of the reference mapper', () => {
        const counts: Record<string, number> = {
            'Showcase-A-WaermetauscherMitRegelung.aml': 6,
            'Showcase-B-PharmaChargeUndReinigung.aml': 7,
            'Showcase-C-CncRobotikMontage.aml': 6,
        };
        for (const [name, count] of Object.entries(counts)) {
            const { model, source, warnings } = importAml(fixture(name));
            expect(model.characteristics, name).toHaveLength(count);
            expect(warnings.some((w) => /characteristic/i.test(w))).toBe(false);
            expect(errorsOf(new FpdParser(source).parse())).toEqual([]);
            for (const c of model.characteristics!) {
                expect(c.category.longName, name).not.toBe('');
                expect(c.setpoint?.value, name).not.toBe('');
            }
        }
        const { source } = importAml(fixture('Showcase-A-WaermetauscherMitRegelung.aml'));
        expect(source).toContain(
            'characteristic PO6 "Maximale Stellgeschwindigkeit" = 5 "%/s" {\n' +
                '          short "MaxStellgeschwindigkeit"\n' +
                '          determination "Festlegung"\n' +
                '          representivity "Sollwert"\n' +
                '        }',
        );
    });

    it('does not repeat them on the copy of a state in a sub-process', () => {
        const root = parseXml(
            svc.exportAml(
                '@startfpd\nproduct P1 "In"\nproduct P2 "Out"\nprocess_operator O1 "X" {\n' +
                    '  process_operator O1a "Y"\n  P1 --> O1a\n  O1a --> P2\n}\n' +
                    'characteristic P1 "Mass" = 2 "kg"\nP1 --> O1\nO1 --> P2\n@endfpd',
            ),
        );
        const all: XmlElement[] = [];
        const walk = (n: XmlElement): void => {
            if (n.tag === 'InternalElement' && n.attrs['Name'] === 'In') all.push(n);
            n.children.forEach(walk);
        };
        walk(root);
        expect(all.map((ie) => attr(ie, 'Characteristics')!.children.length).sort()).toEqual([
            0, 1,
        ]);
    });
});
