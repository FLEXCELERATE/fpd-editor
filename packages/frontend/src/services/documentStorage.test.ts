import { loadInitialSource, saveSource } from './documentStorage';

afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
});

describe('document storage', () => {
    it('starts with the default while nothing is saved', () => {
        expect(loadInitialSource('default')).toBe('default');
    });

    it('starts with what was saved', () => {
        saveSource('@startfpd\n@endfpd');
        expect(loadInitialSource('default')).toBe('@startfpd\n@endfpd');
    });

    it('does not start with a saved document that is blank', () => {
        saveSource(' \n');
        expect(loadInitialSource('default')).toBe('default');
    });

    it('works without storage', () => {
        const denied = () => {
            throw new DOMException('denied', 'SecurityError');
        };
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(denied);
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(denied);

        expect(() => saveSource('text')).not.toThrow();
        expect(loadInitialSource('default')).toBe('default');
    });
});
