# @fpd-editor/cli

## 0.3.0

### Minor Changes

- 3bb57db: Add decomposition: a process operator can be detailed by a sub-process, written as a block directly after it (`process_operator O1 "Storing" { … }`). The states the operator consumes and produces are used inside under their own ids; blocks can be nested. Each level is a diagram of its own: operators with a sub-process carry a mark, a double-click opens the level and a path above the diagram leads back, in the web app and in the VS Code preview. AutomationML export and import carry all levels (`refObj`/`refProcess` after the VDI_FPD library, readable by the FPD plugin; files with decomposition from the plugin and the reference mapper are imported as blocks). PDF export from the CLI and VS Code has one page per level, `fpd render --level <operator>` draws a single sub-process, and the VDI 3682 XML export, which holds the top level only, says so.

### Patch Changes

- Updated dependencies [3bb57db]
    - @fpd-editor/core@0.6.0

## 0.2.0

### Minor Changes

- 4cd9310: Add AutomationML export and import after the VDI_FPD domain library (Nabizada, Drath et al.), readable by the AutomationML Editor and its FPD plugin. The export carries the drawing (positions, ports, waypoints) and writes a flow between two systems as `refObj` between the two states. A new optional `layout` block in the FPD text keeps imported positions and connection paths; everything it does not mention is still laid out automatically. Decomposition and characteristics are not imported yet; import and export say what they left out, in the web app and in VS Code as well as on the command line.

### Patch Changes

- Updated dependencies [4cd9310]
    - @fpd-editor/core@0.5.0

## 0.1.0

### Minor Changes

- d80bece: Add the `fpd` CLI (`check`, `render`, `import`) so AI agents can write, edit, validate and export FPDs in any project. It ships as an AI skill (`SKILL.md` plus the bundled CLI) with the VS Code extension.

    The XML importer now restores usages (`PO <..> TR`) from the per-element `<usages>` references the exporter writes; before, every usage was dropped when re-importing an exported XML file.

### Patch Changes

- Updated dependencies [d80bece]
- Updated dependencies [f5fb6de]
    - @fpd-editor/core@0.4.1
