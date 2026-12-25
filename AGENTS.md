# memoq-mcp

Local Windows MCP server for memoQ Desktop (10 / 11 / 12), structured as a pnpm workspace (`packages/l10n-core`, `packages/memoq-bridge`, `packages/memoq-mcp`).

## Verification

- Typecheck: `pnpm typecheck`
- Unit tests: `pnpm test`
- Build Windows helper: `pnpm build:memoq-helper`
- Package server: `pnpm package:memoq-mcp`

## Boundaries

- Requires Node.js `>=22.13` and `pnpm@12.13.0` (see `package.json` and `.mise.toml`).
- Inherit Org PR/Issue templates from `langlink-tech/.github`; keep root `AGENTS.md` concise.
- Never commit secrets, runtime logs, or local memoQ document data.
