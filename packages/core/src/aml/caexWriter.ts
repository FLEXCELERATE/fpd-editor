/**
 * Building blocks for writing CAEX: a small XML tree, its serialisation, and
 * the attributes that the VDI_FPD library and its base libraries define.
 */

import type { Bounds, Identification, LayoutPoint } from '../models/fpdModel';
import { escapeXml } from '../utils';
import {
    DIAGRAM_TYPES,
    HEIGHT,
    IDENTIFICATION,
    IDENTIFICATION_TYPE,
    LONG_NAME,
    OBJECT_REFERENCE_TYPES,
    POSITION,
    REVISION_NUMBER,
    SHORT_NAME,
    UNIQUE_IDENT,
    VERSION_NUMBER,
    VIEW_INFORMATION,
    WIDTH,
    X,
    Y,
} from './amlVocabulary';

export interface Node {
    tag: string;
    /** Attributes in the order they are written; undefined ones are left out. */
    attrs: Array<[string, string | undefined]>;
    children: Node[];
    text?: string;
}

export function node(
    tag: string,
    attrs: Array<[string, string | undefined]>,
    children: Node[] = [],
): Node {
    return { tag, attrs, children };
}

export function textNode(tag: string, text: string): Node {
    return { tag, attrs: [], children: [], text };
}

/** Append the lines of `n` and its descendants to `out`. */
export function serialize(n: Node, indent: string, out: string[]): void {
    const attrs = n.attrs
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => ` ${k}="${escapeXml(v!)}"`)
        .join('');
    if (n.text !== undefined) {
        out.push(`${indent}<${n.tag}${attrs}>${escapeXml(n.text)}</${n.tag}>`);
    } else if (n.children.length === 0) {
        out.push(`${indent}<${n.tag}${attrs} />`);
    } else {
        out.push(`${indent}<${n.tag}${attrs}>`);
        for (const child of n.children) {
            serialize(child, indent + '  ', out);
        }
        out.push(`${indent}</${n.tag}>`);
    }
}

/** A CAEX attribute. An empty `value` is not written. */
export function attribute(
    name: string,
    dataType: string,
    refType?: string,
    value?: string,
    children: Node[] = [],
): Node {
    const n = node('Attribute', [
        ['Name', name],
        ['AttributeDataType', dataType],
        ['RefAttributeType', refType],
    ]);
    if (value !== undefined && value !== '') {
        n.children.push(textNode('Value', value));
    }
    n.children.push(...children);
    return n;
}

/** Coordinates with at most two decimals and no trailing zeros. */
function num(value: number): string {
    return String(Math.round(value * 100) / 100);
}

function double(name: string, value: number | undefined): Node {
    return attribute(name, 'xs:double', undefined, value === undefined ? undefined : num(value));
}

export function point(name: string, p: LayoutPoint | undefined): Node {
    return attribute(name, 'xs:string', `${DIAGRAM_TYPES}/DD_Point`, undefined, [
        double(X, p?.[0]),
        double(Y, p?.[1]),
    ]);
}

/** A point of a line: a named attribute that holds a `position`. */
export function waypoint(name: string, p: LayoutPoint): Node {
    return attribute(name, 'xs:string', `${DIAGRAM_TYPES}/DD_Waypoint`, undefined, [
        point(POSITION, p),
    ]);
}

export function identification(
    ident: Identification | undefined,
    uniqueIdent: string,
    longName: string,
    shortName: string,
): Node {
    const text = (name: string, value: string | undefined): Node =>
        attribute(name, 'xs:string', undefined, value);
    return attribute(IDENTIFICATION, 'xs:string', IDENTIFICATION_TYPE, undefined, [
        text(UNIQUE_IDENT, uniqueIdent),
        text(LONG_NAME, longName),
        text(SHORT_NAME, shortName),
        text(VERSION_NUMBER, ident?.versionNumber ?? '1.0'),
        text(REVISION_NUMBER, ident?.revisionNumber ?? '0'),
    ]);
}

export function viewInformation(b: Bounds | undefined): Node {
    return attribute(VIEW_INFORMATION, 'xs:string', `${DIAGRAM_TYPES}/DD_Bounds`, undefined, [
        point(POSITION, b ? [b.x, b.y] : undefined),
        double(WIDTH, b?.width),
        double(HEIGHT, b?.height),
    ]);
}

/** A reference to the object with the id `target`; empty without one. */
export function reference(name: string, refKind: string, target?: string): Node {
    return attribute(name, 'xs:IDREF', `${OBJECT_REFERENCE_TYPES}/${refKind}`, target);
}

export function roles(...paths: string[]): Node[] {
    return paths.map((p) => node('RoleRequirements', [['RefBaseRoleClassPath', p]]));
}

/** Names of InternalElements and links are single-line in CAEX tools. */
export function oneLine(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}
