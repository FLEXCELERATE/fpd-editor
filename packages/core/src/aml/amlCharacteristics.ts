/**
 * Characteristics (VDI 3682 Part 2) in AutomationML: the `Characteristics`
 * container of an element, with one attribute of the library type
 * FPD_Characteristic per characteristic.
 */

import type { Characteristic, CharacteristicValue, ValidityLimit } from '../models/fpdModel';
import type { XmlElement } from '../xml/miniXml';
import { CHARACTERISTICS, CHARACTERISTIC_TYPE, IDENTIFICATION_TYPE } from './amlVocabulary';
import { attributeOf, cleanLabel, numberOf, valueOf } from './caexReader';
import { attribute, type Node } from './caexWriter';

/**
 * The `Characteristics` container of an element. Several limits or actual
 * values are numbered from the second one on, as CAEX wants sibling names
 * unique (`validityLimit`, `validityLimit_2`).
 *
 * @param uniqueIdent The id of the n-th characteristic (from 0) where the
 *   document names none.
 */
export function characteristicsNode(
    list: Characteristic[],
    uniqueIdent: (index: number) => string,
): Node {
    const text = (name: string, value: string | undefined): Node =>
        attribute(name, 'xs:string', undefined, value);
    const number = (name: string, value: number | undefined): Node =>
        attribute(name, 'xs:double', undefined, value === undefined ? undefined : String(value));
    const group = (name: string, children: Node[], refType?: string): Node =>
        attribute(name, 'xs:string', refType, undefined, children);
    const nth = (name: string, i: number): string => (i === 0 ? name : `${name}_${i + 1}`);
    const valueNode = (name: string, v: CharacteristicValue | undefined): Node =>
        group(name, [text('value', v?.value), text('unit', v?.unit)]);

    return group(
        CHARACTERISTICS,
        list.map((c, i) =>
            group(
                `Characteristic_${i + 1}`,
                [
                    group(
                        'Category',
                        [
                            text('uniqueIdent', c.category.uniqueIdent || uniqueIdent(i)),
                            text('longName', c.category.longName),
                            text('shortName', c.category.shortName),
                            text('versionNumber', c.category.versionNumber ?? '1.0'),
                            text('revisionNumber', c.category.revisionNumber ?? '0'),
                        ],
                        IDENTIFICATION_TYPE,
                    ),
                    group('DescriptiveElement', [
                        text('valueDeterminationProcess', c.valueDeterminationProcess),
                        text('representivity', c.representivity),
                        valueNode('setpointValue', c.setpoint),
                        group(
                            'validityLimits',
                            (c.validityLimits ?? []).map((limit, n) =>
                                group(nth('validityLimit', n), [
                                    text('limitType', limit.limitType),
                                    number('from', limit.from),
                                    number('to', limit.to),
                                ]),
                            ),
                        ),
                        group(
                            'actualValues',
                            (c.actualValues ?? []).map((actual, n) =>
                                valueNode(nth('actualValue', n), actual),
                            ),
                        ),
                    ]),
                    group('RelationalElement', [
                        text('view', c.view),
                        text('model', c.model),
                        text('regulationsForRelationalGeneration', c.regulations),
                    ]),
                ],
                CHARACTERISTIC_TYPE,
            ),
        ),
    );
}

function text(parent: XmlElement | undefined, name: string): string | undefined {
    return cleanLabel(valueOf(attributeOf(parent, name))) || undefined;
}

function valueOfNode(node: XmlElement): CharacteristicValue | undefined {
    const value = text(node, 'value');
    const unit = text(node, 'unit');
    return value === undefined && unit === undefined
        ? undefined
        : { value: value ?? '', ...(unit !== undefined ? { unit } : {}) };
}

/** The attributes of `parent` whose name starts with `prefix`. */
function named(parent: XmlElement | undefined, prefix: string): XmlElement[] {
    return (parent?.children ?? []).filter(
        (c) => c.tag === 'Attribute' && (c.attrs['Name'] ?? '').startsWith(prefix),
    );
}

function readLimits(descriptive: XmlElement | undefined): ValidityLimit[] {
    const limits: ValidityLimit[] = [];
    for (const l of named(attributeOf(descriptive, 'validityLimits'), 'validityLimit')) {
        const limit: ValidityLimit = {
            limitType: text(l, 'limitType'),
            from: numberOf(attributeOf(l, 'from')),
            to: numberOf(attributeOf(l, 'to')),
        };
        if (Object.values(limit).some((v) => v !== undefined)) limits.push(limit);
    }
    return limits;
}

function readCharacteristic(node: XmlElement, elementRef: string): Characteristic {
    const category = attributeOf(node, 'Category');
    const descriptive = attributeOf(node, 'DescriptiveElement');
    const relational = attributeOf(node, 'RelationalElement');
    const version = text(category, 'versionNumber');
    const revision = text(category, 'revisionNumber');
    const setpointNode = attributeOf(descriptive, 'setpointValue');
    const limits = readLimits(descriptive);
    const actuals = named(attributeOf(descriptive, 'actualValues'), 'actualValue')
        .map(valueOfNode)
        .filter((v): v is CharacteristicValue => v !== undefined);
    return {
        elementRef,
        // The id of the characteristic is written anew on export, like the
        // ids of the elements; the defaults of version and revision likewise.
        category: {
            uniqueIdent: '',
            longName: text(category, 'longName') ?? '',
            shortName: text(category, 'shortName'),
            versionNumber: version === '1.0' ? undefined : version,
            revisionNumber: revision === '0' ? undefined : revision,
        },
        valueDeterminationProcess: text(descriptive, 'valueDeterminationProcess'),
        representivity: text(descriptive, 'representivity'),
        setpoint: setpointNode ? valueOfNode(setpointNode) : undefined,
        validityLimits: limits.length > 0 ? limits : undefined,
        actualValues: actuals.length > 0 ? actuals : undefined,
        view: text(relational, 'view'),
        model: text(relational, 'model'),
        regulations: text(relational, 'regulationsForRelationalGeneration'),
    };
}

/**
 * The characteristics in the `Characteristics` container of an element. One
 * that says nothing at all (a template left empty) is skipped.
 */
export function readCharacteristics(ie: XmlElement, elementRef: string): Characteristic[] {
    return named(attributeOf(ie, CHARACTERISTICS), '')
        .map((node) => readCharacteristic(node, elementRef))
        .filter((c) =>
            [
                c.category.longName,
                c.category.shortName,
                c.valueDeterminationProcess,
                c.representivity,
                c.setpoint,
                c.validityLimits,
                c.actualValues,
                c.view,
                c.model,
                c.regulations,
            ].some((v) => v !== undefined && v !== ''),
        );
}

/** Two lists of characteristics that say the same, whatever element they name. */
export function sameCharacteristics(a: Characteristic[], b: Characteristic[]): boolean {
    const plain = (list: Characteristic[]): string =>
        JSON.stringify(list.map((c) => ({ ...c, elementRef: '' })));
    return plain(a) === plain(b);
}
