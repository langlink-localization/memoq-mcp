---
name: memoq-stage-translate
description: Translate or polish segments from memoQ Desktop using the current agent session and stage them into the local memoQ bridge for Pre-translate pull inside memoQ.
whenToUse: The user asks to translate, pre-translate, or polish segments from memoQ Desktop using this agent.
---

# memoQ 会话翻译暂存闭环（memoq-stage-translate）

采用**「Agent 翻译并暂存 → 译员在 memoQ 点选或 Pre-translate 拉取 → 人工确认回流」**闭环，直接使用当前对话模型与上下文，按需自由组合读取、暂存、QA 与放行工具。

## 能力与硬边界

- **上下文与术语一致性**：可按需调用 `memoq_status`、`memoq_list_documents`、`memoq_get_confirmed_translations`（读取人工确认回流译文）与 `memoq_get_document_segments`（支持最大 `limit: 500` 分页遍历，注意不要漏掉长列表末尾句段）。
- **占位符与内联标签保护**：在 `targetText` 中原样保留 `{var}`、`%s`、伪标签（如 `<CN-Medium>...</>`）与换行 `\n`；遇到复杂 `<span data-mqitag="...">` 标签或 Pre-translate 漏翻时，通过 `memoq_get_recent_mt_requests` 获取完整 HTML 与 TM 提示，并以 `sourceHtml` + `targetHtml` 重新暂存。
- **默认草稿与显式确认门控**：
  - `memoq_stage_translations` 默认以 `status: "draft"` 暂存（支持修订批注多轮迭代）；若直接传入 `status: "approved"` 或通过 `memoq_approve_staged` 放行到 memoQ Pre-translate，必须先向用户确认范围并传入 `confirmed: true`（放行全池需显式传 `all: true`）。
  - `memoq_clear_staged` 与 `memoq_setup_apply` 同样强制要求用户明确确认后传 `confirmed: true`。
- **审校、QA 与插件安装**：`memoq_status`、`memoq_stage_translations` 与 `memoq_qa_document` 均返回本地审校工作台链接 `reviewLink`；按需通过 `memoq_qa_rules` + `memoq_qa_document` 执行确定性检查；未安装插件时用 `memoq_setup_plan` 做只读诊断，用户确认后再用 `memoq_setup_apply` 安装（切勿生成 PowerShell 脚本）。
- **覆盖缺口如实汇报**：放行或检查后核对 `coverage`（`uncoveredPreviewCount` / `draftTotal` / `needsRevisionTotal` / `missedPretranslateCount`），如存在未覆盖或 Pre-translate 未命中句段必须明确提醒用户。
