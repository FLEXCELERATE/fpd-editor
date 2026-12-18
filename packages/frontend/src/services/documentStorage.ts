/**
 * The document is kept in the browser's local storage, so a reload does not
 * lose work. Nothing is sent anywhere.
 */

const STORAGE_KEY = 'fpd-editor.document';

/** The text the editor starts with: the saved document, or `defaultSource`. */
export function loadInitialSource(defaultSource: string): string {
    try {
        const stored = window.localStorage.getItem(STORAGE_KEY);
        if (stored !== null && stored.trim()) {
            return stored;
        }
    } catch {
        // Storage can be unavailable (private mode, storage policy).
    }

    return defaultSource;
}

/** Save the document. Failures (quota, private mode) are ignored. */
export function saveSource(source: string): void {
    try {
        window.localStorage.setItem(STORAGE_KEY, source);
    } catch {
        // Saving is best effort.
    }
}
