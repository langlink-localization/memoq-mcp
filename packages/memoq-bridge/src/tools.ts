import { desktopEditSchema, editResultSchema } from "./desktop-edits.ts";
import * as z from "zod/v4";
import { defineSharedTool } from "@langlink/l10n-core/tool";
import { type BridgeHttpClient, probeGatewayPort } from "./daemon.ts";
import {
  DEFAULT_AGENT_QA_PAGE_SIZE,
  MAX_MEMOQ_QA_PAGE_SIZE,
  MAX_MEMOQ_QA_SEGMENT_PAGE_SIZE,
  resolveSafeQaPath,
} from "./qa-runner.ts";
import type { StagedReviewStatus } from "./contract.ts";
import {
  buildPluginInstallPlan,
  executeConfirmedPluginInstall,
  executeConfirmedPluginUninstall,
  getIntegrationStatus,
} from "./dll-installer.ts";
import type { StageTranslationInput } from "./staging-store.ts";

const readinessSchema = z.object({
  cachedDocuments: z.number().int().nonnegative().optional(),
  osRelease: z.string().optional(),
  memoQVersion: z.string().optional(),
  state: z.string(),
  reason: z.string(),
  lastPreviewEvent: z.string().optional(),
  refreshResult: z.string().optional(),
}).optional();

const READ_LOCAL = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE_LOCAL = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const WRITE_IDEMPOTENT_LOCAL = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const DESTRUCTIVE_LOCAL = { ...WRITE_LOCAL, destructiveHint: true } as const;

const count = z.number().int().nonnegative();
const stagedStatusSchema = z.enum(["draft", "approved", "needs_revision"]);
const qaSeveritySchema = z.enum(["critical", "major", "minor", "neutral"]);
const stagedCountsSchema = z.object({ approved: count, draft: count, needsRevision: count });

const DEFAULT_STAGED_LIST_PAGE_SIZE = 50;
const MAX_STAGED_LIST_PAGE_SIZE = 500;
const MAX_STAGED_HISTORY_PAGE_SIZE = 100;
const MAX_STAGED_HISTORY_REVISIONS = 5;
const MAX_STAGED_RESPONSE_BYTES = 180_000;
const DEFAULT_DOCUMENT_LIST_PAGE_SIZE = 50;
const MAX_DOCUMENT_LIST_PAGE_SIZE = 200;

const focusedRangeSchema = z.object({ startIndex: count, length: count }).nullable();
const neighborSegmentSchema = z.object({
  previewPartId: z.string(),
  sourceText: z.string(),
  targetText: z.string(),
});

const stagedRevisionSchema = z.object({
  revision: z.number().int().positive(),
  targetText: z.string(),
  targetHtml: z.string(),
  editedBy: z.string(),
  note: z.string().optional(),
  updatedAt: z.string(),
});

const stagedEntrySchema = z.object({
  id: z.string(),
  documentId: z.string(),
  sourceLanguage: z.string(),
  targetLanguage: z.string(),
  sourceText: z.string(),
  sourceHtml: z.string(),
  targetText: z.string(),
  targetHtml: z.string(),
  hasInlineTags: z.boolean(),
  confidence: z.number(),
  info: z.string(),
  stagedBy: z.string(),
  tagPolicy: z.enum(["protect", "plaintext-fallback"]),
  status: stagedStatusSchema,
  revision: count,
  history: z.array(stagedRevisionSchema).optional(),
  reviewComment: z.string(),
  previewPartId: z.string(),
  hitCount: count,
  createdAt: z.string(),
  updatedAt: z.string(),
});

const qaRuleInfoSchema = z.object({
  ruleId: z.string(),
  code: z.string(),
  severity: qaSeveritySchema,
  defaultEnabled: z.boolean(),
  scope: z.enum(["segment", "document"]),
  requiresTerms: z.boolean(),
  requiresLocale: z.boolean(),
  category: z.enum(["structural", "content", "style"]),
  label: z.string(),
  description: z.string(),
});

const qaSpanSchema = z.object({ start: count, end: count });

const qaIssueSchema = z.object({
  ruleId: z.string(),
  ruleLabel: z.string(),
  category: z.string(),
  severity: qaSeveritySchema,
  origin: z.enum(["deterministic", "custom"]),
  segmentIndex: count,
  segmentNumber: z.number().int().positive(),
  docSegmentNumber: z.number().int().positive().optional(),
  segmentId: z.string(),
  documentId: z.string().optional(),
  documentName: z.string().optional(),
  previewPartId: z.string().optional(),
  stagedId: z.string().optional(),
  stagedStatus: z.string().optional(),
  message: z.string(),
  evidence: z.string(),
  suggestion: z.string().optional(),
  highlights: z.object({
    source: z.array(qaSpanSchema).optional(),
    target: z.array(qaSpanSchema).optional(),
  }).optional(),
  sourceText: z.string(),
  targetText: z.string(),
  memoqTargetText: z.string().optional(),
});

const qaSegmentSnapshotSchema = z.object({
  segmentKey: z.string(),
  segmentIndex: count,
  segmentNumber: z.number().int().positive(),
  docSegmentNumber: z.number().int().positive().optional(),
  documentId: z.string().optional(),
  documentName: z.string().optional(),
  previewPartId: z.string().optional(),
  stagedId: z.string().optional(),
  stagedStatus: z.string().optional(),
  sourceLanguage: z.string().optional(),
  targetLanguage: z.string().optional(),
  sourceText: z.string(),
  targetText: z.string(),
});

const confirmedEntrySchema = z.object({
  sourceLanguage: z.string(),
  targetLanguage: z.string(),
  requestType: z.string(),
  sourceText: z.string(),
  targetText: z.string(),
  storedAt: z.string(),
});

