# Text-Based FPD Editor

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-React-3178C6.svg)](https://www.typescriptlang.org/)
[![VDI 3682](https://img.shields.io/badge/Standard-VDI%203682-009688.svg)](https://www.vdi.de/mitgliedschaft/vdi-richtlinien/details/vdivde-3682-blatt-1-formalisierte-prozessbeschreibungen-konzept-und-grafische-darstellung)

A text-based editor for creating **VDI 3682 Formalized Process Descriptions** (FPD diagrams) using a PlantUML-inspired syntax. Write FPD code on the left, see the rendered SVG diagram on the right — in real time.

[![fpd-editor demo](media/demo.gif)](#demo)

> **Built and maintained by [FLEXCELERATE Solutions GmbH](https://www.flexcelerate-solutions.com)** — a Dresden-based engineering company specializing in modular process automation (MTP per VDI/VDE/NAMUR 2658 / PNO MTP, modularization per VDI 2776) for the chemical and pharmaceutical industries. FLEXCELERATE uses the fpd-editor internally for MTP development and modularization projects and provides it as open source to support the adoption of VDI 3682 across the process industry.

---

## Why This Tool Exists

[VDI 3682](https://www.vdi.de/mitgliedschaft/vdi-richtlinien/details/vdivde-3682-blatt-1-formalisierte-prozessbeschreibungen-konzept-und-grafische-darstellung) defines a standardized way to describe processes as directed graphs of **process operators**, **states** (products, energy, information), and **technical resources**. Formalized Process Descriptions (FPDs) provide an unambiguous, tool-independent representation of process functionality — a prerequisite for modular plant engineering per [VDI 2776](https://www.vdi.de/richtlinien/details/vdi-2776-blatt-1-verfahrenstechnische-anlagen-modulare-anlagen-grundlagen-und-planung-modularer-anlagen) and for developing Module Type Packages (MTP) per [VDI/VDE/NAMUR 2658](https://www.vdi.de/richtlinien/details/vdivde-2658-blatt-1-automatisierungstechnisches-engineering-modularer-anlagen-in-der-prozessindustrie-allgemeines-konzept-und-schnittstellen) / [PNO MTP](https://www.profibus.de/mtp-module-type-package).

In practice, FPDs serve as the bridge between process engineering and automation engineering: they capture _what_ a process module does (its functional description) before defining _how_ it is automated (the MTP interface). This makes VDI 3682 a foundational standard in the modular automation ecosystem alongside ISA-88 procedural models.

Until now, there has been no dedicated, freely available tool for creating VDI 3682 diagrams. The fpd-editor fills this gap: type a text description, get a standards-compliant diagram instantly — without proprietary software or complex CAE suites.

### Use Cases

- **Process engineering teams** documenting modular plant designs per VDI 2776
- **Automation engineers** creating FPDs as input for MTP development (VDI/VDE/NAMUR 2658)
- **ISA-88 recipe engineers** visualizing batch process structures before implementation
- **Researchers and students** learning VDI 3682 formalized process descriptions

---

## Project Structure

```
fpd-editor/
├── packages/
│   ├── core/               @fpd-editor/core — shared parser, layout, renderer, exporters
│   ├── frontend/           React + Vite web UI (Monaco editor, SVG diagram)
│   ├── vscode-extension/   VS Code extension with language support + preview
│   └── cli/                @fpd-editor/cli — `fpd` command line, bundled into the VS Code extension's AI skill
├── tooling/
│   ├── tsconfig/           Shared TypeScript configs
│   ├── eslint-config/      Shared ESLint config
│   └── prettier-config/    Shared Prettier config
├── docs/
│   ├── architecture/       Architecture Decision Records (ADRs)
│   └── examples/           Example .fpd files
└── media/                  Screenshots and icons
```

## Getting Started

### Prerequisites

- Node.js 22.12+
- [pnpm](https://pnpm.io/) 10+

### Install & Build

```bash
pnpm install
pnpm turbo build
```

### Development

```bash
cd packages/frontend && pnpm dev    # Vite dev server on http://localhost:5173
```

The web app runs `@fpd-editor/core` in the browser: there is no server behind
it, and documents never leave your machine. For scripted use there is the
[`fpd` command line](#ai-skill-cli).

### Testing & Linting

```bash
pnpm turbo test       # Run all unit tests
pnpm test:e2e         # Run end-to-end tests (Playwright, requires Chromium)
pnpm turbo lint       # Lint all packages
pnpm format:check     # Check formatting
```

The E2E tests start the dev servers automatically, open a headless Chromium browser, and verify the full user workflow (editing, diagram rendering, export, import, undo/redo, zoom). To run them with a visible browser for debugging:

```bash
pnpm test:e2e --headed
```

> On first run, install the Playwright browser with `npx playwright install chromium`.

## VS Code Extension

The FPD VS Code extension provides syntax highlighting, IntelliSense, diagnostics, and a live diagram preview. It runs on its own; there is no server to start.

**Install from Marketplace:**
Search for "FPD" in the VS Code Extensions panel, or visit the [Visual Studio Marketplace](https://marketplace.visualstudio.com/publishers/FLEXCELERATE).

See [packages/vscode-extension/README.md](packages/vscode-extension/README.md) for details.

### Building & Publishing the Extension

```bash
# Build core and the CLI (the extension bundles both), then package a .vsix
pnpm turbo build --filter=fpd-vscode-extension
cd packages/vscode-extension
pnpm run package
pnpm exec vsce package --no-dependencies
```

> `--no-dependencies` is required because `vsce` uses `npm` internally, which doesn't resolve pnpm workspace dependencies.

Publishing is done by the release workflow, not by hand: a change that should be released carries a changeset (`pnpm changeset`); on `main` the workflow opens a "version packages" pull request, and merging that one builds the extension, creates the GitHub release and publishes to the Marketplace. See [packages/vscode-extension/PACKAGING.md](packages/vscode-extension/PACKAGING.md).

## AI Skill (CLI)

The `fpd` CLI lets AI agents such as Claude Code or GitHub Copilot write, edit, validate and export FPDs in any project — no editor needed. The agent writes the `.fpd` text; the CLI checks it and renders SVG, PDF, VDI 3682 XML or AutomationML. A skill file (`SKILL.md`) teaches the agent the syntax and the VDI 3682 rules.

The skill and the bundled CLI ship with the VS Code extension, which copies them into your project (see [VS Code Extension](#vs-code-extension) → AI Skill). Requires Node.js 20+. Then just ask, e.g. _"Create an FPD for the dosing module in spec.md"_ or _"Export anlage.fpd as PDF and XML"_.

The CLI also works on its own:

```bash
node packages/vscode-extension/skill/fpd/bin/fpd.mjs check  docs/examples/dosing-module.fpd
node packages/vscode-extension/skill/fpd/bin/fpd.mjs render docs/examples/dosing-module.fpd --format svg,pdf,xml --out-dir out
node packages/vscode-extension/skill/fpd/bin/fpd.mjs import out/dosing-module.xml -o roundtrip.fpd
```

The source lives in `packages/cli` and `packages/vscode-extension/skill/fpd/SKILL.md`; `pnpm turbo build` bundles the CLI into `packages/vscode-extension/skill/fpd/bin/fpd.mjs`.

## Usage

| Panel       | Function                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------- |
| **Left**    | Monaco text editor — write FPD code here                                                  |
| **Right**   | Live SVG diagram preview; double-click a marked process operator to open its sub-process  |
| **Toolbar** | Export (XML, AutomationML, PDF, SVG, PNG, Text) and import FPD, XML or AutomationML files |

The diagram updates automatically as you type.

## FPD Syntax Reference

### Document Structure

```
@startfpd
title "Process Name"

// your elements and connections here

@endfpd
```

- `@startfpd` / `@endfpd` — required document delimiters
- `title "Name"` — set the process name
- `system "Name" { ... }` — group elements inside a system boundary (VDI 3682 system limit)
- `// text` — comment (ignored by parser)

### Element Keywords

Syntax: `keyword <id> "optional label"`

| Keyword              | Category | Description                 |
| -------------------- | -------- | --------------------------- |
| `product`            | State    | Material or good            |
| `energy`             | State    | Energy element              |
| `information`        | State    | Data or control signal      |
| `process_operator`   | Process  | Operation or transformation |
| `technical_resource` | Resource | Machine or equipment        |

An id starts with a letter or `_` and continues with letters, digits and `_`. Keywords cannot be ids, and neither can `system_1`, `system_2`, …: the editor numbers the systems of a document this way.

A label is everything between the quotes on one line. Inside it, `\"` stands for a quote and `\\` for a backslash; any other backslash is just that, so `"C:\temp"` reads as written.

### Placement Annotations

State elements (product, energy, information) can carry an optional placement annotation that controls where they appear relative to the system boundary in the rendered diagram:

| Annotation         | Position                                   |
| ------------------ | ------------------------------------------ |
| `@boundary`        | On the system boundary (default direction) |
| `@boundary-top`    | Top edge of the system boundary            |
| `@boundary-bottom` | Bottom edge of the system boundary         |
| `@boundary-left`   | Left edge of the system boundary           |
| `@boundary-right`  | Right edge of the system boundary          |
| `@internal`        | Inside the system boundary                 |

Usage: `product P1 "Label" @boundary-left`

### Connection Operators

| Operator | Type             | Valid Between                         |
| -------- | ---------------- | ------------------------------------- |
| `-->`    | Flow             | State <-> ProcessOperator             |
| `-.->`   | Alternative Flow | State <-> ProcessOperator             |
| `==>`    | Parallel Flow    | State <-> ProcessOperator             |
| `<..>`   | Usage            | ProcessOperator <-> TechnicalResource |

### Sub-Processes (Decomposition)

A process operator can be detailed by a sub-process: a block written directly after it.

```fpd
system "Module" {
  product P1 "Medium"
  product P7 "Stored Medium"

  process_operator O1 "Storing" {
    product Z1 "Filled Tank"
    process_operator O1a "Filling"
    process_operator O1b "Holding"
    technical_resource T1 "Tank"

    P1 --> O1a
    O1a --> Z1
    Z1 --> O1b
    O1b --> P7
    O1a <..> T1
  }

  P1 --> O1
  O1 --> P7
}
```

- What is declared in the block (`Z1`, `O1a`, `O1b`, `T1`) exists on that level only.
- The states the operator consumes and produces (`P1`, `P7`) are used inside under their own ids. They are the same objects on both levels and are not declared again.
- Inside, a state the operator consumes can only go into a process operator, and a state it produces can only be the result of one. The sub-process has to use everything its operator consumes and produce everything it produces; other states of the outer level cannot be used.
- Blocks can be nested: an operator inside a block can have a block of its own.

Each level is a diagram of its own. An operator with a sub-process carries a small `+` mark; a double-click opens its level, the path above the diagram (or `Esc`) leads back. This works the same in the VS Code preview.

### Characteristics

A characteristic describes an element: a state, a process operator or a technical resource (VDI 3682 Part 2). It is a statement of its own that names the element, so it can stand anywhere after or before the declaration. The short form gives the name, the setpoint value and its unit:

```fpd
product P2 "Hot water"
process_operator O1 "Heating"

characteristic P2 "Temperature" = 80 "°C"
characteristic O1 "Mode" = "automatic"
```

A value is a number or a quoted text. Everything else the standard knows goes into a block after the statement; every line of it is optional:

```fpd
characteristic O1 "Heating rate" = 5 "K/min" {
  short "HeatRate"                        // short name
  version "2.1"                           // default 1.0
  revision "3"                            // default 0
  determination "Specification"           // how the value is determined
  representivity "Setpoint"
  limit "operating range" from 0 to 10    // validity limit; type, from and to are optional
  actual 4.8 "K/min"                      // an actual value; may be repeated
  view "Process"                          // relational element
  model "Linear"
  regulation "DIN 1234"
}
```

Characteristics are not drawn in the diagram. AutomationML export and import carry them.

### Layout Block

The diagram is laid out automatically. A `layout` block pins positions where the drawing has to stay as it is, for example after importing an AutomationML file that was drawn in another tool. Everything the block does not mention is still placed and routed automatically.

```fpd
layout {
  system "Reactor" 100,100 600,400      // x,y width,height
  P1 75,250 50,50                       // x,y width,height
  P1 --> PO1 125,275 200,275 200,300    // every point of the path
}
```

Systems of the same name and connections written alike are taken in their order in the document. Where an earlier one has no entry, `#n` says which one is meant: `system "Cell" #2 900,50 300,300` pins the second system called "Cell". Outside the block, `layout` stays an ordinary word and may be used as an element id.

A sub-process is a drawing of its own and has a section of its own, named after its operator. The first entry is the frame of the sub-process; the states of the outer level have a place of their own in it:

```fpd
layout {
  O1 150,200 150,80                     // the operator on its own level
  O1 {
    O1 100,100 500,600                  // the frame of the sub-process
    P1 275,75 50,50                     // P1 as it stands in the sub-process
    O1a 225,200 150,80
    P1 --> O1a 300,125 300,200
  }
}
```

Remove the block to return to the automatic layout.

## Examples

### Basic Example: Reactor Module

```fpd
@startfpd
title "Reactor Module"

// Declare elements
product P1 "Catalyst Solution"
product P2 "Reactor Product"
energy E1 "Thermal Energy"
information I1 "Temperature"
process_operator PO1 "Reacting"
technical_resource TR1 "Stirred Tank Reactor"

// Connections
P1 --> PO1
E1 --> PO1
I1 --> PO1
PO1 --> P2
PO1 <..> TR1

@endfpd
```

### Industry Example: FLEXCELERATE DosingModule_v01

The following excerpt is based on FLEXCELERATE's DosingModule_v01 — an example dosing module FPD. The full example is available in [docs/examples/dosing-module.fpd](docs/examples/dosing-module.fpd); [docs/examples/dosing-module-decomposed.fpd](docs/examples/dosing-module-decomposed.fpd) is the same module with the operator "Storing" detailed by a sub-process. [docs/examples/dosing-module-three-levels.fpd](docs/examples/dosing-module-three-levels.fpd) shows it on three levels: two coarse steps "Storage" and "Dosing", the operators of the module below them, and "Storing" detailed once more. [docs/examples/heating-characteristics.fpd](docs/examples/heating-characteristics.fpd) is a small example with characteristics.

```fpd
@startfpd
title "DosingModule_v01"

// Input Products
product P1 "Medium A"
product P2 "Medium B"
product P3 "(Inert) Gas"
product P4 "Cleansing Medium"

// Output Products
product P5 "Exhaust Gas"
product P12 "Product"

// Energy
energy E1 "Electrical Energy"

// Information
information I1 "Pressure"
information I2 "Level"
information I5 "Flow"

// Process Operators
process_operator O1 "Storing"
process_operator O2 "Transporting"
process_operator O3 "Circulation"
process_operator O4 "Dosing"

// Connections (excerpt)
P1 --> O1
P2 --> O1
P3 --> O1
P4 --> O1
I1 --> O1
I2 --> O1
O1 --> P5
E1 --> O2
I5 --> O3
O4 --> P12

@endfpd
```

This example demonstrates a typical modular process module as used in pharmaceutical dosing applications: multiple input media are stored, transported, circulated, and dosed — each step represented as a distinct process operator with its associated products, energy, and information flows per VDI 3682.

## VDI 3682 Connection Rules

1. **Flow / Alternative Flow / Parallel Flow** (`-->`, `-.->`, `==>`) — only between **States** (product, energy, information) and **Process Operators**
2. **Usage** (`<..>`) — only between **Process Operators** and **Technical Resources**
3. Direct connections between elements of the same category are **not allowed** (e.g., product -> product or process -> process)

## Export Formats

- **VDI 3682 XML** — Compatible with [HSU Hamburg FPD_Schema.xsd](https://github.com/hsu-aut/IndustrialStandard-XSD-VDI3682). Characteristics are not written; the export says so. Holds the top level only; the export says so when the model has sub-processes
- **AutomationML** — CAEX 3.0 with the [VDI_FPD domain library](https://github.com/hsu-aut/aml-graphical-description-languages) (Nabizada, Drath et al.), readable by the AutomationML Editor and its FPD plugin. Carries the drawing (positions, ports, waypoints); each system is a process in an InstanceHierarchy of its own, and a flow between two systems is written as `refObj` between the two states. What the library has no place for is kept in three attributes of our own, which other tools ignore: `FPDEditor_Placement` (a state's `@boundary…` annotation), `FPDEditor_Flow` (direction, kind and drawn line of a flow between systems) and `FPDEditor_NoSystem` (marks the process that holds the elements standing outside every system). A sub-process is written as a process of its own in the same hierarchy: its `refObj` names the process operator it details, the operator's `refProcess` names it, and the states of the outer level it uses stand in it as copies whose `refObj` names the state they show. On import such a process becomes the block of its operator again and the copies become the states themselves, whether the file was written here, by the FPD plugin or by the reference mapper. A model exported and imported again is unchanged, drawing included. A state can refer to one state of another system only, so a flow between two systems whose states both already refer elsewhere is left out; the export says so (CLI output, a notice in the web app and in VS Code, the `X-FPD-Warnings` response header of the backend). Characteristics are written as attributes of the library type `FPD_Characteristic` and read again; their unique ids are written anew on export, like those of the elements. Import is supported as well, and it says what it left out
- **PDF** — Document export with diagram rendering. From the CLI and VS Code: one page per level, the process first and then each sub-process. From the web app: the level that is shown
- **SVG** — Scalable vector graphic of the diagram: the level that is shown in the web app, the top level from the CLI and VS Code (`fpd render --level <operator>` draws one sub-process)
- **PNG** — Raster image of the level that is shown
- **FPD Text** — Re-export the text representation

## Contributing

Contributions are welcome! Please open an issue to discuss your idea before submitting a pull request.

## About FLEXCELERATE

[FLEXCELERATE Solutions GmbH](https://www.flexcelerate-solutions.com) is an engineering company in Dresden, Germany, specializing in modular process automation for the chemical and pharmaceutical industries. Our core competencies include:

- **MTP development** per VDI/VDE/NAMUR 2658 on 5+ automation platforms
- **ISA-88 recipe engineering** and process orchestration
- **VDI 3682** formalized process descriptions (this tool!)
- **Simulation** and virtual commissioning
- **Modularization consulting** per VDI 2776

FLEXCELERATE is active in NAMUR working groups, ISA 88 and the VDI/VDE/GMA.

**Get in touch:** [info@flexcelerate-solutions.com](mailto:info@flexcelerate-solutions.com) · [Book a consultation](https://www.flexcelerate-solutions.com/en/kontakt) · [LinkedIn](https://www.linkedin.com/company/flexcelerate-solutions)

## License

This project is licensed under the [MIT License](LICENSE).

See [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md) for dependency license attributions.
