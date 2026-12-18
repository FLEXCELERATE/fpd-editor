/**
 * Layout of one system: its operators in ranked rows, its states around and
 * between them, the system limit, technical resources and loose elements.
 * Coordinates start at the configured padding; the level layout moves whole
 * systems afterwards.
 */

import { dict } from '../../utils';
import { State, ProcessOperator, TechnicalResource, Flow, Usage } from '../../models/fpdModel';
import { STATE_LABEL_BLOCK_H } from '../textMetrics';
import {
    BoundaryCluster,
    BoundaryPlacement,
    operatorSlot,
    placeBoundaryClusters,
    sizeBoundaryClusters,
} from './boundaryClusters';
import {
    BoundsRect,
    PROCESS_H,
    PROCESS_W,
    RESOURCE_H,
    RESOURCE_W,
    STATE_H,
    STATE_MAX_W,
    SlotExtents,
    centerXOf,
    distributeCentered,
    evenSlots,
    operatorElement,
    packRow,
    resourceElement,
    stateElement,
    stateSlot,
} from './geometry';
import {
    ConnectivityGraph,
    OperatorRanking,
    buildConnectivityGraph,
    partitionOperators,
    rankOperators,
} from './graph';
import { ClassifiedStates, classifyStates } from './stateClasses';
import { LayoutConfig, LayoutConnection, LayoutElement } from './types';

// Gap below a row of operators before the intermediate states beneath it. It
// has to clear those states' label blocks, which sit above their shapes, plus
// enough room for a routing lane between the row and the labels — otherwise the
// label covers the operator's own ports and edges cannot leave the box at all.
const INTERNAL_V_GAP_ABOVE = STATE_LABEL_BLOCK_H + 22;

// Gap below the intermediate states before the next row of operators.
const INTERNAL_V_GAP_BELOW = 40;

// Extra vertical space when boundary states sit on the top or bottom edge.
const BOUNDARY_EXTRA_V = 40;

/** How many times the operators are pulled towards their neighbours, alternating direction. */
const COORDINATE_SWEEPS = 2;

/** The elements and connections of one system. */
export interface SystemInput {
    states: State[];
    processOperators: ProcessOperator[];
    technicalResources: TechnicalResource[];
    flows: Flow[];
    usages: Usage[];
}

export interface SystemLayout {
    elements: LayoutElement[];
    connections: LayoutConnection[];
    /** The system limit; null when the system has nothing to frame. */
    bounds: BoundsRect | null;
}

/** What the placement steps of one system share. Nothing in it changes once it is built. */
interface SystemContext {
    config: LayoutConfig;
    graph: ConnectivityGraph;
    ranking: OperatorRanking;
    classified: ClassifiedStates;
    /** Top-left corner the system is laid out from. */
    startX: number;
    startY: number;
}

interface RowPositions {
    /** Top of the operator row, per rank. */
    poRowY: Record<number, number>;
    /** Top of the band of intermediate states below a rank, where that rank has one. */
    bandY: Record<number, number>;
}

interface OperatorColumns {
    /** Left edge of the core: the area the operator rows are centred in. */
    coreLeftX: number;
    /** Horizontal centre of the core. */
    poCenterX: number;
    /** Centre x per ranked operator. */
    centerByPo: Record<string, number>;
}

interface PlacedOperators {
    /** In drawing order: rank by rank, left to right. */
    list: LayoutElement[];
    byId: Record<string, LayoutElement>;
}

// ---------- Rows and bands ----------

/** Total number of side-boundary states hanging off the operators of one rank. */
function sideCountOfRank(rankPos: string[], byPo: Record<string, State[]>): number {
    let total = 0;
    for (const poId of rankPos) {
        total += (byPo[poId] ?? []).length;
    }
    return total;
}

/**
 * Vertical position of every operator row and of the band of intermediate
 * states below it. Whatever is derived per rank has to account for all
 * operators of the rank.
 */
