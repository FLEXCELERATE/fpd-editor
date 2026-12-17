---
'@fpd-editor/core': minor
'@fpd-editor/backend': minor
'@fpd-editor/cli': minor
'fpd-editor-frontend': minor
'fpd-vscode-extension': minor
---

Add decomposition: a process operator can be detailed by a sub-process, written as a block directly after it (`process_operator O1 "Storing" { … }`). The states the operator consumes and produces are used inside under their own ids; blocks can be nested. Each level is a diagram of its own: operators with a sub-process carry a mark, a double-click opens the level and a path above the diagram leads back, in the web app and in the VS Code preview. AutomationML export and import carry all levels (`refObj`/`refProcess` after the VDI_FPD library, readable by the FPD plugin; files with decomposition from the plugin and the reference mapper are imported as blocks). PDF export from the CLI and VS Code has one page per level, `fpd render --level <operator>` draws a single sub-process, and the VDI 3682 XML export, which holds the top level only, says so.
