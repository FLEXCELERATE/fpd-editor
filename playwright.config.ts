import { defineConfig } from '@playwright/test';

// The tests run against the dev server. With E2E_TARGET=preview they run
// against the production build instead, where the Content-Security-Policy of
// index.html applies as written (the dev server relaxes it, see vite.config.ts).
const preview = process.env.E2E_TARGET === 'preview';
const port = preview ? 4173 : 5173;
const serve = preview
    ? 'pnpm --filter fpd-editor-frontend build && pnpm --filter fpd-editor-frontend preview --port 4173 --strictPort'
    : 'pnpm --filter fpd-editor-frontend dev';

export default defineConfig({
    testDir: './e2e',
    timeout: 30_000,
    retries: process.env.CI ? 2 : 0,
    use: {
        baseURL: `http://localhost:${port}`,
        headless: true,
        screenshot: 'only-on-failure',
        // For environments that bring their own Chromium instead of the one
        // Playwright downloads.
        launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
            ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
            : {},
    },
    projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
    webServer: {
        // The app needs the built core and nothing else.
        command: `pnpm --filter @fpd-editor/core build && ${serve}`,
        port,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
    },
});
