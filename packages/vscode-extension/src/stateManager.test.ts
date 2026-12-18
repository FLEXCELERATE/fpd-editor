import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The state manager uses `vscode` for types only.
vi.mock('vscode', () => ({}));

import { FpdService } from '@fpd-editor/core';
import { StateManager } from './stateManager';

/**
 * The state manager is tested with the real core: what it shows is what core
 * makes of a text. Core is replaced only where it has to fail.
 */

const VALID = [
    '@startfpd',
    'title "Dosing"',
    'product P1 "Medium"',
    'product P2 "Dosed medium"',
    'process_operator O1 "Dosing"',
    'P1 --> O1',
    'O1 --> P2',
    '@endfpd',
].join('\n');

/** Line 4 uses an element that is not defined; P1 and O1 stay unconnected. */
const WITH_ERROR = [
    '@startfpd',
    'product P1 "Medium"',
    'process_operator O1 "Dosing"',
    'P1 --> O9',
    '@endfpd',
].join('\n');

/** O1 has a sub-process, O2 has none. */
const DECOMPOSED = [
    '@startfpd',
    'title "Tank Farm"',
    'product P1 "Raw material"',
    'product P2 "Stored material"',
    'product P3 "Shipped material"',
    'process_operator O1 "Storing" {',
    '  product Z1 "Filled tank"',
    '  process_operator O1a "Filling"',
    '  process_operator O1b "Blanketing"',
    '  P1 --> O1a',
    '  O1a --> Z1',
    '  Z1 --> O1b',
    '  O1b --> P2',
    '}',
    'process_operator O2 "Shipping"',
    'P1 --> O1',
    'O1 --> P2',
    'P2 --> O2',
    'O2 --> P3',
    '@endfpd',
].join('\n');

/** The same process once the sub-process of O1 is deleted from the text. */
const FLATTENED = DECOMPOSED.split('\n')
    .filter((line) => !line.startsWith('  ') && line !== '}')
    .join('\n')
    .replace('"Storing" {', '"Storing"');

function elementIds(svg: string): string[] {
    return [...svg.matchAll(/data-element-id="([^"]+)"/g)].map((m) => m[1]);
}

