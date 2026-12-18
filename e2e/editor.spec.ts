import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const FPD_SOURCE = [
    '@startfpd',
    'title "E2E Test"',
    'product p1 "Raw"',
    'process_operator po1 "Cut"',
    'technical_resource tr1 "Laser"',
    'product p2 "Done"',
    'p1 --> po1',
    'po1 --> p2',
    'po1 <..> tr1',
    '@endfpd',
].join('\n');

/** Type text into the Monaco editor by replacing its full content. */
async function setEditorContent(page: import('@playwright/test').Page, text: string) {
    const editor = page.locator('.monaco-editor').first();
    await editor.click();

    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.press(`${modifier}+KeyA`);
    await page.keyboard.type(text, { delay: 0 });
}

/** Wait for the diagram SVG to contain at least one rendered element. */
async function waitForDiagram(page: import('@playwright/test').Page) {
    await page.locator('svg[aria-label="FPD process diagram"] [data-element-id]').first().waitFor({
        state: 'attached',
        timeout: 15_000,
    });
}

/** Wait for Monaco to be ready, with generous timeout. */
async function waitForEditor(page: import('@playwright/test').Page) {
    await page.locator('.monaco-editor').first().waitFor({ state: 'visible', timeout: 20_000 });
}

// ---------------------------------------------------------------------------
// Tests. Each gets a fresh page; they run one after the other.
// ---------------------------------------------------------------------------

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await waitForEditor(page);
});

// ---- 1. Edit -> Diagram appears ----

test('typing FPD source renders diagram elements', async ({ page }) => {
    await setEditorContent(page, FPD_SOURCE);
    await waitForDiagram(page);

    const elements = page.locator('svg[aria-label="FPD process diagram"] [data-element-id]');
    const count = await elements.count();
    expect(count).toBeGreaterThanOrEqual(4);
});

test('diagram shows correct element types', async ({ page }) => {
    await setEditorContent(page, FPD_SOURCE);
    await waitForDiagram(page);

    const svg = page.locator('svg[aria-label="FPD process diagram"]');
    await expect(svg.locator('[data-element-type="processOperator"]')).toHaveCount(1);
    await expect(svg.locator('[data-element-type="technicalResource"]')).toHaveCount(1);
});

// ---- 2. Syntax error -> Error indicator ----

test('invalid FPD shows error status in toolbar', async ({ page }) => {
    await setEditorContent(page, '@startfpd\nfoobar baz\n@endfpd');

    // Either error status in toolbar or error panel should appear
    const errorIndicator = page.locator('.toolbar__status--error, .error-panel');
    await expect(errorIndicator.first()).toBeVisible({ timeout: 15_000 });
});

// ---- 3. Export menu ----

test('export menu opens and shows options', async ({ page }) => {
    await setEditorContent(page, FPD_SOURCE);
    await waitForDiagram(page);

    await page.locator('button[aria-label="Export diagram"]').click();
    const menu = page.locator('ul[role="menu"]');
    await expect(menu).toBeVisible();

    const items = menu.locator('li[role="menuitem"]');
    const count = await items.count();
    expect(count).toBeGreaterThanOrEqual(3);
});

test('export XML triggers download', async ({ page }) => {
    await setEditorContent(page, FPD_SOURCE);
    await waitForDiagram(page);

    await page.locator('button[aria-label="Export diagram"]').click();
    await page.locator('ul[role="menu"]').waitFor({ state: 'visible' });

    const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 10_000 }),
        page.locator('li[role="menuitem"] >> text=XML').click(),
    ]);

    expect(download.suggestedFilename()).toContain('.xml');
});

// ---- 4. Import file ----

test('importing an FPD file populates editor and diagram', async ({ page }) => {
    const fpdContent =
        '@startfpd\ntitle "Imported"\nproduct imp1 "Imported Product"\nprocess_operator ipo1 "Imported Op"\nimp1 --> ipo1\n@endfpd';

    const [fileChooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.locator('button[aria-label="Import FPD or XML file"]').click(),
    ]);

    await fileChooser.setFiles({
        name: 'test.fpd',
        mimeType: 'text/plain',
        buffer: Buffer.from(fpdContent),
    });

    await waitForDiagram(page);

    const elements = page.locator('svg[aria-label="FPD process diagram"] [data-element-id]');
    const count = await elements.count();
    expect(count).toBeGreaterThanOrEqual(2);
});

