---
'@fpd-editor/core': minor
'@fpd-editor/backend': minor
'@fpd-editor/cli': minor
'fpd-editor-frontend': minor
'fpd-vscode-extension': minor
---

Add characteristics (VDI 3682 Part 2) for states, process operators and technical resources: `characteristic P2 "Temperature" = 80 "°C"`, with an optional block for short name, version, determination, representivity, validity limits, actual values and the relational element. AutomationML export writes them as attributes of the library type `FPD_Characteristic`, and import reads them, including those in files of the reference mapper; the warning that characteristics were left out is gone. Syntax highlighting in the web app and in VS Code knows the new statement.
