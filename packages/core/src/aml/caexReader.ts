/**
 * Reading CAEX: the FPD class of an element, and the values, points and bounds
 * held in its attributes.
 *
 * Class paths are matched by their class name only, so files that embed the
 * library and files that reference it through an alias read the same. IDs are
 * compared without braces and case, since tools differ in how they write them.
 */

import type { Bounds, LayoutPoint } from '../models/fpdModel';
import { XmlElement, findChildren } from '../xml/miniXml';
import { normalizeAmlId } from './amlIds';
import {
    FPD_CLASSES,
    HEIGHT,
    POSITION,
    REF_OBJ,
    VIEW_INFORMATION,
    WIDTH,
    X,
    Y,
} from './amlVocabulary';

/** `Lib/Class`, `alias@Lib/Parent/Class` -> `Class` */
export function className(path: string | undefined): string {
    if (!path) return '';
    const slash = path.lastIndexOf('/');
    return slash >= 0 ? path.substring(slash + 1) : path;
}

/** The FPD class of an InternalElement: from its SystemUnitClass, else from its roles. */
export function fpdClass(ie: XmlElement): string | undefined {
    const fromClass = className(ie.attrs['RefBaseSystemUnitPath']);
    if (FPD_CLASSES.has(fromClass)) return fromClass;
    for (const role of findChildren(ie, 'RoleRequirements')) {
        const fromRole = className(role.attrs['RefBaseRoleClassPath']);
        if (FPD_CLASSES.has(fromRole)) return fromRole;
    }
    return undefined;
}

export function attributeOf(parent: XmlElement | undefined, name: string): XmlElement | undefined {
    return parent?.children.find((c) => c.tag === 'Attribute' && c.attrs['Name'] === name);
}

/** The trimmed value of an attribute; empty where it has none. */
export function valueOf(attr: XmlElement | undefined): string {
    const value = attr?.children.find((c) => c.tag === 'Value');
    return value ? value.text.trim() : '';
}

export function numberOf(attr: XmlElement | undefined): number | undefined {
    const text = valueOf(attr);
    if (text === '') return undefined;
    const n = Number(text);
    return Number.isFinite(n) ? n : undefined;
}

export function pointOf(attr: XmlElement | undefined): LayoutPoint | undefined {
    const x = numberOf(attributeOf(attr, X));
    const y = numberOf(attributeOf(attr, Y));
    return x !== undefined && y !== undefined ? [x, y] : undefined;
}

/** The bounds of an element; undefined unless complete and with a positive size. */
export function boundsOf(ie: XmlElement): Bounds | undefined {
    const view = attributeOf(ie, VIEW_INFORMATION);
    const position = pointOf(attributeOf(view, POSITION));
    const width = numberOf(attributeOf(view, WIDTH));
    const height = numberOf(attributeOf(view, HEIGHT));
    if (!position || width === undefined || height === undefined || width <= 0 || height <= 0) {
        return undefined;
    }
    return { x: position[0], y: position[1], width, height };
}

/** The points of the attributes `<prefix>1`, `<prefix>2`, … of `parent`, in order. */
export function numberedPoints(parent: XmlElement, prefix: string): LayoutPoint[] {
    return parent.children
        .filter(
            (c) =>
                c.tag === 'Attribute' &&
                (c.attrs['Name'] ?? '').startsWith(prefix) &&
                /^\d+$/.test(c.attrs['Name'].substring(prefix.length)),
        )
        .map((c) => ({
            index: Number(c.attrs['Name'].substring(prefix.length)),
            point: pointOf(attributeOf(c, POSITION)),
        }))
        .sort((a, b) => a.index - b.index)
        .map((w) => w.point)
        .filter((p): p is LayoutPoint => p !== undefined);
}

/** Whether an element or process refers to another object through `refObj`. */
export function hasRefObj(node: XmlElement): boolean {
    return valueOf(attributeOf(node, REF_OBJ)) !== '';
}

/** The id that the `refObj` of an element or process names, in the form ids are compared in. */
export function refObjOf(node: XmlElement): string {
    return normalizeAmlId(valueOf(attributeOf(node, REF_OBJ)));
}

/** Labels are single-line in the FPD text and cannot contain a double quote. */
export function cleanLabel(text: string): string {
    return text.replace(/\s+/g, ' ').replace(/"/g, "'").trim();
}