// ---- 5. Undo / Redo ----

/** The text in the editor, as the autosave stored it. */
async function savedText(page: import('@playwright/test').Page): Promise<string> {
    return (await page.evaluate(() => localStorage.getItem('fpd-editor.document'))) ?? '';
}

test('undo button becomes enabled after editing', async ({ page }) => {
    const undoButton = page.locator('button[aria-label="Undo"]');
    await expect(undoButton).toBeDisabled();

    await setEditorContent(page, FPD_SOURCE);

    await expect(undoButton).toBeEnabled({ timeout: 5_000 });
});

test('redo works after undo', async ({ page }) => {
    const undoButton = page.locator('button[aria-label="Undo"]');
    const redoButton = page.locator('button[aria-label="Redo"]');

    await setEditorContent(page, FPD_SOURCE);
    await expect(undoButton).toBeEnabled({ timeout: 5_000 });

    await undoButton.click();
    await expect(redoButton).toBeEnabled({ timeout: 5_000 });

    await redoButton.click();
    await expect(redoButton).toBeDisabled({ timeout: 5_000 });
});

test('undo takes back everything that was typed, and an import in one step', async ({ page }) => {
    const undoButton = page.locator('button[aria-label="Undo"]');
    const redoButton = page.locator('button[aria-label="Redo"]');
    const editor = page.locator('.monaco-editor').first();
    const example = 'FLEXCELERATE DosingModule_v01';
    await expect(editor).toContainText(example);
    await expect.poll(() => savedText(page)).toContain(example);
    const initial = await savedText(page);

    // Far more than a handful of keystrokes.
    await setEditorContent(page, FPD_SOURCE);
    await expect(editor).not.toContainText(example);
    await expect(editor).toContainText('E2E Test');

    const [fileChooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.locator('button[aria-label="Import FPD or XML file"]').click(),
    ]);
    await fileChooser.setFiles({
        name: 'other.fpd',
        mimeType: 'text/plain',
        buffer: Buffer.from('@startfpd\nproduct X1 "Imported"\n@endfpd'),
    });
    await expect(editor).toContainText('Imported');
    await expect(editor).not.toContainText('E2E Test');

    // One step back: the text as it was typed.
    await undoButton.click();
    await expect(editor).toContainText('E2E Test');
    await expect(editor).not.toContainText('Imported');

    // All the way back: the example the page started with, and the diagram follows.
    for (let step = 0; step < 500 && (await undoButton.isEnabled()); step++) {
        await undoButton.click();
    }
    await expect(undoButton).toBeDisabled();
    await expect.poll(() => savedText(page)).toBe(initial);
    await expect(page.locator('[data-element-id="P12"]').first()).toBeAttached();

    // And forward again to the imported text.
    for (let step = 0; step < 500 && (await redoButton.isEnabled()); step++) {
        await redoButton.click();
    }
    await expect.poll(() => savedText(page)).toContain('product X1 "Imported"');
});

// ---- 6. Diagram element interaction ----

test('double-clicking a diagram element does not crash', async ({ page }) => {
    await setEditorContent(page, FPD_SOURCE);
    await waitForDiagram(page);

    const poElement = page
        .locator('svg[aria-label="FPD process diagram"] [data-element-type="processOperator"]')
        .first();
    await poElement.dblclick();

    // App should still be functional — editor and diagram visible
    await expect(page.locator('.monaco-editor')).toBeVisible();
    await expect(page.locator('svg[aria-label="FPD process diagram"]')).toBeVisible();
});

// ---- 7. Viewport controls ----

test('zoom controls are visible and interactive', async ({ page }) => {
    await setEditorContent(page, FPD_SOURCE);
    await waitForDiagram(page);

    await expect(page.locator('text=100%')).toBeVisible();

    await page.locator('button[aria-label="Zoom in"]').click();
    await expect(page.locator('text=110%')).toBeVisible();

    await page.locator('button[aria-label="Zoom out"]').click();
    await page.locator('button[aria-label="Zoom out"]').click();
    await expect(page.locator('text=90%')).toBeVisible();

    await page.locator('button[aria-label="Zoom to fit"]').click();
    const zoomText = await page.locator('.viewport-controls').textContent();
    const zoomPercent = parseInt(zoomText?.match(/(\d+)%/)?.[1] ?? '100');
    expect(zoomPercent).toBeLessThanOrEqual(100);
});

