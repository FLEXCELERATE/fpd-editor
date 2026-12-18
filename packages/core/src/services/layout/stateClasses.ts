/**
 * Where each state of a system goes: on one of the four edges of the system
 * limit, between two rows of operators, in the feedback column, or among the
 * disconnected elements.
 */

import { dict } from '../../utils';
import { State } from '../../models/fpdModel';
import { ConnectivityGraph, OperatorRanking } from './graph';
import { maxBy, minBy } from './geometry';

type StateCategory =
    | 'boundary-top'
    | 'boundary-bottom'
    | 'boundary-left'
    | 'boundary-right'
    | 'internal'
    | 'disconnected';

export interface StateAffinity {
    category: StateCategory;
    /** Operator a boundary-left/right state hangs off; undefined for other categories. */
    affiliatedPoId: string | undefined;
    /** Internal states: the highest rank among the operators that produce the state. */
    sourceRank: number | undefined;
    /** Internal states: the lowest rank among the operators that consume the state. */
    targetRank: number | undefined;
}

export interface ClassifiedStates {
    affinities: Record<string, StateAffinity>;
    boundaryTop: State[];
    boundaryBottom: State[];
    /** boundary-left states keyed by the operator they hang off. */
    boundaryLeft: Record<string, State[]>;
    /** boundary-right states keyed by the operator they hang off. */
    boundaryRight: Record<string, State[]>;
    /**
     * Forward-edge internal states keyed by the rank of their source operator:
     * every such state is drawn in the single intermediate band below that rank,
     * so the band — not the source/target rank pair — is what decides placement.
     */
    internalsByBand: Record<number, State[]>;
    /** Internal states that lead back up (feedback); drawn in a column left of the operators. */
    backwardInternals: State[];
    disconnectedStates: State[];
}

/**
 * The edge a product goes to. An input enters at the top, unless its first
 * consumer is below the top row: then it enters from the left. An output
 * leaves at the bottom, unless its last producer is above the bottom row: then
 * it leaves to the right.
 */
function productBoundarySide(
    isInput: boolean,
    connectedPos: string[],
    ranking: OperatorRanking,
): StateCategory {
    const { poRank, maxRank } = ranking;
    if (isInput) {
        if (maxRank > 0 && Math.min(...connectedPos.map((pid) => poRank[pid] ?? 0)) > 0) {
            return 'boundary-left';
        }
        return 'boundary-top';
    }
    if (maxRank > 0 && Math.max(...connectedPos.map((pid) => poRank[pid] ?? 0)) < maxRank) {
        return 'boundary-right';
    }
    return 'boundary-bottom';
}

function classifyState(
    state: State,
    graph: ConnectivityGraph,
    ranking: OperatorRanking,
): StateCategory {
    if (!graph.allFlowRefs.has(state.id)) {
        return 'disconnected';
    }

    // A side named in the document wins.
    switch (state.placement) {
        case 'boundary-top':
        case 'boundary-bottom':
        case 'boundary-left':
        case 'boundary-right':
        case 'internal':
            return state.placement;
    }

    const sourcePos = graph.stateToSourcePos[state.id] || [];
    const targetPos = graph.stateToTargetPos[state.id] || [];
    const isProduct = state.stateType === 'product';

    // Only consumed: an input. Energy and information enter from the left.
    if (targetPos.length > 0 && sourcePos.length === 0) {
        return isProduct ? productBoundarySide(true, targetPos, ranking) : 'boundary-left';
    }
    // Only produced: an output. Energy and information leave to the right.
    if (sourcePos.length > 0 && targetPos.length === 0) {
        return isProduct ? productBoundarySide(false, sourcePos, ranking) : 'boundary-right';
    }

    // `@boundary` keeps a state on the limit that would otherwise go inside.
    if (state.placement === 'boundary') {
        return isProduct ? 'boundary-top' : 'boundary-left';
    }
    const isIntermediate = sourcePos.length > 0 && targetPos.length > 0;
    return isIntermediate ? 'internal' : 'boundary-top';
}

function assignStateAffinities(
    states: State[],
    graph: ConnectivityGraph,
    ranking: OperatorRanking,
): Record<string, StateAffinity> {
    const { poRank } = ranking;
    const rankOf = (pid: string) => poRank[pid] ?? 0;
    const affinities: Record<string, StateAffinity> = dict();

    for (const state of states) {
        const category = classifyState(state, graph, ranking);
        const sourcePos = graph.stateToSourcePos[state.id] || [];
        const targetPos = graph.stateToTargetPos[state.id] || [];

        let affiliatedPoId: string | undefined = undefined;
        let sourceRank: number | undefined = undefined;
        let targetRank: number | undefined = undefined;

        // A side state hangs off one operator, not off a rank: a rank can hold
        // several operators. An input goes to its earliest consumer, an output
        // to its latest producer.
        if (category === 'boundary-left') {
            if (targetPos.length > 0) {
                affiliatedPoId = minBy(targetPos, rankOf);
            }
        } else if (category === 'boundary-right') {
            if (sourcePos.length > 0) {
                affiliatedPoId = maxBy(sourcePos, rankOf);
            }
        } else if (category === 'internal') {
            if (sourcePos.length > 0) {
                sourceRank = Math.max(...sourcePos.map(rankOf));
            }
            if (targetPos.length > 0) {
                targetRank = Math.min(...targetPos.map(rankOf));
            }
        }

        affinities[state.id] = { category, affiliatedPoId, sourceRank, targetRank };
    }

    return affinities;
}

function pushTo<K extends string | number>(table: Record<K, State[]>, key: K, state: State): void {
    if (!table[key]) {
        table[key] = [];
    }
    table[key].push(state);
}

/** Classify every state and sort the states into the groups the layout places together. */
export function classifyStates(
    states: State[],
    graph: ConnectivityGraph,
    ranking: OperatorRanking,
): ClassifiedStates {
    const affinities = assignStateAffinities(states, graph, ranking);
    const classified: ClassifiedStates = {
        affinities,
        boundaryTop: [],
        boundaryBottom: [],
        boundaryLeft: dict(),
        boundaryRight: dict(),
        // Keyed by rank, not by an id from the document.
        internalsByBand: {},
        backwardInternals: [],
        disconnectedStates: [],
    };
    const internalStates: State[] = [];

    for (const state of states) {
        const aff = affinities[state.id];
        if (aff.category === 'boundary-top') {
            classified.boundaryTop.push(state);
        } else if (aff.category === 'boundary-bottom') {
            classified.boundaryBottom.push(state);
        } else if (aff.category === 'boundary-left' && aff.affiliatedPoId !== undefined) {
            pushTo(classified.boundaryLeft, aff.affiliatedPoId, state);
        } else if (aff.category === 'boundary-right' && aff.affiliatedPoId !== undefined) {
            pushTo(classified.boundaryRight, aff.affiliatedPoId, state);
        } else if (aff.category === 'internal') {
            internalStates.push(state);
        } else {
            // Not part of any flow, or a side state with no operator to hang off.
            classified.disconnectedStates.push(state);
        }
    }

    for (const state of internalStates) {
        const aff = affinities[state.id];
        const sRank = aff.sourceRank ?? aff.targetRank ?? 0;
        const tRank = aff.targetRank ?? sRank + 1;
        if (sRank < tRank) {
            pushTo(classified.internalsByBand, sRank, state);
        } else {
            classified.backwardInternals.push(state);
        }
    }

    return classified;
}