const recentMtRequestSchema = z.object({
  requestId: z.string(),
  receivedAt: z.string(),
  documentId: z.string(),
  projectId: z.string(),
  client: z.string(),
  domain: z.string(),
  subject: z.string(),
  sourceLanguage: z.string(),
  targetLanguage: z.string(),
  requestType: z.string(),
  index: count,
  segmentIndex: count.optional(),
  text: z.string(),
  plainText: z.string(),
  hasInlineTags: z.boolean(),
  tmSource: z.string(),
  tmTarget: z.string(),
  reason: z.string(),
});

const missedMtSummarySchema = z.object({
  key: z.string(),
  documentId: z.string(),
  sourceLanguage: z.string(),
  targetLanguage: z.string(),
  requestType: z.string(),
  text: z.string(),
  plainText: z.string(),
  hasInlineTags: z.boolean(),
  tmSource: z.string(),
  tmTarget: z.string(),
  reason: z.string(),
  reasonLabel: z.string(),
  attempts: count,
  receivedAt: z.string(),
});

interface MemoqToolOptions {
  getBridgeClient(): Promise<BridgeHttpClient>;
  getPort(): number;
  launchSetup(customInstallDir?: string): Promise<string>;
  statusDetails?: (status: Record<string, unknown>) => Promise<Record<string, unknown>>;
  defaultProjectDir?: () => string | undefined;
  reviewRoot?: string;
  packageRoot: string;
  dataDir?: string;
  buildInstallPlan?: typeof buildPluginInstallPlan;
  installPlugin?: typeof executeConfirmedPluginInstall;
  uninstallPlugin?: typeof executeConfirmedPluginUninstall;
}

function summarizeDocumentCounts(status: Record<string, unknown>) {
  const existing = status.documentCounts as
    | {
        total?: number;
        previewOpen?: number;
        stagedOnly?: number;
        activeDocumentId?: string;
        activeDocumentName?: string;
      }
    | undefined;
  if (existing && typeof existing.total === "number") {
    return {
      total: existing.total,
      previewOpen: existing.previewOpen ?? 0,
      stagedOnly: existing.stagedOnly ?? 0,
      activeDocumentId: existing.activeDocumentId ?? "",
      activeDocumentName: existing.activeDocumentName ?? "",
    };
  }
  const docs = Array.isArray(status.documents)
    ? (status.documents as Array<{ fromPreview?: boolean }>)
    : [];
  const previewOpen = docs.filter((doc) => doc.fromPreview).length;
  const preview = status.preview as { activeDocumentId?: string; activeDocumentName?: string } | null | undefined;
  return {
    total: docs.length,
    previewOpen,
    stagedOnly: docs.length - previewOpen,
    activeDocumentId: preview?.activeDocumentId ?? "",
    activeDocumentName: preview?.activeDocumentName ?? "",
  };
}

function boundStagedItems(
  items: Array<Record<string, unknown>>,
  offset: number,
  total: number,
  includeHistory: boolean,
): {
  items: Array<Record<string, unknown>>;
  nextOffset: number | null;
  truncated: boolean;
  historyTruncated: boolean;
} {
  let historyTruncated = false;
  const mapped = items.map((item) => {
    if (!includeHistory) {
      const { history: _history, ...rest } = item;
      return rest;
    }
    const rawHistory = Array.isArray(item.history) ? item.history : [];
    if (rawHistory.length > MAX_STAGED_HISTORY_REVISIONS) {
      historyTruncated = true;
      return { ...item, history: rawHistory.slice(-MAX_STAGED_HISTORY_REVISIONS) };
    }
    return item;
  });

  const bounded: Array<Record<string, unknown>> = [];
  let bytes = 2;
  let truncated = false;
  for (const item of mapped) {
    const serializedBytes = Buffer.byteLength(JSON.stringify(item), "utf8");
    if (bounded.length > 0 && bytes + serializedBytes + 1 > MAX_STAGED_RESPONSE_BYTES) {
      truncated = true;
      break;
    }
    bounded.push(item);
    bytes += serializedBytes + 1;
  }

  const next = offset + bounded.length;
  return {
    items: bounded,
    nextOffset: bounded.length > 0 && next < total ? next : null,
    truncated,
    historyTruncated,
  };
}