// ---- 8. Persistence ----

test('document survives a page reload', async ({ page }) => {
    await setEditorContent(page, FPD_SOURCE);
    await waitForDiagram(page);
    // Wait out the autosave debounce before reloading.
    await page.waitForTimeout(1000);

    await page.reload({ waitUntil: 'networkidle' });
    await waitForEditor(page);
    await waitForDiagram(page);

    await expect(page.locator('.monaco-editor')).toContainText('E2E Test');
});

// ---- 9. Errors and warnings ----

test('problems are listed with their line and underlined in the editor', async ({ page }) => {
    await setEditorContent(
        page,
        '@startfpd\nproduct p1 "Raw"\nproduct p2 "Spare"\nprocess_operator po1 "Cut"\np1 --> po1\np1 --> ghost\n@endfpd',
    );

    // A flow to an element that is not declared is an error, a state that
    // nothing is connected to a warning.
    await expect(page.locator('.error-panel:not(.error-panel--warning) li')).toHaveText([
        "Line 6: Element 'ghost' is not defined",
    ]);
    await expect(page.locator('.error-panel--warning li')).toHaveText([/^Line 3: .*'p2'/]);
    await expect(page.locator('.toolbar__status--error')).toBeVisible();

    await expect(page.locator('.monaco-editor .squiggly-error')).toHaveCount(1);
    await expect(page.locator('.monaco-editor .squiggly-warning')).toHaveCount(1);
});

// ---- Content Security Policy ----

test('the page works within its Content-Security-Policy', async ({ page }) => {
    const violations: string[] = [];
    page.on('console', (message) => {
        if (/Content[- ]Security[- ]Policy/i.test(message.text())) violations.push(message.text());
    });
    await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (e) => {
            console.error(`Content-Security-Policy: ${e.violatedDirective} ${e.blockedURI}`);
        });
    });
    await page.reload({ waitUntil: 'networkidle' });
    await waitForEditor(page);

    await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute(
        'content',
        /default-src 'none'/,
    );

    // Typing uses the editor with its worker, styles and font; the exports
    // use blob and data URLs.
    await setEditorContent(page, FPD_SOURCE);
    await waitForDiagram(page);
    for (const [label, extension] of [
        ['PDF', '.pdf'],
        ['SVG', '.svg'],
        ['PNG', '.png'],
        ['XML', '.xml'],
    ]) {
        await page.locator('button[aria-label="Export diagram"]').click();
        const [download] = await Promise.all([
            page.waitForEvent('download', { timeout: 10_000 }),
            page.locator(`li[role="menuitem"] >> text=${label}`).click(),
        ]);
        expect(download.suggestedFilename()).toBe(`E2E Test${extension}`);
    }
    await expect(page.locator('.toast')).toHaveCount(0);

    expect(violations).toEqual([]);
});

// ---- 10. AutomationML round trip ----

