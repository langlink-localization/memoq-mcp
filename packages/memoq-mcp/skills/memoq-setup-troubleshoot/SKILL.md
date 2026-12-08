---
name: memoq-setup-troubleshoot
description: Guide the user through safe Agent-assisted memoQ MT DLL discovery and confirm-before-copy setup, port 5271 coexistence with memoQ AI Hub, and Preview pipe troubleshooting without scary scripts.
whenToUse: The user asks how to connect memoQ, install the memoQ plugin DLL, or reports memoQ connection, port 5271, or Preview errors.
---

# memoQ 连接器安装与排错（memoq-setup-troubleshoot）

## 目标

安全诊断 memoQ Desktop Preview 通道、端口 `5271` 占用与 `MemoQ.AI.Hub.Plugin.dll` 安装状态，并在用户明确确认后完成无脚本受控安装或卸载。

## 工具能力（按需组合，无固定调用顺序）

- `memoq_status`：诊断 Preview 状态（`preview.state` / `connected` / `lastError`）、端口 5271 归属（`port5271Owner`）与插件集成状态（`integration.status` / `canReuseExisting`）。
- `memoq_setup_plan`：只读探测 memoQ 安装目录、`MemoQ.AI.Hub.Plugin.dll` / `.zip` 候选、`ClientDevConfig.xml` 变更计划与端口 5271 状态；仅在需要浏览器界面时传 `openWizard: true`。
- `memoq_setup_apply`：执行 `install` 或 `uninstall`；未本地提供安装包时，安装阶段仅通过 HTTP Range 拉取约 150 KB 的 DLL 片段（含 `.NET 4.8` 系统代理回退）并校验 SHA-256。

## 硬性边界

- **禁止 PowerShell 脚本**：严禁向用户输出 `powershell -ExecutionPolicy Bypass` 等提权命令或让用户在终端执行未签名脚本。
- **Preview 免安装**：仅使用 Preview 读/跳转（`memoq_get_active_segment`、`memoq_get_document_segments`、`memoq_focus_segment`）时无需安装 DLL 或提权。
- **复用已安装 DLL**：若 `integration.canReuseExisting === true`，直接复用本机已有兼容 DLL，无需重复安装。
- **先计划、后确认、再写入（confirm-before-copy）**：禁止跳过用户确认直接修改 `Addins` 或 `ClientDevConfig.xml`。必须先调用 `memoq_setup_plan`，向用户列出 `plan.plannedChanges`（源文件与 SHA-256——复制保留原文件、目标 `<memoqRoot>\Addins\MemoQ.AI.Hub.Plugin.dll` 并清除 MOTW、`ClientDevConfig.xml` `.bak` 备份与 `LoadUnsignedPlugins` 合并、是否触发 `requiresElevation` UAC），仅在用户明确回复确认后调用 `memoq_setup_apply` 并传 `confirmed: true`。
- **端口 5271 共存**：若 `port5271Owner === "memoq-ai-hub"`，Preview 不受影响；如需启用暂存/本地网关，让用户在「暂时关闭 `memoQ AI Hub`」或「在插件 Options 与 `MEMOQ_BRIDGE_PORT` 改用 `5272`」之间二选一。
- **首次 memoQ MT 资源配置**：DLL 安装后需**重启 memoQ Desktop**（仅启动时扫描 `Addins`）；可参考工具返回的 `firstTimeResourceSteps` / `nextSteps` 在 **Resource Console → MT settings → Create new**（`My Computer` → **memoQ AI Hub**，`http://127.0.0.1:5271`，`Enable Gateway`，`BothFormattingAndTags`）并在 **Options → Default resources** 与 **Project home → Settings → MT settings** 中启用。
- **Preview 无文本排查**：memoQ 仅在打开具体文档时推送 Preview（停留在项目仪表盘不会推送）；无目标预览的过滤器仍可正常读取原文。
