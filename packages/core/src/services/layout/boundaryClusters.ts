/**
 * Boundary clusters: the states on the top or bottom edge of the system limit
 * that belong to one operator. A cluster is sized before the operators are
 * placed, so the operator row can reserve room for it, and positioned after.
 */

import { dict } from '../../utils';
import { State } from '../../models/fpdModel';
import { STATE_LABEL_GAP } from '../textMetrics';
import { ConnectivityGraph } from './graph';
import { ClassifiedStates } from './stateClasses';
import { SlotExtents, STATE_MAX_W, packRow, stateSlot } from './geometry';
import { LayoutConfig } from './types';

/**
 * Clearance between the labels of two states sharing a boundary row. Same as the
 * gap a label keeps from its own shape, so spacing reads consistently.
 */
const BOUNDARY_LABEL_CLEARANCE = STATE_LABEL_GAP;

/** A cluster never grows taller than this, however wide its labels are. */
const MAX_BOUNDARY_ROWS = 3;

export interface BoundaryPlacement {
    /** Centre x per state id. */
    x: Record<string, number>;
    /** Label lane per state id: 0 = directly above the shape, 1 = one lane further out, and so on. */
    row: Record<string, number>;
}

/** The boundary states of one operator, sized but not yet positioned. */
export interface BoundaryCluster {
    /** Which system limit edge the cluster sits on. */
    side: 'top' | 'bottom';
    /** Operator the states hang off; empty when none could be determined. */
    anchor: string;
    /**
     * Extent of the shapes alone. This is what the operator row reserves: labels
     * hang above the boundary row, not next to the operators, so making the
     * operators keep a label's width apart only inflates the drawing.
     */
    shapeExtents: SlotExtents;
    /**
     * Extent including the labels. This is what the clusters are packed against,
     * so two neighbouring clusters never overlap each other's text.
     */
    labelExtents: SlotExtents;
    members: { state: State; offset: number; row: number }[];
}

/** One cluster: its states spread at an even pitch around the centre, dealt across label lanes. */
function sizeCluster(
    side: 'top' | 'bottom',
    anchor: string,
    states: State[],
    basePitch: number,
): BoundaryCluster {
    const slots = states.map(stateSlot);
    const widest = Math.max(...slots.map((s) => s.left + s.right));

    // Enough rows that a row's pitch fits the widest label in the cluster.
    const need = widest + BOUNDARY_LABEL_CLEARANCE;
    const rows = Math.min(MAX_BOUNDARY_ROWS, Math.max(1, Math.ceil(need / basePitch)));
    const pitch = Math.max(basePitch, need / rows);

    const first = -((states.length - 1) * pitch) / 2;
    const members = states.map((state, i) => ({
        state,
        offset: first + i * pitch,
        row: i % rows,
    }));

    const shapeExtents: SlotExtents = { left: 0, right: 0 };
    const labelExtents: SlotExtents = { left: 0, right: 0 };
    for (let i = 0; i < members.length; i++) {
        const offset = members[i].offset;
        shapeExtents.left = Math.max(shapeExtents.left, STATE_MAX_W / 2 - offset);
        shapeExtents.right = Math.max(shapeExtents.right, offset + STATE_MAX_W / 2);
        labelExtents.left = Math.max(labelExtents.left, slots[i].left - offset);
        labelExtents.right = Math.max(labelExtents.right, offset + slots[i].right);
    }

    return { side, anchor, shapeExtents, labelExtents, members };
}

/** Group the states of one edge by their anchor operator and size each group. */
function buildBoundaryClusters(
    side: 'top' | 'bottom',
    group: State[],
    anchorOf: (state: State) => string | undefined,
    config: LayoutConfig,
): BoundaryCluster[] {
    const grouped = new Map<string, State[]>();
    for (const state of group) {
        const key = anchorOf(state) ?? '';
        const existing = grouped.get(key);
        if (existing) {
            existing.push(state);
        } else {
            grouped.set(key, [state]);
        }
    }

    // The same pitch the rest of the layout uses between neighbouring elements.
    // Deliberately not the tightest the shapes would allow: a cluster's span is
    // (n-1) * pitch whatever the row count, so a tighter pitch buys a narrower
    // cluster only by adding rows, and a pitch barely above the slot width makes
    // the row count flip on a label a few pixels wider.
    const basePitch = STATE_MAX_W + config.hGap;

    return Array.from(grouped, ([anchor, states]) => sizeCluster(side, anchor, states, basePitch));
}

