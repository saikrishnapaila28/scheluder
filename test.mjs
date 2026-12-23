import assert from "node:assert/strict";
import {
  interpret,
  analyzeCapture,
  snapMinutes,
  parseTimeMinutes,
  formatMinutesTime,
  streak,
  monday,
  add,
  seed,
} from "./dist/model.js";
const day = "2026-12-23";
assert.deepEqual(interpret("dentist Friday 3pm", day), {
  kind: "task",
  day: "2026-12-25",
  title: "dentist",
  time: "15:00",
});
assert.equal(
  interpret("Piano practice tomorrow at 6 pm", day).day,
  "2026-12-24",
);
assert.equal(interpret("groceries ₹1,250.50", day).amount, 1250.5);
assert.equal(interpret("drank 2 glasses of water", day).n, 2);
assert.equal(interpret("1 glass of water", day).n, 1);
assert.equal(interpret("read 15 pages", day).n, 15);
assert.equal(interpret("practice piano", day).kind, "task");
assert.equal(interpret("guitars 42", day).kind, "task");
assert.equal(add("2026-12-31", 1), "2027-01-01");
assert.equal(monday("2027-01-01"), "2026-12-28");
const days = Array.from({ length: 7 }, (_, i) => add(day, i));
assert.deepEqual(streak(days, days[6]), { bank: 1, count: 7, total: 7 });
assert.deepEqual(streak([...days, add(day, 8)], add(day, 8)), {
  bank: 0,
  count: 8,
  total: 8,
});
assert.deepEqual(streak([...days, add(day, 9)], add(day, 9)), {
  bank: 0,
  count: 1,
  total: 8,
});
assert.deepEqual(streak([...days, day], days[6]), {
  bank: 1,
  count: 7,
  total: 7,
});
assert.equal(seed(day).habits.length, 3);
// Snapping & time conversion checks
assert.equal(parseTimeMinutes("09:45"), 585);
assert.equal(parseTimeMinutes("bad"), null);
assert.equal(formatMinutesTime(585), "09:45");
assert.equal(snapMinutes(580, 15), "09:45");
assert.equal(snapMinutes(592, 15), "09:45");
assert.equal(snapMinutes(593, 15), "10:00");
assert.equal(snapMinutes(583, 5), "09:45");
// Capture ambiguity analysis checks
const clearWater = analyzeCapture("drank 2 glasses of water", day);
assert.equal(clearWater.ambiguous, false);
assert.equal(clearWater.primary.kind, "water");
const ambExpense = analyzeCapture("coffee 150", day);
assert.equal(ambExpense.ambiguous, true);
assert.equal(ambExpense.primary.kind, "task");
assert.equal(ambExpense.candidates.some((c) => c.item.kind === "expense" && c.item.amount === 150), true);
const ambRead = analyzeCapture("read 20", day);
assert.equal(ambRead.ambiguous, true);
assert.equal(ambRead.candidates.some((c) => c.item.kind === "read" && c.item.n === 20), true);
const ambDate = analyzeCapture("dentist Friday 3pm", day);
assert.equal(ambDate.ambiguous, true);
assert.equal(ambDate.primary.time, "15:00");
assert.equal(ambDate.candidates.some((c) => c.label === "Keep exact text"), true);
console.log("All 26 checks passed.");
