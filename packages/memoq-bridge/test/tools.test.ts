import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as z from "zod/v4";
import {
  BridgeHttpClient,
  CONTRACT_VERSION,
  MEMOQ_FIRST_TIME_RESOURCE_STEPS,
  MEMOQ_QA_RULE_CATALOG,
  ROUTES,
  createMemoqTools,
  startBridgeRuntime,
} from "../src/index.ts";

function validateOutput(tool: { outputSchema?: Record<string, z.ZodType> }, value: unknown, label: string): void {
  assert.ok(tool.outputSchema, `${label} must define outputSchema`);
  const parsed = z.object(tool.outputSchema).safeParse(value);
  assert.equal(
    parsed.success,
    true,
    `${label} outputSchema validation failed: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`,
  );
}

test("createMemoqTools exports the 15 optimized tools with accurate annotations, schemas, and boundary invariants", async () => {
  const root = mkdtempSync(join(tmpdir(), "memoq-tools-opt-"));
  const dataDir = join(root, "data");
  const reviewRoot = join(root, "review-root");
  const outsideDir = join(root, "outside");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(reviewRoot, ".langlink"), { recursive: true });
  mkdirSync(join(reviewRoot, "assets"), { recursive: true });
  mkdirSync(outsideDir, { recursive: true });

  const glossaryInside = join(reviewRoot, "assets", "terms.csv");
  const glossaryOutside = join(outsideDir, "outside-terms.csv");
  const glossarySymlink = join(reviewRoot, "assets", "terms-link.csv");
  writeFileSync(glossaryInside, "source,target,forbidden\nCurio,珍奇,false\n", "utf8");
  writeFileSync(glossaryOutside, "source,target,forbidden\nSecret,秘密,false\n", "utf8");
  writeFileSync(
    join(reviewRoot, ".langlink", "manifest.json"),
    JSON.stringify({
      version: 1,
      sourceLang: "eng",
      targetLang: "zho-CN",
      assets: [{ kind: "tb", format: "csv", path: "assets/terms.csv", enabled: true }],
    }),
    "utf8",
  );
  let symlinkCreated = false;
  try {
    symlinkSync(glossaryInside, glossarySymlink);
    symlinkCreated = true;
  } catch {
    // Symlink creation may require Developer Mode on Windows.
  }

  const runtime = await startBridgeRuntime({
    preferredPort: 0,
    startPreview: false,
    writeDaemonFile: false,
    dataDir,
  });

  runtime.previewClient.ingestEventForTest?.({
    type: "status",
    state: "connected",
    connected: true,
    previewToolId: "test-tools-opt",
  });
  runtime.previewClient.ingestEventForTest?.({
    type: "content_update",
    parts: [
      {
        documentId: "doc-1",
        documentName: "alpha.xliff",
        sourceLanguage: "eng",
        targetLanguage: "zho-CN",
        previewPartId: "doc-1::p1",
        sourceText: "Open Curio",
        targetText: "",
        order: 0,
      },
      {
        documentId: "doc-1",
        documentName: "alpha.xliff",
        sourceLanguage: "eng",
        targetLanguage: "zho-CN",
        previewPartId: "doc-1::p2",
        sourceText: "Close Curio",
        targetText: "关闭物品",
        order: 1,
      },
      {
        documentId: "doc-2",
        documentName: "beta.xliff",
        sourceLanguage: "eng",
        targetLanguage: "zho-CN",
        previewPartId: "doc-2::p1",
        sourceText: "Save file",
        targetText: "",
        order: 0,
      },
    ],
  });
  runtime.previewClient.ingestEventForTest?.({
    type: "highlight_change",
    activeParts: [{ documentId: "doc-1", previewPartId: "doc-1::p1", sourceFocusedRange: { startIndex: 0, length: 4 } }],
  });

  let wizardLaunched = 0;
  let applyInstallCalls = 0;
  let applyUninstallCalls = 0;

  const toolsList = createMemoqTools({
    packageRoot: root,
    dataDir,
    reviewRoot,
    getBridgeClient: async () => runtime.client,
    getPort: () => runtime.actualPort,
    launchSetup: async () => {
      wizardLaunched += 1;
      return "http://127.0.0.1:45678/setup?token=wizard";
    },
    buildInstallPlan: () => ({
      platform: "win32",
      operation: "copy",
      preservesOriginalSource: true,
      readyToInstall: true,
      alreadyInstalled: false,
      canReuseExisting: false,
      blockers: [],
      expectedPluginDllName: "MemoQ.AI.Hub.Plugin.dll",
      expectedPluginVersion: "1.0.7.0",
      expectedSha256: "ABC",
      acceptedSha256s: ["ABC"],
      recommendedMemoqRoot: "D:\\memoQ\\memoQ-12",
      installations: [],
      discoveredDlls: [],
      selectedDllCandidate: null,
      willDownloadFromRelease: false,
      downloadUrl: "https://example.com/plugin.zip",
      firstTimeResourceSteps: [...MEMOQ_FIRST_TIME_RESOURCE_STEPS],
      plannedChanges: {
        sourceDllPath: "D:\\Downloads\\MemoQ.AI.Hub.Plugin.dll",
        sourceKind: "dll",
        targetDllPath: "D:\\memoQ\\memoQ-12\\Addins\\MemoQ.AI.Hub.Plugin.dll",
        clientDevConfigPath: "C:\\ProgramData\\MemoQ\\ClientDevConfig.xml",
        clientDevConfigAction: "backup_and_merge",
        removesLegacyDll: false,
        removesMotw: true,
        requiresElevation: true,
        expectedSha256: "ABC",
      },
    }),
    installPlugin: async (opts) => {
      assert.equal(opts?.confirmed, true);
      applyInstallCalls += 1;
      return {
        ok: true,
        operation: "copy",
        preservesOriginalSource: true,
        sourceAsset: {
          path: opts?.dllPath ?? "D:\\Downloads\\MemoQ.AI.Hub.Plugin.dll",
          sha256: "ABC",
          version: "1.0.7.0",
          source: "explicit",
          verified: true,
        },
        result: {
          ok: true,
          action: "install",
          memoqRoot: opts?.memoqRoot ?? "D:\\memoQ\\memoQ-12",
          dllTarget: "D:\\memoQ\\memoQ-12\\Addins\\MemoQ.AI.Hub.Plugin.dll",
          dllSha256: "ABC",
        },
        integration: {
          platform: "win32",
          status: "installed",
          canReuseExisting: true,
          expectedPluginDllName: "MemoQ.AI.Hub.Plugin.dll",
          expectedPluginVersion: "1.0.7.0",
          expectedPluginSha256: "ABC",
          clientDevConfig: { path: "C:\\ProgramData\\MemoQ\\ClientDevConfig.xml", exists: true, loadUnsignedPluginsEnabled: true },
          installations: [],
          helperAvailable: true,
          helperPath: "helper.exe",
        },
        nextSteps: [...MEMOQ_FIRST_TIME_RESOURCE_STEPS],
      };
    },
    uninstallPlugin: async (opts) => {
      assert.equal(opts?.confirmed, true);
      applyUninstallCalls += 1;
      return {
        ok: true,
        result: { ok: true, action: "uninstall", memoqRoot: opts?.memoqRoot ?? "D:\\memoQ\\memoQ-12" },
        integration: {
          platform: "win32",
          status: "not_installed",
          canReuseExisting: false,
          expectedPluginDllName: "MemoQ.AI.Hub.Plugin.dll",
          expectedPluginVersion: "1.0.7.0",
          expectedPluginSha256: "ABC",
          clientDevConfig: { path: "C:\\ProgramData\\MemoQ\\ClientDevConfig.xml", exists: false, loadUnsignedPluginsEnabled: false },
          installations: [],
          helperAvailable: true,
          helperPath: "helper.exe",
        },
      };
    },
  });

  const byName = new Map(toolsList.map((tool) => [tool.name, tool]));

  try {
    assert.deepEqual(Array.from(byName.keys()).sort(), [
      "memoq_apply_edits",
      "memoq_approve_staged",
      "memoq_clear_staged",
      "memoq_focus_segment",
      "memoq_get_active_segment",
      "memoq_get_confirmed_translations",
      "memoq_get_document_segments",
      "memoq_get_recent_mt_requests",
      "memoq_list_documents",
      "memoq_list_staged",
      "memoq_qa_document",
      "memoq_qa_rules",
      "memoq_setup_apply",
      "memoq_setup_plan",
      "memoq_stage_translations",
      "memoq_status",
    ]);
    assert.equal(byName.has("memoq_open_review"), false);
    assert.equal(byName.has("memoq_setup"), false);

    for (const tool of toolsList) {
      assert.ok(tool.title);
      assert.ok(tool.description);
      assert.ok(tool.annotations);
      assert.ok(tool.outputSchema, `${tool.name} must have outputSchema`);
      for (const [key, field] of Object.entries(tool.inputSchema.shape)) {
        assert.ok((field as { description?: string }).description, `${tool.name}.${key} needs description`);
      }
    }

    assert.equal(byName.get("memoq_status")?.annotations.readOnlyHint, true);
    assert.equal(byName.get("memoq_list_documents")?.annotations.readOnlyHint, true);
    assert.equal(byName.get("memoq_get_active_segment")?.annotations.readOnlyHint, true);
    assert.equal(byName.get("memoq_focus_segment")?.annotations.readOnlyHint, false);
    assert.equal(byName.get("memoq_focus_segment")?.annotations.idempotentHint, true);
    assert.equal(byName.get("memoq_approve_staged")?.annotations.readOnlyHint, false);
    assert.equal(byName.get("memoq_approve_staged")?.annotations.idempotentHint, false);
    assert.equal(byName.get("memoq_qa_rules")?.annotations.readOnlyHint, true);
    assert.equal(byName.get("memoq_setup_plan")?.annotations.readOnlyHint, true);
    assert.equal(byName.get("memoq_setup_plan")?.annotations.openWorldHint, false);
    assert.equal(byName.get("memoq_setup_apply")?.annotations.destructiveHint, true);
    assert.equal(byName.get("memoq_setup_apply")?.annotations.openWorldHint, true);

    // 1. memoq_status: compact diagnostic + reviewUrl/reviewLink, no documents array, no setupHint
    const statusRes = (await byName.get("memoq_status")!.execute({})) as Record<string, unknown>;
    validateOutput(byName.get("memoq_status")!, statusRes, "memoq_status");
    assert.equal("documents" in statusRes, false);
    assert.equal("setupHint" in statusRes, false);
    assert.equal("warning" in statusRes, false);
    assert.equal("note" in statusRes, false);
    assert.equal((statusRes.documentCounts as { total: number; previewOpen: number }).total, 2);
    assert.equal((statusRes.documentCounts as { total: number; previewOpen: number }).previewOpen, 2);
    assert.ok(String(statusRes.reviewUrl).includes("/review?token="));
    assert.ok(String(statusRes.reviewLink).includes(String(statusRes.reviewUrl)));

    // 2. memoq_list_documents: offset/limit/nextOffset pagination, no tip prose
    const docsPage1 = (await byName.get("memoq_list_documents")!.execute({ offset: 0, limit: 1 })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_list_documents")!, docsPage1, "memoq_list_documents page 1");
    assert.equal("tip" in docsPage1, false);
    assert.equal(docsPage1.total, 2);
    assert.equal(docsPage1.nextOffset, 1);
    const docsPage2 = (await byName.get("memoq_list_documents")!.execute({ offset: 1, limit: 1 })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_list_documents")!, docsPage2, "memoq_list_documents page 2");
    assert.equal(docsPage2.nextOffset, null);

    // 3. memoq_get_active_segment & memoq_get_document_segments
    const activeRes = (await byName.get("memoq_get_active_segment")!.execute({ contextBefore: 1, contextAfter: 1, settleMs: 0 })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_get_active_segment")!, activeRes, "memoq_get_active_segment");
    assert.equal(activeRes.mappingCertain, true);

    const segsRes = (await byName.get("memoq_get_document_segments")!.execute({ documentId: "doc-1" })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_get_document_segments")!, segsRes, "memoq_get_document_segments");

    // 4. memoq_focus_segment returns structured { ok: false, error } without throwing
    const focusFail = (await byName.get("memoq_focus_segment")!.execute({ previewPartId: "doc-1::p1" })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_focus_segment")!, focusFail, "memoq_focus_segment");
    assert.equal(focusFail.ok, false);
    assert.match(String(focusFail.error ?? ""), /not running/iu);

    // 5. memoq_stage_translations: approved requires confirmed: true; draft needs no second getStatus() or nextStep
    await assert.rejects(
      () => byName.get("memoq_stage_translations")!.execute({
        status: "approved",
        items: [{ documentId: "doc-1", sourceLanguage: "eng", targetLanguage: "zho-CN", sourceText: "Open Curio", targetText: "打开珍奇" }],
      }),
      /confirmed: true/u,
    );
    await assert.rejects(
      () => byName.get("memoq_stage_translations")!.execute({
        items: [{ documentId: "doc-1", sourceLanguage: "eng", targetLanguage: "zho-CN", sourceText: "Open Curio", targetText: "打开珍奇", status: "approved" }],
      }),
      /confirmed: true/u,
    );
    const stagedDraft = (await byName.get("memoq_stage_translations")!.execute({
      items: [
        { documentId: "doc-1", sourceLanguage: "eng", targetLanguage: "zho-CN", sourceText: "Open Curio", targetText: "打开珍奇" },
        { documentId: "doc-2", sourceLanguage: "eng", targetLanguage: "zho-CN", sourceText: "Save file", targetText: "保存文件" },
      ],
    })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_stage_translations")!, stagedDraft, "memoq_stage_translations");
    assert.equal("nextStep" in stagedDraft, false);
    assert.equal(stagedDraft.stagedCount, 2);

    const stagedApproved = (await byName.get("memoq_stage_translations")!.execute({
      status: "approved",
      confirmed: true,
      items: [{ documentId: "doc-2", sourceLanguage: "eng", targetLanguage: "zho-CN", sourceText: "Save file", targetText: "保存文件" }],
    })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_stage_translations")!, stagedApproved, "memoq_stage_translations approved");

    // 6. memoq_list_staged: typed outputSchema & bounded includeHistory
    const entryId = (stagedDraft.entryIds as string[])[0]!;
    for (let i = 2; i <= 8; i += 1) {
      await runtime.client.updateStaged({ id: entryId, targetText: `打开珍奇 v${i}`, editedBy: "tester" });
    }
    const listNoHist = (await byName.get("memoq_list_staged")!.execute({ documentId: "doc-1" })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_list_staged")!, listNoHist, "memoq_list_staged");
    assert.equal("history" in ((listNoHist.items as Array<Record<string, unknown>>)[0] ?? {}), false);

    const listWithHist = (await byName.get("memoq_list_staged")!.execute({ documentId: "doc-1", includeHistory: true })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_list_staged")!, listWithHist, "memoq_list_staged with history");
    assert.equal(listWithHist.historyTruncated, true);
    assert.equal(((listWithHist.items as Array<{ history: unknown[] }>)[0]?.history.length ?? 0), 5);

    // 7. memoq_approve_staged: requires confirmed: true AND explicit scope (ids/documentId/all: true)
    await assert.rejects(() => byName.get("memoq_approve_staged")!.execute({ documentId: "doc-1" }), /confirmed: true/u);
    await assert.rejects(() => byName.get("memoq_approve_staged")!.execute({ confirmed: true }), /all: true/u);
    const approveDoc = (await byName.get("memoq_approve_staged")!.execute({ documentId: "doc-1", confirmed: true })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_approve_staged")!, approveDoc, "memoq_approve_staged document");
    assert.equal("nextStep" in approveDoc, false);
    assert.equal(approveDoc.scope, "document");
    const approveAll = (await byName.get("memoq_approve_staged")!.execute({ all: true, status: "draft", confirmed: true })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_approve_staged")!, approveAll, "memoq_approve_staged all");
    assert.equal(approveAll.scope, "all");
    assert.equal(approveAll.status, "draft");

    // 8. memoq_qa_rules
    const qaRulesRes = (await byName.get("memoq_qa_rules")!.execute({})) as { rules: Array<{ ruleId: string }> };
    validateOutput(byName.get("memoq_qa_rules")!, qaRulesRes, "memoq_qa_rules");
    assert.equal(qaRulesRes.rules.length, MEMOQ_QA_RULE_CATALOG.length);

    // 9. memoq_qa_document: segment pagination & MEMOQ_REVIEW_ROOT/symlink confinement
    const qaSegPage1 = (await byName.get("memoq_qa_document")!.execute({
      scope: "memoq",
      allDocuments: true,
      includeSegments: true,
      segmentOffset: 0,
      segmentLimit: 2,
      projectDir: ".",
    })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_qa_document")!, qaSegPage1, "memoq_qa_document page 1");
    assert.equal((qaSegPage1.segments as unknown[]).length, 2);
    assert.equal(qaSegPage1.segmentOffset, 0);
    assert.equal(qaSegPage1.nextSegmentOffset, 2);
    assert.ok((qaSegPage1.glossary as { entriesCount: number }).entriesCount >= 1);

    const qaSegPage2 = (await byName.get("memoq_qa_document")!.execute({
      scope: "memoq",
      allDocuments: true,
      includeSegments: true,
      segmentOffset: 2,
      segmentLimit: 2,
      glossaryPath: "assets/terms.csv",
    })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_qa_document")!, qaSegPage2, "memoq_qa_document page 2");
    assert.equal((qaSegPage2.segments as unknown[]).length, 1);
    assert.equal(qaSegPage2.nextSegmentOffset, null);

    await assert.rejects(
      () => byName.get("memoq_qa_document")!.execute({ glossaryPath: glossaryOutside }),
      /outside/iu,
    );
    await assert.rejects(
      () => byName.get("memoq_qa_document")!.execute({ glossaryPath: "../outside/nonexistent.csv" }),
      /outside/iu,
    );
    await assert.rejects(
      () => byName.get("memoq_qa_document")!.execute({ projectDir: outsideDir }),
      /outside/iu,
    );
    if (symlinkCreated) {
      await assert.rejects(
        () => byName.get("memoq_qa_document")!.execute({ glossaryPath: glossarySymlink }),
        /Symlinks are not allowed/u,
      );
    }

    // 10. memoq_get_confirmed_translations & memoq_get_recent_mt_requests (with real StoreTranslation & missed MT data)
    const storeResp = await fetch(`${runtime.gateway.baseUrl}${ROUTES.mtStoreTranslations}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contractVersion: CONTRACT_VERSION,
        sourceLanguage: "eng",
        targetLanguage: "zho-CN",
        translations: [{ index: 0, sourceText: "Save file", targetText: "保存文件。" }],
      }),
    });
    assert.equal(storeResp.status, 200);

    const confirmedRes = (await byName.get("memoq_get_confirmed_translations")!.execute({})) as Record<string, unknown>;
    validateOutput(byName.get("memoq_get_confirmed_translations")!, confirmedRes, "memoq_get_confirmed_translations");
    assert.equal((confirmedRes.items as unknown[]).length, 1);

    const missResp = await fetch(`${runtime.gateway.baseUrl}${ROUTES.mtTranslate}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contractVersion: CONTRACT_VERSION,
        sourceLanguage: "eng",
        targetLanguage: "zho-CN",
        requestType: "Plaintext",
        metadata: { documentId: "doc-1" },
        segments: [{ index: 0, text: 'Click <span data-mqitag="0">OK</span>.', plainText: "Click OK.", tmSource: "Click Cancel.", tmTarget: "点击取消。" }],
      }),
    });
    assert.equal(missResp.status, 200);

    const recentRes = (await byName.get("memoq_get_recent_mt_requests")!.execute({ onlyWithTags: true })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_get_recent_mt_requests")!, recentRes, "memoq_get_recent_mt_requests");
    assert.equal("nextStep" in recentRes, false);
    assert.equal((recentRes.items as unknown[]).length, 1);
    assert.equal((recentRes.deduplicatedMissed as unknown[]).length, 1);
    assert.equal(recentRes.unresolvedCount, 1);

    const statusWithMiss = (await byName.get("memoq_status")!.execute({})) as Record<string, unknown>;
    validateOutput(byName.get("memoq_status")!, statusWithMiss, "memoq_status with miss");
    assert.equal(statusWithMiss.hasAttentionItems, true);

    // 11. memoq_setup_plan (openWizard defaults false) & memoq_setup_apply (requires confirmed: true)
    const planDefault = (await byName.get("memoq_setup_plan")!.execute({})) as Record<string, unknown>;
    validateOutput(byName.get("memoq_setup_plan")!, planDefault, "memoq_setup_plan default");
    assert.equal(wizardLaunched, 0);
    assert.equal("memoqResourceSetupSteps" in planDefault, false);
    assert.equal("nextStep" in planDefault, false);
    assert.equal("message" in planDefault, false);

    const planWithWizard = (await byName.get("memoq_setup_plan")!.execute({ openWizard: true })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_setup_plan")!, planWithWizard, "memoq_setup_plan wizard");
    assert.equal(wizardLaunched, 1);
    assert.equal(planWithWizard.url, "http://127.0.0.1:45678/setup?token=wizard");

    await assert.rejects(
      () => byName.get("memoq_setup_apply")!.execute({ action: "install", memoqRoot: "D:\\memoQ\\memoQ-12" }),
      /confirmed: true/u,
    );
    assert.equal(applyInstallCalls, 0);

    const applyInstallRes = (await byName.get("memoq_setup_apply")!.execute({
      action: "install",
      confirmed: true,
      memoqRoot: "D:\\memoQ\\memoQ-12",
    })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_setup_apply")!, applyInstallRes, "memoq_setup_apply install");
    assert.equal(applyInstallCalls, 1);
    assert.equal("memoqResourceSetupSteps" in applyInstallRes, false);

    const applyUninstallRes = (await byName.get("memoq_setup_apply")!.execute({
      action: "uninstall",
      confirmed: true,
      memoqRoot: "D:\\memoQ\\memoQ-12",
    })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_setup_apply")!, applyUninstallRes, "memoq_setup_apply uninstall");
    assert.equal(applyUninstallCalls, 1);

    // 12. memoq_clear_staged
    const clearRes = (await byName.get("memoq_clear_staged")!.execute({ confirmed: true })) as Record<string, unknown>;
    validateOutput(byName.get("memoq_clear_staged")!, clearRes, "memoq_clear_staged");
    assert.equal(clearRes.removed, 2);
  } finally {
    await runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("BridgeHttpClient handles legacy bridge responses for focusSegment, listPreviewDocuments, and runQa segment pagination", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    const parsed = new URL(url);
    if (parsed.pathname === "/bridge/preview/focus") {
      return Response.json({ ok: false, error: "Preview pipe not connected" }, { status: 400 });
    }
    if (parsed.pathname === "/bridge/preview/documents") {
      return Response.json({
        previewConnected: true,
        documents: [{ documentId: "d1" }, { documentId: "d2" }, { documentId: "d3" }],
      });
    }
    if (parsed.pathname === "/bridge/qa/run") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { maxIssues?: number };
      return Response.json({
        summary: { totalIssues: 1 },
        issues: [{ segmentId: "s1" }].slice(0, body.maxIssues ?? 25),
        segments: [{ segmentKey: "s1" }, { segmentKey: "s2" }, { segmentKey: "s3" }],
        reviewUrl: "http://127.0.0.1/review",
      });
    }
    return Response.json({});
  });

  const client = new BridgeHttpClient("http://127.0.0.1:5271", "tok");
  const focus = await client.focusSegment({ previewPartId: "p1" });
  assert.deepEqual(focus, { ok: false, error: "Preview pipe not connected" });

  const docs1 = await client.listPreviewDocuments({ offset: 0, limit: 2 });
  assert.equal(docs1.total, 3);
  assert.equal(docs1.nextOffset, 2);
  assert.equal(docs1.documents.length, 2);
  const docs2 = await client.listPreviewDocuments({ offset: 2, limit: 2 });
  assert.equal(docs2.nextOffset, null);
  assert.equal(docs2.documents.length, 1);

  const qa = await client.runQa({ includeSegments: true, segmentOffset: 1, segmentLimit: 1 });
  assert.equal(qa.segmentOffset, 1);
  assert.equal(qa.nextSegmentOffset, 2);
  assert.deepEqual(qa.segments, [{ segmentKey: "s2" }]);
});
