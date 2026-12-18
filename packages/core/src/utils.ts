/**
 * Shared utility functions for @fpd-editor/core.
 */

/** Escape XML special characters in attribute values and text content. */
export function escapeXml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

/**
 * An empty lookup table for keys that come from a document (element ids).
 * It has no prototype, so ids like `constructor` or `toString` are keys like
 * any other and never find something inherited.
 */
export function dict<T>(): Record<string, T> {
    return Object.create(null) as Record<string, T>;
}