test('a model survives AutomationML export and import, twice', async ({ page }) => {
    type Page = import('@playwright/test').Page;

    const importFileThroughToolbar = async (p: Page, name: string, content: string) => {
        const [fileChooser] = await Promise.all([
            p.waitForEvent('filechooser'),
            p.locator('button[aria-label="Import FPD or XML file"]').click(),
        ]);
        await fileChooser.setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
        await waitForDiagram(p);
    };
    const exportThroughMenu = async (p: Page, label: string): Promise<string> => {
        await p.locator('button[aria-label="Export diagram"]').click();
        await p.locator('ul[role="menu"]').waitFor({ state: 'visible' });
        const [download] = await Promise.all([
            p.waitForEvent('download', { timeout: 10_000 }),
            p.locator(`li[role="menuitem"] >> text=${label}`).click(),
        ]);
        const stream = await download.createReadStream();
        const chunks: Buffer[] = [];
        for await (const chunk of stream) chunks.push(chunk as Buffer);
        return Buffer.concat(chunks).toString('utf-8');
    };
    /** Boxes of the drawn elements, by id. */
    const drawing = async (p: Page): Promise<Record<string, string>> =>
        p.evaluate(() => {
            const out: Record<string, string> = {};
            document
                .querySelectorAll('svg[aria-label="FPD process diagram"] [data-element-id]')
                .forEach((el) => {
                    const box = (el as SVGGraphicsElement).getBBox();
                    out[el.getAttribute('data-element-id')!] = [box.x, box.y, box.width, box.height]
                        .map((n) => n.toFixed(1))
                        .join(' ');
                });
            return out;
        });
    const undated = (aml: string): string => aml.replace(/LastWritingDateTime="[^"]*"/, '');

    const source = [
        '@startfpd',
        'title "Bohren und Montieren"',
        'system "Bohren" {',
        '  product P1 "Rohteil" @boundary-top',
        '  product P2 "Gebohrtes Teil"',
        '  energy E1 "Strom"',
        '  process_operator PO1 "Bohren"',
        '  technical_resource TR1 "Bohrmaschine"',
        '  P1 --> PO1',
        '  E1 --> PO1',
        '  PO1 --> P2',
        '  PO1 <..> TR1',
        '}',
        'system "Montieren" {',
        '  product P3 "Gebohrtes Teil"',
        '  product P4 "Baugruppe"',
        '  process_operator PO2 "Montieren"',
        '  P3 --> PO2',
        '  PO2 --> P4',
        '}',
        'P2 --> P3',
        '@endfpd',
    ].join('\n');

    await importFileThroughToolbar(page, 'model.fpd', source);
    // The page starts with an example; wait until ours has replaced it.
    await expect
        .poll(async () => Object.keys(await drawing(page)).sort())
        .toEqual(['E1', 'P1', 'P2', 'P3', 'P4', 'PO1', 'PO2', 'TR1'].sort());
    const drawnFirst = await drawing(page);

    const aml1 = await exportThroughMenu(page, 'AutomationML');
    expect(aml1).toContain('<CAEXFile');
    expect(aml1.match(/<InstanceHierarchy /g)).toHaveLength(2);

    // Something else in between, so that the next import visibly loads.
    await importFileThroughToolbar(page, 'other.fpd', '@startfpd\nproduct X1 "Other"\n@endfpd');
    await expect.poll(async () => Object.keys(await drawing(page))).toEqual(['X1']);

    await importFileThroughToolbar(page, 'model.aml', aml1);
    await expect.poll(async () => drawing(page)).toEqual(drawnFirst);
    const text1 = await exportThroughMenu(page, 'FPD Text');
    const aml2 = await exportThroughMenu(page, 'AutomationML');
    expect(text1).toContain('layout {');
    expect(text1).toContain('product P1 "Rohteil" @boundary-top');
    expect(text1).toContain('P2 --> P3');

    await importFileThroughToolbar(page, 'other.fpd', '@startfpd\nproduct X1 "Other"\n@endfpd');
    await expect.poll(async () => Object.keys(await drawing(page))).toEqual(['X1']);

    await importFileThroughToolbar(page, 'model.aml', aml2);
    await expect.poll(async () => drawing(page)).toEqual(drawnFirst);
    const text2 = await exportThroughMenu(page, 'FPD Text');
    const aml3 = await exportThroughMenu(page, 'AutomationML');
    expect(text2).toBe(text1);
    expect(undated(aml3)).toBe(undated(aml2));
});

// ---- 11. AutomationML: what was left out is said ----