function computeRowPositions(ctx: SystemContext): RowPositions {
    const { config, ranking, classified, startY } = ctx;
    const topBoundaryHeight = classified.boundaryTop.length > 0 ? STATE_H + config.vGap : 0;
    let currentY = startY + topBoundaryHeight;

    const poRowY: Record<number, number> = {};
    const bandY: Record<number, number> = {};
    for (let rank = 0; rank <= ranking.maxRank; rank++) {
        // Side states of every operator in the rank share the system limit edge,
        // so they stack instead of overlapping: the row must fit their sum.
        const leftCount = sideCountOfRank(ranking.ranks[rank], classified.boundaryLeft);
        const rightCount = sideCountOfRank(ranking.ranks[rank], classified.boundaryRight);
        const maxSideCount = Math.max(leftCount, rightCount);
        const sideHeight =
            maxSideCount > 0 ? maxSideCount * (STATE_H + config.hGap) - config.hGap : 0;
        const rowHeight = Math.max(PROCESS_H, sideHeight);

        poRowY[rank] = currentY + (rowHeight - PROCESS_H) / 2;
        currentY += rowHeight;

        if (classified.internalsByBand[rank] !== undefined) {
            bandY[rank] = currentY + INTERNAL_V_GAP_ABOVE;
            currentY += INTERNAL_V_GAP_ABOVE + STATE_H + INTERNAL_V_GAP_BELOW;
        } else if (rank < ranking.maxRank) {
            currentY += config.vGap;
        }
    }
    return { poRowY, bandY };
}

/**
 * Top y of every state on the left or right edge of the system limit. Their x
 * is fixed by the edge, so only y tells them apart: the operators of a rank are
 * walked in layout order and each one's states get a contiguous block, the
 * whole stack centred on the row.
 */
function stackSideStates(ctx: SystemContext, rows: RowPositions): Record<string, number> {
    const { config, ranking, classified, startY } = ctx;
    const sideStateY: Record<string, number> = dict();
    for (let rank = 0; rank <= ranking.maxRank; rank++) {
        const rowCenterY = (rows.poRowY[rank] ?? startY) + PROCESS_H / 2;
        for (const byPo of [classified.boundaryLeft, classified.boundaryRight]) {
            const ordered: State[] = [];
            for (const poId of ranking.ranks[rank]) {
                ordered.push(...(byPo[poId] ?? []));
            }
            const ys = distributeCentered(ordered.length, STATE_H, config.hGap, rowCenterY);
            for (let i = 0; i < ordered.length; i++) {
                sideStateY[ordered[i].id] = ys[i];
            }
        }
    }
    return sideStateY;
}

// ---------- Operators ----------

/** Left edge of the core. Left of it stand the left boundary states and the feedback column. */
function coreLeftEdge(ctx: SystemContext): number {
    const { config, classified, startX } = ctx;
    let leftSpace = 0;
    if (Object.keys(classified.boundaryLeft).length > 0) {
        leftSpace += STATE_MAX_W + config.hGap;
    }
    if (classified.backwardInternals.length > 0) {
        leftSpace += STATE_MAX_W + config.hGap;
    }
    return startX + leftSpace;
}

/** Move the operators of one rank towards the mean centre of their neighbours, without overlap. */
function pullRankTowardsNeighbours(
    group: string[],
    neighbours: Record<string, Set<string>>,
    centerByPo: Record<string, number>,
    slotOf: (poId: string) => SlotExtents,
    gap: number,
): void {
    const desired = group.map((poId) => {
        const ns = Array.from(neighbours[poId] ?? []).filter((n) => centerByPo[n] !== undefined);
        if (ns.length === 0) {
            return centerByPo[poId];
        }
        return ns.reduce((sum, n) => sum + centerByPo[n], 0) / ns.length;
    });
    const centers = packRow(desired, group.map(slotOf), gap);
    for (let i = 0; i < group.length; i++) {
        centerByPo[group[i]] = centers[i];
    }
}

/**
 * Horizontal position of every ranked operator: the coordinate-assignment
 * phase of a layered layout.
 *
 * The core is as wide as its widest rank. Every rank starts centred in it;
 * then each operator is pulled towards the average position of its neighbours
 * in the adjacent rank, so a short rank far down the graph stands under the
 * operators it connects to and not under the middle of a wide rank above.
 * An operator's slot includes the boundary clusters anchored to it.
 */
