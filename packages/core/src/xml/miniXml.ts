/**
 * Minimal dependency-free XML reader shared by the importers (VDI 3682 XML and
 * AutomationML). It runs in the browser, in Node and in the VS Code extension
 * host alike, which is why it does not use DOMParser.
 */

// ---------------------------------------------------------------------------
// Minimal XML helper (no external deps, no DOMParser)
// ---------------------------------------------------------------------------

/**
 * Safety limits for the reader.
 *
 * Real VDI 3682 and AutomationML files nest only a handful of levels deep and
 * contain far fewer than this many tags, so these ceilings are generous for
 * valid input while rejecting denial-of-service payloads up front.
 */
const MAX_XML_DEPTH = 64;
const MAX_XML_TAGS = 100_000;

/**
 * Cheap linear pre-scan that rejects documents whose nesting depth or tag count
 * exceeds the safety limits, before the document is read.
 *
 * This is a guard, not a validator: it deliberately over-approximates by
 * counting tag-like tokens with a single regex. Miscounting on exotic input
 * only affects the guard, never the parsed result, and cannot make a
 * shallow/normal document trip the limits.
 */
function assertXmlWithinLimits(s: string): void {
    const tagRe = /<(\/?)([a-zA-Z_][\w:.-]*)[^>]*?(\/?)>/g;
    let depth = 0;
    let tagCount = 0;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(s)) !== null) {
        tagCount++;
        if (tagCount > MAX_XML_TAGS) {
            throw new Error(`too many elements (limit ${MAX_XML_TAGS})`);
        }
        const isClose = m[1] === '/';
        const selfClosing = m[3] === '/';
        if (isClose) {
            if (depth > 0) depth--;
        } else if (!selfClosing) {
            depth++;
            if (depth > MAX_XML_DEPTH) {
                throw new Error(`nesting too deep (limit ${MAX_XML_DEPTH})`);
            }
        }
    }
}

export interface XmlElement {
    tag: string; // local name (namespace prefix stripped)
    fullTag: string; // original tag including prefix
    attrs: Record<string, string>;
    children: XmlElement[];
    text: string; // direct text content
}

/**
 * Strip namespace prefix from a tag name.
 * "fpb:state" -> "state", "state" -> "state"
 */
function stripNs(tag: string): string {
    const idx = tag.indexOf(':');
    return idx >= 0 ? tag.substring(idx + 1) : tag;
}

/**
 * Parse XML attribute string into a record.
 * Handles both single and double quoted attribute values.
 */
function parseAttrs(attrString: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    const re = /([a-zA-Z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(attrString)) !== null) {
        attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3]);
    }
    return attrs;
}

const NAMED_XML_ENTITIES: Record<string, string> = {
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&apos;': "'",
    '&amp;': '&',
};

/**
 * Decode XML character entities in a single pass so that `&amp;` is never
 * decoded before other entities (e.g. `&amp;lt;` must yield the literal
 * `&lt;`, not `<`). Supports the five named XML entities plus decimal
 * (`&#10;`) and hexadecimal (`&#x2026;`) character references.
 */
export function decodeXmlEntities(s: string): string {
    return s.replace(/&(?:lt|gt|quot|apos|amp|#x[0-9a-fA-F]+|#[0-9]+);/g, (entity) => {
        const named = NAMED_XML_ENTITIES[entity];
        if (named !== undefined) {
            return named;
        }
        const isHex = entity.startsWith('&#x');
        const codePoint = parseInt(entity.slice(isHex ? 3 : 2, -1), isHex ? 16 : 10);
        // Leave references to invalid code points untouched.
        return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
    });
}

/**
 * Small single-pass XML reader.
 *
 * It walks the tags once and keeps the open elements on a stack, so its cost is
 * linear in the size of the document whatever the nesting (AutomationML nests
 * `<Attribute>` inside `<Attribute>` many levels deep).
 *
 * Limitations (acceptable for VDI 3682 XML and CAEX):
 *   - No CDATA support
 *   - No processing instruction support beyond <?xml ... ?>
 *   - Namespace prefixes are stripped for matching, but preserved in fullTag
 *   - Malformed input is read as far as it makes sense instead of rejected:
 *     an unclosed element is closed at the end, a stray closing tag is ignored
 */
export function parseXml(xml: string): XmlElement {
    // Strip XML declaration and comments
    let s = xml.replace(/<\?xml[^?]*\?>/g, '');
    s = s.replace(/<!--[\s\S]*?-->/g, '');
    s = s.trim();

    // Reject pathologically nested / oversized input up front.
    assertXmlWithinLimits(s);

    const tagRe =
        /<(\/?)([a-zA-Z_][\w:.-]*)((?:\s+[a-zA-Z_][\w:.-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
    const roots: XmlElement[] = [];
    const stack: XmlElement[] = [];
    // Direct text of the open elements, collected as raw pieces.
    const texts: string[][] = [];
    let last = 0;

    const close = (): void => {
        const done = stack.pop()!;
        done.text = decodeXmlEntities(texts.pop()!.join('').trim());
    };

    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(s)) !== null) {
        if (stack.length > 0 && m.index > last) {
            texts[texts.length - 1].push(s.substring(last, m.index));
        }
        last = m.index + m[0].length;

        const fullTag = m[2];
        if (m[1] === '/') {
            // Close the nearest open element of that name, and with it anything
            // left open inside; a closing tag without an opening one is ignored.
            let open = stack.length - 1;
            while (open >= 0 && stack[open].fullTag !== fullTag) open--;
            if (open >= 0) {
                while (stack.length > open) close();
            }
            continue;
        }

        const element: XmlElement = {
            tag: stripNs(fullTag),
            fullTag,
            attrs: parseAttrs(m[3]),
            children: [],
            text: '',
        };
        if (stack.length > 0) {
            stack[stack.length - 1].children.push(element);
        } else {
            roots.push(element);
        }
        if (m[4] !== '/') {
            stack.push(element);
            texts.push([]);
        }
    }
    while (stack.length > 0) close();

    if (roots.length === 0) {
        throw new Error('Invalid XML: no root element found');
    }
    return roots[0];
}

// ---------------------------------------------------------------------------
// XmlElement query helpers
// ---------------------------------------------------------------------------

/**
 * Find a direct child element by local tag name.
 */
export function findChild(elem: XmlElement, localTag: string): XmlElement | undefined {
    return elem.children.find((c) => c.tag === localTag);
}

/**
 * Find all direct children by local tag name.
 */
export function findChildren(elem: XmlElement, localTag: string): XmlElement[] {
    return elem.children.filter((c) => c.tag === localTag);
}

/**
 * Recursively find all descendant elements matching a local tag name.
 */
export function findAll(elem: XmlElement, localTag: string): XmlElement[] {
    const results: XmlElement[] = [];
    function walk(e: XmlElement): void {
        if (e.tag === localTag) {
            results.push(e);
        }
        for (const child of e.children) {
            walk(child);
        }
    }
    walk(elem);
    return results;
}

/**
 * Find a descendant via a dot-separated path of local tag names.
 * E.g., findPath(root, 'states.state') finds the first <state> inside <states>.
 */
export function findFirst(elem: XmlElement, localTag: string): XmlElement | undefined {
    if (elem.tag === localTag) return elem;
    for (const child of elem.children) {
        const found = findFirst(child, localTag);
        if (found) return found;
    }
    return undefined;
}
