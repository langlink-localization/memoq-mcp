import test from "node:test";
import assert from "node:assert/strict";
import { QA_RULE_CATALOG } from "@langlink/l10n-core/qa";
import { parseXliff } from "../src/formats/xliff12.ts";
import { checkDocument } from "../src/workflows/check.ts";
import { REVIEW_GROUPS } from "../src/qa/review-data.ts";
import { createReviewPresentation } from "../src/qa/review-presentation.ts";

test("QA_RULE_CATALOG includes QA-024 LEXICAL_INCONSISTENT", () => {
  assert.equal(QA_RULE_CATALOG.length, 26);
  const lexical = QA_RULE_CATALOG.find((rule) => rule.ruleId === "LEXICAL_INCONSISTENT");
  assert.ok(lexical, "LEXICAL_INCONSISTENT must be registered in QA_RULE_CATALOG");
  assert.equal(lexical.code, "QA-024");
  assert.equal(lexical.severity, "minor");
  assert.equal(lexical.scope, "document");
  assert.equal(lexical.defaultEnabled, true);
});

test("checkDocument runs LEXICAL_INCONSISTENT by default and forwards consistency options", () => {
  const lexicalXliff = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file source-language="en-US" target-language="zh-CN"><body>
    <trans-unit id="1"><source>Open dashboard settings</source><target>打开仪表板设置</target></trans-unit>
    <trans-unit id="2"><source>Dashboard overview</source><target>仪表板概览</target></trans-unit>
    <trans-unit id="3"><source>View dashboard metrics</source><target>查看仪表板指标</target></trans-unit>
    <trans-unit id="4"><source>Refresh dashboard data</source><target>刷新面板数据</target></trans-unit>
  </body></file>
</xliff>`;
  const document = parseXliff(lexicalXliff);
  const { qa } = checkDocument(document);
  assert.ok(qa.rules.some((rule) => rule.ruleId === "LEXICAL_INCONSISTENT" && rule.status === "executed"));
  const lexicalIssues = qa.issues.filter((issue) => issue.ruleId === "LEXICAL_INCONSISTENT");
  assert.equal(lexicalIssues.length, 1);
  assert.equal(lexicalIssues[0]?.segmentId, document.segments[3]?.id);
  assert.equal(lexicalIssues[0]?.severity, "minor");

  const caseXliff = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file source-language="en-US" target-language="zh-CN"><body>
    <trans-unit id="1"><source>Save</source><target>保存</target></trans-unit>
    <trans-unit id="2"><source>save</source><target>存储</target></trans-unit>
  </body></file>
</xliff>`;
  const caseDoc = parseXliff(caseXliff);
  assert.equal(
    checkDocument(caseDoc).qa.issues.filter((issue) => issue.ruleId === "SOURCE_TARGET_INCONSISTENT").length,
    0,
  );
  const withIgnoreCase = checkDocument(caseDoc, { consistency: { ignoreCase: true } });
  const stIssues = withIgnoreCase.qa.issues.filter((issue) => issue.ruleId === "SOURCE_TARGET_INCONSISTENT");
  assert.equal(stIssues.length, 1);
  assert.equal(stIssues[0]?.segmentId, caseDoc.segments[1]?.id);
});

test("review-data and presentation expose consistency rules", () => {
  const consistencyGroup = REVIEW_GROUPS.find((group) => group.label === "一致性");
  assert.ok(consistencyGroup, "expected 一致性 group in REVIEW_GROUPS");
  assert.deepEqual([...consistencyGroup.rules], ["SOURCE_TARGET_INCONSISTENT", "LEXICAL_INCONSISTENT"]);

  const presentation = createReviewPresentation();
  assert.equal(presentation.ruleName("SOURCE_TARGET_INCONSISTENT"), "同原文不同译文");
  assert.equal(presentation.ruleName("LEXICAL_INCONSISTENT"), "词汇译法不一致");
});