function placeOperatorColumns(ctx: SystemContext, clusters: BoundaryCluster[]): OperatorColumns {
    const { config, ranking } = ctx;
    const { ranks, precedence } = ranking;
    const slotOf = (poId: string) => operatorSlot(poId, clusters, PROCESS_W);
    const coreLeftX = coreLeftEdge(ctx);

    let maxRankWidth = PROCESS_W;
    for (const group of ranks) {
        const slots = group.map(slotOf);
        const width =
            slots.reduce((sum, s) => sum + s.left + s.right, 0) + (group.length - 1) * config.hGap;
        maxRankWidth = Math.max(maxRankWidth, width);
    }
    const poCenterX = coreLeftX + maxRankWidth / 2;

    const centerByPo: Record<string, number> = dict();
    for (const group of ranks) {
        const xs = packRow(
            group.map(() => poCenterX),
            group.map(slotOf),
            config.hGap,
        );
        for (let i = 0; i < group.length; i++) {
            centerByPo[group[i]] = xs[i];
        }
    }

    for (let sweep = 0; sweep < COORDINATE_SWEEPS; sweep++) {
        if (sweep % 2 === 0) {
            for (let rank = 1; rank < ranks.length; rank++) {
                pullRankTowardsNeighbours(
                    ranks[rank],
                    precedence.poPredecessors,
                    centerByPo,
                    slotOf,
                    config.hGap,
                );
            }
        } else {
            for (let rank = ranks.length - 2; rank >= 0; rank--) {
                pullRankTowardsNeighbours(
                    ranks[rank],
                    precedence.poSuccessors,
                    centerByPo,
                    slotOf,
                    config.hGap,
                );
            }
        }
    }

    return { coreLeftX, poCenterX, centerByPo };
}

function createOperatorElements(
    ctx: SystemContext,
    rankedPos: ProcessOperator[],
    columns: OperatorColumns,
    rows: RowPositions,
): PlacedOperators {
    const poById = new Map(rankedPos.map((p) => [p.id, p]));
    const placed: PlacedOperators = { list: [], byId: dict() };
    ctx.ranking.ranks.forEach((group, rank) => {
        for (const poId of group) {
            const el = operatorElement(
                poById.get(poId)!,
                columns.centerByPo[poId] - PROCESS_W / 2,
                rows.poRowY[rank] ?? ctx.startY,
            );
            placed.list.push(el);
            placed.byId[poId] = el;
        }
    });
    return placed;
}

/** Mean horizontal centre of the given operators; undefined if none of them is placed. */
function meanCenterX(poIds: string[], operators: PlacedOperators): number | undefined {
    let sum = 0;
    let count = 0;
    for (const id of poIds) {
        const el = operators.byId[id];
        if (el) {
            sum += centerXOf(el);
            count += 1;
        }
    }
    return count > 0 ? sum / count : undefined;
}

// ---------- Internal states ----------

/**
 * Internal states that lead downwards, in the band below their source rank.
 *
 * All states of a band share one row, so the whole band is packed together;
 * packing per source/target rank pair would let states of different pairs
 * overlap. Horizontally each state wants to sit between its own source and
 * target operators, wherever in their ranks those stand.
 */
function placeForwardInternals(
    ctx: SystemContext,
    rows: RowPositions,
    operators: PlacedOperators,
    poCenterX: number,
): LayoutElement[] {
    const { config, graph, classified, startY } = ctx;
    const elements: LayoutElement[] = [];
    for (const [bandStr, bandStates] of Object.entries(classified.internalsByBand)) {
        const sRank = parseInt(bandStr, 10);
        const midY =
            rows.bandY[sRank] ?? (rows.poRowY[sRank] ?? startY) + PROCESS_H + INTERNAL_V_GAP_ABOVE;

        const desired = bandStates.map((state) => {
            const srcCenter = meanCenterX(graph.stateToSourcePos[state.id] ?? [], operators);
            const tgtCenter = meanCenterX(graph.stateToTargetPos[state.id] ?? [], operators);
            if (srcCenter !== undefined && tgtCenter !== undefined) {
                return (srcCenter + tgtCenter) / 2;
            }
            return srcCenter ?? tgtCenter ?? poCenterX;
        });
        const centers = packRow(desired, bandStates.map(stateSlot), config.hGap);

        for (let i = 0; i < bandStates.length; i++) {
            elements.push(stateElement(bandStates[i], centers[i] - STATE_MAX_W / 2, midY));
        }
    }
    return elements;
}

/**
 * Internal states that lead back up (feedback). They share the single column
 * left of the core, each at the height of the rank interval it spans; states
 * that would land on the same height are pushed apart downwards.
 */
