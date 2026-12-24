import assert from "node:assert/strict";
import fs from "node:fs";
import {
  SCHEMA_VERSION,
  interpret,
  analyzeCapture,
  snapMinutes,
  parseTimeMinutes,
  formatMinutesTime,
  streak,
  monday,
  add,
  seed,
  hydrateState,
  validateAndMigrateBackup,
  resolveTrackerLayout,
  waterGoalForDay,
  focusMinutesForDay,
  normalizeTimerPrefs,
  normalizePomoSession,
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

// Schema migration & validation checks
const legacyFixture = JSON.parse(
  fs.readFileSync(new URL("./tests/fixtures/legacy-no-flower.json", import.meta.url), "utf8"),
);
const legacyRes = validateAndMigrateBackup(legacyFixture, day);
assert.equal(legacyRes.ok, true);
assert.equal(legacyRes.state.schemaVersion, SCHEMA_VERSION);
assert.equal("flower" in legacyRes.state.habits[0], false);
assert.deepEqual(legacyRes.state.goals[0].milestones, [
  { text: "Practice 15m daily", done: false },
]);
assert.deepEqual(legacyRes.state.trackerConfig.waterGoal, 8);
assert.deepEqual(legacyRes.state.timerPrefs, {
  focus: 25,
  short: 5,
  long: 15,
  breathMinutes: 1,
});

const currentFixture = JSON.parse(
  fs.readFileSync(new URL("./tests/fixtures/current-synthetic.json", import.meta.url), "utf8"),
);
const currentRes = validateAndMigrateBackup(currentFixture, day);
assert.equal(currentRes.ok, true);
assert.equal(currentRes.state.books.length >= 1, true);

// Sanitize malformed tags cleanly without dropping content
const hydratedMalformed = hydrateState(
  {
    ...legacyFixture,
    days: {
      "2026-12-23": { mood: 3, tags: "Calm, Focused, Calm" },
      "2026-12-22": { mood: 2, tags: 999 },
    },
  },
  day,
);
assert.deepEqual(hydratedMalformed.state.days["2026-12-23"].tags, ["Calm", "Focused"]);
assert.equal(hydratedMalformed.state.days["2026-12-22"].tags, undefined);

// Actionable validation failures
assert.equal(validateAndMigrateBackup(null, day).ok, false);
assert.equal(
  validateAndMigrateBackup({ ...legacyFixture, schemaVersion: SCHEMA_VERSION + 1 }, day).ok,
  false,
);
assert.equal(
  validateAndMigrateBackup({ ...legacyFixture, profile: "   " }, day).ok,
  false,
);
assert.equal(
  validateAndMigrateBackup(
    { ...legacyFixture, days: { "2026-02-31": { water: 1 } } },
    day,
  ).ok,
  false,
);
assert.equal(
  validateAndMigrateBackup(
    {
      ...legacyFixture,
      books: [{ id: "b1", title: "Bad", page: 50, total: 20 }],
    },
    day,
  ).ok,
  false,
);
assert.equal(
  validateAndMigrateBackup(
    {
      ...legacyFixture,
      goals: [{ id: "g1", title: "X", photo: "javascript:alert(1)" }],
    },
    day,
  ).ok,
  false,
);

// Phase 1A & 1B model checks: tracker ordering, hiding, water goal history, timer state/minutes
const s = seed(day);
const h1 = s.habits[0].id;
const sCustom = {
  ...s,
  habits: [...s.habits, { id: "h-hidden", title: "Archived", days: [day], hidden: true }],
  trackerConfig: {
    waterGoal: 10,
    order: [`habit:${h1}`, "builtin:mood"],
    hidden: ["builtin:note"],
  },
};
const layout = resolveTrackerLayout(sCustom);
assert.equal(layout.ordered[0], `habit:${h1}`);
assert.equal(layout.ordered[1], "builtin:mood");
assert.equal(layout.ordered.includes("builtin:note"), false);
assert.equal(layout.ordered.includes("habit:h-hidden"), false);
assert.deepEqual(layout.hiddenKeys.sort(), ["builtin:note", "habit:h-hidden"]);

// Water target on day preserves historical explicit waterGoal
assert.equal(waterGoalForDay("2026-12-22", { water: 8, waterGoal: 8 }, sCustom), 8);
assert.equal(waterGoalForDay("2026-12-24", { water: 4 }, sCustom), 10);

// Focus session minutes combine completedPomodoros + legacy fallback cleanly
const timerState = {
  ...s,
  timerPrefs: normalizeTimerPrefs({ focus: 50, short: 10, long: 20, breathMinutes: 2 }),
  days: {
    [day]: { pomodoros: 3 },
  },
  completedPomodoros: [
    { id: "p1", mode: "focus", minutes: 50, startedDay: day, completedAt: 1000 },
    { id: "p2", mode: "focus", minutes: 25, startedDay: day, completedAt: 2000 },
  ],
};
assert.equal(focusMinutesForDay(day, timerState), 50 + 25 + 50);
assert.equal(
  normalizePomoSession({
    id: "sess-1",
    mode: "focus",
    durationSec: 1500,
    startAt: 100,
    endAt: 200,
    pausedRemaining: 1500,
    startedDay: day,
    state: "running",
  }).id,
  "sess-1",
);
assert.equal(normalizePomoSession({ id: "bad", startedDay: "not-a-date" }), null);

console.log("All schema, tracker, timer & model checks passed.");
