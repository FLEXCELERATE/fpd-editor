---
'@fpd-editor/core': minor
'@fpd-editor/backend': minor
'@fpd-editor/cli': minor
'fpd-editor-frontend': minor
'fpd-vscode-extension': minor
---

Add AutomationML export and import after the VDI_FPD domain library (Nabizada, Drath et al.), readable by the AutomationML Editor and its FPD plugin. The export carries the drawing (positions, ports, waypoints) and writes a flow between two systems as `refObj` between the two states. A new optional `layout` block in the FPD text keeps imported positions and connection paths; everything it does not mention is still laid out automatically. Decomposition and characteristics are not imported yet.