function placeBackwardInternals(
    ctx: SystemContext,
    rows: RowPositions,
    coreLeftX: number,
): LayoutElement[] {
    const { config, classified, startY } = ctx;
    const states = classified.backwardInternals;
    const feedbackX = coreLeftX - STATE_MAX_W - config.hGap;
    const desiredY = states.map((state) => {
        const aff = classified.affinities[state.id];
        const sRank = aff.sourceRank ?? 0;
        const tRank = aff.targetRank ?? 0;
        const from = (rows.poRowY[Math.min(sRank, tRank)] ?? startY) + PROCESS_H;
        const to = rows.poRowY[Math.max(sRank, tRank)] ?? startY;
        // Bias towards the lower end so the label block above the state
        // clears the row it hangs below.
        return Math.max((from + to) / 2, from + STATE_LABEL_BLOCK_H + STATE_H / 2);
    });
    // No recentering: only push down where states would collide, so a
    // feedback state stays in the rank interval it belongs to.
    const ys = packRow(desiredY, evenSlots(states.length, STATE_H), config.hGap, false);
    return states.map((state, i) => stateElement(state, feedbackX, ys[i] - STATE_H / 2));
}

// ---------- System limit and boundary states ----------

/**
 * The system limit: the core (operators and internal states) plus padding,
 * widened and heightened for the boundary states that sit on its edges.
 * Null when the system has neither a core nor a top or bottom boundary state.
 */
function computeSystemLimit(
    ctx: SystemContext,
    coreElements: LayoutElement[],
    sideStateY: Record<string, number>,
    boundaryPlacement: BoundaryPlacement,
    coreLeftX: number,
): BoundsRect | null {
    const { config, classified, startY } = ctx;
    const { boundaryTop, boundaryBottom, boundaryLeft, boundaryRight } = classified;
    if (coreElements.length === 0 && boundaryTop.length === 0 && boundaryBottom.length === 0) {
        return null;
    }

    let minX: number, minY: number, maxX: number, maxY: number;
    if (coreElements.length > 0) {
        minX = Math.min(...coreElements.map((e) => e.x));
        minY = Math.min(...coreElements.map((e) => e.y));
        maxX = Math.max(...coreElements.map((e) => e.x + e.width));
        maxY = Math.max(...coreElements.map((e) => e.y + e.height));
    } else {
        // No core: frame the place where a single operator would stand.
        minX = coreLeftX;
        minY = startY;
        maxX = coreLeftX + PROCESS_W;
        maxY = startY + PROCESS_H;
    }

    // Horizontal room between the core and the states on the left and right edge.
    if (Object.values(boundaryLeft).some((v) => v.length > 0)) {
        minX -= STATE_MAX_W / 2 + config.hGap;
    }
    if (Object.values(boundaryRight).some((v) => v.length > 0)) {
        maxX += STATE_MAX_W / 2 + config.hGap;
    }

    // The x of a top or bottom boundary state is fixed by the operator it
    // belongs to, so the limit grows to whatever the packed row needed.
    for (const state of [...boundaryTop, ...boundaryBottom]) {
        const center = boundaryPlacement.x[state.id];
        if (center === undefined) {
            continue;
        }
        minX = Math.min(minX, center - STATE_MAX_W / 2);
        maxX = Math.max(maxX, center + STATE_MAX_W / 2);
    }

    // Vertical room between the core and the states on the top and bottom edge.
    if (boundaryTop.length > 0) {
        minY -= BOUNDARY_EXTRA_V;
    }
    if (boundaryBottom.length > 0) {
        maxY += BOUNDARY_EXTRA_V;
    }

    // A tall stack of side states can reach beyond the core.
    const sideStates = [
        ...Object.values(boundaryLeft).flat(),
        ...Object.values(boundaryRight).flat(),
    ];
    for (const state of sideStates) {
        const y = sideStateY[state.id];
        if (y === undefined) {
            continue;
        }
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y + STATE_H);
    }

    const slp = config.systemLimitPadding;
    return {
        x: minX - slp,
        y: minY - slp,
        width: maxX - minX + slp * 2,
        height: maxY - minY + slp * 2,
    };
}

/**
 * The boundary states, each centred on its edge of the system limit, as the
 * notation shows them crossing it. Where the labels of a cluster are wider than
 * its pitch, it is the labels that move into another lane (`labelRow`), not the
 * states.
 */
