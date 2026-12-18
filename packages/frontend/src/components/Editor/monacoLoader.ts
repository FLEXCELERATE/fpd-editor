/**
 * Make @monaco-editor/react use the monaco-editor package that is bundled
 * with the app. By default its loader fetches Monaco from a CDN at run time,
 * which fails offline and under the Content-Security-Policy of index.html.
 */

import * as monaco from 'monaco-editor';
import { loader } from '@monaco-editor/react';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';

// FPD is tokenized on the main thread (Monarch), so the plain editor worker
// is the only one the app needs.
self.MonacoEnvironment = {
    getWorker: () => new editorWorker(),
};

loader.config({ monaco });
