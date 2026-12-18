# FPD Language Support for VS Code

> Language support for FPD (Formalized Process Description, VDI 3682) — a text-first approach to process engineering diagrams.

[![Version](https://img.shields.io/visual-studio-marketplace/v/FLEXCELERATE.fpd-vscode-extension)](https://marketplace.visualstudio.com/items?itemName=FLEXCELERATE.fpd-vscode-extension)
[![VS Code](https://img.shields.io/badge/VS%20Code-1.85.0+-green.svg)](<>)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](<>)

## Features

### Syntax Highlighting

Rich syntax highlighting for `.fpd` files with TextMate grammar support:

- **Keywords**: `product`, `energy`, `information`, `process_operator`, `technical_resource`, `system`, `title`, `layout`, `characteristic`
- **Operators**: `-->` (flow), `-.->` (alternative flow), `==>` (parallel flow), `<..>` (usage)
- **Annotations**: `@boundary`, `@boundary-top/-bottom/-left/-right`, `@internal`
- **Block delimiters**: `@startfpd`, `@endfpd`
- **Comments**: `//` line comments
- **Strings**: Double-quoted labels, with the escapes `\"` and `\\`
- **Numbers**: Coordinates and `#2` ordinals in the `layout` block

### IntelliSense & Autocompletion

Smart autocompletion as you type:

- Keywords with snippets and placeholders: the element types, `title`, `system`, `layout`
- Block delimiters and placement annotations
- Connection operators after an identifier

### Real-time Diagnostics

The editor checks the text as you type, with the same parser and validator that draw the preview and write the exports. What they find is underlined in the text and listed in the Problems panel:

- **Errors** (red): the text cannot be read as written, for example an unterminated string, a duplicate ID, a connection to an element that is not defined, or a missing `@endfpd`
- **Warnings** (yellow): the text can be read but breaks a rule of VDI 3682, for example a flow from one state directly to another inside a system, or an element that is connected to nothing

A finding is marked on the word it is about, or on its line. One about the document as a whole (a missing `@endfpd`) is marked on the first line. The preview shows the same findings above the diagram.

### Live Diagram Preview

Side-by-side diagram preview that updates as you type:

- Real-time SVG rendering
- Auto-update on document changes (configurable debounce)
- Visual representation of all element types
- Support for flow, energy, information, and technical connections
- **Hover tooltips** showing element type and ID
- **Double-click to navigate** to the corresponding source line
- **Sub-processes**: a process operator with a sub-process carries a small plus mark; double-click opens it, the path bar above the diagram leads back
- Theme-aware styling

### Export Commands

Export your diagrams in multiple formats via Command Palette (`Ctrl+Shift+P`):

- **FPD: Export SVG** — Scalable vector graphics
- **FPD: Export PDF** — Printable PDF document, one page per level (the process, then each sub-process)
- **FPD: Export VDI 3682 XML** — Structured VDI 3682 XML format (top level only, without sub-processes)
- **FPD: Export AutomationML** — CAEX 3.0 with the VDI_FPD domain library, for the AutomationML Editor
- **FPD: Export FPD Text** — Plain `.fpd` text file

When a format cannot hold everything the text says, the file is still written; a message and the "FPD" output channel say what was left out.

### AI Skill

Let AI agents such as Claude Code, GitHub Copilot or Codex write, edit, validate and export FPDs in your project. The skill (`SKILL.md`) teaches the agent the FPD syntax and the VDI 3682 rules; the bundled `fpd` CLI checks the `.fpd` text and renders SVG, PDF, VDI 3682 XML or AutomationML.

1. Run **FPD: Install AI Skill** from the Command Palette.
2. Pick **Claude Code**, **Other AI agents**, or both.
3. Commit the new folder so your team gets the skill too.
4. Ask in the agent's chat, e.g. _"Create an FPD for the dosing module in spec.md"_.

| Choice          | Folder               | Read by                                         |
| --------------- | -------------------- | ----------------------------------------------- |
| Claude Code     | `.claude/skills/fpd` | Claude Code, GitHub Copilot                     |
| Other AI agents | `.agents/skills/fpd` | GitHub Copilot, Codex, Gemini CLI, Mistral Vibe |

Requires Node.js 20+ on `PATH`; the agent runs the CLI with `node`.

**Updates:** The skill carries the extension version. When you open a project with an older copy, the extension offers to update it; commit the changed files afterwards. Only `SKILL.md` and `bin/fpd.mjs` are written, other files in the folder stay untouched.

## Installation

### From VS Code Marketplace (recommended)

1. Open VS Code
2. Go to Extensions (`Ctrl+Shift+X`)
3. Search for **"FPD"** by FLEXCELERATE
4. Click **Install**

### From VSIX File

1. Download the latest `.vsix` file from the [releases page](https://github.com/FLEXCELERATE/fpd-editor/releases)
2. Open VS Code
3. Press `Ctrl+Shift+P` → "Extensions: Install from VSIX..."
4. Select the downloaded `.vsix` file

### Prerequisites

None. Only the AI skill needs Node.js 20+ (see above).

## Getting Started

### 1. Create Your First FPD File

Create a new file with `.fpd` extension:

```fpd
@startfpd
title "My First Process"

product P1 "Raw Material"
process_operator OP1 "Processing"
product P2 "Final Product"
energy E1 "Heat"
information I1 "Recipe"
technical_resource T1 "Equipment"

P1 --> OP1
OP1 --> P2
E1 ==> OP1
I1 -.-> OP1
T1 <..> OP1

@endfpd
```

### 2. View the Diagram

Click the preview icon in the editor toolbar or press `Ctrl+Shift+P` and run:

```
FPD: Show Preview
```

The diagram preview will open in a side panel and update automatically as you type.

### 3. Export Your Diagram

Press `Ctrl+Shift+P` and run one of the export commands (SVG, PDF, XML, AutomationML, or Text).

## FPD Language Syntax

### Element Types

| Keyword              | Description                   | Example                                 |
| -------------------- | ----------------------------- | --------------------------------------- |
| `product`            | Material or immaterial goods  | `product P1 "Water"`                    |
| `energy`             | Energy flow                   | `energy E1 "Electricity"`               |
| `information`        | Information flow              | `information I1 "Recipe"`               |
| `process_operator`   | Active transformation process | `process_operator PO1 "Mixer"`          |
| `technical_resource` | Equipment/infrastructure      | `technical_resource TR1 "Storage Tank"` |

An ID starts with a letter or `_`, followed by letters, digits and `_`, and is unique in the file. Keywords cannot be IDs, and neither can names of the form `system_1`, `system_2`, …: they are reserved for the systems of a document.

### Labels

A label is a string in double quotes on one line. Two escapes exist: `\"` for a quote and `\\` for a backslash. Every other backslash stands for itself.

```fpd
product P1 "5\" pipe"
technical_resource T1 "C:\plant\tank.cfg"   // read as written
information I1 "ends with a backslash \\"
```

### Connection Operators

| Operator | Type             | Description            | Example        |
| -------- | ---------------- | ---------------------- | -------------- |
| `-->`    | Flow             | Product/material flow  | `P1 --> PO1`   |
| `-.->`   | Alternative flow | Alternative connection | `P9 -.-> O2`   |
| `==>`    | Parallel flow    | Parallel connection    | `E1 ==> PO1`   |
| `<..>`   | Usage            | Equipment connection   | `TR1 <..> PO1` |

### System Blocks

Group related elements into named systems:

```fpd
@startfpd
title "My System"

system "SystemName" {
  product P1 "Input"
  process_operator O1 "Processing"
  product P2 "Output"

  P1 --> O1
  O1 --> P2
}

@endfpd
```

### Sub-Processes (Decomposition)

A block after a process operator details it by a sub-process. States of the level around it are used inside under their own ID and are not declared again. Blocks can be nested.

```fpd
@startfpd
title "Tank Farm"

product P1 "Raw material"
product P2 "Stored material"
process_operator O1 "Storing" {
  product Z1 "Filled tank"
  process_operator O1a "Filling"
  process_operator O1b "Blanketing"

  P1 --> O1a
  O1a --> Z1
  Z1 --> O1b
  O1b --> P2
}

P1 --> O1
O1 --> P2

@endfpd
```

The preview shows one level at a time. AutomationML export and import carry sub-processes in both directions.

### Annotations

| Annotation         | Description                                        |
| ------------------ | -------------------------------------------------- |
| `@boundary`        | Marks system boundary elements                     |
| `@boundary-top`    | Marks a system boundary element on the top edge    |
| `@boundary-bottom` | Marks a system boundary element on the bottom edge |
| `@boundary-left`   | Marks a system boundary element on the left edge   |
| `@boundary-right`  | Marks a system boundary element on the right edge  |
| `@internal`        | Marks internal elements                            |

Usage: `product P1 "Label" @boundary-left`

### Comments

Use `//` for single-line comments:

```fpd
// This is a comment
product P1 "Water"  // Inline comment
```

### Characteristics

A characteristic describes a state, a process operator or a technical resource. It is a statement of its own that names the element:

```fpd
characteristic P2 "Temperature" = 80 "°C"
characteristic O1 "Heating rate" = 5 "K/min" {
  short "HeatRate"
  determination "Specification"
  representivity "Setpoint"
  limit "operating range" from 0 to 10
  actual 4.8 "K/min"
}
```

A value is a number or a quoted text. The block is optional; it also takes `version`, `revision`, `view`, `model` and `regulation`. Characteristics are not drawn; AutomationML export and import carry them.

### Layout Block

The diagram is laid out automatically. A `layout` block pins positions where the drawing has to stay as it is, for example after importing an AutomationML file that was drawn in another tool. Everything the block does not mention is still placed and routed automatically.

```fpd
layout {
  system "Reactor" 100,100 600,400      // x,y width,height
  P1 75,250 50,50                       // x,y width,height
  P1 --> PO1 125,275 200,275 200,300    // every point of the path
}
```

A sub-process has a section of its own, named after its operator. The first entry is the frame of the sub-process:

```fpd
layout {
  O1 {
    O1 100,100 500,600                  // the frame of the sub-process
    O1a 225,200 150,80
  }
}
```

Where several systems share a name, `#n` says which one is meant: `system "Cell" #2 900,50 300,300`. Outside the block, `layout` stays an ordinary word. Remove the block to return to the automatic layout.

## Extension Settings

Configure the extension in VS Code settings (`Ctrl+,`):

| Setting                   | Type      | Default | Description                                         |
| ------------------------- | --------- | ------- | --------------------------------------------------- |
| `fpd.preview.autoUpdate`  | `boolean` | `true`  | Automatically update the preview panel when editing |
| `fpd.preview.updateDelay` | `number`  | `500`   | Debounce delay in ms before updating the preview    |

## Commands

Access these commands via Command Palette (`Ctrl+Shift+P` or `Cmd+Shift+P`):

| Command                    | Description                        |
| -------------------------- | ---------------------------------- |
| `FPD: Show Preview`        | Open live diagram preview panel    |
| `FPD: Export SVG`          | Export diagram as SVG image        |
| `FPD: Export PDF`          | Export diagram as PDF document     |
| `FPD: Export VDI 3682 XML` | Export diagram as VDI 3682 XML     |
| `FPD: Export AutomationML` | Export diagram as AutomationML     |
| `FPD: Export FPD Text`     | Export diagram as FPD text file    |
| `FPD: Install AI Skill`    | Copy the AI skill into the project |

## Troubleshooting

### Preview Not Updating

1. **Check auto-update**: Ensure `fpd.preview.autoUpdate` is enabled
2. **Adjust delay**: Increase `fpd.preview.updateDelay` if updates are too frequent
3. **Reload window**: Press `Ctrl+Shift+P` > "Developer: Reload Window"

### Syntax Highlighting Not Working

1. **Check file extension**: Ensure file has `.fpd` extension
2. **Verify language mode**: Check the language indicator in the bottom-right corner shows "FPD"
3. **Change language**: Click the language indicator and select "FPD" from the list

## Contributing

Found a bug or have a feature request? Please open an issue on our [GitHub repository](https://github.com/FLEXCELERATE/fpd-editor).

## License

MIT License - see [LICENSE](LICENSE) for details.

Copyright (c) 2026 FLEXCELERATE Solutions GmbH