function createBoundaryElements(
    ctx: SystemContext,
    systemLimit: BoundsRect,
    sideStateY: Record<string, number>,
    boundaryPlacement: BoundaryPlacement,
): LayoutElement[] {
    const { classified, startY } = ctx;
    const left = systemLimit.x;
    const right = systemLimit.x + systemLimit.width;
    const top = systemLimit.y;
    const bottom = systemLimit.y + systemLimit.height;
    const centerX = left + systemLimit.width / 2;

    const onHorizontalEdge = (states: State[], edgeY: number): LayoutElement[] =>
        states.map((s) =>
            stateElement(
                s,
                (boundaryPlacement.x[s.id] ?? centerX) - STATE_MAX_W / 2,
                edgeY - STATE_H / 2,
                { labelRow: boundaryPlacement.row[s.id] ?? 0 },
            ),
        );
    const onVerticalEdge = (byPo: Record<string, State[]>, edgeX: number): LayoutElement[] =>
        Object.values(byPo)
            .flat()
            .map((s) => stateElement(s, edgeX - STATE_MAX_W / 2, sideStateY[s.id] ?? startY));

    return [
        ...onHorizontalEdge(classified.boundaryTop, top),
        ...onHorizontalEdge(classified.boundaryBottom, bottom),
        ...onVerticalEdge(classified.boundaryLeft, left),
        ...onVerticalEdge(classified.boundaryRight, right),
    ];
}

// ---------- Technical resources and disconnected elements ----------

/**
 * Technical resources, in a column right of the system limit. A resource
 * stands beside its operator. Where that place is taken (two resources of one
 * operator, operators in the same row), it moves one column further out.
 * A resource no operator uses takes its place by its position in the list.
 */
function placeTechnicalResources(
    ctx: SystemContext,
    technicalResources: TechnicalResource[],
    operators: PlacedOperators,
    systemLimit: BoundsRect | null,
    rows: RowPositions,
    coreLeftX: number,
): LayoutElement[] {
    const { config, graph, startY } = ctx;
    const firstColumnX = systemLimit
        ? systemLimit.x + systemLimit.width + config.resourceOffsetX
        : coreLeftX + PROCESS_W + config.resourceOffsetX * 2;

    const elements: LayoutElement[] = [];
    for (let i = 0; i < technicalResources.length; i++) {
        const tr = technicalResources[i];
        const connectedPoId = graph.trToPo[tr.id];
        const poEl = connectedPoId ? operators.byId[connectedPoId] : undefined;
        const y = poEl
            ? poEl.y + (poEl.height - RESOURCE_H) / 2
            : (rows.poRowY[0] ?? startY) + i * (RESOURCE_H + config.hGap);
        let x = firstColumnX;
        while (elements.some((p) => p.x === x && Math.abs(p.y - y) < RESOURCE_H)) {
            x += RESOURCE_W + config.hGap;
        }
        elements.push(resourceElement(tr, x, y));
    }
    return elements;
}

/**
 * States without a flow and operators without a flow or usage: one row below
 * everything placed so far, states first.
 */
function placeDisconnected(
    ctx: SystemContext,
    operators: ProcessOperator[],
    placedElements: LayoutElement[],
): LayoutElement[] {
    const { config, classified, startX, startY } = ctx;
    const lowest =
        placedElements.length > 0 ? Math.max(...placedElements.map((e) => e.y + e.height)) : startY;
    const y = lowest + config.vGap;

    const elements: LayoutElement[] = [];
    let x = startX;
    for (const s of classified.disconnectedStates) {
        elements.push(stateElement(s, x, y));
        x += STATE_MAX_W + config.hGap;
    }
    for (const p of operators) {
        elements.push(operatorElement(p, x, y));
        x += PROCESS_W + config.hGap;
    }
    return elements;
}

// ---------- Connections ----------

/** Which states decide the side a flow leaves or enters on. */
interface ConnectionHints {
    boundaryTopIds: Set<string>;
    boundaryBottomIds: Set<string>;
    backwardIds: Set<string>;
}

/**
 * One connection per flow and usage, with the sides the router should use
 * where the layout knows them: a state on the top edge is left downwards, one
 * on the bottom edge is entered from above, and a feedback state, which stands
 * left of the operators, is reached and left sideways.
 */
function createConnections(
    flows: Flow[],
    usages: Usage[],
    hints?: ConnectionHints,
): LayoutConnection[] {
    const connections: LayoutConnection[] = [];

    for (const flow of flows) {
        const conn: LayoutConnection = {
            id: flow.id,
            sourceId: flow.sourceRef,
            targetId: flow.targetRef,
            flowType: flow.flowType,
            isUsage: false,
            lineNumber: flow.lineNumber,
        };

        if (hints) {
            if (hints.boundaryTopIds.has(flow.sourceRef)) {
                conn.sourceSide = 'bottom';
            }
            if (hints.boundaryBottomIds.has(flow.targetRef)) {
                conn.targetSide = 'top';
            }

            if (hints.backwardIds.has(flow.targetRef)) {
                conn.sourceSide = 'left';
                conn.targetSide = 'bottom';
            } else if (hints.backwardIds.has(flow.sourceRef)) {
                conn.sourceSide = 'top';
                conn.targetSide = 'left';
            }
        }

        connections.push(conn);
    }

    for (const usage of usages) {
        connections.push({
            id: usage.id,
            sourceId: usage.processOperatorRef,
            targetId: usage.technicalResourceRef,
            isUsage: true,
            lineNumber: usage.lineNumber,
        });
    }

    return connections;
}

