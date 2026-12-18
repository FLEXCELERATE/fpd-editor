---
name: fpd
description: Create, edit, validate and export VDI 3682 Formalized Process Descriptions (FPD, Formalisierte Prozessbeschreibung) as .fpd text with SVG/PDF/XML/AutomationML output. Use when the user wants a process description, Verfahrens- or Prozessbeschreibung, process module / MTP / VDI 2776 module diagram, process operators, states (product, energy, information) or technical resources — or wants to change an existing .fpd file or import a VDI 3682 XML or an AutomationML (.aml) process description. Not for P&ID / R&I flow diagrams, BPMN, or writing MTP manifests or other AutomationML content themselves.
allowed-tools: Bash(node *fpd.mjs*), PowerShell(node *fpd.mjs*)
---

# FPD (VDI 3682)

You write FPD **text**; the bundled CLI validates and renders it. Never write SVG/XML by hand and never read generated SVG/PDF/XML back — the CLI's one-line output is all you need.

CLI: `node "<skill-dir>/bin/fpd.mjs"`, where `<skill-dir>` is the folder of this SKILL.md (`.claude/skills/fpd/` or `.agents/skills/fpd/`); under Claude Code that is `${CLAUDE_SKILL_DIR}`. Requires Node 20+.

```
fpd check  <file.fpd>                                   # validate, one-line summary
fpd render <file.fpd> [--format svg,pdf,xml,aml] [-o <file> | --out-dir <dir>]
                      [--page-size A4|Letter] [--orientation portrait|landscape]
                      [--level <operator>]             # draw one sub-process (svg, pdf)
fpd import <file.xml|file.aml> [-o <file.fpd>] [--force] # VDI 3682 XML or AutomationML -> .fpd
```

Exit 0 = ok (`OK "<title>": … -> <files>`), 1 = FPD errors (`ERROR Line n: …`, nothing written), 2 = bad arguments/file. `WARN` lines are VDI 3682 rule violations — fix them too. Default output is next to the input (`anlage.fpd` → `anlage.svg`).

## Workflow

- **New FPD:** write `<name>.fpd`, run `check`, fix until clean, then `render` (SVG default; add `pdf`/`xml`/`aml` when asked).
- **Small change** ("add operator X between A and B", "move E1 left"): edit only the affected lines with the Edit tool, run `check`, re-`render` the formats that already exist next to the file. Don't rewrite the whole file.
- Keep IDs stable when editing; they are the XML `uniqueIdent`s.
- Run each CLI call as its own Bash command (no `&&`/`;` chains, no `cd`) so one permission rule covers it. `render` already validates, so `check` is only needed when you don't render.

## Syntax

```fpd
@startfpd
title "Reactor Module"

system "Reactor" {
  product P1 "Catalyst Solution" @boundary-left
  product P2 "Reactor Product" @boundary-right
  energy E1 "Thermal Energy" @boundary-top
  information I1 "Temperature"
  process_operator PO1 "Reacting"
  technical_resource TR1 "Stirred Tank Reactor"

  P1 --> PO1
  E1 --> PO1
  I1 --> PO1
  PO1 --> P2
  PO1 <..> TR1
}

@endfpd
```

- Required: `@startfpd` … `@endfpd`. `title "…"` (top level only). `// comment`.
- Element: `<keyword> <ID> "Label"` — keywords `product`, `energy`, `information` (states), `process_operator`, `technical_resource`. IDs unique; declare before use.
- ID: a letter or `_`, then letters, digits, `_`. Not a keyword and not `system_<n>` (`system_1`, …): those ids are reserved for the systems, using one is an error.
- Label: a string on one line. Only two escapes: `\"` (quote) and `\\` (backslash); any other backslash is literal, so `"C:\temp"` is fine as written. Write a quote inside a label as `\"`.
- `system "Name" { … }` = system boundary; several systems allowed.
- State placement (states only): `@boundary`, `@boundary-top|-bottom|-left|-right`, `@internal`.
- `layout { … }` (after an AutomationML import) pins positions and connection paths, e.g. `P1 100,25 50,50`. Don't write one yourself; when you delete or rename an element or connection, delete or rename its line there too. Remove the whole block to get the automatic layout back.
- Decomposition: a block directly after a process operator is its sub-process, `process_operator O1 "Storing" { … }`. See below.
- An older AutomationML import may hold a sub-process as a system of its own, with boundary states named `<ID>_<sub-process>` (e.g. `P7_O1`) tied to the original by a state→state flow outside the system blocks. Leave such a file as it is unless asked to convert it.
- One connection per line, no chaining:

| Operator | Meaning          | Between                              |
| -------- | ---------------- | ------------------------------------ |
| `-->`    | flow             | state → operator or operator → state |
| `-.->`   | alternative flow | same (e.g. pass/fail outputs)        |
| `==>`    | parallel flow    | same (parallel branches)             |
| `<..>`   | usage            | `PO <..> TR` (operator first)        |

## Sub-processes (decomposition)

```fpd
system "Module" {
  product P1 "Medium"
  product P7 "Stored Medium"

  process_operator O1 "Storing" {
    product Z1 "Filled Tank"
    process_operator O1a "Filling"
    process_operator O1b "Holding"

    P1 --> O1a
    O1a --> Z1
    Z1 --> O1b
    O1b --> P7
  }

  P1 --> O1
  O1 --> P7
}
```

- Declare inside the block only what is new on that level (intermediate states, the inner operators, their technical resources). Ids stay unique across the whole file.
- The states the operator consumes and produces on its own level (`P1`, `P7`) are used inside under the same ids. Do **not** declare them again and do not invent copies like `P1_O1`.
- Inside, a consumed state only goes **into** an operator, a produced state only comes **out of** one. Use every consumed state and produce every produced state; no other outer state may appear in the block.
- Keep the operator's own flows on its level (`P1 --> O1`, `O1 --> P7`): they are its interface. When you add an input or output to the operator, use it inside too.
- Blocks nest: an inner operator can have a block of its own. No `system` inside a block.
- Each level is its own diagram. `render` draws the top level as SVG and all levels as PDF pages; `--level O1` draws the sub-process of `O1`. AutomationML holds all levels, VDI 3682 XML the top level only (the CLI says so).
- In a `layout` block a sub-process has its own section `O1 { … }`; the rule above applies there as well (don't write it yourself, keep it in step when you rename or delete).

## Characteristics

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

- `characteristic <element id> "<name>"`, then optionally `= <setpoint> "<unit>"`. A value is a number (`80`, `-2.5`) or a quoted text (`"automatic"`, `"1e-7"`); the unit is always quoted.
- Works for states, process operators and technical resources. Write it on the level where the element is declared, after the declarations. One statement per characteristic; an element can have several.
- The block is optional. Fields, each on its own line: `short`, `version`, `revision`, `determination`, `representivity`, `limit ["<type>"] [from <n>] [to <n>]` (repeatable), `actual <value> ["<unit>"]` (repeatable), `view`, `model`, `regulation`. The opening `{` stands on the line of the statement.
- Only add characteristics the user gave or asked for; do not invent values. They are not drawn in the diagram and do not count as a connection: an element still needs a flow or usage.
- No double quotes inside a text. AutomationML holds characteristics; VDI 3682 XML does not.

## VDI 3682 rules (the validator enforces them)

- Flows only connect a state with a process operator — never state→state or operator→operator inside a system, never to a technical resource.
- Usages only connect a process operator with a technical resource, in the same system.
- Across systems: link a state of one system to a state of another with a flow written **outside** all system blocks; operator↔state flows must not cross systems.
- No duplicate connections.
- Every declared element takes part in at least one flow or usage. Connect a leftover or delete its declaration.

Modelling hints: operators are verbs ("Dosing", "Storing"), states are things/energies/signals, resources are equipment. Inputs on the left/top, outputs on the right, measurements as `information`.
