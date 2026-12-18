# Third-Party Licenses

What the project ships contains the following third-party software. Their
licenses require attribution when redistributing.

## Libraries in every build

`@fpd-editor/core` is part of the web app, of the VS Code extension and of the
`fpd` command line, and brings these along:

### pdf-lib

- **License:** MIT
- **URL:** https://github.com/Hopding/pdf-lib
- **Copyright:** Copyright (c) 2019 Andrew Dillon

### @pdf-lib/standard-fonts

- **License:** MIT
- **URL:** https://github.com/Hopding/standard-fonts
- **Copyright:** Copyright (c) 2018 Andrew Dillon

### @pdf-lib/upng

- **License:** MIT
- **URL:** https://github.com/Hopding/upng
- **Copyright:** Copyright (c) 2017 Photopea

### pako

- **License:** MIT AND Zlib
- **URL:** https://github.com/nodeca/pako
- **Copyright:** Copyright (C) 2014-2017 by Vitaly Puzrin and Andrei Tuputcyn

### tslib

- **License:** 0BSD
- **URL:** https://github.com/microsoft/tslib
- **Copyright:** Copyright (c) Microsoft Corporation.

## Libraries in the web app

### React, React DOM, scheduler

- **License:** MIT
- **URL:** https://github.com/facebook/react
- **Copyright:** Copyright (c) Facebook, Inc. and its affiliates.

### Monaco Editor

- **License:** MIT
- **URL:** https://github.com/microsoft/monaco-editor
- **Copyright:** Copyright (c) 2016 - present Microsoft Corporation

### @monaco-editor/react, @monaco-editor/loader, state-local

- **License:** MIT
- **URL:** https://github.com/suren-atoyan/monaco-react
- **Copyright:** Copyright (c) 2018-2021 Suren Atoyan

### loose-envify, js-tokens

- **License:** MIT
- **URL:** https://github.com/zertosh/loose-envify, https://github.com/lydell/js-tokens
- **Copyright:** Copyright (c) 2015 Andres Suarez; Copyright (c) 2014-2025 Simon Lydell

## Embedded data

### VDI_FPD Domain Library for AutomationML

- **Repository:** https://github.com/hsu-aut/aml-graphical-description-languages
- **License:** MIT
- **Copyright:** Copyright (c) 2026 Helmut-Schmidt-University - Institute of Automation
- **Note:** The class libraries of `VDI_FPD_DomainLibrary_v0.7.aml` are embedded unchanged in
  `packages/core/src/aml/amlLibraries.ts` and written into every AutomationML export. The files
  `Showcase-*.aml` under `packages/core/src/aml/__tests__/fixtures/` are test data from
  https://github.com/hsu-aut/AMLFPB.js (MIT, same copyright holder).
- **Reference:** H. Nabizada, R. Drath, F. Gehlhoff, A. Fay, "An AutomationML Domain Library for
  the Formalized Process Description", arXiv:2606.03691.

## Formats

The VDI 3682 XML export follows the schema of the HSU Hamburg
(https://github.com/hsu-aut/IndustrialStandard-XSD-VDI3682, MIT). The schema itself
is not part of this repository.

- **Reference:** H. Nabizada, T. Jeleniewski, A. Köcher, A. Fay, "Vorschlag für eine
  XML-Repräsentation der Formalisierten Prozessbeschreibung nach VDI/VDE 3682", 17. Fachtagung EKA, 2022.

## Development tools

Build, test and lint tools (TypeScript, Vite, Vitest, Playwright, ESLint, Prettier,
esbuild, Turborepo, Changesets and what they depend on) are used while developing and
are not part of anything the project ships. `pnpm licenses list` prints the license
of each.
