/**
 * The layout of an imported AutomationML document.
 *
 * Geometry is taken over only when the document places everything. The
 * processes that share the top level are placed together or not at all; the
 * block of an operator is a drawing of its own and is kept when it is complete.
 */

import type { Bounds, Flow, LayoutPoint, ModelLayout } from '../models/fpdModel';
import { createModelLayout } from '../models/fpdModel';
import { dict } from '../utils';
import type { CrossPath, ImportedElement, ImportedProcess } from './amlImportTypes';

/** Horizontal gap between two imported processes on the shared drawing surface. */
const PROCESS_GAP = 120;

interface Extent {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
}

/** Which elements of a process are drawn, and whether the process is placed completely. */
class Drawn {
    /** `<system id>\n<element id>` of every end of a flow. */
    private readonly connected = new Set<string>();

    constructor(flows: readonly Flow[]) {
        for (const flow of flows) {
            this.connected.add(`${flow.systemId ?? ''}\n${flow.sourceRef}`);
            this.connected.add(`${flow.systemId ?? ''}\n${flow.targetRef}`);
        }
    }

    /** A copy that no flow of its sub-process uses is not drawn there. */
    has(process: ImportedProcess, el: ImportedElement): boolean {
        return !el.isCopy || this.connected.has(`${process.systemId ?? ''}\n${el.id}`);
    }

    /** Whether every drawn element has bounds and every connection a path. */
    isComplete(process: ImportedProcess): boolean {
        return (
            process.elements.every((el) => !this.has(process, el) || el.bounds !== undefined) &&
            !process.pathMissing
        );
    }
}

/** Whether a process is the block of an operator: a drawing of its own. */
function isBlock(process: ImportedProcess): process is ImportedProcess & { systemId: string } {
    return process.outer !== undefined && process.systemId !== undefined;
}

/** Extent of a completely placed process in its own coordinates; undefined when it is empty. */
function extentOf(process: ImportedProcess, drawn: Drawn): Extent | undefined {
    const xs: number[] = [];
    const ys: number[] = [];
    const extend = (b: Bounds): void => {
        xs.push(b.x, b.x + b.width);
        ys.push(b.y, b.y + b.height);
    };
    if (process.limitBounds) extend(process.limitBounds);
    for (const el of process.elements) {
        if (drawn.has(process, el)) extend(el.bounds!);
    }
    for (const path of process.paths.values()) {
        for (const [x, y] of path) {
            xs.push(x);
            ys.push(y);
        }
    }
    return xs.length === 0
        ? undefined
        : {
              minX: Math.min(...xs),
              maxX: Math.max(...xs),
              minY: Math.min(...ys),
              maxY: Math.max(...ys),
          };
}

/** The block of an operator, kept as it is drawn. */
function levelLayout(process: ImportedProcess & { systemId: string }, drawn: Drawn): ModelLayout {
    const level = createModelLayout();
    if (process.limitBounds) {
        level.systems[process.systemId] = process.limitBounds;
    }
    for (const el of process.elements) {
        if (drawn.has(process, el)) level.elements[el.id] = el.bounds!;
    }
    for (const [id, path] of process.paths) {
        level.connections[id] = path;
    }
    return level;
}

/** Add a top-level process to the layout, moved by `dx`, `dy`. */
function placeProcess(layout: ModelLayout, process: ImportedProcess, dx: number, dy: number): void {
    const move = (b: Bounds): Bounds => ({ ...b, x: b.x + dx, y: b.y + dy });
    if (process.limitBounds && process.systemId !== undefined) {
        layout.systems[process.systemId] = move(process.limitBounds);
    }
    for (const el of process.elements) {
        layout.elements[el.id] = move(el.bounds!);
    }
    for (const [id, path] of process.paths) {
        layout.connections[id] = path.map(([x, y]) => [x + dx, y + dy] as LayoutPoint);
    }
}

/**
 * Build the layout of the model from the geometry of the processes.
 *
 * @param flows - The flows of the model, which say where a copy is in use.
 * @param crossPaths - Flow id -> drawn line of a flow between two processes.
 * @param sharedSurface - Whether the document draws all processes on one
 *   surface, as our own exports do. They stay where they are then. Elsewhere
 *   each process is a diagram with a coordinate space of its own, and they are
 *   put side by side.
 * @returns undefined when the document does not place everything.
 */
export function buildLayout(
    processes: readonly ImportedProcess[],
    flows: readonly Flow[],
    crossPaths: ReadonlyMap<string, CrossPath>,
    sharedSurface: boolean,
): ModelLayout | undefined {
    const drawn = new Drawn(flows);
    const placed = processes.every((p) => p.outer !== undefined || drawn.isComplete(p));
    const hasGeometry = processes.some((p) => p.elements.length > 0);
    if (!placed || !hasGeometry) {
        return undefined;
    }

    const layout = createModelLayout();
    const extents = processes.map((process) =>
        process.outer && !drawn.isComplete(process) ? undefined : extentOf(process, drawn),
    );
    // A sub-process is always a diagram of its own, wherever the file is from.
    const stays = (process: ImportedProcess): boolean => sharedSurface && !process.isSubProcess;

    // The processes that are moved go to the right of those that stay, aligned
    // with their top.
    let nextX: number | undefined;
    let top: number | undefined;
    processes.forEach((process, index) => {
        const extent = extents[index];
        if (!extent || !stays(process) || process.outer) return;
        nextX = Math.max(nextX ?? -Infinity, extent.maxX + PROCESS_GAP);
        top = Math.min(top ?? Infinity, extent.minY);
    });
    processes.forEach((process, index) => {
        const extent = extents[index];
        if (!extent) return;
        if (isBlock(process)) {
            (layout.levels ??= dict())[process.systemId] = levelLayout(process, drawn);
            return;
        }
        let dx = 0;
        let dy = 0;
        if (!stays(process)) {
            dx = nextX === undefined ? 0 : nextX - extent.minX;
            dy = top === undefined ? 0 : top - extent.minY;
            top ??= extent.minY;
            nextX = extent.maxX + dx + PROCESS_GAP;
        }
        placeProcess(layout, process, dx, dy);
    });
    // A line between two processes only makes sense where neither was moved;
    // otherwise it is routed anew.
    for (const [id, { path, ends }] of crossPaths) {
        if (ends.every(stays)) layout.connections[id] = path;
    }
    return layout;
}
