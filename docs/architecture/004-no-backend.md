# ADR-004: No Backend

## Status

Accepted. Supersedes [ADR-003](003-typescript-backend.md).

## Context

ADR-003 replaced the Python backend with a Fastify server that wrapped `@fpd-editor/core`
in REST endpoints. Since then every client came to run the core itself: the web app in
the browser, the VS Code extension in its extension host, and the `fpd` command line in
Node. Nothing called the server any more. It still had to be built, tested, linted and
kept up to date, and it brought the only network-facing dependencies of the repository
(fastify and its plugins, zod), which were the source of every runtime finding of
`pnpm audit`.

## Decision

Remove `packages/backend`. Programmatic use goes through the `fpd` command line or
through `@fpd-editor/core` directly.

The XSD schema of the HSU Hamburg, which the Python backend used to validate XML, is no
longer a submodule of the repository either: no code read it. The XML exporter names the
schema it follows.

## Consequences

- No server to deploy or to secure; documents never leave the machine of the user
- One implementation of every operation, in `@fpd-editor/core`
- Whoever needs an HTTP interface wraps the core in a few lines of their own
- XML files are not validated against the XSD on import or export
