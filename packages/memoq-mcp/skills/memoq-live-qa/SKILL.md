---
name: memoq-live-qa
description: Read live source/target segments and document context from memoQ Desktop via Preview pipe, run deterministic QA (built-in rules, custom rules, terminology), apply direct edits, and jump memoQ focus to flagged segments.
whenToUse: The user asks to check, proofread, polish, QA, directly edit, or inspect the active segment or document currently open in memoQ Desktop.
---

# memoQ 实时校对、润色与普通 QA（memoq-live-qa）

使用本地 Preview 通道读取当前 memoQ 编辑器内容——**无需安装 MT DLL、无需提权**。

## 能力与边界

- **连接与文档诊断**：`memoq_status` 返回 Preview 状态、文档计数（`documentCounts`）、`reviewLink` 与 `desktopEditing`；`memoq_list_documents` 分页列出打开文档与拼接视图；`memoq_get_document_segments` 按需分页拉取（支持 `limit` 最大 `500`）。
  - 直写或检查前读取目标文档与句段；若刷新后仍为 `waiting_for_document`，报告“本次写入 0 句”，请用户切回目标文档并点击译文句段；若已试过，仅汇报 `desktopEditing` 诊断摘要。
- **活动句段边界（`mappingCertain`）**：使用 `memoq_get_active_segment` 时必须检查 `mappingCertain`；若为 `false`，明确告知用户无法唯一确定当前段，不要猜测。
- **确定性 QA 与规则发现**：先用 `memoq_qa_rules` 发现可用规则 ID，再用 `memoq_qa_document` 执行 24 条确定性规则、CSV/TBX 术语表（受 `MEMOQ_REVIEW_ROOT` 与无符号链接约束）及最多 20 条 `customRules`。
  - 本工具不内置自动 AI 放行裁决；需要质量门禁时由用户自定标准，并以覆盖率（`coverage`）和实际结果如实汇报。
- **标签差异**：Preview 通道默认传递 `Minimal` 纯文本，不包含 `<span data-mqitag>` 内联标签；涉及标签回填请结合 `memoq_get_recent_mt_requests` 获取完整 HTML 标签。
- **定位与直接写回**：用 `memoq_focus_segment` 定位复核句段；用户要求直接修改译文时，用 `memoq_apply_edits`（每次限定单文档，携带 `previewPartId`、`expectedSource`、`expectedTarget` 与唯一匹配 `oldText`/`newText`，避开内联对象，单句删除显式传空 `newText`）。按 `counts` 如实分开报告 `applied`、`already_applied`、`conflict`、`unverified` 与 `not_attempted`，并在冲突或未核实时重读编辑器后调整。