test('AutomationML import and export say what they left out', async ({ page }) => {
    // A file with links to elements outside the process description.
    const decomposed = readFileSync(
        'packages/core/src/aml/__tests__/fixtures/Showcase-A-WaermetauscherMitRegelung.aml',
    );
    const importThroughToolbar = async (name: string, buffer: Buffer): Promise<void> => {
        const [fileChooser] = await Promise.all([
            page.waitForEvent('filechooser'),
            page.locator('button[aria-label="Import FPD or XML file"]').click(),
        ]);
        await fileChooser.setFiles({ name, mimeType: 'text/plain', buffer });
        await waitForDiagram(page);
    };
    const note = page.getByText('link(s) to elements outside the process description');

    await importThroughToolbar('showcase.aml', decomposed);
    await expect(page.locator('.error-panel--warning')).toContainText(
        '2 link(s) to elements outside the process description were not imported',
    );
    // Its characteristics are taken over into the text.
    await expect(page.locator('.monaco-editor').first()).toContainText('characteristic');

    // Four flows between two systems: the fourth has no place in AutomationML.
    const crossed = Buffer.from(
        [
            '@startfpd',
            'system "A" {',
            '  product P1 "a"',
            '  product P3 "c"',
            '  process_operator PO1 "x"',
            '  PO1 --> P1',
            '  PO1 --> P3',
            '}',
            'system "B" {',
            '  product P2 "b"',
            '  product P4 "d"',
            '  process_operator PO2 "y"',
            '  P2 --> PO2',
            '  P4 --> PO2',
            '}',
            'P1 --> P2',
            'P3 --> P2',
            'P1 --> P4',
            'P3 --> P4',
            '@endfpd',
        ].join('\n'),
    );
    await importThroughToolbar('crossed.fpd', crossed);
    await expect(page.locator('[data-element-id="PO2"]').first()).toBeAttached();
    // The note on the imported file belongs to that file's text and goes with it.
    await expect(note).toHaveCount(0);
    await page.locator('button[aria-label="Export diagram"]').click();
    await page.locator('ul[role="menu"]').waitFor({ state: 'visible' });
    await Promise.all([
        page.waitForEvent('download', { timeout: 10_000 }),
        page.locator('li[role="menuitem"] >> text=AutomationML').click(),
    ]);
    await expect(page.locator('.toast--warning')).toContainText(
        "Flow 'P3' to 'P4' is not exported",
    );
});

// ---- Sub-processes ----

const DECOMPOSED_SOURCE = [
    '@startfpd',
    'title "Levels"',
    'system "Module" {',
    '  product P1 "Medium"',
    '  product P7 "Stored Medium"',
    '  process_operator O1 "Storing" {',
    '    product Z1 "Filled Tank"',
    '    process_operator O1a "Filling"',
    '    process_operator O1b "Holding" {',
    '      product Z2 "Settled Medium"',
    '      process_operator O1b1 "Settling"',
    '      process_operator O1b2 "Releasing"',
    '      Z1 --> O1b1',
    '      O1b1 --> Z2',
    '      Z2 --> O1b2',
    '      O1b2 --> P7',
    '    }',
    '    P1 --> O1a',
    '    O1a --> Z1',
    '    Z1 --> O1b',
    '    O1b --> P7',
    '  }',
    '  process_operator O2 "Dosing"',
    '  product P8 "Dosed Medium"',
    '  P1 --> O1',
    '  O1 --> P7',
    '  P7 --> O2',
    '  O2 --> P8',
    '}',
    '@endfpd',
].join('\n');

test('a double-click opens the sub-process of an operator, the path leads back', async ({
    page,
}) => {
    await page.locator('input[type="file"]').setInputFiles({
        name: 'levels.fpd',
        mimeType: 'text/plain',
        buffer: Buffer.from(DECOMPOSED_SOURCE),
    });

    const svg = page.locator('svg[aria-label="FPD process diagram"]');
    const drawn = () =>
        svg
            .locator('[data-element-id]')
            .evaluateAll((nodes) =>
                nodes.map((node) => node.getAttribute('data-element-id') ?? '').sort(),
            );
    const path = page.locator('nav[aria-label="Sub-process path"]');

    // Top level: only what is outside the blocks, the detailed operator is marked.
    await expect.poll(drawn).toEqual(['O1', 'O2', 'P1', 'P7', 'P8']);
    await expect(svg.locator('[data-decomposed="true"]')).toHaveCount(1);
    await expect(path).toHaveCount(0);

    // Into O1: its own elements plus the states it consumes and produces.
    await svg.locator('[data-element-id="O1"]').dblclick();
    await expect.poll(drawn).toEqual(['O1a', 'O1b', 'P1', 'P7', 'Z1']);
    await expect(path).toContainText('Levels');
    await expect(path).toContainText('O1 Storing');

    // An operator without a sub-process opens nothing.
    await svg.locator('[data-element-id="O1a"]').dblclick();
    await expect.poll(drawn).toEqual(['O1a', 'O1b', 'P1', 'P7', 'Z1']);

    // One level further down.
    await svg.locator('[data-element-id="O1b"]').dblclick();
    await expect.poll(drawn).toEqual(['O1b1', 'O1b2', 'P7', 'Z1', 'Z2']);
    await expect(path).toContainText('O1b Holding');

    // Back over the path, one step and then to the top.
    await path.getByRole('button', { name: 'O1 Storing' }).click();
    await expect.poll(drawn).toEqual(['O1a', 'O1b', 'P1', 'P7', 'Z1']);
    await path.getByRole('button', { name: 'Levels' }).click();
    await expect.poll(drawn).toEqual(['O1', 'O2', 'P1', 'P7', 'P8']);
    await expect(path).toHaveCount(0);
});