/**
 * Size the boundary clusters of both edges: which states belong together, how
 * they are dealt across rows, and how far the resulting block reaches either
 * side of its centre.
 *
 * Deliberately independent of any coordinate, so the operator row can reserve
 * room for a cluster *before* the operators are placed. Four inputs need at
 * least four shape widths, which is wider than one operator's pitch; with that
 * space reserved every cluster sits centred over its own operator instead of
 * shoving its neighbours aside.
 */
export function sizeBoundaryClusters(
    classified: ClassifiedStates,
    graph: ConnectivityGraph,
    poRank: Record<string, number>,
    config: LayoutConfig,
): BoundaryCluster[] {
    // A state on the top edge is anchored to an operator it feeds, one on the
    // bottom edge to an operator that produces it. The opposite direction is
    // considered as well, for a state the document put on the other edge.
    const sides: ['top' | 'bottom', State[], Record<string, string[]>, Record<string, string[]>][] =
        [
            ['top', classified.boundaryTop, graph.stateToTargetPos, graph.stateToSourcePos],
            ['bottom', classified.boundaryBottom, graph.stateToSourcePos, graph.stateToTargetPos],
        ];

    const clusters: BoundaryCluster[] = [];
    for (const [side, group, refs, mirrored] of sides) {
        // Positions are not known yet, so a state connected to several operators
        // picks its anchor by rank, then by id: deterministic either way.
        const anchorOf = (state: State): string | undefined => {
            const candidates = [...(refs[state.id] ?? []), ...(mirrored[state.id] ?? [])].filter(
                (id) => poRank[id] !== undefined,
            );
            if (candidates.length === 0) {
                return undefined;
            }
            return candidates.sort(
                (a, b) => (poRank[a] ?? 0) - (poRank[b] ?? 0) || a.localeCompare(b),
            )[0];
        };
        clusters.push(...buildBoundaryClusters(side, group, anchorOf, config));
    }
    return clusters;
}

/** Space an operator needs around its centre, including the boundary clusters anchored to it. */
export function operatorSlot(
    poId: string,
    clusters: BoundaryCluster[],
    operatorWidth: number,
): SlotExtents {
    let left = operatorWidth / 2;
    let right = operatorWidth / 2;
    for (const cluster of clusters) {
        if (cluster.anchor !== poId) {
            continue;
        }
        left = Math.max(left, cluster.shapeExtents.left);
        right = Math.max(right, cluster.shapeExtents.right);
    }
    return { left, right };
}

/**
 * Pack the clusters of one edge: each centred on its own operator, then pushed
 * apart as whole units where two still collide.
 */
function placeClustersOnSide(
    clusters: BoundaryCluster[],
    centerOfPo: (poId: string) => number | undefined,
    fallbackCenter: number,
    config: LayoutConfig,
    placement: BoundaryPlacement,
): void {
    const ordered = clusters
        .map((cluster) => ({
            cluster,
            desired: (cluster.anchor ? centerOfPo(cluster.anchor) : undefined) ?? fallbackCenter,
        }))
        .sort((a, b) => a.desired - b.desired);

    // No recentering: a cluster stays on its own operator unless a neighbour
    // forces it aside. Recentering would shift every cluster by half the
    // asymmetry of its label overhang, for no benefit.
    const centers = packRow(
        ordered.map((entry) => entry.desired),
        ordered.map((entry) => entry.cluster.labelExtents),
        config.hGap,
        false,
    );

    for (let i = 0; i < ordered.length; i++) {
        for (const member of ordered[i].cluster.members) {
            placement.x[member.state.id] = centers[i] + member.offset;
            placement.row[member.state.id] = member.row;
        }
    }
}

/**
 * Position the sized clusters, now that the operators stand where the clusters'
 * reserved room is.
 *
 * Top and bottom are packed separately: they sit on opposite edges of the
 * drawing, so letting them compete for the same horizontal space would push a
 * top cluster aside to make room for a bottom one it can never touch.
 */
export function placeBoundaryClusters(
    clusters: BoundaryCluster[],
    centerOfPo: (poId: string) => number | undefined,
    fallbackCenter: number,
    config: LayoutConfig,
): BoundaryPlacement {
    const placement: BoundaryPlacement = { x: dict(), row: dict() };
    for (const side of ['top', 'bottom'] as const) {
        const onSide = clusters.filter((c) => c.side === side);
        placeClustersOnSide(onSide, centerOfPo, fallbackCenter, config, placement);
    }
    return placement;
}
