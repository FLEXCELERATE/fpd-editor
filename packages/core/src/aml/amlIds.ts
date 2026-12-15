/**
 * Deterministic GUIDs for the AutomationML export.
 *
 * CAEX wants a GUID on every element, the FPD text only has short names like
 * `P1`. Deriving the GUID from those names (RFC 4122 version 5: SHA-1 over a
 * namespace and a name) gives the same file for the same document on every
 * export, so exports can be compared and versioned.
 *
 * SHA-1 is implemented here because the core package runs in the browser, in
 * Node and in the VS Code extension host, and the synchronous crypto APIs of
 * those differ. It is used for naming only, not for security.
 */

/** Namespace of all GUIDs this exporter derives (itself a random version 4 GUID). */
const NAMESPACE = [
    0x6f, 0x1d, 0x1c, 0x1e, 0x4b, 0x0a, 0x4f, 0x57, 0x9a, 0x53, 0x2c, 0x52, 0x1b, 0x0e, 0x6a, 0x90,
];

function utf8(text: string): number[] {
    const bytes: number[] = [];
    for (const ch of text) {
        const cp = ch.codePointAt(0)!;
        if (cp < 0x80) {
            bytes.push(cp);
        } else if (cp < 0x800) {
            bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
        } else if (cp < 0x10000) {
            bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        } else {
            bytes.push(
                0xf0 | (cp >> 18),
                0x80 | ((cp >> 12) & 0x3f),
                0x80 | ((cp >> 6) & 0x3f),
                0x80 | (cp & 0x3f),
            );
        }
    }
    return bytes;
}

/** SHA-1 (FIPS 180-4) of a byte sequence. */
export function sha1(input: number[]): number[] {
    const length = input.length;
    const padded = new Uint8Array((((length + 8) >> 6) + 1) * 64);
    padded.set(input);
    padded[length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, Math.floor(length / 0x20000000));
    view.setUint32(padded.length - 4, (length << 3) >>> 0);

    let h0 = 0x67452301;
    let h1 = 0xefcdab89;
    let h2 = 0x98badcfe;
    let h3 = 0x10325476;
    let h4 = 0xc3d2e1f0;
    const w = new Uint32Array(80);

    for (let offset = 0; offset < padded.length; offset += 64) {
        for (let t = 0; t < 16; t++) {
            w[t] = view.getUint32(offset + t * 4);
        }
        for (let t = 16; t < 80; t++) {
            const x = w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16];
            w[t] = (x << 1) | (x >>> 31);
        }
        let a = h0;
        let b = h1;
        let c = h2;
        let d = h3;
        let e = h4;
        for (let t = 0; t < 80; t++) {
            let f: number;
            let k: number;
            if (t < 20) {
                f = (b & c) | (~b & d);
                k = 0x5a827999;
            } else if (t < 40) {
                f = b ^ c ^ d;
                k = 0x6ed9eba1;
            } else if (t < 60) {
                f = (b & c) | (b & d) | (c & d);
                k = 0x8f1bbcdc;
            } else {
                f = b ^ c ^ d;
                k = 0xca62c1d6;
            }
            const temp = (((a << 5) | (a >>> 27)) + f + e + k + w[t]) >>> 0;
            e = d;
            d = c;
            c = (b << 30) | (b >>> 2);
            b = a;
            a = temp;
        }
        h0 = (h0 + a) >>> 0;
        h1 = (h1 + b) >>> 0;
        h2 = (h2 + c) >>> 0;
        h3 = (h3 + d) >>> 0;
        h4 = (h4 + e) >>> 0;
    }

    const out: number[] = [];
    for (const h of [h0, h1, h2, h3, h4]) {
        out.push((h >>> 24) & 0xff, (h >>> 16) & 0xff, (h >>> 8) & 0xff, h & 0xff);
    }
    return out;
}

function formatGuid(bytes: number[]): string {
    const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
    return [
        hex.slice(0, 8),
        hex.slice(8, 12),
        hex.slice(12, 16),
        hex.slice(16, 20),
        hex.slice(20, 32),
    ].join('-');
}

/** Version 5 GUID for `name` in the given namespace (16 bytes). */
export function uuidV5(name: string, namespace: number[] = NAMESPACE): string {
    const bytes = sha1([...namespace, ...utf8(name)]).slice(0, 16);
    bytes[6] = (bytes[6] & 0x0f) | 0x50;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    return formatGuid(bytes);
}

/**
 * CAEX IDs appear with and without braces and in either case, depending on the
 * tool that wrote them. This is the form to compare them in.
 */
export function normalizeAmlId(id: string | undefined): string {
    return (id ?? '').trim().replace(/^\{/, '').replace(/\}$/, '').toLowerCase();
}