describe('StateManager', () => {
    let manager: StateManager;
    let appendLine: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        appendLine = vi.fn();
        manager = new StateManager({ appendLine } as never);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('loadFromText', () => {
        it('draws a valid text and has nothing to report', async () => {
            await manager.loadFromText(VALID);

            const snapshot = manager.getSnapshot();
            expect(snapshot.svg).toMatch(/^<svg/);
            expect(elementIds(snapshot.svg)).toEqual(expect.arrayContaining(['P1', 'P2', 'O1']));
            expect(snapshot.errors).toEqual([]);
            expect(snapshot.warnings).toEqual([]);
            expect(snapshot.title).toBe('Dosing');
            expect(snapshot.levelPath).toEqual([]);
            expect(appendLine).not.toHaveBeenCalled();
        });

        it.each(['', '   \n  \t  '])('shows nothing for the empty text %j', async (text) => {
            await manager.loadFromText(VALID);
            await manager.loadFromText(text);

            const snapshot = manager.getSnapshot();
            expect(snapshot.svg).toBe('');
            expect(snapshot.errors).toEqual([]);
            expect(snapshot.warnings).toEqual([]);
            expect(snapshot.title).toBe('');
        });

        it('reports the errors of a text with their lines and still draws what it could read', async () => {
            await manager.loadFromText(WITH_ERROR);

            const snapshot = manager.getSnapshot();
            expect(snapshot.errors).toEqual(["Line 4: Element 'O9' is not defined"]);
            expect(elementIds(snapshot.svg)).toEqual(expect.arrayContaining(['P1', 'O1']));
        });

        it('keeps errors and warnings apart', async () => {
            await manager.loadFromText(WITH_ERROR);

            const { errors, warnings } = manager.getSnapshot();
            expect(warnings).toHaveLength(2);
            expect(warnings[0]).toMatch(/^Line 2: .*'P1' is not connected/);
            expect(warnings[1]).toMatch(/^Line 3: .*'O1' is not connected/);
            expect(errors.some((e) => e.includes('not connected'))).toBe(false);
        });

        it('logs the errors, not the warnings', async () => {
            await manager.loadFromText(WITH_ERROR);

            expect(appendLine).toHaveBeenCalledTimes(1);
            expect(appendLine).toHaveBeenCalledWith(
                "Parse errors:\n  Line 4: Element 'O9' is not defined",
            );
        });

        it('forgets the findings of the text before', async () => {
            await manager.loadFromText(WITH_ERROR);
            await manager.loadFromText(VALID);

            expect(manager.getSnapshot().errors).toEqual([]);
            expect(manager.getSnapshot().warnings).toEqual([]);
        });

        it('shows the message instead of a drawing when core throws', async () => {
            await manager.loadFromText(VALID);
            vi.spyOn(FpdService.prototype, 'parse').mockImplementation(() => {
                throw new Error('Render failed');
            });

            await manager.loadFromText(VALID);

            const snapshot = manager.getSnapshot();
            expect(snapshot.errors).toEqual(['Render failed']);
            expect(snapshot.warnings).toEqual([]);
            expect(snapshot.svg).toBe('');
            expect(appendLine).toHaveBeenCalledWith('Render error: Render failed');
        });

        it('copes with something thrown that is not an Error', async () => {
            vi.spyOn(FpdService.prototype, 'parse').mockImplementation(() => {
                throw 'string error';
            });

            await manager.loadFromText(VALID);

            expect(manager.getSnapshot().errors).toEqual(['string error']);
        });
    });

    describe('version', () => {
        it('starts at 0 and counts every load: valid, empty, with errors, failed', async () => {
            expect(manager.getSnapshot().version).toBe(0);

            await manager.loadFromText(VALID);
            expect(manager.getSnapshot().version).toBe(1);
            await manager.loadFromText('');
            expect(manager.getSnapshot().version).toBe(2);
            await manager.loadFromText(WITH_ERROR);
            expect(manager.getSnapshot().version).toBe(3);

            vi.spyOn(FpdService.prototype, 'parse').mockImplementation(() => {
                throw new Error('fail');
            });
            await manager.loadFromText(VALID);
            expect(manager.getSnapshot().version).toBe(4);
        });

        it('counts loads that were started together', async () => {
            await Promise.all([
                manager.loadFromText(VALID),
                manager.loadFromText(WITH_ERROR),
                manager.loadFromText(VALID),
            ]);

            expect(manager.getSnapshot().version).toBe(3);
            expect(manager.getSnapshot().errors).toEqual([]);
        });
    });

    describe('onStateChanged', () => {
        it('hands every listener the snapshot after a load', async () => {
            const first = vi.fn();
            const second = vi.fn();
            manager.onStateChanged(first);
            manager.onStateChanged(second);

            await manager.loadFromText(WITH_ERROR);

            expect(first).toHaveBeenCalledTimes(1);
            expect(first).toHaveBeenCalledWith(manager.getSnapshot());
            expect(second).toHaveBeenCalledTimes(1);
        });

        it('tells of an empty text and of a failure as well', async () => {
            const listener = vi.fn();
            manager.onStateChanged(listener);

            await manager.loadFromText('');
            expect(listener).toHaveBeenLastCalledWith(
                expect.objectContaining({ svg: '', errors: [], version: 1 }),
            );

            vi.spyOn(FpdService.prototype, 'parse').mockImplementation(() => {
                throw new Error('fail');
            });
            await manager.loadFromText(VALID);
            expect(listener).toHaveBeenLastCalledWith(
                expect.objectContaining({ svg: '', errors: ['fail'], version: 2 }),
            );
        });

        it('stops telling a listener that unsubscribed, and only that one', async () => {
            const gone = vi.fn();
            const stays = vi.fn();
            const unsubscribe = manager.onStateChanged(gone);
            manager.onStateChanged(stays);

            await manager.loadFromText(VALID);
            unsubscribe();
            expect(() => unsubscribe()).not.toThrow();
            await manager.loadFromText(VALID);

            expect(gone).toHaveBeenCalledTimes(1);
            expect(stays).toHaveBeenCalledTimes(2);
        });
    });

    describe('getSnapshot', () => {
        it('hands out copies: changing one does not change the state', async () => {
            await manager.loadFromText(WITH_ERROR);

            const snapshot = manager.getSnapshot();
            snapshot.errors.push('added by the caller');
            snapshot.warnings.length = 0;

            expect(manager.getSnapshot().errors).toHaveLength(1);
            expect(manager.getSnapshot().warnings).toHaveLength(2);
        });
    });

    describe('setLevel', () => {
        beforeEach(async () => {
            await manager.loadFromText(DECOMPOSED);
        });

        it('starts on the top level', () => {
            const snapshot = manager.getSnapshot();
            expect(snapshot.errors).toEqual([]);
            expect(snapshot.levelPath).toEqual([]);
            expect(elementIds(snapshot.svg)).toContain('O2');
            expect(elementIds(snapshot.svg)).not.toContain('O1a');
        });

        it('shows the sub-process of an operator and the way to it, and leads back', () => {
            const listener = vi.fn();
            manager.onStateChanged(listener);

            manager.setLevel('O1');

            let snapshot = manager.getSnapshot();
            expect(snapshot.levelPath).toMatchObject([{ operatorId: 'O1', label: 'Storing' }]);
            expect(elementIds(snapshot.svg)).toEqual(expect.arrayContaining(['O1a', 'O1b', 'Z1']));
            expect(elementIds(snapshot.svg)).not.toContain('O2');
            expect(snapshot.title).toBe('Tank Farm');
            expect(listener).toHaveBeenCalledTimes(1);

            manager.setLevel(null);

            snapshot = manager.getSnapshot();
            expect(snapshot.levelPath).toEqual([]);
            expect(elementIds(snapshot.svg)).toContain('O2');
            expect(listener).toHaveBeenCalledTimes(2);
        });

        it.each(['O2', 'P1', 'nothing'])(
            'stays where it is for %s, which has no sub-process',
            (id) => {
                const before = manager.getSnapshot();
                const listener = vi.fn();
                manager.onStateChanged(listener);

                manager.setLevel(id);

                expect(manager.getSnapshot()).toEqual(before);
                expect(listener).not.toHaveBeenCalled();
            },
        );

        it('keeps the level open while the text is edited', async () => {
            manager.setLevel('O1');

            await manager.loadFromText(DECOMPOSED.replace('"Filling"', '"Filling the tank"'));

            expect(manager.getSnapshot().levelPath).toMatchObject([
                { operatorId: 'O1', label: 'Storing' },
            ]);
            expect(manager.getSnapshot().svg).toContain('Filling the tank');
        });

        it('falls back to the top level when the text loses the sub-process, and returns with it', async () => {
            manager.setLevel('O1');

            await manager.loadFromText(FLATTENED);

            expect(manager.getSnapshot().errors).toEqual([]);
            expect(manager.getSnapshot().levelPath).toEqual([]);
            expect(elementIds(manager.getSnapshot().svg)).toContain('O2');

            await manager.loadFromText(DECOMPOSED);

            expect(manager.getSnapshot().levelPath).toMatchObject([
                { operatorId: 'O1', label: 'Storing' },
            ]);
            expect(elementIds(manager.getSnapshot().svg)).toContain('O1a');
        });
    });
});