test('sub-processes survive AutomationML export and import', async ({ page }) => {
    const importThroughToolbar = async (name: string, content: string): Promise<void> => {
        const [fileChooser] = await Promise.all([
            page.waitForEvent('filechooser'),
            page.locator('button[aria-label="Import FPD or XML file"]').click(),
        ]);
        await fileChooser.setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
    };
    const exportThroughMenu = async (label: string): Promise<string> => {
        await page.locator('button[aria-label="Export diagram"]').click();
        await page.locator('ul[role="menu"]').waitFor({ state: 'visible' });
        const [download] = await Promise.all([
            page.waitForEvent('download', { timeout: 10_000 }),
            page.locator(`li[role="menuitem"] >> text=${label}`).click(),
        ]);
        const stream = await download.createReadStream();
        const chunks: Buffer[] = [];
        for await (const chunk of stream) chunks.push(chunk as Buffer);
        return Buffer.concat(chunks).toString('utf-8');
    };
    const svg = page.locator('svg[aria-label="FPD process diagram"]');
    /** Boxes of the drawn elements, by id. */
    const drawing = async (): Promise<Record<string, string>> =>
        svg.locator('[data-element-id]').evaluateAll((nodes) => {
            const out: Record<string, string> = {};
            for (const node of nodes) {
                const box = (node as SVGGraphicsElement).getBBox();
                out[node.getAttribute('data-element-id')!] = [box.x, box.y, box.width, box.height]
                    .map((n) => n.toFixed(0))
                    .join(' ');
            }
            return out;
        });
    const ids = async (): Promise<string[]> => Object.keys(await drawing()).sort();

    await importThroughToolbar('levels.fpd', DECOMPOSED_SOURCE);
    await expect.poll(ids).toEqual(['O1', 'O2', 'P1', 'P7', 'P8']);
    const top = await drawing();
    await svg.locator('[data-element-id="O1"]').dblclick();
    await expect.poll(ids).toEqual(['O1a', 'O1b', 'P1', 'P7', 'Z1']);
    const inner = await drawing();

    // The whole model is exported, whichever level is shown.
    const aml = await exportThroughMenu('AutomationML');
    await expect(page.locator('.toast--warning')).toHaveCount(0);
    expect(
        aml.match(/RefBaseSystemUnitPath="VDI_FPD_SystemUnitClassLib\/FPD_Process"/g),
    ).toHaveLength(3);

    // Back in: the top level is shown again, the blocks are there, drawn as before.
    await importThroughToolbar('levels.aml', aml);
    await expect.poll(ids).toEqual(['O1', 'O2', 'P1', 'P7', 'P8']);
    await expect(page.locator('.error-panel--warning')).toHaveCount(0);
    expect(await drawing()).toEqual(top);
    await svg.locator('[data-element-id="O1"]').dblclick();
    await expect.poll(ids).toEqual(['O1a', 'O1b', 'P1', 'P7', 'Z1']);
    expect(await drawing()).toEqual(inner);
    await svg.locator('[data-element-id="O1b"]').dblclick();
    await expect.poll(ids).toEqual(['O1b1', 'O1b2', 'P7', 'Z1', 'Z2']);

    // And out again: the same document.
    const undated = (text: string): string => text.replace(/LastWritingDateTime="[^"]*"/, '');
    expect(undated(await exportThroughMenu('AutomationML'))).toBe(undated(aml));

    // VDI 3682 XML holds the top level only, and says so.
    const xml = await exportThroughMenu('VDI 3682 XML');
    expect(xml).not.toContain('O1a');
    await expect(page.locator('.toast--warning')).toContainText(
        'Sub-processes are not written to VDI 3682 XML',
    );
});
