import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run, USAGE } from '../cli';

const VALID = `@startfpd
title "Reactor Module"
product P1 "Catalyst Solution"
product P2 "Reactor Product"
energy E1 "Thermal Energy"
process_operator PO1 "Reacting"
technical_resource TR1 "Stirred Tank Reactor"
P1 --> PO1
E1 --> PO1
PO1 --> P2
PO1 <..> TR1
@endfpd
`;

let dir: string;
let out: string[];
let err: string[];
const io = {
    out: (l: string) => out.push(l),
    err: (l: string) => err.push(l),
};

async function fixture(name: string, content: string): Promise<string> {
    const file = path.join(dir, name);
    await writeFile(file, content, 'utf8');
    return file;
}

beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'fpd-cli-'));
    out = [];
    err = [];
});

afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
});

describe('fpd check', () => {
    it('prints a one-line summary for a valid file', async () => {
        const file = await fixture('reactor.fpd', VALID);
        expect(await run(['check', file], io)).toBe(0);
        expect(out).toEqual([
            'OK "Reactor Module": 3 states, 1 operators, 1 resources, 3 flows, 1 usages',
        ]);
        expect(err).toEqual([]);
    });

    it('reports syntax errors with line numbers and exits 1', async () => {
        const file = await fixture('broken.fpd', VALID.replace('product P2', 'prodcut P2'));
        expect(await run(['check', file], io)).toBe(1);
        expect(err.some((l) => l.startsWith('ERROR') && l.includes('Line'))).toBe(true);
        expect(err.at(-1)).toMatch(/^FAIL \d+ error\(s\)$/);
        expect(out).toEqual([]);
    });

    it('reports VDI 3682 rule violations as warnings without failing', async () => {
        const file = await fixture('rule.fpd', VALID.replace('@endfpd', 'P1 --> P2\n@endfpd'));
        expect(await run(['check', file], io)).toBe(0);
        expect(err.some((l) => l.startsWith('WARN'))).toBe(true);
        expect(out[0]).toMatch(/^OK /);
    });

    it('exits 2 for a missing file', async () => {
        expect(await run(['check', path.join(dir, 'nope.fpd')], io)).toBe(2);
        expect(err[0]).toMatch(/^fpd: ENOENT/);
    });
});

describe('fpd render', () => {
    it('writes an SVG next to the input by default', async () => {
        const file = await fixture('reactor.fpd', VALID);
        expect(await run(['render', file], io)).toBe(0);
        const svg = await readFile(path.join(dir, 'reactor.svg'), 'utf8');
        expect(svg).toContain('<svg');
        expect(out[0]).toContain(`-> ${path.join(dir, 'reactor.svg')}`);
    });

    it('writes several formats into --out-dir', async () => {
        const file = await fixture('reactor.fpd', VALID);
        const outDir = path.join(dir, 'build', 'fpd');
        const code = await run(
            ['render', file, '--format', 'svg,pdf,xml', '--out-dir', outDir, '--page-size', 'a4'],
            io,
        );
        expect(code).toBe(0);
        const pdf = await readFile(path.join(outDir, 'reactor.pdf'));
        expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
        expect(await readFile(path.join(outDir, 'reactor.xml'), 'utf8')).toContain('<?xml');
        expect(existsSync(path.join(outDir, 'reactor.svg'))).toBe(true);
    });

    it('honours -o for a single format', async () => {
        const file = await fixture('reactor.fpd', VALID);
        const target = path.join(dir, 'diagram.svg');
        expect(await run(['render', file, '-o', target], io)).toBe(0);
        expect(existsSync(target)).toBe(true);
    });

    it('never overwrites the input file', async () => {
        const file = await fixture('reactor.fpd', VALID);
        expect(await run(['render', file, '-o', file], io)).toBe(2);
        expect(await run(['render', file, '-o', file, '--force'], io)).toBe(2);
        expect(await readFile(file, 'utf8')).toBe(VALID);
        expect(err.join('\n')).toContain('output would overwrite the input file');
    });

    it('replaces its own earlier output, but no file of another kind', async () => {
        const file = await fixture('reactor.fpd', VALID);
        const svg = path.join(dir, 'diagram.svg');
        expect(await run(['render', file, '-o', svg], io)).toBe(0);
        expect(await run(['render', file, '-o', svg], io)).toBe(0);

        const notes = await fixture('notes.txt', 'keep me');
        expect(await run(['render', file, '-o', notes], io)).toBe(2);
        expect(await readFile(notes, 'utf8')).toBe('keep me');
        expect(await run(['render', file, '-o', notes, '--force'], io)).toBe(0);
        expect(await readFile(notes, 'utf8')).toContain('<svg');
    });

    it('writes nothing when the source has errors', async () => {
        const file = await fixture('broken.fpd', VALID.replace('@endfpd', ''));
        expect(await run(['render', file], io)).toBe(1);
        expect(existsSync(path.join(dir, 'broken.svg'))).toBe(false);
    });

    it.each([
        [['--format', 'png'], /unknown format 'png'/],
        [['--format', 'svg,pdf', '-o', 'x'], /single format/],
        [['-o', 'x', '--out-dir', 'y'], /either -o or --out-dir/],
        [['--orientation', 'diagonal'], /--orientation must be one of/],
        [['--bogus'], /Unknown option/],
    ])('rejects bad arguments %j', async (args, message) => {
        const file = await fixture('reactor.fpd', VALID);
        expect(await run(['render', file, ...args], io)).toBe(2);
        expect(err[0]).toMatch(message);
    });
});

