/**
 * Sizes, element records and the one-dimensional packing every phase of the
 * layout shares.
 */

import { State, ProcessOperator, TechnicalResource } from '../../models/fpdModel';
import { stateLabelWidth, STATE_LABEL_GAP } from '../textMetrics';
import { LayoutElement } from './types';

// Element sizes; they match the frontend's design tokens.
export const STATE_MAX_W = 55;
export const STATE_H = 50;
export const PROCESS_W = 150;
export const PROCESS_H = 80;
export const RESOURCE_W = 150;
export const RESOURCE_H = 80;

export interface BoundsRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * A state at the given top-left corner. `extra.labelRow` is set for states on
 * the top or bottom edge of the system limit only.
 */
export function stateElement(
    state: State,
    x: number,
    y: number,
    extra?: { labelRow: number },
): LayoutElement {
    return {
        id: state.id,
        type: 'state',
        label: state.label,
        x,
        y,
        ...extra,
        width: STATE_MAX_W,
        height: STATE_H,
        stateType: state.stateType,
        lineNumber: state.lineNumber,
    };
}

export function operatorElement(po: ProcessOperator, x: number, y: number): LayoutElement {
    return {
        id: po.id,
        type: 'processOperator',
        label: po.label,
        x,
        y,
        width: PROCESS_W,
        height: PROCESS_H,
        lineNumber: po.lineNumber,
    };
}

export function resourceElement(tr: TechnicalResource, x: number, y: number): LayoutElement {
    return {
        id: tr.id,
        type: 'technicalResource',
        label: tr.label,
        x,
        y,
        width: RESOURCE_W,
        height: RESOURCE_H,
        lineNumber: tr.lineNumber,
    };
}

export function centerXOf(element: LayoutElement): number {
    return element.x + element.width / 2;
}

/** The item with the lowest score; the first one among equals. */
export function minBy<T>(items: T[], score: (item: T) => number): T {
    let best = items[0];
    let bestScore = score(best);
    for (const item of items) {
        const s = score(item);
        if (s < bestScore) {
            best = item;
            bestScore = s;
        }
    }
    return best;
}

/** The item with the highest score; the first one among equals. */
export function maxBy<T>(items: T[], score: (item: T) => number): T {
    let best = items[0];
    let bestScore = score(best);
    for (const item of items) {
        const s = score(item);
        if (s > bestScore) {
            best = item;
            bestScore = s;
        }
    }
    return best;
}

/**
 * How far an item reaches either side of its own centre. Slots are asymmetric
 * because a state's label hangs to the left of its shape.
 */
export interface SlotExtents {
    left: number;
    right: number;
}

/**
 * Place items with the given extents as close to their desired centres as
 * possible without overlapping, keeping their relative order.
 *
 * Items are swept in ascending desired order and pushed away from the previous
 * one when they would collide. With `recenter` the packed run is shifted back so
 * it stays centred on the mean desired position (the sweep itself only ever
 * pushes in the positive direction). Returns **centres** in input order — the
 * caller places the shape and its label relative to that centre.
 */
export function packRow(
    desiredCenters: number[],
    slots: SlotExtents[],
    gap: number,
    recenter: boolean = true,
): number[] {
    const n = desiredCenters.length;
    if (n === 0) {
        return [];
    }

    const order = desiredCenters
        .map((_, i) => i)
        .sort((a, b) => desiredCenters[a] - desiredCenters[b] || a - b);

    const centers = new Array<number>(n);
    let cursor = Number.NEGATIVE_INFINITY;
    for (const i of order) {
        const leading = Math.max(desiredCenters[i] - slots[i].left, cursor);
        centers[i] = leading + slots[i].left;
        cursor = centers[i] + slots[i].right + gap;
    }

    if (!recenter) {
        return centers;
    }

    const meanDesired = desiredCenters.reduce((a, b) => a + b, 0) / n;
    const first = order[0];
    const last = order[n - 1];
    const runStart = centers[first] - slots[first].left;
    const runEnd = centers[last] + slots[last].right;
    const shift = meanDesired - (runStart + runEnd) / 2;
    return centers.map((c) => c + shift);
}

/**
 * Horizontal space a state needs around its centre. The shape is symmetric, but
 * the label hangs above and to the left and is routinely three times as wide, so
 * packing on the shape alone would let labels collide.
 */
export function stateSlot(state: State): SlotExtents {
    const labelReach = STATE_MAX_W / 2 + STATE_LABEL_GAP + stateLabelWidth(state.id, state.label);
    return { left: labelReach, right: STATE_MAX_W / 2 };
}

/** Symmetric slots, for items whose extent is just their size. */
export function evenSlots(count: number, size: number): SlotExtents[] {
    const half = size / 2;
    return Array.from({ length: count }, () => ({ left: half, right: half }));
}

/** Leading edges of `count` items of one size, spread evenly around `centerPos`. */
export function distributeCentered(
    count: number,
    itemSize: number,
    gap: number,
    centerPos: number,
): number[] {
    const total = count * itemSize + (count - 1) * gap;
    const start = centerPos - total / 2;
    const result: number[] = [];
    for (let i = 0; i < count; i++) {
        result.push(start + i * (itemSize + gap));
    }
    return result;
}
