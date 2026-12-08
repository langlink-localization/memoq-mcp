# memoq-mcp (`@langlink/memoq-mcp`)

[中文说明](./README.zh-CN.md)

A local Windows **Model Context Protocol (MCP)** server for **memoQ Desktop (10 / 11 / 12)**, compatible with **Codex CLI**, **Claude Code**, **Cursor**, **WorkBuddy**, **ZCode**, and **Trae**.

## New in 0.3.0: Edit translations directly in memoQ

Open a document in memoQ and ask WorkBuddy or another connected AI assistant to polish existing translations, standardize names, or fix QA findings in bulk. **Edits go straight into the open document. You can skip the manual Pre-translate step.**

> In this document, restore the source spelling of names inside 【】 in the translations. Keep the brackets, existing tags, and surrounding text. Apply the edits directly in memoQ.

After sending the request, switch back to memoQ and keep the editor in the foreground while it writes.

The assistant reads the target document and segments first. If Preview connects without a document, the tool refreshes once. If it still cannot see the document, select a target segment in memoQ. If you already tried that, ask the assistant for the connection diagnostics. The tool skips segments whose translations differ from the expected text and reads back each edit to verify it.

## Features

- **Live Preview Read & Focus**: Read active or paginated document segments (including glued Views) and jump memoQ editor focus to any segment.
- **Translation, Proofreading & Polishing**: Stage 1–200 segments per batch as drafts, iterate on translator comments in multiple rounds, and keep inline `<span data-mqitag>` tags intact.
- **Deterministic QA & Terminology**: Run 24 built-in QA rules, CSV/TBX glossary checks, up to 20 custom rules (`required` / `forbidden` / `maxLength`), and export reports to Excel, CSV, or HTML.
- **Local Review Workbench**: Inspect drafts side-by-side, edit translations, leave revision comments, and approve segments for memoQ Pre-translate.

## Installation

Requires **Windows**, **Node.js >= 22**, and **memoQ Desktop (10 / 11 / 12)**.

### Codex CLI

```bash
codex mcp add memoq -- npx -y @langlink/memoq-mcp@latest
```

### Claude Code

```bash
claude mcp add --scope user --transport stdio memoq -- npx -y @langlink/memoq-mcp@latest
```

### WorkBuddy

1. On the Windows desktop running memoQ, open **Connectors → Custom connectors → Configure MCP** in WorkBuddy.
2. Merge `memoq` into the displayed `mcpServers` object and save. For an upgrade, update its `command` and `args`, keeping its `env`, other settings, and other connectors.
3. Enable `memoq` and verify that it appears without a red failure status. Open a memoQ document in Preview. In a new local WorkBuddy session, ask it to call `memoq_status` and confirm the Preview connection and active document.

```json
{
  "mcpServers": {
    "memoq": {
      "command": "npx",
      "args": ["-y", "--prefer-online", "@langlink/memoq-mcp@latest"]
    }
  }
}
```

The CLI also accepts the exact file path shown by **Configure MCP**.

```bash
npx -y @langlink/memoq-mcp@latest config --client workbuddy --config-path "<path shown by WorkBuddy>" --write
```

Without `--config-path`, it writes only when it can identify the active config file. Otherwise it prints the entry to paste in WorkBuddy. If the list stays empty, check that the displayed file contains `memoq` under `mcpServers`. If the entry shows **Connection closed**, use **Copy log** on that entry and check the first startup error for Node, `npx`, npm download, or MCP initialization. WorkBuddy's diagnostics can check conversation network errors separately.

### Other MCP Clients (Cursor / ZCode / Trae)

Generate or write configuration automatically:

```bash
npx -y @langlink/memoq-mcp@latest config --client codex
npx -y @langlink/memoq-mcp@latest config --client claude
npx -y @langlink/memoq-mcp@latest config --client all
```

## First-Time memoQ Setup (Optional for Preview, Required for Pre-translate)

Preview reading, segment focus, and QA work immediately with no plugin required. To write staged translations into memoQ via **Pre-translate**:

1. Ask your agent to run `memoq_setup_plan` (read-only diagnosis of your memoQ directory, plugin DLL, and planned changes).
2. Review the target paths and confirm installation (`memoq_setup_apply` with `action: "install", confirmed: true`). This installs `MemoQ.AI.Hub.Plugin.dll` from [memoq-ai-hub](https://github.com/langlink-localization/memoq-ai-hub) with SHA-256 verification.
3. Restart **memoQ Desktop**.
4. In memoQ, open **Resource Console → MT settings → Create new** (`My Computer`), enable **memoQ AI Hub**, verify `Gateway Base URL` is `http://127.0.0.1:5271`, and enable **Pre-translation / Match and Patch / Send best fuzzy TM match / Self-learning MT**.
5. Enable the resource in **Options → Default resources → MT settings** (and **Project home → Settings → MT settings** for existing projects).

## Tools (16)

| Tool | Type | Description |
| :--- | :--- | :--- |
| `memoq_status` | Read | Check Preview connection, document counts, port `5271` status, DLL status, staged counts, and `reviewUrl`/`reviewLink`. |
| `memoq_list_documents` | Read | Paginated list (`offset` / `nextOffset`) of open memoQ documents and glued Views cached in Preview. |
| `memoq_get_active_segment` | Read | Read the active segment, neighbor context, focused ranges, and `mappingCertain`. |
| `memoq_get_document_segments` | Read | Paginated read (`offset` / `nextOffset`) of cached Preview segments with filters. |
| `memoq_focus_segment` | Write | Jump memoQ editor selection to a specific `previewPartId`. |
| `memoq_apply_edits` | Write | Apply reviewed text replacements in an open memoQ target. Checks the document, part, old text and observed result. |
| `memoq_stage_translations` | Write | Stage 1–200 draft translations with inline tag protection (`confirmed: true` required if `status: "approved"`). |
| `memoq_list_staged` | Read | Paginated list (`offset` / `nextOffset`) of staged entries, statuses, and bounded revision history. |
| `memoq_approve_staged` | Write | Release staged translations to memoQ Pre-translate or retract to `draft` (`confirmed: true` and explicit scope or `all: true`). |
| `memoq_qa_rules` | Read | List all 24 deterministic QA rule IDs, severities, categories, and asset requirements. |
| `memoq_qa_document` | Read | Run deterministic QA rules, custom rules, glossary checks (confined to `MEMOQ_REVIEW_ROOT`), MQM scoring, and paginated segments. |
| `memoq_clear_staged` | Destructive | Permanently delete staged entries and revision history (`confirmed: true`). |
| `memoq_get_confirmed_translations` | Read | Read translator-confirmed segments written back by memoQ `StoreTranslation`. |
| `memoq_get_recent_mt_requests` | Read | Inspect recent Pre-translate misses, inline-tag segments, and fuzzy TM hints. |
| `memoq_setup_plan` | Read | Read-only diagnosis of memoQ installations, DLL candidates, and `plannedChanges` (with optional setup wizard). |
| `memoq_setup_apply` | Destructive | Install or uninstall the memoQ MT plugin DLL (`confirmed: true`). |

## Development

Requires **Node.js >= 22.13** and **pnpm 12**.

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm package:memoq-mcp
```

To rebuild the Windows `.NET 4.8` helper (`MemoQ.Bridge.Helper.exe`):

```powershell
pnpm build:memoq-helper
```

## Security & License

- Security details: [SECURITY.md](./SECURITY.md)
- License: [MIT](./LICENSE)


### Verify an upgrade

Use `npm view @langlink/memoq-mcp dist-tags.latest` to identify the public release. For a reproducible installation, generate the recipe with `config --client codex --pinned <version>`. After restarting the connector, compare the target with the MCP handshake and `memoq_status.connector.mcpVersion`. Record the bridge name, bridge version, comparison and presence of the target tool separately. WorkBuddy acceptance includes enabling the connector and checking the tool in a new local GUI session.