// ---------- Orchestration ----------

/**
 * A system that contains only technical resources (no states and no process
 * operators): the resources stacked vertically inside a system limit, so the
 * system still shows.
 */
function layoutResourcesOnly(input: SystemInput, config: LayoutConfig): SystemLayout {
    const { technicalResources, flows, usages } = input;
    if (technicalResources.length === 0) {
        return { elements: [], connections: [], bounds: null };
    }
    const startX = config.padding;
    const startY = config.padding;
    const slp = config.systemLimitPadding;

    const elements = technicalResources.map((tr, i) =>
        resourceElement(tr, startX + slp, startY + slp + i * (RESOURCE_H + config.hGap)),
    );
    const bounds: BoundsRect = {
        x: startX,
        y: startY,
        width: RESOURCE_W + 2 * slp,
        height: technicalResources.length * (RESOURCE_H + config.hGap) - config.hGap + 2 * slp,
    };
    return { elements, connections: createConnections(flows, usages), bounds };
}

/** Lay out one system. The phases run top to bottom; each takes what the earlier ones produced. */
export function layoutSystem(input: SystemInput, config: LayoutConfig): SystemLayout {
    const { states, processOperators, technicalResources, flows, usages } = input;
    if (states.length === 0 && processOperators.length === 0) {
        return layoutResourcesOnly(input, config);
    }

    // Ranking: which row each operator stands in, and where each state belongs.
    const graph = buildConnectivityGraph(states, processOperators, flows, usages);
    const { ranked, unranked } = partitionOperators(processOperators, graph);
    const ranking = rankOperators(ranked, states, graph);
    const classified = classifyStates(states, graph, ranking);
    const ctx: SystemContext = {
        config,
        graph,
        ranking,
        classified,
        startX: config.padding,
        startY: config.padding,
    };

    // Row and band positions (vertical).
    const rows = computeRowPositions(ctx);
    const sideStateY = stackSideStates(ctx, rows);

    // Operators (horizontal). The boundary clusters are sized first because an
    // operator reserves room for the cluster above or below it.
    const clusters = sizeBoundaryClusters(classified, graph, ranking.poRank, config);
    const columns = placeOperatorColumns(ctx, clusters);
    const operators = createOperatorElements(ctx, ranked, columns, rows);

    // Internal states.
    const coreElements = [
        ...operators.list,
        ...placeForwardInternals(ctx, rows, operators, columns.poCenterX),
        ...placeBackwardInternals(ctx, rows, columns.coreLeftX),
    ];

    // Boundary states: on the system limit, which frames the core.
    const centerOfPo = (poId: string): number | undefined => {
        const el = operators.byId[poId];
        return el ? centerXOf(el) : undefined;
    };
    const boundaryPlacement = placeBoundaryClusters(
        clusters,
        centerOfPo,
        columns.poCenterX,
        config,
    );
    const systemLimit = computeSystemLimit(
        ctx,
        coreElements,
        sideStateY,
        boundaryPlacement,
        columns.coreLeftX,
    );
    const boundaryElements = systemLimit
        ? createBoundaryElements(ctx, systemLimit, sideStateY, boundaryPlacement)
        : [];

    // Technical resources, then whatever is connected to nothing.
    const elements = [
        ...coreElements,
        ...boundaryElements,
        ...placeTechnicalResources(
            ctx,
            technicalResources,
            operators,
            systemLimit,
            rows,
            columns.coreLeftX,
        ),
    ];
    elements.push(...placeDisconnected(ctx, unranked, elements));

    // Connections.
    const connections = createConnections(flows, usages, {
        boundaryTopIds: new Set(classified.boundaryTop.map((s) => s.id)),
        boundaryBottomIds: new Set(classified.boundaryBottom.map((s) => s.id)),
        backwardIds: new Set(classified.backwardInternals.map((s) => s.id)),
    });

    return { elements, connections, bounds: systemLimit };
}
