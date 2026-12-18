/**
 * Packing of the systems of one level: every system has been laid out on its
 * own; here each gets the offset that puts it next to the others without
 * overlap, close to the systems it exchanges flows with.
 */

import { dict } from '../../utils';
import { Flow } from '../../models/fpdModel';
import { BoundsRect, STATE_H } from './geometry';
import { SystemLayout } from './systemLayout';
import { LayoutConfig } from './types';

/** One system laid out on its own, before it is moved to its place. */
export interface SystemResult extends SystemLayout {
    /** Undefined for the elements that stand outside every system. */
    sid: string | undefined;
    label: string;
}

/** Absolute position and size of a placed element. */
export interface ElementPos {
    x: number;
    y: number;
    w: number;
    h: number;
}

type Offset = [dx: number, dy: number];

export interface PackedSystems {
    /** System id -> how far the system is moved from where it was laid out. */
    offsets: Map<string | undefined, Offset>;
    /** Element id -> where the element ends up. */
    elementPos: Record<string, ElementPos>;
}

/** The systems placed so far. `packSystems` adds to it system by system. */
interface Placed extends PackedSystems {
    boxes: BoundsRect[];
}

/** What stays the same for every system being packed. */
interface PackingContext {
    config: LayoutConfig;
    /** Free space kept between two systems. */
    systemGap: number;
    crossSystemFlows: Flow[];
    /** State id -> system id, for states inside a system. */
    stateSystem: Record<string, string>;
}

/** A cross-system flow between an element that is already placed and one of the system being placed. */
interface ConnectedPair {
    placedId: string;
    localId: string;
}

/** Upper bound on how often a system is pushed past another one before giving up. */
const MAX_PUSHES = 50;

/**
 * The room a system takes, moved by an offset: its system limit together with
 * what stands outside of it (technical resources, elements without a
 * connection). Boundary states sit on the limit and do not widen the box.
 */
function shiftedBounds(system: SystemResult, dx: number, dy: number): BoundsRect | null {
    const sl = system.bounds;
    const outside =
        sl === null
            ? system.elements
            : system.elements.filter(
                  (e) =>
                      e.x >= sl.x + sl.width ||
                      e.x + e.width <= sl.x ||
                      e.y >= sl.y + sl.height ||
                      e.y + e.height <= sl.y,
              );
    const boxes: BoundsRect[] = [...(sl !== null ? [sl] : []), ...outside];
    if (boxes.length === 0) {
        return null;
    }
    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    const maxX = Math.max(...boxes.map((b) => b.x + b.width));
    const maxY = Math.max(...boxes.map((b) => b.y + b.height));
    return { x: minX + dx, y: minY + dy, width: maxX - minX, height: maxY - minY };
}

function boxesOverlap(a: BoundsRect, b: BoundsRect, gap: number): boolean {
    return (
        a.x < b.x + b.width + gap &&
        a.x + a.width + gap > b.x &&
        a.y < b.y + b.height + gap &&
        a.y + a.height + gap > b.y
    );
}

/**
 * Push a system along one axis until it keeps `gap` from every placed box:
 * each push moves it just past the first box it overlaps. Returns the offset
 * on that axis.
 */
function pushClear(
    system: SystemResult,
    dx: number,
    dy: number,
    axis: 'right' | 'down',
    placed: BoundsRect[],
    gap: number,
): number {
    let box = shiftedBounds(system, dx, dy);
    for (let pushes = 0; box && pushes < MAX_PUSHES; pushes++) {
        const current = box;
        const hit = placed.find((p) => boxesOverlap(current, p, gap));
        if (!hit) {
            break;
        }
        if (axis === 'right') {
            dx += hit.x + hit.width + gap - current.x;
        } else {
            dy += hit.y + hit.height + gap - current.y;
        }
        box = shiftedBounds(system, dx, dy);
    }
    return axis === 'right' ? dx : dy;
}

/** Offset that puts a system right of everything placed, starting at height `dy`. */
function placeRightOfAll(
    system: SystemResult,
    dy: number,
    placed: Placed,
    systemGap: number,
): Offset {
    const rightEdge =
        placed.boxes.length > 0
            ? Math.max(...placed.boxes.map((b) => b.x + b.width)) + systemGap
            : 0;
    const dx = pushClear(system, rightEdge, dy, 'right', placed.boxes, systemGap);
    return [dx, pushClear(system, dx, dy, 'down', placed.boxes, systemGap)];
}

/** The cross-system flows between the given system and the systems placed so far. */
function findConnectedPairs(
    system: SystemResult,
    placed: Placed,
    ctx: PackingContext,
): ConnectedPair[] {
    const sid = system.sid;
    const pairs: ConnectedPair[] = [];
    for (const flow of ctx.crossSystemFlows) {
        const sSys = ctx.stateSystem[flow.sourceRef];
        const tSys = ctx.stateSystem[flow.targetRef];
        if (tSys === sid && sSys !== sid && placed.offsets.has(sSys)) {
            pairs.push({ placedId: flow.sourceRef, localId: flow.targetRef });
        }
        if (sSys === sid && tSys !== sid && placed.offsets.has(tSys)) {
            pairs.push({ placedId: flow.targetRef, localId: flow.sourceRef });
        }
    }
    return pairs;
}

