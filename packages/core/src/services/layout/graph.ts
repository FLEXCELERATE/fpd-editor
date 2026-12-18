/**
 * The connectivity of one system and the ranking of its process operators:
 * which rank (row) an operator stands in, and in which order within the rank.
 */

import { dict } from '../../utils';
import { State, ProcessOperator, Flow, Usage } from '../../models/fpdModel';

export interface ConnectivityGraph {
    /** State id -> the operators it flows into. */
    stateToTargetPos: Record<string, string[]>;
    /** State id -> the operators that flow into it. */
    stateToSourcePos: Record<string, string[]>;
    /** Technical resource id -> the operator that uses it (the last usage wins). */
    trToPo: Record<string, string>;
    /** Every id that is the source or the target of a flow. */
    allFlowRefs: Set<string>;
}

export function buildConnectivityGraph(
    states: State[],
    processOperators: ProcessOperator[],
    flows: Flow[],
    usages: Usage[],
): ConnectivityGraph {
    const poIds = new Set(processOperators.map((p) => p.id));
    const stateIds = new Set(states.map((s) => s.id));
    const allFlowRefs = new Set<string>();

    const stateToTargetPos: Record<string, string[]> = dict();
    const stateToSourcePos: Record<string, string[]> = dict();
    for (const s of states) {
        stateToTargetPos[s.id] = [];
        stateToSourcePos[s.id] = [];
    }

    for (const flow of flows) {
        allFlowRefs.add(flow.sourceRef);
        allFlowRefs.add(flow.targetRef);

        if (stateIds.has(flow.sourceRef) && poIds.has(flow.targetRef)) {
            stateToTargetPos[flow.sourceRef].push(flow.targetRef);
        } else if (poIds.has(flow.sourceRef) && stateIds.has(flow.targetRef)) {
            stateToSourcePos[flow.targetRef].push(flow.sourceRef);
        }
    }

    const trToPo: Record<string, string> = dict();
    for (const usage of usages) {
        trToPo[usage.technicalResourceRef] = usage.processOperatorRef;
    }

    return { stateToTargetPos, stateToSourcePos, trToPo, allFlowRefs };
}

/**
 * Split the operators into those that take part in the ranking (they have a
 * flow or a usage) and the rest. An operator with neither has no predecessor,
 * so ranking it would put it in rank 0 among connected operators it has nothing
 * to do with; it is drawn in a row of its own below the graph instead.
 */
export function partitionOperators(
    processOperators: ProcessOperator[],
    graph: ConnectivityGraph,
): { ranked: ProcessOperator[]; unranked: ProcessOperator[] } {
    const usagePoIds = new Set(Object.values(graph.trToPo));
    const ranked: ProcessOperator[] = [];
    const unranked: ProcessOperator[] = [];
    for (const p of processOperators) {
        const connected = graph.allFlowRefs.has(p.id) || usagePoIds.has(p.id);
        (connected ? ranked : unranked).push(p);
    }
    return { ranked, unranked };
}

interface PoPrecedence {
    poSuccessors: Record<string, Set<string>>;
    poPredecessors: Record<string, Set<string>>;
}

export interface OperatorRanking {
    /** Operator id -> rank. Rank 0 is the top row. */
    poRank: Record<string, number>;
    /** Operator ids per rank, in the order they stand from left to right. */
    ranks: string[][];
    /** The highest rank; -1 when no operator is ranked. */
    maxRank: number;
    precedence: PoPrecedence;
}

/** How many times the ordering sweeps over the ranks, alternating direction. */
const ORDERING_SWEEPS = 4;

/**
 * Precedence between process operators: A precedes B when a state carries a
 * flow out of A and into B.
 */
function buildPoPrecedence(
    processOperators: ProcessOperator[],
    states: State[],
    graph: ConnectivityGraph,
): PoPrecedence {
    const poIds = new Set(processOperators.map((p) => p.id));
    const poSuccessors: Record<string, Set<string>> = dict();
    const poPredecessors: Record<string, Set<string>> = dict();
    for (const p of processOperators) {
        poSuccessors[p.id] = new Set();
        poPredecessors[p.id] = new Set();
    }

    for (const state of states) {
        const sourcePos = graph.stateToSourcePos[state.id] || [];
        const targetPos = graph.stateToTargetPos[state.id] || [];
        for (const srcPo of sourcePos) {
            for (const tgtPo of targetPos) {
                if (srcPo !== tgtPo && poIds.has(srcPo) && poIds.has(tgtPo)) {
                    poSuccessors[srcPo].add(tgtPo);
                    poPredecessors[tgtPo].add(srcPo);
                }
            }
        }
    }

    return { poSuccessors, poPredecessors };
}