describe('fpd import', () => {
    it('round-trips AutomationML back to FPD text, drawing included', async () => {
        const file = await fixture('reactor.fpd', VALID);
        const aml = path.join(dir, 'exported.aml');
        expect(await run(['render', file, '--format', 'aml', '-o', aml], io)).toBe(0);
        const written = await readFile(aml, 'utf8');
        expect(written).toContain('<CAEXFile SchemaVersion="3.0" FileName="exported.aml"');
        expect(written).toContain('VDI_FPD_SystemUnitClassLib/FPD_ProcessOperator');

        out = [];
        expect(await run(['import', aml], io)).toBe(0);
        const fpdFile = path.join(dir, 'exported.fpd');
        expect(await readFile(fpdFile, 'utf8')).toContain('layout {');

        out = [];
        expect(await run(['check', fpdFile], io)).toBe(0);
        expect(out[0]).toContain('3 states, 1 operators, 1 resources, 3 flows, 1 usages');
    });

    it('round-trips XML back to FPD text', async () => {
        const file = await fixture('reactor.fpd', VALID);
        const xml = path.join(dir, 'exported.xml');
        await run(['render', file, '--format', 'xml', '-o', xml], io);

        out = [];
        expect(await run(['import', xml], io)).toBe(0);
        const fpdFile = path.join(dir, 'exported.fpd');
        expect(out[0]).toContain(`-> ${fpdFile}`);

        out = [];
        expect(await run(['check', fpdFile], io)).toBe(0);
        expect(out[0]).toContain('3 states, 1 operators, 1 resources, 3 flows, 1 usages');
    });

    it('refuses to overwrite an existing file without --force', async () => {
        const file = await fixture('reactor.fpd', VALID);
        const xml = path.join(dir, 'reactor.xml');
        await run(['render', file, '--format', 'xml'], io);

        expect(await run(['import', xml], io)).toBe(2);
        expect(err[0]).toMatch(/exists; pass --force/);
        expect(await readFile(file, 'utf8')).toBe(VALID);

        expect(await run(['import', xml, '--force'], io)).toBe(0);
    });
});

describe('usage', () => {
    it('prints help without a command', async () => {
        expect(await run([], io)).toBe(0);
        expect(out).toEqual([USAGE]);
    });

    it('rejects unknown commands', async () => {
        expect(await run(['draw', 'x.fpd'], io)).toBe(2);
        expect(err[0]).toBe("fpd: unknown command 'draw'");
    });
});

describe('fpd render with sub-processes', () => {
    const DECOMPOSED = `@startfpd
title "Levels"
system "Module" {
  product P1 "Medium"
  product P7 "Stored Medium"
  process_operator O1 "Storing" {
    product Z1 "Filled Tank"
    process_operator O1a "Filling"
    process_operator O1b "Holding"
    P1 --> O1a
    O1a --> Z1
    Z1 --> O1b
    O1b --> P7
  }
  P1 --> O1
  O1 --> P7
}
@endfpd
`;

    it('draws the top level, or one sub-process with --level', async () => {
        const file = await fixture('levels.fpd', DECOMPOSED);
        expect(await run(['render', file], io)).toBe(0);
        const top = await readFile(path.join(dir, 'levels.svg'), 'utf8');
        expect(top).toContain('data-element-id="O1"');
        expect(top).toContain('data-decomposed="true"');
        expect(top).not.toContain('data-element-id="O1a"');

        const target = path.join(dir, 'storing.svg');
        expect(await run(['render', file, '--level', 'O1', '-o', target], io)).toBe(0);
        const inner = await readFile(target, 'utf8');
        expect(inner).toContain('data-element-id="O1a"');
        expect(inner).toContain('data-element-id="P1"');
        expect(inner).not.toContain('data-element-id="O1"');
    });

    it('rejects --level for an operator without a sub-process', async () => {
        const file = await fixture('levels.fpd', DECOMPOSED);
        expect(await run(['render', file, '--level', 'O1a'], io)).toBe(2);
        expect(err.join('\n')).toContain("'O1a' is not a process operator with a sub-process");
    });

    it('writes all levels to AutomationML and says what XML leaves out', async () => {
        const file = await fixture('levels.fpd', DECOMPOSED);
        expect(await run(['render', file, '--format', 'aml,xml,pdf'], io)).toBe(0);
        const aml = await readFile(path.join(dir, 'levels.aml'), 'utf8');
        expect(aml.match(/SystemUnitClassLib\/FPD_Process"/g)).toHaveLength(2);
        expect(err).toEqual([
            "WARN  Sub-processes are not written to VDI 3682 XML: the file holds the top level only, without the detail of 'O1'",
        ]);
        expect((await readFile(path.join(dir, 'levels.pdf'))).subarray(0, 4).toString()).toBe(
            '%PDF',
        );
    });
});
