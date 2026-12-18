/**
 * The FPD processes of an AutomationML document and how they hang together.
 *
 * A process whose `refObj` names a process operator of another process is the
 * sub-process of that operator. This is worked out on the XML before anything
 * is read, because the order of reading follows from it: a process is read
 * after the process around it.
 */

import { XmlElement, findChildren } from '../xml/miniXml';
import { normalizeAmlId } from './amlIds';
import { PROCESS_CLASS, PROCESS_OPERATOR_CLASS, STATE_TYPES } from './amlVocabulary';
import { fpdClass, hasRefObj, refObjOf } from './caexReader';

export interface FoundProcesses {
    /** The FPD_Process elements, in document order. */
    processNodes: XmlElement[];
    /** Name of the InstanceHierarchy that holds the first of them. */
    hierarchyName: string | undefined;
}

/** Collect the processes, wherever they sit in the hierarchies. */
export function findProcesses(root: XmlElement): FoundProcesses {
    const processNodes: XmlElement[] = [];
    let hierarchyName: string | undefined;
    const collect = (parent: XmlElement, name: string): void => {
        for (const ie of findChildren(parent, 'InternalElement')) {
            if (fpdClass(ie) === PROCESS_CLASS) {
                processNodes.push(ie);
                hierarchyName ??= name;
            }
            collect(ie, name);
        }
    };
    for (const hierarchy of findChildren(root, 'InstanceHierarchy')) {
        collect(hierarchy, hierarchy.attrs['Name'] ?? '');
    }
    return { processNodes, hierarchyName };
}

export class ProcessTree {
    /**
     * The processes in the order they are read. Processes that stand for
     * themselves come first, the sub-processes that detail one of their
     * operators after them, outer before inner. Sub-processes without a known
     * operator come last.
     */
    readonly processNodes: XmlElement[];
    /** AML id of an element -> the process it stands in, and its class. */
    private readonly homeOf = new Map<string, { processNode: XmlElement; cls: string }>();
    /** AML id of an operator -> its sub-process: the first process that names it. */
    private readonly firstFor = new Map<string, XmlElement>();

    constructor(processNodes: XmlElement[]) {
        for (const processNode of processNodes) {
            for (const ie of findChildren(processNode, 'InternalElement')) {
                const cls = fpdClass(ie);
                const amlId = normalizeAmlId(ie.attrs['ID']);
                if (cls !== undefined && amlId && !this.homeOf.has(amlId)) {
                    this.homeOf.set(amlId, { processNode, cls });
                }
            }
        }
        for (const processNode of processNodes) {
            const details = refObjOf(processNode);
            if (details && !this.firstFor.has(details)) this.firstFor.set(details, processNode);
        }
        // The sort is stable: processes of the same rank keep their document order.
        this.processNodes = [...processNodes].sort((a, b) => {
            const [ra, rb] = [this.rank(a), this.rank(b)];
            return ra === rb ? 0 : ra - rb;
        });
    }

    /** The process around a sub-process, when the operator it details is known. */
    private outerOf(processNode: XmlElement): XmlElement | undefined {
        const home = this.homeOf.get(refObjOf(processNode));
        return home?.cls === PROCESS_OPERATOR_CLASS && home.processNode !== processNode
            ? home.processNode
            : undefined;
    }

    /** How many processes stand around one; undefined where they form a ring. */
    private depthOf(processNode: XmlElement): number | undefined {
        const seen = new Set<XmlElement>([processNode]);
        let depth = 0;
        for (let outer = this.outerOf(processNode); outer; outer = this.outerOf(outer)) {
            if (seen.has(outer)) return undefined;
            seen.add(outer);
            depth++;
        }
        return depth;
    }

    /** Whether `outer` stands around `processNode`, however far out. */
    private isAround(outer: XmlElement, processNode: XmlElement): boolean {
        if (this.depthOf(processNode) === undefined) return false;
        for (let node = this.outerOf(processNode); node; node = this.outerOf(node)) {
            if (node === outer) return true;
        }
        return false;
    }

    /**
     * Place of a process in the order of reading: 0 for a process that stands
     * for itself, its depth for the sub-process of a known operator, and
     * Infinity for a sub-process that cannot become the block of an operator.
     */
    private rank(processNode: XmlElement): number {
        const details = refObjOf(processNode);
        if (details === '') return 0;
        const depth = this.depthOf(processNode);
        return depth === undefined || depth === 0 || this.firstFor.get(details) !== processNode
            ? Infinity
            : depth;
    }

    /** Whether the process is the sub-process of an operator of a process around it. */
    detailsKnownOperator(processNode: XmlElement): boolean {
        return Number.isFinite(this.rank(processNode));
    }

    /**
     * Whether a state of a sub-process refers to another object. Such a state
     * is a copy of a state of the parent and carries that state's short name.
     */
    isBoundaryCopy(processNode: XmlElement, ie: XmlElement): boolean {
        return hasRefObj(processNode) && hasRefObj(ie);
    }

    /**
     * A state of a sub-process that is a view of a state of a process around it:
     * the AML id of that state. Such a copy is no element of its own.
     */
    viewOf(processNode: XmlElement, ie: XmlElement): string | undefined {
        const cls = fpdClass(ie);
        if (cls === undefined || !STATE_TYPES.has(cls) || this.rank(processNode) === Infinity) {
            return undefined;
        }
        const target = refObjOf(ie);
        const home = this.homeOf.get(target);
        return home && STATE_TYPES.has(home.cls) && this.isAround(home.processNode, processNode)
            ? target
            : undefined;
    }
}