export function createMemoqTools(options: MemoqToolOptions) {
  const { packageRoot, getBridgeClient: resolveClient } = options;
  return [
    defineSharedTool(
      "memoq_status",
      {
        title: "Inspect memoQ connection",
        annotations: READ_LOCAL,
        description:
          "Inspect memoQ Desktop integration diagnostics: Preview pipe connection, document counts, port 5271 owner, DLL status, staging/confirmed counts, coverage summary, and Review Workbench URL.",
        inputSchema: {},
        outputSchema: {
          gateway: z.record(z.string(), z.unknown()),
          tool: z.record(z.string(), z.unknown()).nullable().optional(),
          reviewUrl: z.string(),
          reviewLink: z.string().optional(),
          previewConnected: z.boolean(),
          integrationReady: z.boolean(),
          setupRequired: z.boolean(),
          port5271Owner: z.enum(["free", "langlink-memoq-bridge", "memoq-ai-hub", "other"]),
          port5271Conflict: z.boolean(),
          hasAttentionItems: z.boolean(),
          preview: z.record(z.string(), z.unknown()).nullable(),
          documentCounts: z.object({
            total: count,
            previewOpen: count,
            stagedOnly: count,
            activeDocumentId: z.string(),
            activeDocumentName: z.string(),
          }),
          integration: z.record(z.string(), z.unknown()).nullable(),
          staging: z.object({ count: count, counts: stagedCountsSchema, maxStaged: count }),
          confirmed: z.object({ count: count }),
          recentRequests: z.object({ count: count }),
          missedPretranslate: z.object({
            count: count,
            byReason: z.record(z.string(), count),
            items: z.array(z.record(z.string(), z.unknown())),
          }),
          coverage: z.object({
            uncoveredPreviewCount: count,
            uncoveredSamples: z.array(z.record(z.string(), z.unknown())),
            pendingDraftCount: count,
            missedPretranslateCount: count,
            attentionMessage: z.string().optional(),
          }),
          liveConfig: z.record(z.string(), z.unknown()).optional(),
          connector: z.record(z.string(), z.unknown()).optional(),
          gatewayRuntime: z.record(z.string(), z.unknown()).optional(),
          desktopEditing: readinessSchema,
        },
      },
      async (_args, signal) => {
        const client = await resolveClient();
        const status = await client.getStatus(signal);
        const probe = await probeGatewayPort(options.getPort(), undefined, undefined, signal);
        const extra = await options.statusDetails?.(status);
        const { documents: _droppedDocs, ...restStatus } = status;
        const reviewUrl = String(status.reviewUrl ?? "");
        const preview = (status.preview as { connected?: boolean } | null | undefined) ?? null;
        const integ = (status.integration as { status?: string } | null | undefined) ?? null;
        const coverage = (status.coverage as {
          uncoveredPreviewCount?: number;
          pendingDraftCount?: number;
          missedPretranslateCount?: number;
        } | undefined) ?? {};
        const integrationReady = integ?.status === "installed";
        const setupRequired = Boolean(integ?.status && integ.status !== "installed");
        const hasAttentionItems =
          (coverage.uncoveredPreviewCount ?? 0) > 0
          || (coverage.pendingDraftCount ?? 0) > 0
          || (coverage.missedPretranslateCount ?? 0) > 0;
        return {
          ...restStatus,
          ...extra,
          documentCounts: summarizeDocumentCounts(status),
          reviewUrl,
          ...(reviewUrl ? { reviewLink: `[memoQ Review & QA Workbench](${reviewUrl})` } : {}),
          previewConnected: Boolean(preview?.connected),
          integrationReady,
          setupRequired,
          port5271Owner: probe.owner,
          port5271Conflict: probe.owner === "memoq-ai-hub" || probe.owner === "other",
          hasAttentionItems,
        };
      },
    ),

    defineSharedTool(
      "memoq_list_documents",
      {
        title: "List cached memoQ documents",
        annotations: READ_LOCAL,
        description:
          "List cached open memoQ documents and glued Views during this session with per-document segment and staged counts. Use nextOffset to paginate.",
        inputSchema: {
          offset: count.optional().describe("Zero-based offset in cached documents; defaults to 0."),
          limit: z.number().int().min(1).max(MAX_DOCUMENT_LIST_PAGE_SIZE).optional().describe("Maximum documents per page (1-200); defaults to 50."),
        },
        outputSchema: {
          previewConnected: z.boolean(),
          desktopEditing: readinessSchema,
          total: count,
          offset: count,
          limit: count,
          nextOffset: count.nullable(),
          documents: z.array(z.object({
            documentId: z.string(),
            documentName: z.string(),
            importPath: z.string(),
            sourceLanguage: z.string(),
            targetLanguage: z.string(),
            segmentCount: count,
            translatedCount: count,
            untranslatedCount: count,
            isActive: z.boolean(),
            updatedAt: z.string(),
            fromPreview: z.boolean().optional(),
            stagedCounts: z.object({
              approved: count,
              draft: count,
              needsRevision: count,
              total: count,
            }).optional(),
          })),
        },
      },
      async ({ offset, limit }, signal) => {
        const client = await resolveClient();
        return client.listPreviewDocuments(
          {
            offset: offset ?? 0,
            limit: limit ?? DEFAULT_DOCUMENT_LIST_PAGE_SIZE,
          },
          signal,
        );
      },
    ),

    defineSharedTool(
      "memoq_get_active_segment",
      {
        title: "Read active memoQ segment",
        annotations: READ_LOCAL,
        description:
          "Read the active segment currently focused in memoQ Desktop via Preview pipe, including source, target, focused ranges, neighbor context, and mappingCertain flag.",
        inputSchema: {
          contextBefore: z.number().int().min(0).max(20).optional().describe("Number of neighboring segments to include before the focused segment."),
          contextAfter: z.number().int().min(0).max(20).optional().describe("Number of neighboring segments to include after the focused segment."),
          settleMs: z.number().int().min(0).max(500).optional().describe("Milliseconds to wait for the latest focus event."),
        },
        outputSchema: {
          desktopEditing: readinessSchema,
          available: z.boolean(),
          mappingCertain: z.boolean(),
          reason: z.string().optional(),
          revision: count,
          document: z.object({
            documentId: z.string(),
            documentName: z.string(),
            importPath: z.string(),
            sourceLanguage: z.string(),
            targetLanguage: z.string(),
            totalParts: count,
          }).optional(),
          segment: z.object({
            previewPartId: z.string(),
            index: count,
            sourceText: z.string(),
            targetText: z.string(),
            sourceFocusedRange: focusedRangeSchema.optional(),
            targetFocusedRange: focusedRangeSchema.optional(),
          }).optional(),
          above: z.array(neighborSegmentSchema),
          below: z.array(neighborSegmentSchema),
          activePreviewPartIds: z.array(z.string()),
        },
      },
      async ({ contextBefore, contextAfter, settleMs }, signal) => {
        const client = await resolveClient();
        return client.getActiveSegment(
          {
            ...(contextBefore === undefined ? {} : { contextBefore }),
            ...(contextAfter === undefined ? {} : { contextAfter }),
            ...(settleMs === undefined ? {} : { settleMs }),
          },
          signal,
        );
      },
    ),

    defineSharedTool(
      "memoq_get_document_segments",
      {
        title: "Read memoQ segments",
        annotations: READ_LOCAL,
        description:
          "Read cached Preview segments from a selected or active memoQ document. Use nextOffset with the same document and filters to continue. Results cover the Preview cache.",
        inputSchema: {
          documentId: z.string().optional().describe("Document ID from memoq_list_documents; defaults to the active document."),
          offset: count.optional().describe("Zero-based offset in the filtered results; defaults to 0."),
          limit: z.number().int().min(1).max(500).optional().describe("Maximum segments per page; defaults to 50."),
          onlyUntranslated: z.boolean().optional().describe("Include only segments with an empty target."),
          query: z.string().max(500).optional().describe("Substring filter across source text, target text, and Preview part ID."),
        },
        outputSchema: {
          desktopEditing: readinessSchema,
          available: z.boolean(),
          reason: z.string().optional(),
          document: z.object({
            documentId: z.string(), documentName: z.string(), sourceLanguage: z.string(), targetLanguage: z.string(),
          }).optional(),
          total: count, filtered: count, offset: count, limit: count, nextOffset: count.nullable(),
          segments: z.array(z.object({
            index: count, previewPartId: z.string(), sourceText: z.string(), targetText: z.string(), isActive: z.boolean(),
          })),
        },
      },
      async ({ documentId, offset, limit, onlyUntranslated, query }, signal) => {
        const client = await resolveClient();
        return client.getDocumentSegments(
          {
            ...(documentId === undefined ? {} : { documentId }),
            ...(offset === undefined ? {} : { offset }),
            ...(limit === undefined ? {} : { limit }),
            ...(onlyUntranslated === undefined ? {} : { onlyUntranslated }),
            ...(query === undefined ? {} : { query }),
          },
          signal,
        );
      },
    ),

    defineSharedTool(
      "memoq_focus_segment",
      {
        title: "Focus memoQ segment",
        annotations: WRITE_IDEMPOTENT_LOCAL,
        description:
          "Move the active selection/highlight inside memoQ Desktop editor to a specific previewPartId.",
        inputSchema: {
          previewPartId: z.string().min(1).describe("Preview part ID of the segment to focus, from memoq_get_document_segments or memoq_get_active_segment."),
          documentId: z.string().optional().describe("Optional document ID from memoq_list_documents to disambiguate across open documents."),
          sourceText: z.string().optional().describe("Optional source text hint for fallback matching when Preview cache refreshed."),
          targetText: z.string().optional().describe("Optional target text hint for fallback matching."),
        },
        outputSchema: {
          ok: z.boolean(),
          error: z.string().optional(),
        },
      },
      async ({ previewPartId, documentId, sourceText, targetText }, signal) => {
        const client = await resolveClient();
        return client.focusSegment(
          {
            previewPartId,
            ...(documentId === undefined ? {} : { documentId }),
            ...(sourceText === undefined ? {} : { sourceText }),
            ...(targetText === undefined ? {} : { targetText }),
          },
          signal,
        );
      },
    ),

    defineSharedTool(
      "memoq_apply_edits",
      {
        title: "Apply reviewed edits in the open memoQ editor",
        annotations: { ...WRITE_IDEMPOTENT_LOCAL, destructiveHint: true },
        description:
          "Directly edit uniquely matched target substrings in a single open document. Read the document first. On conflict review the observed value; on unverified re-read before retrying. Does not confirm segments.",
        inputSchema: desktopEditSchema.shape,
        outputSchema: { results: z.array(editResultSchema), counts: z.record(z.string(), count) },
      },
      async (batch, signal) => {
        const { results } = await (await resolveClient()).applyEdits(batch, signal);
        const counts = { applied: 0, already_applied: 0, conflict: 0, blocked: 0, unverified: 0, not_attempted: 0 };
        for (const row of results) counts[row.status]++;
        return { results, counts };
      },
    ),

    defineSharedTool(
      "memoq_stage_translations",
      {
        title: "Stage memoQ translations",
        annotations: WRITE_LOCAL,
        description:
          "Save translated segments as drafts in the local staging pool for review. Setting top-level or item status to 'approved' requires confirmed: true after explicit user approval.",
        inputSchema: {
          status: z.enum(["draft", "approved"]).optional().describe("Default status for all items in this batch; defaults to 'draft'. Setting 'approved' requires confirmed: true."),
          confirmed: z.boolean().optional().describe("Must be true when top-level or any item status is 'approved' after explicit user release approval."),
          items: z
            .array(
              z.object({
                sourceText: z.string().min(1).describe("Plain source text matching the memoQ segment."),
                targetText: z.string().min(1).describe("Plain translated target text."),
                sourceHtml: z.string().optional().describe("Source HTML with <span data-mqitag> inline tags when staging tagged segments."),
                targetHtml: z.string().optional().describe("Target HTML preserving all <span data-mqitag> inline tags."),
                documentId: z.string().optional().describe("Document ID from memoq_list_documents; scopes matching and review grouping."),
                sourceLanguage: z.string().min(1).describe("memoQ source language code (e.g. 'eng', 'zho-CN')."),
                targetLanguage: z.string().min(1).describe("memoQ target language code (e.g. 'zho-CN', 'ind')."),
                confidence: z.number().min(0).max(1).optional().describe("Optional translation confidence score between 0 and 1."),
                info: z.string().max(120).optional().describe("Short provenance note displayed in the review workbench."),
                stagedBy: z.string().max(60).optional().describe("Identifier of the agent or workflow staging this entry."),
                tagPolicy: z.enum(["protect", "plaintext-fallback"]).optional().describe("Inline tag handling policy; defaults to 'protect'."),
                status: stagedStatusSchema.optional().describe("Per-item status override; inherits batch status when omitted. Setting 'approved' requires confirmed: true."),
                previewPartId: z.string().optional().describe("Preview part ID from memoq_get_document_segments for jump-to-segment linking."),
                reviewNote: z.string().max(240).optional().describe("Short translator-facing note for the review workbench."),
              }),
            )
            .min(1)
            .max(200)
            .describe("Batch of 1 to 200 translated segments to stage."),
        },
        outputSchema: {
          stagedCount: count,
          entryIds: z.array(z.string()),
          warnings: z.array(z.string()),
          counts: stagedCountsSchema.optional(),
          reviewUrl: z.string().optional(),
          reviewLink: z.string().optional(),
        },
      },
      async ({ status: topStatus, confirmed, items }, signal) => {
        const hasApproved = topStatus === "approved" || items.some((item) => item.status === "approved");
        if (hasApproved && confirmed !== true) {
          throw new Error(
            "Staging entries with status 'approved' releases them to memoQ Pre-translate. Confirm with the user and retry with confirmed: true, or stage as 'draft'.",
          );
        }
        const client = await resolveClient();
        const batchStatus: StagedReviewStatus = topStatus === "approved" ? "approved" : "draft";
        const normalized: StageTranslationInput[] = items.map((item) => ({
          sourceText: item.sourceText,
          targetText: item.targetText,
          sourceLanguage: item.sourceLanguage,
          targetLanguage: item.targetLanguage,
          ...(item.sourceHtml === undefined ? {} : { sourceHtml: item.sourceHtml }),
          ...(item.targetHtml === undefined ? {} : { targetHtml: item.targetHtml }),
          ...(item.documentId === undefined ? {} : { documentId: item.documentId }),
          ...(item.confidence === undefined ? {} : { confidence: item.confidence }),
          ...(item.info === undefined ? {} : { info: item.info }),
          ...(item.stagedBy === undefined ? {} : { stagedBy: item.stagedBy }),
          ...(item.tagPolicy === undefined ? {} : { tagPolicy: item.tagPolicy }),
          status: item.status ?? batchStatus,
          ...(item.previewPartId === undefined ? {} : { previewPartId: item.previewPartId }),
          ...(item.reviewNote === undefined ? {} : { reviewNote: item.reviewNote }),
        }));
        const result = await client.stageTranslations(normalized, signal);
        const reviewUrl = result.reviewUrl ?? "";
        return {
          stagedCount: result.stagedCount,
          entryIds: result.entries.map((entry) => entry.id),
          warnings: result.warnings,
          ...(result.counts ? { counts: result.counts } : {}),
          ...(reviewUrl ? { reviewUrl, reviewLink: `[memoQ Review & QA Workbench](${reviewUrl})` } : {}),
        };
      },
    ),

    defineSharedTool(
      "memoq_list_staged",
      {
        title: "List staged translations",
        annotations: READ_LOCAL,
        description:
          "List currently staged translations in the local memoQ bridge with status filtering and bounded pagination. Use nextOffset with the same filters to continue.",
        inputSchema: {
          documentId: z.string().optional().describe("Filter staged entries to one document ID from memoq_list_documents."),
          status: z.enum(["all", "draft", "approved", "needs_revision"]).optional().describe("Filter by review status; defaults to 'all'."),
          onlyWithComment: z.boolean().optional().describe("Return only entries that have a non-empty translator reviewComment."),
          offset: count.optional().describe("Zero-based offset in the filtered staged entries; defaults to 0."),
          limit: z.number().int().min(1).max(MAX_STAGED_LIST_PAGE_SIZE).optional().describe("Maximum entries per page (1-500, or up to 100 when includeHistory is true); defaults to 50."),
          includeHistory: z.boolean().optional().describe("Include up to the 5 most recent revision history entries per item; defaults to false to save tokens."),
        },
        outputSchema: {
          total: count,
          offset: count,
          limit: count,
          nextOffset: count.nullable(),
          counts: stagedCountsSchema,
          items: z.array(stagedEntrySchema),
          truncated: z.boolean().optional(),
          historyTruncated: z.boolean().optional(),
        },
      },
      async ({ documentId, status, onlyWithComment, offset, limit, includeHistory }, signal) => {
        const client = await resolveClient();
        const withHistory = includeHistory === true;
        const effectiveLimit = withHistory
          ? Math.min(limit ?? DEFAULT_STAGED_LIST_PAGE_SIZE, MAX_STAGED_HISTORY_PAGE_SIZE)
          : (limit ?? DEFAULT_STAGED_LIST_PAGE_SIZE);
        const page = await client.listStaged(
          {
            ...(documentId === undefined ? {} : { documentId }),
            ...(status === undefined ? {} : { status }),
            ...(onlyWithComment === undefined ? {} : { onlyWithComment }),
            offset: offset ?? 0,
            limit: effectiveLimit,
          },
          signal,
        );
        const bounded = boundStagedItems(
          page.items as unknown as Array<Record<string, unknown>>,
          page.offset,
          page.total,
          withHistory,
        );
        return {
          total: page.total,
          offset: page.offset,
          limit: page.limit,
          nextOffset: bounded.nextOffset,
          counts: page.counts,
          items: bounded.items,
          ...(bounded.truncated ? { truncated: true } : {}),
          ...(bounded.historyTruncated ? { historyTruncated: true } : {}),
        };
      },
    ),

    defineSharedTool(
      "memoq_approve_staged",
      {
        title: "Release or retract staged translations",
        annotations: WRITE_LOCAL,
        description:
          "Release staged translations to memoQ Pre-translate or return them to draft after user approval. Requires confirmed: true and an explicit scope (ids, documentId, or all: true).",
        inputSchema: {
          ids: z.array(z.string().min(1)).optional().describe("Specific staged entry IDs to update; omit to target by documentId or all: true."),
          documentId: z.string().trim().min(1).optional().describe("Document ID to scope approval/retraction; omit to target by ids or all: true."),
          all: z.boolean().optional().describe("Required true when omitting both ids and documentId to apply to the entire staging pool."),
          status: z.enum(["approved", "draft"]).optional().describe("Target status: 'approved' releases to memoQ Pre-translate (default), 'draft' retracts."),
          confirmed: z.boolean().optional().describe("Must be true after presenting the target scope and receiving explicit user approval."),
        },
        outputSchema: {
          updated: count,
          approvedTotal: count,
          draftTotal: count,
          needsRevisionTotal: count,
          status: z.enum(["approved", "draft"]),
          scope: z.enum(["ids", "document", "all"]),
        },
      },
      async ({ ids, documentId, all, status, confirmed }, signal) => {
        if (confirmed !== true) {
          throw new Error("Show the user the release/retraction scope, then retry with confirmed: true after approval.");
        }
        const hasIds = Array.isArray(ids) && ids.length > 0;
        const hasDoc = typeof documentId === "string" && documentId.trim().length > 0;
        if (!hasIds && !hasDoc && all !== true) {
          throw new Error("Specify ids, documentId, or set all: true to apply to the entire staging pool.");
        }
        const client = await resolveClient();
        const targetStatus = status === "draft" ? "draft" : "approved";
        const result = await client.approveStaged(
          {
            ...(hasIds ? { ids } : {}),
            ...(hasDoc ? { documentId: documentId.trim() } : {}),
            status: targetStatus,
          },
          signal,
        );
        return {
          ...result,
          status: targetStatus,
          scope: hasIds ? "ids" : hasDoc ? "document" : "all",
        };
      },
    ),

    defineSharedTool(
      "memoq_clear_staged",
      {
        title: "Delete staged translations",
        annotations: DESTRUCTIVE_LOCAL,
        description:
          "Permanently delete staged translations and their revision history after the user confirms the scope. Omit documentId only when the user confirms clearing the entire staging pool.",
        inputSchema: {
          documentId: z.string().trim().min(1, "Provide a document ID or omit this field to clear all documents.").optional()
            .describe("Document to clear. Omit for all documents."),
          confirmed: z.boolean().optional().describe("Set true only after the user explicitly approves this deletion scope."),
        },
        outputSchema: {
          removed: count,
          remaining: count,
        },
      },
      async ({ documentId, confirmed }, signal) => {
        if (confirmed !== true) throw new Error("Show the user the deletion scope, then retry with confirmed: true after approval.");
        const client = await resolveClient();
        return await client.clearStaged(documentId, signal);
      },
    ),

    defineSharedTool(
      "memoq_qa_rules",
      {
        title: "List memoQ QA rules",
        annotations: READ_LOCAL,
        description:
          "List all deterministic QA rules supported by memoq_qa_document, including ruleId, code, severity, defaultEnabled, category, and asset/locale requirements.",
        inputSchema: {},
        outputSchema: {
          rules: z.array(qaRuleInfoSchema),
        },
      },
      async (_args, signal) => {
        const client = await resolveClient();
        return client.getQaCatalog(signal);
      },
    ),

    defineSharedTool(
      "memoq_qa_document",
      {
        title: "Run deterministic memoQ QA",
        annotations: READ_LOCAL,
        description:
          "Run deterministic QA, MQM scoring, and terminology checks on cached memoQ segments, staged drafts, or both. Returns aggregate coverage, one issue page (use nextIssueOffset), and optional paginated segment snapshots (use nextSegmentOffset). glossaryPath and projectDir reject symlinks and are confined to MEMOQ_REVIEW_ROOT (or working directory).",
        inputSchema: {
          scope: z.enum(["memoq", "staged", "merged"]).optional().describe("Segment source to check: 'memoq' (Preview only), 'staged' (staged only), or 'merged' (default: staged overriding Preview)."),
          documentId: z.string().optional().describe("Document ID to check; defaults to the active document."),
          allDocuments: z.boolean().optional().describe("Check all cached documents together instead of only the active/selected document."),
          enabledRules: z.array(z.string()).optional().describe("Explicit list of QA rule IDs from memoq_qa_rules; omit to run all default deterministic rules."),
          customRules: z
            .array(
              z.object({
                name: z.string().min(1).max(80).describe("Short display name for the custom QA rule."),
                sourceContains: z.string().max(300).optional().describe("Optional source substring condition; omit to apply to every segment."),
                kind: z.enum(["required", "forbidden", "maxLength"]).describe("Rule check type: required substring, forbidden substring, or max target character length."),
                value: z.string().min(1).max(300).describe("Target substring for required/forbidden, or numeric character limit for maxLength."),
              }),
            )
            .max(20)
            .optional()
            .describe("Up to 20 ad-hoc custom QA rules to evaluate alongside built-in rules."),
          glossaryPath: z.string().optional().describe("Path to a local CSV or TBX glossary file inside MEMOQ_REVIEW_ROOT (no symlinks)."),
          projectDir: z.string().optional().describe("Project directory containing .langlink/manifest.json inside MEMOQ_REVIEW_ROOT (no symlinks)."),
          whitelist: z.array(z.string()).optional().describe("Terms or tokens to exempt from untranslated/terminology warnings."),
          targetLocale: z.string().optional().describe("Target locale override (e.g. 'zh-CN', 'ja-JP') for punctuation and number rules."),
          maxIssues: z.number().int().min(1).max(MAX_MEMOQ_QA_PAGE_SIZE).optional().describe("Maximum issues per page (1-2000); defaults to 25."),
          issueOffset: count.optional().describe("Zero-based issue offset; start at 0 and pass nextIssueOffset to continue."),
          includeSegments: z.boolean().optional().describe("Include paginated source and target snapshots for checked segments. Defaults to false."),
          segmentOffset: count.optional().describe("Zero-based segment offset when includeSegments is true; defaults to 0."),
          segmentLimit: z.number().int().min(1).max(MAX_MEMOQ_QA_SEGMENT_PAGE_SIZE).optional().describe("Maximum segment snapshots per page when includeSegments is true (1-500); defaults to 500."),
        },
        outputSchema: {
          available: z.boolean(),
          reason: z.string().optional(),
          scope: z.enum(["memoq", "staged", "merged"]),
          allDocuments: z.boolean(),
          checkedAt: z.string(),
          tool: z.object({ name: z.string(), version: z.string() }).optional(),
          document: z.object({
            documentId: z.string(),
            documentName: z.string(),
            sourceLanguage: z.string(),
            targetLanguage: z.string(),
            targetLocale: z.string(),
            previewConnected: z.boolean(),
          }),
          documents: z.array(z.object({
            documentId: z.string(),
            documentName: z.string(),
            segmentCount: count,
          })),
          summary: z.object({
            totalSegments: count,
            checkedSegments: count,
            translatedSegments: count,
            emptyTargetSegments: count,
            issueCount: count,
            totalIssues: count,
            bySeverity: z.record(qaSeveritySchema, count),
            mqm: z.record(z.string(), z.unknown()),
            coverage: z.enum(["complete", "incomplete"]),
          }),
          glossary: z.object({
            entriesCount: count,
            sources: z.array(z.string()),
            warnings: z.array(z.string()),
          }),
          rules: z.array(z.record(z.string(), z.unknown())),
          issues: z.array(qaIssueSchema),
          issueOffset: count,
          nextIssueOffset: count.nullable(),
          segmentsIncluded: z.boolean(),
          segmentOffset: count,
          nextSegmentOffset: count.nullable(),
          segments: z.array(qaSegmentSnapshotSchema),
          reviewUrl: z.string(),
          link: z.string().optional(),
        },
      },
      async (
        {
          scope,
          documentId,
          allDocuments,
          enabledRules,
          customRules,
          glossaryPath,
          projectDir,
          whitelist,
          targetLocale,
          maxIssues,
          issueOffset,
          includeSegments,
          segmentOffset,
          segmentLimit,
        },
        signal,
      ) => {
        const configuredRoot = options.reviewRoot?.trim() || process.env.MEMOQ_REVIEW_ROOT?.trim() || undefined;
        const userPathRoot = configuredRoot || process.cwd();
        const safeGlossaryPath = glossaryPath?.trim()
          ? resolveSafeQaPath(glossaryPath, "glossaryPath", userPathRoot)
          : undefined;
        let safeProjectDir: string | undefined;
        if (projectDir?.trim()) {
          safeProjectDir = resolveSafeQaPath(projectDir, "projectDir", userPathRoot);
        } else {
          const defaultDir = options.defaultProjectDir?.();
          if (defaultDir?.trim()) {
            safeProjectDir = configuredRoot
              ? resolveSafeQaPath(defaultDir, "projectDir", configuredRoot)
              : resolveSafeQaPath(defaultDir, "projectDir");
          }
        }
        const effectiveReviewRoot = configuredRoot || (safeGlossaryPath || projectDir?.trim() ? userPathRoot : undefined);

        const client = await resolveClient();
        const normalizedCustomRules = customRules?.map((rule) => ({
          name: rule.name,
          sourceContains: rule.sourceContains ?? "",
          kind: rule.kind,
          value: rule.value,
        }));
        const withSegments = includeSegments === true;
        const report = await client.runQa(
          {
            ...(scope === undefined ? {} : { scope }),
            ...(documentId === undefined ? {} : { documentId }),
            ...(allDocuments === undefined ? {} : { allDocuments }),
            ...(enabledRules === undefined ? {} : { enabledRules }),
            ...(normalizedCustomRules === undefined ? {} : { customRules: normalizedCustomRules }),
            ...(safeGlossaryPath === undefined ? {} : { glossaryPath: safeGlossaryPath }),
            ...(safeProjectDir === undefined ? {} : { projectDir: safeProjectDir }),
            ...(effectiveReviewRoot === undefined ? {} : { reviewRoot: effectiveReviewRoot }),
            ...(whitelist === undefined ? {} : { whitelist }),
            ...(targetLocale === undefined ? {} : { targetLocale }),
            maxIssues: maxIssues ?? DEFAULT_AGENT_QA_PAGE_SIZE,
            issueOffset: issueOffset ?? 0,
            includeSegments: withSegments,
            ...(withSegments
              ? {
                  segmentOffset: segmentOffset ?? 0,
                  segmentLimit: segmentLimit ?? MAX_MEMOQ_QA_SEGMENT_PAGE_SIZE,
                }
              : {}),
          },
          signal,
        );
        return {
          ...report,
          ...(report.reviewUrl ? { link: `[memoQ Review & QA Workbench](${report.reviewUrl})` } : {}),
        };
      },
    ),

    defineSharedTool(
      "memoq_get_confirmed_translations",
      {
        title: "Read confirmed memoQ translations",
        annotations: READ_LOCAL,
        description:
          "Read recent human-confirmed translations written back by memoQ StoreTranslation when the translator confirms segments.",
        inputSchema: {
          sourceLanguage: z.string().optional().describe("Filter by memoQ source language code (e.g. 'eng')."),
          targetLanguage: z.string().optional().describe("Filter by memoQ target language code (e.g. 'zho-CN')."),
          limit: z.number().int().min(1).max(200).optional().describe("Maximum recent confirmed entries to return (1-200)."),
        },
        outputSchema: {
          items: z.array(confirmedEntrySchema),
        },
      },
      async ({ sourceLanguage, targetLanguage, limit }, signal) => {
        const client = await resolveClient();
        return client.getConfirmed(
          {
            ...(sourceLanguage === undefined ? {} : { sourceLanguage }),
            ...(targetLanguage === undefined ? {} : { targetLanguage }),
            ...(limit === undefined ? {} : { limit }),
          },
          signal,
        );
      },
    ),

    defineSharedTool(
      "memoq_get_recent_mt_requests",
      {
        title: "Inspect recent memoQ Pre-translate requests",
        annotations: READ_LOCAL,
        description:
          "Inspect recent MT lookup requests from memoQ that missed staging or require inline <span data-mqitag> HTML tags, including deduplicated unresolved Pre-translate misses and memoQ's fuzzy TM hints.",
        inputSchema: {
          limit: z.number().int().min(1).max(200).optional().describe("Maximum recent MT request records to return (1-200)."),
          onlyWithTags: z.boolean().optional().describe("Return only requests containing memoQ inline <span data-mqitag> tags."),
        },
        outputSchema: {
          items: z.array(recentMtRequestSchema),
          deduplicatedMissed: z.array(missedMtSummarySchema).optional(),
          unresolvedCount: count.optional(),
          byReason: z.record(z.string(), count).optional(),
        },
      },
      async ({ limit, onlyWithTags }, signal) => {
        const client = await resolveClient();
        return client.getRecentRequests(
          {
            ...(limit === undefined ? {} : { limit }),
            ...(onlyWithTags === undefined ? {} : { onlyWithTags }),
          },
          signal,
        );
      },
    ),

    defineSharedTool(
      "memoq_setup_plan",
      {
        title: "Plan memoQ plugin setup",
        annotations: READ_LOCAL,
        description:
          "Read-only diagnosis of memoQ Desktop installations, plugin DLL candidates, ClientDevConfig.xml, port 5271 owner, and planned changes before calling memoq_setup_apply.",
        inputSchema: {
          customInstallDir: z.string().optional().describe("Custom memoQ installation directory if not auto-detected in standard Program Files paths."),
          memoqRoot: z.string().optional().describe("Explicit memoQ root directory to evaluate."),
          dllPath: z.string().optional().describe("Local path to MemoQ.AI.Hub.Plugin.dll or its release ZIP archive."),
          searchDirs: z.array(z.string()).max(20).optional().describe("Additional local directories to scan for an existing plugin DLL/ZIP."),
          openWizard: z.boolean().optional().describe("Set true to launch the local browser setup wizard; defaults to false."),
        },
        outputSchema: {
          url: z.string().optional(),
          link: z.string().optional(),
          integration: z.record(z.string(), z.unknown()),
          plan: z.record(z.string(), z.unknown()),
          gateway: z.record(z.string(), z.unknown()),
          confirmationRequired: z.boolean(),
        },
      },
      async ({ customInstallDir, memoqRoot, dllPath, searchDirs, openWizard }, signal) => {
        const targetCustomDir = customInstallDir ?? memoqRoot;
        const planFn = options.buildInstallPlan ?? buildPluginInstallPlan;
        const integration = getIntegrationStatus({
          packageRoot,
          ...(options.dataDir === undefined ? {} : { dataDir: options.dataDir }),
          ...(targetCustomDir === undefined ? {} : { customInstallDir: targetCustomDir }),
        });
        const plan = planFn({
          packageRoot,
          ...(options.dataDir === undefined ? {} : { dataDir: options.dataDir }),
          ...(targetCustomDir === undefined ? {} : { customInstallDir: targetCustomDir }),
          ...(dllPath === undefined ? {} : { dllPath }),
          ...(searchDirs === undefined ? {} : { searchDirs }),
        });
        const probe = await probeGatewayPort(options.getPort(), undefined, undefined, signal);
        const url = openWizard === true ? await options.launchSetup(targetCustomDir) : "";
        return {
          ...(url ? { url, link: `[memoQ Setup Wizard](${url})` } : {}),
          integration,
          plan,
          gateway: probe,
          confirmationRequired: true,
        };
      },
    ),

    defineSharedTool(
      "memoq_setup_apply",
      {
        title: "Install or uninstall memoQ plugin",
        annotations: { ...DESTRUCTIVE_LOCAL, openWorldHint: true },
        description:
          "Install or uninstall the memoQ MT plugin DLL on this Windows machine. Requires confirmed: true after showing plannedChanges from memoq_setup_plan to the user. Installation may download the verified DLL and trigger UAC.",
        inputSchema: {
          action: z.enum(["install", "uninstall"]).describe("Operation to execute: 'install' or 'uninstall'."),
          confirmed: z.boolean().optional().describe("Must be true after presenting plannedChanges from memoq_setup_plan and receiving explicit user approval."),
          customInstallDir: z.string().optional().describe("Custom memoQ installation directory if not auto-detected in standard Program Files paths."),
          memoqRoot: z.string().optional().describe("Explicit memoQ root directory selected from memoq_setup_plan."),
          dllPath: z.string().optional().describe("Local path to MemoQ.AI.Hub.Plugin.dll or its release ZIP archive."),
          searchDirs: z.array(z.string()).max(20).optional().describe("Additional local directories to scan for an existing plugin DLL/ZIP."),
        },
        outputSchema: {
          action: z.enum(["install", "uninstall"]),
          ok: z.boolean(),
          installed: z.boolean().optional(),
          uninstalled: z.boolean().optional(),
          operation: z.string().optional(),
          preservesOriginalSource: z.boolean().optional(),
          sourceAsset: z.record(z.string(), z.unknown()).optional(),
          result: z.record(z.string(), z.unknown()),
          integration: z.record(z.string(), z.unknown()),
          nextSteps: z.array(z.string()).optional(),
        },
      },
      async ({ action, confirmed, customInstallDir, memoqRoot, dllPath, searchDirs }) => {
        if (confirmed !== true) {
          throw new Error(
            "Run memoq_setup_plan, present plannedChanges to the user, and retry with confirmed: true after explicit approval.",
          );
        }
        const installFn = options.installPlugin ?? executeConfirmedPluginInstall;
        const uninstallFn = options.uninstallPlugin ?? executeConfirmedPluginUninstall;

        if (action === "uninstall") {
          const uninstallResult = await uninstallFn({
            packageRoot,
            ...(options.dataDir === undefined ? {} : { dataDir: options.dataDir }),
            ...(customInstallDir === undefined ? {} : { customInstallDir }),
            ...(memoqRoot === undefined ? {} : { memoqRoot }),
            confirmed: true,
          });
          return {
            action: "uninstall" as const,
            uninstalled: true,
            ...uninstallResult,
          };
        }

        const installResult = await installFn({
          packageRoot,
          ...(options.dataDir === undefined ? {} : { dataDir: options.dataDir }),
          ...(customInstallDir === undefined ? {} : { customInstallDir }),
          ...(memoqRoot === undefined ? {} : { memoqRoot }),
          ...(dllPath === undefined ? {} : { dllPath }),
          ...(searchDirs === undefined ? {} : { searchDirs }),
          confirmed: true,
        });
        return {
          action: "install" as const,
          installed: true,
          ...installResult,
        };
      },
    ),
  ];
}