/** Horizontal offset of the first placed system the pairs connect to; 0 when none is found. */
function neighbourOffsetX(pairs: ConnectedPair[], placed: Placed, ctx: PackingContext): number {
    for (const pair of pairs) {
        if (!placed.elementPos[pair.placedId]) {
            continue;
        }
        const neighbourSys = ctx.stateSystem[pair.placedId];
        const offset = neighbourSys ? placed.offsets.get(neighbourSys) : undefined;
        if (offset) {
            return offset[0];
        }
    }
    return 0;
}

/** Vertical offset that brings the connected elements of a system level with their partners, on average. */
function alignDeltaY(pairs: ConnectedPair[], system: SystemResult, placed: Placed): number {
    let total = 0;
    for (const pair of pairs) {
        const placedEl = placed.elementPos[pair.placedId];
        const localEl = system.elements.find((e) => e.id === pair.localId);
        if (placedEl && localEl) {
            const placedCy = placedEl.y + placedEl.h / 2;
            const localCy = localEl.y + localEl.height / 2;
            total += placedCy - localCy;
        }
    }
    return total / pairs.length;
}

/** Mean distance between the centres of connected elements if the system is moved by the offset. */
function meanPairDistance(
    pairs: ConnectedPair[],
    system: SystemResult,
    [dx, dy]: Offset,
    placed: Placed,
): number {
    let total = 0;
    for (const pair of pairs) {
        const placedEl = placed.elementPos[pair.placedId];
        const localEl = system.elements.find((e) => e.id === pair.localId);
        if (placedEl && localEl) {
            const pcx = placedEl.x + placedEl.w / 2;
            const pcy = placedEl.y + placedEl.h / 2;
            const lcx = localEl.x + localEl.width / 2 + dx;
            const lcy = localEl.y + localEl.height / 2 + dy;
            total += Math.sqrt((pcx - lcx) ** 2 + (pcy - lcy) ** 2);
        }
    }
    return total / pairs.length;
}

/**
 * Where the next system goes. A system with no flow to a placed system goes to
 * the right of everything. A connected one has two candidates, both one row
 * below the height that would align the connected elements: under its
 * neighbour, or to the right of everything. The one with the shorter
 * connections wins; on a tie, the one under the neighbour.
 */
function chooseOffset(system: SystemResult, placed: Placed, ctx: PackingContext): Offset {
    const { config, systemGap } = ctx;
    const pairs = findConnectedPairs(system, placed, ctx);
    if (pairs.length === 0) {
        return placeRightOfAll(system, 0, placed, systemGap);
    }

    const alignDy = alignDeltaY(pairs, system, placed);

    const belowDx = neighbourOffsetX(pairs, placed, ctx);
    const below: Offset = [
        belowDx,
        pushClear(
            system,
            belowDx,
            alignDy + STATE_H + config.vGap,
            'down',
            placed.boxes,
            systemGap,
        ),
    ];
    // The row offset is added as one term here and as two above; the two sums
    // can differ in the last bit, and both are kept as they are.
    const right = placeRightOfAll(system, alignDy + (STATE_H + config.vGap), placed, systemGap);

    return meanPairDistance(pairs, system, right, placed) <
        meanPairDistance(pairs, system, below, placed)
        ? right
        : below;
}

/** Record a system at its offset, so the following systems are placed around it. */
function commit(system: SystemResult, offset: Offset, placed: Placed): void {
    const [dx, dy] = offset;
    placed.offsets.set(system.sid, offset);
    for (const el of system.elements) {
        placed.elementPos[el.id] = { x: el.x + dx, y: el.y + dy, w: el.width, h: el.height };
    }
    const box = shiftedBounds(system, dx, dy);
    if (box) {
        placed.boxes.push(box);
    }
}

/**
 * Give every system its offset. The first system stays where it was laid out;
 * each following one is placed relative to those before it.
 */
export function packSystems(
    systems: SystemResult[],
    crossSystemFlows: Flow[],
    stateSystem: Record<string, string>,
    config: LayoutConfig,
): PackedSystems {
    const ctx: PackingContext = {
        config,
        systemGap: config.hGap * 3,
        crossSystemFlows,
        stateSystem,
    };
    const placed: Placed = { offsets: new Map(), elementPos: dict(), boxes: [] };
    systems.forEach((system, i) => {
        commit(system, i === 0 ? [0, 0] : chooseOffset(system, placed, ctx), placed);
    });
    return { offsets: placed.offsets, elementPos: placed.elementPos };
}
