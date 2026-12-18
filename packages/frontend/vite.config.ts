import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * The dev server puts an inline script into the page (the React refresh
 * preamble), which the Content-Security-Policy of index.html forbids. Allow
 * inline scripts while developing; the build keeps the policy as written.
 */
function devContentSecurityPolicy(): Plugin {
    return {
        name: 'fpd-dev-content-security-policy',
        apply: 'serve',
        transformIndexHtml: (html) =>
            html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
    };
}

export default defineConfig({
    plugins: [react(), devContentSecurityPolicy()],
    server: {
        port: 5173,
    },
});
