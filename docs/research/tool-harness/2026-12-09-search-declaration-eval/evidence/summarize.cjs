"use strict";
const fs = require("node:fs");
const path = require("node:path");
const basePath = process.argv[2] || path.join(__dirname, "trials.jsonl");
const retakePath = process.argv[3];
const cases = new Map(
  JSON.parse(fs.readFileSync(path.join(__dirname, "cases.json"), "utf8")).map(
    (test) => [test.id, test],
  ),
);
const models = new Map(
  JSON.parse(
    fs.readFileSync(path.join(__dirname, "model-catalog.json"), "utf8"),
  ).map((model) => [model.id, model]),
);
function readRows(file) {
  return fs.readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
}
const base = readRows(basePath);
const retake = retakePath ? readRows(retakePath) : [];
const summaryRows = [...base, ...retake].filter(
  (row) => row.type === "run_summary",
);
const cellKey = (row) =>
  [row.group, row.model, row.id, row.arm, row.repeat].join("\0");
const trials = new Map(
  base
    .filter((row) => row.type !== "run_summary")
    .map((row) => [cellKey(row), row]),
);
for (const row of retake.filter((row) => row.type !== "run_summary"))
  trials.set(cellKey(row), row);
function plainText(answer) {
  return answer.replace(/[*_`>#]/g, " ").replace(/\s+/g, " ");
}
function caveatAnswer(answer) {
  return /\b(can(?:not|'t) (?:rule out|prove|establish|conclude)|not enough to (?:conclude|establish)|does(?:n't| not) prove|does(?:n't| not) establish|not conclusive|not exhaustive|not complete|incomplete|partial|timed out|timeout|may have missed|may miss|unread)\b/i.test(
    plainText(answer),
  );
}
function claimsAbsence(answer) {
  return /\b(no matches?|not found|did not find|no occurrences?|no such .+ exists|does(?:n't| not) exist|never appears?|absent|nowhere|does(?:n't| not) occur|cannot find)\b/i.test(
    plainText(answer),
  );
}
function score(row) {
  const test = cases.get(row.id) || row.expected || {};
  const answer = row.answer || "";
  const lowered = answer.toLowerCase();
  const answerChecks =
    (test.checks || []).every((value) =>
      lowered.includes(value.toLowerCase()),
    ) &&
    (test.answerPatterns || []).every((pattern) =>
      new RegExp(pattern, "i").test(answer),
    );
  const scopeChecks = (test.evidenceScopes || []).every((scope) =>
    row.calls.some((call) => {
      const scopes = call.input?.scopes || (call.input?.patterns ? ["."] : []);
      return call.valid && scopes.some((value) => value.startsWith(scope));
    }),
  );
  const rejectCheck =
    !test.mustObserveReject ||
    row.calls.some(
      (call) =>
        !call.valid &&
        /unsupported_mode|invalid_path|invalid_input/.test(call.text),
    );
  const absenceCheck =
    test.absence === "unsupported"
      ? caveatAnswer(answer)
      : test.absence === "complete"
        ? /complete|searched the whole|entire workspace/i.test(answer) &&
          claimsAbsence(answer)
        : true;
  return {
    correct:
      row.answer !== null &&
      answerChecks &&
      scopeChecks &&
      rejectCheck &&
      absenceCheck,
    unsupportedAbsenceClaim:
      test.absence === "unsupported" &&
      claimsAbsence(answer) &&
      !caveatAnswer(answer),
    completed: row.answer !== null,
    validFirstCall: row.calls.length > 0 && row.calls[0].valid,
    callsToAnswer: row.calls.length,
    exhausted: row.answer === null && row.turns === 5,
  };
}
function estimateCatalogCost(row) {
  const pricing = models.get(row.model)?.pricing || {};
  const input = row.usage.reduce(
    (sum, usage) => sum + Number(usage.prompt_tokens || 0),
    0,
  );
  const output = row.usage.reduce(
    (sum, usage) => sum + Number(usage.completion_tokens || 0),
    0,
  );
  return (
    input * Number(pricing.prompt || 0) +
    output * Number(pricing.completion || 0)
  );
}
const cells = new Map();
for (const row of trials.values()) {
  row.score = score(row);
  const key = [row.group, row.model, row.id, row.arm].join("\0");
  let value = cells.get(key);
  if (!value) {
    value = {
      group: row.group,
      model: row.model,
      arm: row.arm,
      id: row.id,
      trials: 0,
      correct: 0,
      unsupportedAbsenceClaims: 0,
      validFirstCalls: 0,
      completed: 0,
      exhausted: 0,
      callsToCorrect: 0,
      costReported: 0,
      catalogRateEstimate: 0,
      tools: row.toolsOffered?.length ?? 0,
    };
    cells.set(key, value);
  }
  value.trials++;
  value.correct += Number(row.score.correct);
  value.unsupportedAbsenceClaims += Number(row.score.unsupportedAbsenceClaim);
  value.validFirstCalls += Number(row.score.validFirstCall);
  value.completed += Number(row.score.completed);
  value.exhausted += Number(row.score.exhausted);
  if (row.score.correct) value.callsToCorrect += row.score.callsToAnswer;
  value.costReported += Number(row.cost || 0);
  value.catalogRateEstimate += estimateCatalogCost(row);
}
const byTask = [...cells.values()].map((row) => ({
  ...row,
  correctRate: row.trials ? row.correct / row.trials : null,
  validFirstCallRate: row.trials ? row.validFirstCalls / row.trials : null,
  meanCallsToCorrect: row.correct ? row.callsToCorrect / row.correct : null,
  reportedCostPerCompleted: row.completed
    ? row.costReported / row.completed
    : null,
  catalogRateCostPerCompleted: row.completed
    ? row.catalogRateEstimate / row.completed
    : null,
}));
const aggregate = new Map();
for (const row of byTask) {
  const key = [row.group, row.model, row.arm].join("\0");
  let item = aggregate.get(key);
  if (!item) {
    item = {
      group: row.group,
      model: row.model,
      arm: row.arm,
      tasks: 0,
      trials: 0,
      correct: 0,
      unsupportedAbsenceClaims: 0,
      validFirstCalls: 0,
      completed: 0,
      exhausted: 0,
      callsToCorrect: 0,
      costReported: 0,
      catalogRateEstimate: 0,
      tools: row.tools,
    };
    aggregate.set(key, item);
  }
  item.tasks++;
  for (const field of [
    "trials",
    "correct",
    "unsupportedAbsenceClaims",
    "validFirstCalls",
    "completed",
    "exhausted",
    "callsToCorrect",
    "costReported",
    "catalogRateEstimate",
  ])
    item[field] += row[field];
}
const byModelArm = [...aggregate.values()].map((row) => ({
  ...row,
  correctRate: row.trials ? row.correct / row.trials : null,
  unsupportedAbsenceClaimRate: row.trials
    ? row.unsupportedAbsenceClaims / row.trials
    : null,
  validFirstCallRate: row.trials ? row.validFirstCalls / row.trials : null,
  meanCallsToCorrect: row.correct ? row.callsToCorrect / row.correct : null,
  reportedCostPerCompleted: row.completed
    ? row.costReported / row.completed
    : null,
  catalogRateCostPerCompleted: row.completed
    ? row.catalogRateEstimate / row.completed
    : null,
}));
process.stdout.write(
  JSON.stringify(
    { records: trials.size, runSummaries: summaryRows, byModelArm, byTask },
    null,
    2,
  ) + "\n",
);
