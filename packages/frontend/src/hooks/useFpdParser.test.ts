import { renderHook, act } from '@testing-library/react';
import { useFpdParser } from './useFpdParser';

const doc = (...lines: string[]) => ['@startfpd', ...lines, '@endfpd'].join('\n');

const SIMPLE = doc('product P1 "Raw"', 'process_operator O1 "Cut"', 'P1 --> O1');
const DECOMPOSED = doc(
    'product P1 "Raw"',
    'product P2 "Done"',
    'process_operator O1 "Cut" {',
    '  process_operator O1a "Saw"',
    '  P1 --> O1a',
    '  O1a --> P2',
    '}',
    'P1 --> O1',
    'O1 --> P2',
);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const parsed = (ms = 150) => act(() => vi.advanceTimersByTime(ms));

describe('useFpdParser', () => {
    it('parses once the text has been still for the debounce time', () => {
        const { result, rerender } = renderHook(({ source }) => useFpdParser(source), {
            initialProps: { source: SIMPLE },
        });
        expect(result.current.loading).toBe(true);
        expect(result.current.model).toBeNull();

        // A change inside the debounce time starts the wait again.
        parsed(100);
        rerender({ source: SIMPLE.replace('Raw', 'Rough') });
        parsed(100);
        expect(result.current.model).toBeNull();

        parsed(50);
        expect(result.current.loading).toBe(false);
        expect(result.current.model?.states[0].label).toBe('Rough');
        expect(result.current.svgContent).toContain('<svg');
        expect(result.current.diagnostics).toEqual([]);
    });

    it('honours the debounce time it is given', () => {
        const { result } = renderHook(() => useFpdParser(SIMPLE, { debounceMs: 20 }));
        parsed(20);
        expect(result.current.model).not.toBeNull();
    });

    it('has nothing to show for an empty text', () => {
        const { result, rerender } = renderHook(({ source }) => useFpdParser(source), {
            initialProps: { source: SIMPLE },
        });
        parsed();
        rerender({ source: '  \n' });
        expect(result.current).toMatchObject({
            model: null,
            svgContent: null,
            diagnostics: [],
            loading: false,
        });
    });

    it('reports errors with their line and still draws what it could read', () => {
        const { result } = renderHook(() => useFpdParser(doc('product P1 "Raw"', 'foo bar')));
        parsed();
        const errors = result.current.diagnostics.filter((d) => d.severity === 'error');
        expect(errors.length).toBeGreaterThan(0);
        expect(errors[0].line).toBe(3);
        expect(errors[0].message).not.toMatch(/^Line/);
        expect(result.current.svgContent).toContain('P1');
    });

    it('reports warnings apart from errors', () => {
        const { result } = renderHook(() =>
            useFpdParser(
                doc(
                    'product P1 "Raw"',
                    'product P2 "Spare"',
                    'process_operator O1 "Cut"',
                    'P1 --> O1',
                ),
            ),
        );
        parsed();
        expect(result.current.diagnostics).toEqual([
            expect.objectContaining({ severity: 'warning', line: 3 }),
        ]);
    });

    it('shows the sub-process of the operator that is asked for', () => {
        const { result } = renderHook(() => useFpdParser(DECOMPOSED, { levelId: 'O1' }));
        parsed();
        expect(result.current.levelPath.map((step) => step.operatorId)).toEqual(['O1']);
        expect(result.current.svgContent).toContain('data-element-id="O1a"');
    });

    it('falls back to the top level when the text loses the level that is shown', () => {
        const { result, rerender } = renderHook(
            ({ source }) => useFpdParser(source, { levelId: 'O1' }),
            { initialProps: { source: DECOMPOSED } },
        );
        parsed();
        expect(result.current.levelPath).toHaveLength(1);

        rerender({ source: SIMPLE });
        parsed();
        expect(result.current.levelPath).toEqual([]);
        expect(result.current.svgContent).toContain('data-element-id="O1"');
    });
});
