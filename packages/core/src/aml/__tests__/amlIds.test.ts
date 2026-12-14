import { describe, it, expect } from 'vitest';
import { normalizeAmlId, sha1, uuidV5 } from '../amlIds';

const hex = (bytes: number[]): string => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));

describe('amlIds', () => {
    it('computes SHA-1 as in FIPS 180-4', () => {
        expect(hex(sha1(ascii('abc')))).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
        expect(hex(sha1([]))).toBe('da39a3ee5e6b4b0d3255bfef95601890afd80709');
        // Longer than one 64-byte block.
        expect(hex(sha1(ascii('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')))).toBe(
            '84983e441c3bd26ebaae4aa1f95129e5e54670f1',
        );
    });

    it('derives version 5 GUIDs as in RFC 4122', () => {
        const dns = [
            0x6b, 0xa7, 0xb8, 0x10, 0x9d, 0xad, 0x11, 0xd1, 0x80, 0xb4, 0x00, 0xc0, 0x4f, 0xd4,
            0x30, 0xc8,
        ];
        expect(uuidV5('python.org', dns)).toBe('886313e1-3b8a-5372-9b90-0c9aee199e5d');
    });

    it('is stable and tells names apart, including non-ASCII ones', () => {
        expect(uuidV5('Werkstück')).toBe(uuidV5('Werkstück'));
        expect(uuidV5('Werkstück')).not.toBe(uuidV5('Werkstuck'));
        expect(uuidV5('x')).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
    });

    it('compares IDs without braces and case', () => {
        expect(normalizeAmlId('{8AADF8D5-34b5-d65e-9f1d-2142f301cd3d}')).toBe(
            '8aadf8d5-34b5-d65e-9f1d-2142f301cd3d',
        );
        expect(normalizeAmlId(undefined)).toBe('');
    });
});
