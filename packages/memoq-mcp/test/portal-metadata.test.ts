import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MEMOQ_QA_RULE_CATALOG, createMemoqTools } from "@langlink/memoq-bridge";

interface PortalCopy {
  summary: string;
  highlights: string[];
  useCases: string[];
  prerequisites: string;
  verifyHint: string;
}

interface PortalMetadata extends PortalCopy {
  schemaVersion: number;
  slug: string;
  i18n: {
    "zh-CN": PortalCopy;
  };
  contract: {
    ruleCount: number;
    requiredTools: string[];
  };
}

const PORTAL_METADATA_URL = new URL("../portal-mcp.json", import.meta.url);
const FORBIDDEN_INTERNAL_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "AIQA", pattern: /\baiqa\b/iu },
  { label: "DSH", pattern: /\bdsh\b/iu },
  { label: "DeepSeek Harness", pattern: /deepseek\s+harness/iu },
  { label: "Tailnet", pattern: /\btailnet\b/iu },
  { label: "internal langlink.tech URL", pattern: /langlink\.tech/iu },
  { label: "dsh-market", pattern: /dsh-market/iu },
  { label: "dsh-l10n / dsh-memoq", pattern: /dsh-(?:l10n|memoq)/iu },
  { label: "internal Aperture/AIQA env", pattern: /aperture_|l10n_aiqa/iu },
];

function loadPortalMetadata(): { raw: string; data: PortalMetadata } {
  const raw = readFileSync(PORTAL_METADATA_URL, "utf8");
  return { raw, data: JSON.parse(raw) as PortalMetadata };
}

function assertNonEmptyString(value: unknown, fieldPath: string): void {
  assert.equal(typeof value, "string", `${fieldPath} must be a string`);
  assert.ok((value as string).trim().length > 0, `${fieldPath} must be non-empty`);
}

function assertNonEmptyStringArray(value: unknown, fieldPath: string): void {
  assert.ok(Array.isArray(value) && value.length > 0, `${fieldPath} must be a non-empty array`);
  for (const [index, item] of value.entries()) {
    assertNonEmptyString(item, `${fieldPath}[${index}]`);
  }
}

function assertPortalCopy(copy: unknown, prefix: string): void {
  assert.ok(copy && typeof copy === "object", `${prefix} must be an object`);
  const record = copy as Record<string, unknown>;
  assertNonEmptyString(record.summary, `${prefix}.summary`);
  assertNonEmptyStringArray(record.highlights, `${prefix}.highlights`);
  assertNonEmptyStringArray(record.useCases, `${prefix}.useCases`);
  assertNonEmptyString(record.prerequisites, `${prefix}.prerequisites`);
  assertNonEmptyString(record.verifyHint, `${prefix}.verifyHint`);
}

function listRegisteredToolNames(): Set<string> {
  const tools = createMemoqTools({
    packageRoot: resolve(import.meta.dirname, ".."),
    getBridgeClient: async () => {
      throw new Error("Bridge client should not be invoked when inspecting tool metadata.");
    },
    getPort: () => 5271,
    launchSetup: async () => {
      throw new Error("Setup wizard should not be launched when inspecting tool metadata.");
    },
  });
  return new Set(tools.map((tool) => tool.name));
}

test("portal-mcp.json satisfies langlinkPortal v1 schema and contains no internal AIQA/DSH terms", () => {
  const { raw, data } = loadPortalMetadata();

  assert.equal(data.schemaVersion, 1);
  assert.equal(data.slug, "memoq-mcp");
  assertPortalCopy(data, "portal-mcp.json");
  assert.ok(data.i18n && typeof data.i18n === "object", "portal-mcp.json.i18n must be an object");
  assertPortalCopy(data.i18n["zh-CN"], "portal-mcp.json.i18n.zh-CN");

  for (const { label, pattern } of FORBIDDEN_INTERNAL_PATTERNS) {
    assert.equal(
      pattern.test(raw),
      false,
      `Public portal-mcp.json must not contain internal reference (${label}).`,
    );
  }
});

test("portal-mcp.json contract matches MEMOQ_QA_RULE_CATALOG count and registered memoq_* tools", () => {
  const { raw, data } = loadPortalMetadata();

  assert.equal(data.contract.ruleCount, 24);
  assert.equal(
    data.contract.ruleCount,
    MEMOQ_QA_RULE_CATALOG.length,
    "contract.ruleCount must match MEMOQ_QA_RULE_CATALOG.length",
  );

  const registeredTools = listRegisteredToolNames();
  assertNonEmptyStringArray(data.contract.requiredTools, "portal-mcp.json.contract.requiredTools");
  for (const toolName of data.contract.requiredTools) {
    assert.ok(
      registeredTools.has(toolName),
      `contract.requiredTools entry "${toolName}" is not registered in createMemoqTools()`,
    );
  }

  const mentionedTools = new Set<string>();
  for (const match of raw.matchAll(/\bmemoq_[a-z0-9_]+\b/gu)) {
    mentionedTools.add(match[0]);
  }
  assert.ok(mentionedTools.size > 0, "portal-mcp.json should reference at least one memoq_* tool");
  for (const toolName of mentionedTools) {
    assert.ok(
      registeredTools.has(toolName),
      `portal-mcp.json references unknown tool "${toolName}" not registered in createMemoqTools()`,
    );
  }
});
