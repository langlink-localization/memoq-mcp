import test from "node:test";
import assert from "node:assert/strict";
import { runDeterministicChecks } from "@langlink/l10n-core/qa";

function check(sourceText: string, targetText: string, enabledRules = ["NUMBER_MISMATCH"]) {
  const result = runDeterministicChecks([{
    id: "s1", index: 0, location: { fileIndex: 0, unitId: "s1", segmentIndex: 0 },
    sourceText, targetText, sourceInner: sourceText, targetInner: targetText,
    sourceTags: [], targetTags: [], targetRange: null,
  }], { enabledRules });
  assert.equal(result.coverage, "complete");
  return result.issues;
}

for (const [source, target] of [
  ["Rate is 0.1 and max 300 <12/>", "比率为 0.1，最大 300"],
  ["<12/>", "<13/>"],
  ["<1></1><CN-Medium></>", ""],
  ['<span data-mqitag="12">◿</span>', ""],
  ["<span data-mqitag='12'>99</span>", ""],
  ['<ph id="12"/>', ""],
  ['<a href="https://example.com/123">', ""],
  ["Code C39440", "代码 C39440"],
  ["Dose 10mg, width 25mm", "剂量 10毫克，宽度 25mm"],
  ["Save 3 files", "保存3个文件"],
  ["5-10", "5~10"],
  ["UTF-8", "UTF 8"],
  ["Value 0.50, 1.000 and -0", "值为0.5、1和0"],
  ["{0:N2} &#160; &#xA0; 3", "3"],
] as const) {
  test(`equivalent numbers in ${source}`, () => {
    assert.deepEqual(check(source, target), []);
  });
}

for (const [source, target, missing, extra] of [
  ["<Orange>1 Gold Coin</>", "<Orange>2 金币</>", "1", "2"],
  ["<b>100</b>", "<b>101</b>", "100", "101"],
  ["Code C39440", "代码 C39441", "39440", "39441"],
  ["Code C39440", "代码", "39440", undefined],
  ["代码", "Code C39440", undefined, "39440"],
  ["IS 129095/12", "IS 129095", "12", undefined],
  ["Dose 10mg", "剂量 20mg", "10", "20"],
  ["Save 3 files", "保存5个文件", "3", "5"],
  ["-5", "5", "-5", "5"],
  ["v1.2.3", "v1.2.4", "1.2.3", "1.2.4"],
  ["a<10 and b>5", "a<10 且 b>6", "5", "6"],
  ["x < 12", "x < 13", "12", "13"],
  ["C039440", "C39440", "039440", "39440"],
  ["0.5 then ０．５０", "0.5", "０．５０", undefined],
  ["Use 3 (/v2/file123.txt)", "使用4", "3", "4"],
] as const) {
  test(`number ranges for ${source} versus ${target}`, () => {
    const issues = check(source, target);
    assert.equal(issues.length, 1);
    const [issue] = issues;
    assert.equal(issue?.ruleId, "NUMBER_MISMATCH");
    const { sourceRange, targetRange } = issue;
    assert.equal(sourceRange && source.slice(sourceRange.start, sourceRange.end), missing);
    assert.equal(targetRange && target.slice(targetRange.start, targetRange.end), extra);
  });
}

test("changed and omitted URLs belong to URL_CHANGED", () => {
  const source = "See https://a.com/v2/345";
  const rules = ["NUMBER_MISMATCH", "URL_CHANGED"];
  assert.deepEqual(check(source, source, rules), []);
  for (const target of ["参见", "参见 https://a.com/v3/456"]) {
    assert.deepEqual(check(source, target, rules).map((issue) => issue.ruleId), ["URL_CHANGED"]);
  }
});
