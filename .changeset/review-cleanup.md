---
'@fpd-editor/core': minor
'@fpd-editor/cli': minor
'fpd-editor-frontend': minor
'fpd-vscode-extension': minor
---

Fixes and clean-up after a review of the whole repository.

Fixed: two technical resources of one process operator (or of operators in one row) no longer lie on top of each other. Element ids such as `constructor` or `toString` no longer crash the layout. Labels can hold quotes and backslashes: `\"` and `\\` are read back as they are written, so exporting no longer grows a label or produces text the parser rejects. A flow between two systems that is written inside a `system` block is drawn once. A declaration with a duplicate id takes its block with it instead of spilling the block's content into the level around it. Importing VDI 3682 XML turns ids that FPD text cannot hold (`a-1`, `4711`, a keyword) into ones it can and says so; the XML export says that it writes all systems into one. `fpd render` never overwrites its input file and replaces a file of another kind only with `--force`. Element ids of the form `system_1` are now refused, because the editor numbers systems this way.

Changed: errors and warnings are one type (`Diagnostic`, with line and column) from the parser through to the editors; the checks of the VS Code extension now come from the same parser and validator as the preview instead of a second implementation, and name connections as they are written (`P1 --> O1`) with their line. SVG and PDF are drawn from one description of the diagram. The web app exports PDF through the same code as the extension and the command line (one page per level).

Removed: the REST backend (`@fpd-editor/backend`), which nothing used; jsPDF and svg2pdf.js from the web app; the reader for `#fpd=` share links, for which there was no writer.