/**
 * Rank per operator by Kahn's algorithm. All operators that become ready in
 * the same wave share a rank, so parallel branches can stand side by side.
 * A cycle is broken at the operator with the fewest unplaced predecessors.
 * Returns the operators in the order they were ranked, and the rank of each.
 */
function topologicalRanks(
    processOperators: ProcessOperator[],
    precedence: PoPrecedence,
): { poOrder: string[]; poRank: Record<string, number> } {
    const inDegree: Record<string, number> = dict();
    for (const p of processOperators) {
        inDegree[p.id] = precedence.poPredecessors[p.id].size;
    }

    const poOrder: string[] = [];
    const poRank: Record<string, number> = dict();
    const remaining = new Set(processOperators.map((p) => p.id));
    let currentRank = 0;

    while (remaining.size > 0) {
        let ready = Array.from(remaining)
            .filter((pid) => (inDegree[pid] ?? 0) === 0)
            .sort();

        if (ready.length === 0) {
            const byDegree = Array.from(remaining).sort(
                (a, b) => (inDegree[a] ?? 0) - (inDegree[b] ?? 0) || a.localeCompare(b),
            );
            ready = [byDegree[0]];
        }

        for (const poId of ready) {
            poOrder.push(poId);
            poRank[poId] = currentRank;
            remaining.delete(poId);
            for (const succ of precedence.poSuccessors[poId] ?? []) {
                if (remaining.has(succ)) {
                    inDegree[succ] = (inDegree[succ] ?? 1) - 1;
                }
            }
        }

        currentRank += 1;
    }

    return { poOrder, poRank };
}

/**
 * Order the operators inside each rank so that connected operators end up near
 * each other: the ordering phase of a layered layout.
 *
 * The topological sort leaves a rank in alphabetical order, which has nothing
 * to do with what an operator is connected to. Repeated barycentre sweeps,
 * alternating downwards and upwards, move each operator to the average position
 * of its neighbours in the adjacent rank, so an input state ends up above its
 * own consumer.
 */
function orderRanksByBarycenter(ranks: string[][], precedence: PoPrecedence): void {
    const indexOf: Record<string, number> = dict();
    const reindex = () => {
        for (const group of ranks) {
            for (let i = 0; i < group.length; i++) {
                indexOf[group[i]] = i;
            }
        }
    };
    reindex();

    const sortRank = (group: string[], neighbours: Record<string, Set<string>>) => {
        if (group.length < 2) {
            return;
        }
        const barycenter: Record<string, number> = dict();
        for (const poId of group) {
            const ns = Array.from(neighbours[poId] ?? []).filter((n) => indexOf[n] !== undefined);
            // An operator with no neighbour in that direction keeps its place.
            barycenter[poId] =
                ns.length > 0
                    ? ns.reduce((sum, n) => sum + indexOf[n], 0) / ns.length
                    : indexOf[poId];
        }
        const previous = new Map(group.map((id, i) => [id, i]));
        group.sort(
            (a, b) =>
                barycenter[a] - barycenter[b] || (previous.get(a) ?? 0) - (previous.get(b) ?? 0),
        );
        reindex();
    };

    for (let sweep = 0; sweep < ORDERING_SWEEPS; sweep++) {
        if (sweep % 2 === 0) {
            for (let rank = 1; rank < ranks.length; rank++) {
                sortRank(ranks[rank], precedence.poPredecessors);
            }
        } else {
            for (let rank = ranks.length - 2; rank >= 0; rank--) {
                sortRank(ranks[rank], precedence.poSuccessors);
            }
        }
    }
}

/**
 * Rank the given operators and order each rank. A rank holds every operator of
 * one topological wave; they stand side by side in one row.
 */
export function rankOperators(
    processOperators: ProcessOperator[],
    states: State[],
    graph: ConnectivityGraph,
): OperatorRanking {
    const precedence = buildPoPrecedence(processOperators, states, graph);
    const { poOrder, poRank } = topologicalRanks(processOperators, precedence);

    const ranks: string[][] = [];
    for (const poId of poOrder) {
        const rank = poRank[poId];
        if (!ranks[rank]) {
            ranks[rank] = [];
        }
        ranks[rank].push(poId);
    }
    orderRanksByBarycenter(ranks, precedence);

    return { poRank, ranks, maxRank: ranks.length - 1, precedence };
}
