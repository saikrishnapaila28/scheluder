import { parse } from "./assets/vendor.js";
export const pad = (n) => String(n).padStart(2, "0"),
  key = (d) =>
    d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()),
  date = (d) => new Date(d + "T12:00:00"),
  add = (d, n) => {
    const t = date(d);
    t.setDate(t.getDate() + n);
    return key(t);
  },
  monday = (d) => add(d, -((date(d).getDay() + 6) % 7)),
  uid = () => crypto.randomUUID();
export function interpret(raw, day) {
  const spend = raw.match(
    /(?:₹|\bINR\b|\brs\.?\s*|\$)\s*([0-9][\d,]*(?:\.\d{1,2})?)/i,
  );
  const water =
    raw.match(/(\d+)\s*(?:glass(?:es)?|cups?)\b/i) ||
    raw.match(/water\s*(\d+)/i);
  const reading = raw.match(/(\d+)\s*pages?\b/i);
  if (spend)
    return {
      kind: "expense",
      title: raw.replace(spend[0], "").trim() || "Expense",
      amount: Number(spend[1].replaceAll(",", "")),
      day,
      currency: spend[0].startsWith("$") ? "USD" : "INR",
    };
  if (water && /water|drank/i.test(raw)) return { kind: "water", n: +water[1] };
  if (reading) return { kind: "read", n: +reading[1] };
  const hit = parse(raw, date(day), { forwardDate: true })[0];
  let title = raw,
    time = "";
  if (
    hit &&
    (hit.start.isCertain("day") ||
      hit.start.isCertain("weekday") ||
      hit.start.isCertain("hour"))
  ) {
    const t = hit.start.date();
    if (hit.start.isCertain("hour"))
      time = pad(t.getHours()) + ":" + pad(t.getMinutes());
    if (hit.start.isCertain("day") || hit.start.isCertain("weekday"))
      day = key(t);
    title = raw.replace(hit.text, "").trim() || raw;
  }
  return { kind: "task", title, time, day };
}
export function parseTimeMinutes(time) {
  if (!time || !/^\d{2}:\d{2}$/.test(time)) return null;
  const [h, m] = time.split(":").map(Number);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}
export function formatMinutesTime(mins) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(mins)));
  return pad(Math.floor(clamped / 60)) + ":" + pad(clamped % 60);
}
export function snapMinutes(mins, step = 15) {
  const s = Math.max(1, step);
  const snapped = Math.round(mins / s) * s;
  return formatMinutesTime(Math.max(0, Math.min(24 * 60 - s, snapped)));
}
export function analyzeCapture(raw, day) {
  const text = String(raw ?? "").trim();
  if (!text) return { primary: null, candidates: [], ambiguous: false };
  const primary = interpret(text, day);
  const candidates = [];
  const seen = new Set();
  const push = (item, label, summary) => {
    const sig = JSON.stringify([
      item.kind,
      item.title || "",
      item.day || "",
      item.time || "",
      item.amount ?? "",
      item.currency || "",
      item.n ?? "",
    ]);
    if (seen.has(sig)) return;
    seen.add(sig);
    candidates.push({ item, label, summary });
  };
  const describe = (it) => {
    if (it.kind === "expense")
      return [
        "Log expense",
        `${it.title} · ${it.currency === "USD" ? "$" : "₹"}${it.amount}`,
      ];
    if (it.kind === "water")
      return ["Log water", `+${it.n} ${it.n === 1 ? "glass" : "glasses"}`];
    if (it.kind === "read")
      return ["Log reading", `+${it.n} ${it.n === 1 ? "page" : "pages"}`];
    return [
      "Add task",
      `${it.title}${it.day ? " · " + it.day : ""}${it.time ? " · " + it.time : ""}`,
    ];
  };
  const [pLabel, pSum] = describe(primary);
  push(primary, pLabel, pSum);

  const hit = parse(text, date(day), { forwardDate: true })[0];
  const hasDateOrTime =
    hit &&
    (hit.start.isCertain("day") ||
      hit.start.isCertain("weekday") ||
      hit.start.isCertain("hour"));

  const makeTask = (useDate) => {
    if (useDate && hasDateOrTime) {
      const t = hit.start.date();
      const time = hit.start.isCertain("hour")
        ? pad(t.getHours()) + ":" + pad(t.getMinutes())
        : "";
      const d =
        hit.start.isCertain("day") || hit.start.isCertain("weekday")
          ? key(t)
          : day;
      const title = text.replace(hit.text, "").trim() || text;
      return { kind: "task", title, time, day: d };
    }
    return { kind: "task", title: text, time: "", day };
  };

  // If primary is water, reading, or expense, also allow saving as a task when text looks dual-purpose
  if (primary.kind === "expense") {
    if (hasDateOrTime) {
      const t = makeTask(true);
      const [l, s] = describe(t);
      push(t, l, s);
    }
  } else if (primary.kind === "water") {
    if (hasDateOrTime || !/\b(glass|glasses|cups?|drank)\b/i.test(text)) {
      const t = makeTask(hasDateOrTime);
      const [l, s] = describe(t);
      push(t, l, s);
    }
  } else if (primary.kind === "read") {
    if (hasDateOrTime) {
      const t = makeTask(true);
      const [l, s] = describe(t);
      push(t, l, s);
    }
  } else if (primary.kind === "task") {
    // Check ambiguous bare numbers without currency/unit
    const readBare = text.match(/\bread(?:ing)?\s+(\d{1,4})\b/i);
    if (readBare && !/pages?\b/i.test(text) && !/\b(?:am|pm|:)\b/i.test(text)) {
      const r = { kind: "read", n: +readBare[1] };
      const [l, s] = describe(r);
      push(r, l, s);
    }
    const waterBare = text.match(/\b(\d{1,2})\s*(?:glasses?|cups?)\b/i);
    if (waterBare && !/water|drank/i.test(text)) {
      const w = { kind: "water", n: +waterBare[1] };
      const [l, s] = describe(w);
      push(w, l, s);
    }
    const spendBare = text.match(
      /^([a-z][a-z\s]{1,40}?)\s+(\d{2,6}(?:\.\d{1,2})?)$/i,
    );
    if (
      spendBare &&
      !hasDateOrTime &&
      !/\b(pages?|glass|glasses|cups?|min|mins|minutes?|hours?|hrs?)\b/i.test(
        text,
      )
    ) {
      const e = {
        kind: "expense",
        title: spendBare[1].trim(),
        amount: Number(spendBare[2]),
        day,
        currency: "INR",
      };
      const [l, s] = describe(e);
      push(e, l, s);
    }
    // If a date/time was extracted, offer keeping exact literal text for today when ambiguous
    if (hasDateOrTime && primary.title !== text) {
      const literal = makeTask(false);
      push(literal, "Keep exact text", `${literal.title} · ${day}`);
    }
  }

  return {
    primary,
    candidates,
    ambiguous: candidates.length > 1,
  };
}
export function streak(days, through) {
  const logs = [...new Set(days)].filter((d) => d <= through).sort();
  let prev = "",
    count = 0,
    bank = 0,
    earned = 0;
  for (const d of logs) {
    let gap = prev ? Math.round((date(d) - date(prev)) / 86400000) - 1 : 0;
    if (gap > bank) count = 0;
    bank = Math.max(0, bank - gap);
    if (++earned % 7 === 0) bank++;
    count++;
    prev = d;
  }
  const gap = prev
    ? Math.max(0, Math.round((date(through) - date(prev)) / 86400000) - 1)
    : 0;
  return {
    count: gap > bank ? 0 : count,
    bank: Math.max(0, bank - gap),
    total: earned,
  };
}
export const SCHEMA_VERSION = 2;
export const BUILTIN_TRACKERS = ["water", "sleep", "breathe", "mood", "note"];

export function waterGoalForDay(targetDay, dayRecord, state) {
  const explicit = Number(dayRecord?.waterGoal);
  if (Number.isFinite(explicit) && explicit >= 1) return clampInt(explicit, 1, 24, 8);
  const cfg = Number(state?.trackerConfig?.waterGoal);
  return Number.isFinite(cfg) && cfg >= 1 ? clampInt(cfg, 1, 24, 8) : 8;
}

export function focusMinutesForDay(targetDay, state) {
  const prefsFocus = Number(state?.timerPrefs?.focus) || 25;
  const completed = Array.isArray(state?.completedPomodoros)
    ? state.completedPomodoros.filter((p) => p.startedDay === targetDay && p.mode === "focus")
    : [];
  const loggedMins = completed.reduce((s, p) => s + (Number(p.minutes) || prefsFocus), 0);
  const rawCount = Number(state?.days?.[targetDay]?.pomodoros) || 0;
  const extraLegacy = Math.max(0, rawCount - completed.length);
  return loggedMins + extraLegacy * prefsFocus;
}

/**
 * Resolves the canonical ordered list of active tracker keys ("builtin:<type>" and "habit:<id>")
 * and hidden keys without breaking historical data or special built-in widgets.
 */
export function resolveTrackerLayout(state) {
  const cfg = normalizeTrackerConfig(state?.trackerConfig);
  const hiddenBuiltins = new Set(cfg.hidden);
  const habits = Array.isArray(state?.habits) ? state.habits : [];
  const activeHabits = habits.filter((h) => !h.hidden && !h.archived);

  const defaultKeys = [
    "builtin:water",
    activeHabits[0] ? `habit:${activeHabits[0].id}` : null,
    "builtin:sleep",
    activeHabits[1] ? `habit:${activeHabits[1].id}` : null,
    activeHabits[2] ? `habit:${activeHabits[2].id}` : null,
    "builtin:breathe",
    "builtin:mood",
    "builtin:note",
    ...activeHabits.slice(3).map((h) => `habit:${h.id}`),
  ].filter(Boolean);

  const allValidActive = new Set([
    ...BUILTIN_TRACKERS.filter((b) => !hiddenBuiltins.has(`builtin:${b}`) && !hiddenBuiltins.has(b)).map(
      (b) => `builtin:${b}`,
    ),
    ...activeHabits.map((h) => `habit:${h.id}`),
  ]);

  const ordered = [];
  const seen = new Set();
  for (const k of cfg.order) {
    if (allValidActive.has(k) && !seen.has(k)) {
      ordered.push(k);
      seen.add(k);
    }
  }
  for (const k of defaultKeys) {
    if (allValidActive.has(k) && !seen.has(k)) {
      ordered.push(k);
      seen.add(k);
    }
  }
  for (const k of allValidActive) {
    if (!seen.has(k)) {
      ordered.push(k);
      seen.add(k);
    }
  }

  const hiddenKeys = [
    ...BUILTIN_TRACKERS.filter(
      (b) => hiddenBuiltins.has(`builtin:${b}`) || hiddenBuiltins.has(b),
    ).map((b) => `builtin:${b}`),
    ...habits.filter((h) => h.hidden || h.archived).map((h) => `habit:${h.id}`),
  ];

  return { ordered, hiddenKeys, waterGoal: cfg.waterGoal };
}

export function isDateKey(d) {
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const parsed = date(d);
  return !Number.isNaN(parsed.getTime()) && key(parsed) === d;
}

export function defaultTrackerConfig() {
  return {
    waterGoal: 8,
    order: [],
    hidden: [],
  };
}

export function defaultTimerPrefs() {
  return {
    focus: 25,
    short: 5,
    long: 15,
    breathMinutes: 1,
  };
}

export function defaultAudioPrefs() {
  return {
    masterMute: false,
    chimeEnabled: true,
    sfxEnabled: true,
    ambienceEnabled: false,
    volume: 0.65,
  };
}

export function defaultForecast() {
  return { minutes: 30, pages: 15 };
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function clampInt(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function sanitizeTags(rawTags) {
  if (Array.isArray(rawTags)) {
    return [
      ...new Set(
        rawTags
          .filter((t) => typeof t === "string")
          .map((t) => t.trim().slice(0, 32))
          .filter(Boolean),
      ),
    ];
  }
  if (typeof rawTags === "string") {
    return [
      ...new Set(
        rawTags
          .split(",")
          .map((t) => t.trim().slice(0, 32))
          .filter(Boolean),
      ),
    ];
  }
  return [];
}

function sanitizeMilestones(rawMs, fallbackStep = "") {
  if (Array.isArray(rawMs)) {
    return rawMs
      .map((m) => {
        if (typeof m === "string") {
          const text = m.trim().slice(0, 140);
          return text ? { text, done: false } : null;
        }
        if (isPlainObject(m) && typeof m.text === "string") {
          const text = m.text.trim().slice(0, 140);
          return text ? { text, done: Boolean(m.done) } : null;
        }
        return null;
      })
      .filter(Boolean);
  }
  if (typeof fallbackStep === "string" && fallbackStep.trim()) {
    return [{ text: fallbackStep.trim().slice(0, 140), done: false }];
  }
  return [];
}

export function normalizeTrackerConfig(raw) {
  const def = defaultTrackerConfig();
  if (!isPlainObject(raw)) return def;
  const hidden = Array.isArray(raw.hidden)
    ? [
        ...new Set(
          raw.hidden.filter((x) => typeof x === "string" && x.trim()),
        ),
      ]
    : [];
  const order = Array.isArray(raw.order)
    ? [...new Set(raw.order.filter((x) => typeof x === "string" && x.trim()))]
    : [];
  return {
    waterGoal: clampInt(raw.waterGoal, 1, 24, def.waterGoal),
    order,
    hidden,
  };
}

export function normalizeTimerPrefs(raw) {
  const def = defaultTimerPrefs();
  if (!isPlainObject(raw)) return def;
  return {
    focus: clampInt(raw.focus, 1, 180, def.focus),
    short: clampInt(raw.short, 1, 60, def.short),
    long: clampInt(raw.long, 1, 90, def.long),
    breathMinutes: clampInt(raw.breathMinutes, 1, 15, def.breathMinutes),
  };
}

export function normalizeAudioPrefs(raw) {
  const def = defaultAudioPrefs();
  if (!isPlainObject(raw)) return def;
  const vol = Number(raw.volume);
  return {
    masterMute: Boolean(raw.masterMute),
    chimeEnabled: raw.chimeEnabled !== false,
    sfxEnabled: raw.sfxEnabled !== false,
    ambienceEnabled: false,
    volume: Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : def.volume,
  };
}

export function normalizePomoSession(raw) {
  if (!isPlainObject(raw)) return null;
  const mode = ["focus", "short", "long"].includes(raw.mode)
    ? raw.mode
    : "focus";
  const durationSec = clampInt(raw.durationSec, 10, 180 * 60, 25 * 60);
  const startedDay = isDateKey(raw.startedDay) ? raw.startedDay : null;
  const sessionState = ["running", "paused"].includes(raw.state)
    ? raw.state
    : "paused";
  const pausedRemaining =
    raw.pausedRemaining == null
      ? durationSec
      : clampInt(raw.pausedRemaining, 0, 180 * 60, durationSec);
  const startAt = Number.isFinite(Number(raw.startAt))
    ? Number(raw.startAt)
    : null;
  const endAt = Number.isFinite(Number(raw.endAt)) ? Number(raw.endAt) : null;
  if (!startedDay || typeof raw.id !== "string" || !raw.id) return null;
  return {
    id: raw.id.slice(0, 80),
    mode,
    durationSec,
    startAt,
    endAt,
    pausedRemaining,
    startedDay,
    taskId: typeof raw.taskId === "string" ? raw.taskId.slice(0, 80) : "",
    state: sessionState,
  };
}

function normalizeDayRecord(raw) {
  if (!isPlainObject(raw)) return {};
  const out = {};
  if (raw.water != null && Number.isFinite(Number(raw.water))) {
    out.water = clampInt(raw.water, 0, 99, 0);
  }
  if (raw.sleep != null && Number.isFinite(Number(raw.sleep))) {
    const sl = Math.round(Number(raw.sleep) * 4) / 4;
    out.sleep = Math.max(0, Math.min(24, sl));
  }
  if (raw.breath != null && Number.isFinite(Number(raw.breath))) {
    out.breath = clampInt(raw.breath, 0, 240, 0);
  }
  if (raw.mood != null && Number.isFinite(Number(raw.mood))) {
    out.mood = clampInt(raw.mood, 0, 4, 2);
  }
  if (raw.pomodoros != null && Number.isFinite(Number(raw.pomodoros))) {
    out.pomodoros = clampInt(raw.pomodoros, 0, 99, 0);
  }
  if (raw.catPets != null && Number.isFinite(Number(raw.catPets))) {
    out.catPets = clampInt(raw.catPets, 0, 999, 0);
  }
  if (typeof raw.note === "string") {
    out.note = raw.note.slice(0, 2000);
  }
  const tags = sanitizeTags(raw.tags);
  if (tags.length) out.tags = tags;
  if (Number.isFinite(Number(raw.waterGoal))) {
    out.waterGoal = clampInt(raw.waterGoal, 1, 24, 8);
  }
  return out;
}

function normalizeBookRecord(b, warnings = null) {
  const title = typeof b?.title === "string" ? b.title.trim().slice(0, 140) : "";
  const total = Number(b?.total);
  const page = Number(b?.page ?? 0);
  const validTotal = Number.isFinite(total) && total >= 1 ? Math.round(total) : 1;
  const validPage = Number.isFinite(page)
    ? Math.max(0, Math.min(validTotal, Math.round(page)))
    : 0;
  if (warnings && validTotal !== total) {
    warnings.push(`Adjusted invalid total pages for book "${title || "Untitled"}"`);
  }
  const rating = Number(b?.rating);
  const out = {
    id:
      typeof b?.id === "string" && /^[a-z0-9_-]{1,80}$/i.test(b.id)
        ? b.id
        : uid(),
    title: title || "Untitled book",
    page: validPage,
    total: validTotal,
  };
  if (typeof b?.author === "string" && b.author.trim()) {
    out.author = b.author.trim().slice(0, 100);
  } else {
    out.author = "";
  }
  out.rating = Number.isFinite(rating)
    ? Math.max(0, Math.min(5, Math.round(rating)))
    : 0;
  out.note = typeof b?.note === "string" ? b.note.slice(0, 500) : "";
  if (Number.isInteger(b?.color) && b.color >= 0) out.color = b.color;
  if (Number.isFinite(Number(b?.updatedAt))) out.updatedAt = Number(b.updatedAt);
  return out;
}

function normalizeHabitRecord(h) {
  const out = {
    id:
      typeof h?.id === "string" && /^[a-z0-9_-]{1,80}$/i.test(h.id)
        ? h.id
        : uid(),
    title:
      (typeof h?.title === "string" && h.title.trim().slice(0, 60)) || "Habit",
    days: Array.isArray(h?.days)
      ? [...new Set(h.days.filter(isDateKey))].sort()
      : [],
  };
  if (typeof h?.icon === "string" && h.icon.trim()) {
    out.icon = h.icon.trim().slice(0, 32);
  }
  if (typeof h?.color === "string" && h.color.trim()) {
    out.color = h.color.trim().slice(0, 32);
  }
  if ([0, 1, 2].includes(h?.flower)) {
    out.flower = h.flower;
  }
  if (h?.sample) out.sample = true;
  if (h?.hidden) out.hidden = true;
  if (h?.archived) out.archived = true;
  return out;
}

function normalizeTaskRecord(t) {
  const out = {
    id:
      typeof t?.id === "string" && /^[a-z0-9_-]{1,80}$/i.test(t.id)
        ? t.id
        : uid(),
    title:
      (typeof t?.title === "string" && t.title.trim().slice(0, 200)) || "Task",
    day: isDateKey(t?.day) ? t.day : "",
    time:
      typeof t?.time === "string" && /^\d{2}:\d{2}$/.test(t.time)
        ? t.time
        : "",
    minutes: clampInt(t?.minutes, 5, 720, 30),
    done: Boolean(t?.done),
  };
  if (["high", "medium", "low"].includes(t?.priority)) {
    out.priority = t.priority;
  }
  if (t?.sample) out.sample = true;
  return out;
}

function normalizeExpenseRecord(x, fallbackDay) {
  return {
    id:
      typeof x?.id === "string" && /^[a-z0-9_-]{1,80}$/i.test(x.id)
        ? x.id
        : uid(),
    title:
      (typeof x?.title === "string" && x.title.trim().slice(0, 140)) ||
      "Expense",
    amount: Number.isFinite(Number(x?.amount))
      ? Math.max(0, Number(x.amount))
      : 0,
    day: isDateKey(x?.day) ? x.day : fallbackDay,
    currency: ["INR", "USD"].includes(x?.currency) ? x.currency : "INR",
  };
}

function normalizeGoalRecord(g, fallbackDay) {
  const milestones = sanitizeMilestones(g?.milestones, g?.step);
  const out = {
    id:
      typeof g?.id === "string" && /^[a-z0-9_-]{1,80}$/i.test(g.id)
        ? g.id
        : uid(),
    title:
      (typeof g?.title === "string" && g.title.trim().slice(0, 140)) || "Goal",
    why: typeof g?.why === "string" ? g.why.trim().slice(0, 200) : "",
    category:
      typeof g?.category === "string" && g.category.trim()
        ? g.category.trim().slice(0, 40)
        : "Growth",
    year:
      typeof g?.year === "string" && /^\d{4}$/.test(g.year.trim())
        ? g.year.trim()
        : String(date(fallbackDay).getFullYear()),
    step: milestones[0]?.text || "",
    milestones,
    photo:
      typeof g?.photo === "string" &&
      /^data:image\/(png|jpeg|webp);base64,/.test(g.photo)
        ? g.photo
        : "",
  };
  if (typeof g?.photoId === "string" && g.photoId.trim()) {
    out.photoId = g.photoId.trim().slice(0, 80);
  }
  if (typeof g?.photoPath === "string" && g.photoPath.trim()) {
    out.photoPath = g.photoPath.trim().slice(0, 200);
  }
  return out;
}

/**
 * Validates and migrates an imported JSON backup without discarding valid fields
 * or failing on optional legacy fields such as habit.flower.
 */
export function validateAndMigrateBackup(raw, fallbackDay = key(new Date())) {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      error: "Backup file is not a valid Daybloom JSON object.",
    };
  }
  if (raw.schemaVersion != null) {
    const v = Number(raw.schemaVersion);
    if (!Number.isFinite(v) || v < 1) {
      return { ok: false, error: "Backup schema version is invalid." };
    }
    if (v > SCHEMA_VERSION) {
      return {
        ok: false,
        error: `This backup uses Daybloom schema v${v}, which is newer than this app (v${SCHEMA_VERSION}).`,
      };
    }
  }
  if (typeof raw.profile !== "string" || !raw.profile.trim()) {
    return { ok: false, error: "Backup is missing a valid profile name." };
  }
  if (!["cream", "sage", "plum"].includes(raw.theme)) {
    return {
      ok: false,
      error: "Backup specifies an unsupported theme palette.",
    };
  }
  const budget = Number(raw.budget ?? 0);
  if (!Number.isFinite(budget) || budget < 0) {
    return { ok: false, error: "Backup has an invalid budget value." };
  }
  if (!isPlainObject(raw.days)) {
    return { ok: false, error: "Backup is missing a valid days map." };
  }
  for (const [k, d] of Object.entries(raw.days)) {
    if (!isDateKey(k) || !isPlainObject(d)) {
      return {
        ok: false,
        error: `Backup contains an invalid daily entry for "${k}".`,
      };
    }
    if (d.note != null && typeof d.note !== "string") {
      return { ok: false, error: `Invalid journal note format on ${k}.` };
    }
    for (const metric of ["water", "sleep", "breath", "mood", "pomodoros"]) {
      if (d[metric] != null && !Number.isFinite(Number(d[metric]))) {
        return {
          ok: false,
          error: `Invalid ${metric} value on ${k}.`,
        };
      }
    }
  }
  if (!isPlainObject(raw.reset)) {
    return { ok: false, error: "Backup is missing a valid weekly reset map." };
  }
  for (const [k, rec] of Object.entries(raw.reset)) {
    if (
      !isDateKey(k) ||
      !isPlainObject(rec) ||
      !Object.values(rec).every((v) => typeof v === "string")
    ) {
      return {
        ok: false,
        error: `Backup contains an invalid weekly reflection entry for "${k}".`,
      };
    }
  }
  for (const col of ["tasks", "books", "goals", "expenses", "habits"]) {
    if (!Array.isArray(raw[col])) {
      return { ok: false, error: `Backup is missing valid "${col}" list.` };
    }
    for (const item of raw[col]) {
      if (
        !isPlainObject(item) ||
        typeof item.id !== "string" ||
        !/^[a-z0-9_-]{1,80}$/i.test(item.id) ||
        typeof item.title !== "string"
      ) {
        return {
          ok: false,
          error: `Backup contains a malformed record in "${col}".`,
        };
      }
    }
  }
  for (const t of raw.tasks) {
    if ((t.day && !isDateKey(t.day)) || typeof t.time !== "string" || !/^($|\d{2}:\d{2})$/.test(t.time) || !Number.isFinite(Number(t.minutes ?? 30))) {
      return {
        ok: false,
        error: `Backup contains an invalid task schedule for "${t.title || t.id}".`,
      };
    }
  }
  for (const h of raw.habits) {
    if (
      h.flower != null &&
      ![0, 1, 2].includes(h.flower)
    ) {
      return {
        ok: false,
        error: `Invalid flower index on habit "${h.title || h.id}".`,
      };
    }
    if (!Array.isArray(h.days) || !h.days.every(isDateKey)) {
      return {
        ok: false,
        error: `Invalid check-in dates on habit "${h.title || h.id}".`,
      };
    }
  }
  for (const b of raw.books) {
    const total = Number(b.total);
    const page = Number(b.page ?? 0);
    if (!Number.isFinite(total) || total < 1 || !Number.isFinite(page) || page < 0) {
      return {
        ok: false,
        error: `Invalid page range on book "${b.title || b.id}".`,
      };
    }
    if (page > total) {
      return {
        ok: false,
        error: `Current page exceeds total pages on book "${b.title || b.id}".`,
      };
    }
  }
  for (const x of raw.expenses) {
    if (
      !Number.isFinite(Number(x.amount)) ||
      !isDateKey(x.day) ||
      !["INR", "USD"].includes(x.currency)
    ) {
      return {
        ok: false,
        error: `Invalid expense entry "${x.title || x.id}".`,
      };
    }
  }
  for (const g of raw.goals) {
    if (
      g.photo &&
      (typeof g.photo !== "string" ||
        !/^data:image\/(png|jpeg|webp);base64,/.test(g.photo))
    ) {
      return {
        ok: false,
        error: `Unsupported image format on goal "${g.title || g.id}".`,
      };
    }
  }
  const hydrated = hydrateState(raw, fallbackDay);
  return {
    ok: true,
    state: hydrated.state,
    warnings: hydrated.warnings,
  };
}

/**
 * Normalizes persisted IndexedDB data on startup so partial/legacy schemas
 * upgrade cleanly to schema v2 without dropping existing user content.
 */
export function hydrateState(raw, fallbackDay = key(new Date())) {
  if (!isPlainObject(raw)) {
    return { state: seed(fallbackDay), warnings: [], migratedFrom: 0 };
  }
  const warnings = [];
  const prevVersion = Number.isFinite(Number(raw.schemaVersion))
    ? Number(raw.schemaVersion)
    : 1;
  const days = {};
  if (isPlainObject(raw.days)) {
    for (const [k, d] of Object.entries(raw.days)) {
      if (isDateKey(k)) {
        days[k] = normalizeDayRecord(d);
      } else {
        warnings.push(`Skipped invalid day key "${k}"`);
      }
    }
  }
  const reset = {};
  if (isPlainObject(raw.reset)) {
    for (const [k, v] of Object.entries(raw.reset)) {
      if (isDateKey(k) && isPlainObject(v)) {
        const clean = {};
        for (const [pk, pv] of Object.entries(v)) {
          if (typeof pv === "string") clean[pk] = pv.slice(0, 3000);
        }
        reset[k] = clean;
      }
    }
  }
  const defForecast = defaultForecast();
  const fcMin = clampInt(raw.forecast?.minutes, 5, 360, defForecast.minutes);
  const fcPgs = clampInt(raw.forecast?.pages, 1, 200, defForecast.pages);
  const completedPomodoros = Array.isArray(raw.completedPomodoros)
    ? raw.completedPomodoros
        .filter(
          (p) =>
            isPlainObject(p) &&
            typeof p.id === "string" &&
            p.id &&
            isDateKey(p.startedDay),
        )
        .map((p) => ({
          id: p.id.slice(0, 80),
          mode: ["focus", "short", "long"].includes(p.mode)
            ? p.mode
            : "focus",
          minutes: clampInt(p.minutes, 1, 180, 25),
          startedDay: p.startedDay,
          completedAt: Number.isFinite(Number(p.completedAt))
            ? Number(p.completedAt)
            : Date.now(),
          ...(typeof p.taskId === "string" && p.taskId
            ? { taskId: p.taskId.slice(0, 80) }
            : {}),
        }))
    : [];

  const next = {
    schemaVersion: SCHEMA_VERSION,
    profile:
      typeof raw.profile === "string" && raw.profile.trim()
        ? raw.profile.trim().slice(0, 48)
        : "Sai",
    theme: ["cream", "sage", "plum"].includes(raw.theme) ? raw.theme : "cream",
    daylight: raw.daylight === true,
    scene: raw.scene === "meadow" ? "meadow" : "pond",
    weekMode: ["compact", "grid", "agenda"].includes(raw.weekMode)
      ? raw.weekMode
      : "compact",
    weekModeChosen: Boolean(raw.weekModeChosen),
    snap15: raw.snap15 !== false,
    visionMode: ["goals", "collage", "board"].includes(raw.visionMode)
      ? raw.visionMode
      : "goals",
    breathQuote:
      typeof raw.breathQuote === "string"
        ? raw.breathQuote.slice(0, 240)
        : "",
    forecast: { minutes: fcMin, pages: fcPgs },
    budget:
      Number.isFinite(Number(raw.budget)) && Number(raw.budget) >= 0
        ? Number(raw.budget)
        : 0,
    ...(typeof raw.activeBookId === "string" && raw.activeBookId.trim()
      ? { activeBookId: raw.activeBookId.trim().slice(0, 80) }
      : {}),
    trackerConfig: normalizeTrackerConfig(raw.trackerConfig),
    timerPrefs: normalizeTimerPrefs(raw.timerPrefs),
    audioPrefs: normalizeAudioPrefs(raw.audioPrefs),
    pomoSession: normalizePomoSession(raw.pomoSession),
    completedPomodoros,
    days,
    reset,
    tasks: Array.isArray(raw.tasks) ? raw.tasks.map(normalizeTaskRecord) : [],
    habits: Array.isArray(raw.habits)
      ? raw.habits.map(normalizeHabitRecord)
      : [],
    books: Array.isArray(raw.books)
      ? raw.books.map((b) => normalizeBookRecord(b, warnings))
      : [],
    expenses: Array.isArray(raw.expenses)
      ? raw.expenses.map((x) => normalizeExpenseRecord(x, fallbackDay))
      : [],
    goals: Array.isArray(raw.goals)
      ? raw.goals.map((g) => normalizeGoalRecord(g, fallbackDay))
      : [],
  };
  return { state: next, warnings, migratedFrom: prevVersion };
}

export function seed(day) {
  return {
    schemaVersion: SCHEMA_VERSION,
    profile: "Sai",
    theme: "cream",
    daylight: false,
    scene: "pond",
    weekMode: "compact",
    weekModeChosen: false,
    snap15: true,
    visionMode: "goals",
    breathQuote: "",
    activeBookId: "",
    forecast: defaultForecast(),
    budget: 0,
    trackerConfig: defaultTrackerConfig(),
    timerPrefs: defaultTimerPrefs(),
    audioPrefs: defaultAudioPrefs(),
    pomoSession: null,
    completedPomodoros: [],
    days: {},
    reset: {},
    expenses: [],
    books: [],
    goals: [],
    tasks: [
      ["Morning walk", "07:30"],
      ["Revise data science notes", "10:00"],
      ["Work on a new track", "16:00"],
      ["Read before bed", "21:30"],
    ].map(([title, time], i) => ({
      id: uid(),
      title,
      time,
      day,
      done: i === 0,
      sample: true,
      minutes: 30,
    })),
    habits: ["Movement", "Music practice", "Reading"].map((title, i) => ({
      id: uid(),
      title,
      flower: i,
      days: [],
      sample: true,
    })),
  };
}

// =========================================================================
// PHASE 3: LOCAL-FIRST SYNC DIFF, FIELD MERGE, CONFLICT POLICY & TOMBSTONES
// =========================================================================

export function createSyncOpId() {
  return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function stableJsonEq(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

const PROFILE_SYNC_KEYS = [
  "profile",
  "theme",
  "daylight",
  "scene",
  "weekMode",
  "weekModeChosen",
  "snap15",
  "visionMode",
  "breathQuote",
  "forecast",
  "budget",
  "activeBookId",
  "trackerConfig",
  "timerPrefs",
  "audioPrefs",
];

function diffCollectionEntity(entity, prevList = [], nextList = [], revMap = {}, opts = {}) {
  const ops = [];
  const prevReal = new Map();
  const nextReal = new Map();
  for (const item of Array.isArray(prevList) ? prevList : []) {
    if (item && item.id && !item.sample) prevReal.set(item.id, item);
  }
  for (const item of Array.isArray(nextList) ? nextList : []) {
    if (item && item.id && !item.sample) nextReal.set(item.id, item);
  }
  const nowIso = new Date().toISOString();

  for (const [id] of prevReal) {
    if (!nextReal.has(id)) {
      const baseRev = Number(revMap[`${entity}:${id}`]?.rev || 0);
      ops.push({
        opId: createSyncOpId(),
        entity,
        recordId: id,
        action: "delete",
        deletedAt: nowIso,
        baseRevision: baseRev,
        fields: {},
      });
    }
  }

  for (const [id, nextItem] of nextReal) {
    const prevItem = prevReal.get(id);
    const baseRev = Number(revMap[`${entity}:${id}`]?.rev || 0);
    if (!prevItem) {
      const { sample: _s, days: _d, photo: _p, ...clean } = nextItem;
      ops.push({
        opId: createSyncOpId(),
        entity,
        recordId: id,
        action: "upsert",
        baseRevision: baseRev,
        fields: clean,
      });
      continue;
    }
    const fields = {};
    const deltas = {};
    for (const k of Object.keys(nextItem)) {
      if (k === "id" || k === "sample" || k === "days" || k === "photo") continue;
      if (!stableJsonEq(prevItem[k], nextItem[k])) {
        if (
          entity === "books" &&
          k === "page" &&
          opts.pageDeltaId === id &&
          typeof opts.pageDeltaAmount === "number" &&
          opts.pageDeltaAmount !== 0
        ) {
          deltas.page = opts.pageDeltaAmount;
        } else {
          fields[k] = nextItem[k];
        }
      }
    }
    if (Object.keys(fields).length || Object.keys(deltas).length) {
      ops.push({
        opId: createSyncOpId(),
        entity,
        recordId: id,
        action: "upsert",
        baseRevision: baseRev,
        fields,
        deltas,
      });
    }
  }
  return ops;
}

export function diffStateToOutboxOps(prev, next, revMap = {}, opts = {}) {
  if (!prev || !next) return [];
  const ops = [];
  const nowIso = new Date().toISOString();

  // 1. Planner profile / preferences (granular per changed key)
  const profFields = {};
  for (const k of PROFILE_SYNC_KEYS) {
    if (!stableJsonEq(prev[k], next[k])) profFields[k] = next[k];
  }
  if (Object.keys(profFields).length) {
    ops.push({
      opId: createSyncOpId(),
      entity: "planner_profile",
      recordId: "main",
      action: "upsert",
      baseRevision: Number(revMap["planner_profile:main"]?.rev || 0),
      fields: profFields,
    });
  }

  // 2. Collections (tasks, habits, books, expenses, goals — skipping sample entries)
  ops.push(...diffCollectionEntity("tasks", prev.tasks, next.tasks, revMap, opts));
  ops.push(...diffCollectionEntity("habits", prev.habits, next.habits, revMap, opts));
  ops.push(...diffCollectionEntity("books", prev.books, next.books, revMap, opts));
  ops.push(...diffCollectionEntity("expenses", prev.expenses, next.expenses, revMap, opts));
  ops.push(...diffCollectionEntity("goals", prev.goals, next.goals, revMap, opts));

  // 3. Habit check-ins (habit_id|day unique rows with tombstones on uncheck)
  const prevHabMap = new Map(
    (Array.isArray(prev.habits) ? prev.habits : [])
      .filter((h) => h && h.id && !h.sample)
      .map((h) => [h.id, new Set(Array.isArray(h.days) ? h.days : [])]),
  );
  for (const h of Array.isArray(next.habits) ? next.habits : []) {
    if (!h || !h.id || h.sample) continue;
    const pDays = prevHabMap.get(h.id) || new Set();
    const nDays = new Set(Array.isArray(h.days) ? h.days : []);
    for (const d of nDays) {
      if (!pDays.has(d)) {
        const rid = `${h.id}|${d}`;
        ops.push({
          opId: createSyncOpId(),
          entity: "habit_checkins",
          recordId: rid,
          action: "upsert",
          baseRevision: Number(revMap[`habit_checkins:${rid}`]?.rev || 0),
          fields: { habitId: h.id, day: d, completed: true },
        });
      }
    }
    for (const d of pDays) {
      if (!nDays.has(d)) {
        const rid = `${h.id}|${d}`;
        ops.push({
          opId: createSyncOpId(),
          entity: "habit_checkins",
          recordId: rid,
          action: "upsert",
          deletedAt: nowIso,
          baseRevision: Number(revMap[`habit_checkins:${rid}`]?.rev || 0),
          fields: { habitId: h.id, day: d, completed: false },
        });
      }
    }
  }

  // 4. Daily logs
  const dayKeys = new Set([
    ...Object.keys(prev.days || {}),
    ...Object.keys(next.days || {}),
  ]);
  const dayFieldsKeys = [
    "water",
    "waterGoal",
    "sleep",
    "mood",
    "tags",
    "note",
    "breath",
    "pomodoros",
    "catPets",
  ];
  for (const d of dayKeys) {
    const pd = prev.days?.[d] || {};
    const nd = next.days?.[d] || {};
    const baseRev = Number(revMap[`daily_logs:${d}`]?.rev || 0);
    const fields = {};
    const deltas = {};
    for (const k of dayFieldsKeys) {
      if (!stableJsonEq(pd[k], nd[k])) {
        if (k === "water" && typeof opts.waterDeltaDay === "string" && opts.waterDeltaDay === d) {
          const delta = Number(nd.water || 0) - Number(pd.water || 0);
          if (delta !== 0) deltas.water = delta;
        } else if (k === "breath" && typeof opts.breathDeltaDay === "string" && opts.breathDeltaDay === d) {
          const delta = Number(nd.breath || 0) - Number(pd.breath || 0);
          if (delta > 0) deltas.breath = delta;
        } else {
          fields[k] = nd[k] === undefined ? null : nd[k];
        }
      }
    }
    if (Object.keys(fields).length || Object.keys(deltas).length) {
      ops.push({
        opId: createSyncOpId(),
        entity: "daily_logs",
        recordId: d,
        action: "upsert",
        baseRevision: baseRev,
        fields,
        deltas,
      });
    }
  }

  // 4b. Idempotent completed focus sessions (top-level array with unique session id)
  const prevCompIds = new Set(
    (Array.isArray(prev.completedPomodoros) ? prev.completedPomodoros : [])
      .map((p) => p?.id)
      .filter(Boolean),
  );
  for (const p of Array.isArray(next.completedPomodoros) ? next.completedPomodoros : []) {
    if (!p?.id || prevCompIds.has(p.id)) continue;
    ops.push({
      opId: createSyncOpId(),
      entity: "completed_pomodoros",
      recordId: p.id,
      action: "upsert",
      baseRevision: 0,
      fields: {
        startedDay: p.startedDay || "",
        mode: p.mode || "focus",
        minutes: Number(p.minutes || 25),
        taskId: p.taskId || "",
        completedAt: Number(p.completedAt || Date.now()),
      },
    });
  }

  // 5. Weekly resets
  const resetKeys = new Set([
    ...Object.keys(prev.reset || {}),
    ...Object.keys(next.reset || {}),
  ]);
  for (const wk of resetKeys) {
    const pr = prev.reset?.[wk] || {};
    const nr = next.reset?.[wk] || {};
    if (!stableJsonEq(pr, nr)) {
      const allKeys = new Set([...Object.keys(pr), ...Object.keys(nr)]);
      const fields = {};
      for (const fk of allKeys) {
        if (!stableJsonEq(pr[fk], nr[fk])) fields[fk] = nr[fk] ?? "";
      }
      if (Object.keys(fields).length) {
        ops.push({
          opId: createSyncOpId(),
          entity: "weekly_resets",
          recordId: wk,
          action: "upsert",
          baseRevision: Number(revMap[`weekly_resets:${wk}`]?.rev || 0),
          fields,
        });
      }
    }
  }

  return ops;
}

export function summarizeLocalDataForMerge(state) {
  const s = state || {};
  const tasks = (s.tasks || []).filter((t) => t && !t.sample).length;
  const habits = (s.habits || []).filter((h) => h && !h.sample).length;
  const checkins = (s.habits || [])
    .filter((h) => h && !h.sample)
    .reduce((sum, h) => sum + (Array.isArray(h.days) ? h.days.length : 0), 0);
  const days = Object.keys(s.days || {}).filter((k) => {
    const d = s.days[k];
    return d && (d.water || d.sleep != null || d.mood != null || d.note || d.breath || (d.tags || []).length || d.pomodoros);
  }).length;
  const books = (s.books || []).length;
  const expenses = (s.expenses || []).length;
  const goals = (s.goals || []).length;
  const resets = Object.keys(s.reset || {}).length;
  const pomodoros = (s.completedPomodoros || []).length;
  const photos = (s.goals || []).filter((g) => g && (g.photoId || g.photo)).length;
  return {
    tasks,
    habits,
    checkins,
    days,
    books,
    expenses,
    goals,
    resets,
    pomodoros,
    photos,
    total: tasks + habits + checkins + days + books + expenses + goals + resets + pomodoros,
  };
}

export function mergePlannerStates(baseState, incomingState, dayFallback = "") {
  const base = hydrateState(baseState, dayFallback).state;
  const inc = hydrateState(incomingState, dayFallback).state;

  const mergeById = (arrA, arrB) => {
    const map = new Map();
    for (const item of arrA || []) if (item?.id) map.set(item.id, structuredClone(item));
    for (const item of arrB || []) {
      if (!item?.id || item.sample) continue;
      if (!map.has(item.id)) {
        map.set(item.id, structuredClone(item));
      } else {
        const cur = map.get(item.id);
        if (cur.sample) {
          map.set(item.id, structuredClone(item));
        } else if (Array.isArray(cur.days) || Array.isArray(item.days)) {
          cur.days = [...new Set([...(cur.days || []), ...(item.days || [])])].sort();
        }
      }
    }
    return [...map.values()];
  };

  base.tasks = mergeById(base.tasks, inc.tasks);
  base.habits = mergeById(base.habits, inc.habits);
  base.books = mergeById(base.books, inc.books);
  base.expenses = mergeById(base.expenses, inc.expenses);
  base.goals = mergeById(base.goals, inc.goals);

  for (const [d, incDay] of Object.entries(inc.days || {})) {
    const cur = base.days[d] || {};
    if (Number(incDay.water || 0) > Number(cur.water || 0)) cur.water = incDay.water;
    if (Number(incDay.breath || 0) > Number(cur.breath || 0)) cur.breath = incDay.breath;
    if (Number(incDay.pomodoros || 0) > Number(cur.pomodoros || 0)) cur.pomodoros = incDay.pomodoros;
    if (cur.sleep == null && incDay.sleep != null) cur.sleep = incDay.sleep;
    if (cur.mood == null && incDay.mood != null) cur.mood = incDay.mood;
    if (incDay.waterGoal != null && cur.waterGoal == null) cur.waterGoal = incDay.waterGoal;
    const mergedTags = [...new Set([...(cur.tags || []), ...(incDay.tags || [])])];
    if (mergedTags.length) cur.tags = mergedTags;
    if (!cur.note && incDay.note) cur.note = incDay.note;
    else if (cur.note && incDay.note && cur.note !== incDay.note) {
      cur.note = `${cur.note}\n${incDay.note}`;
    }
    base.days[d] = cur;
  }

  const seenPomo = new Set((base.completedPomodoros || []).map((p) => p.id));
  for (const p of inc.completedPomodoros || []) {
    if (p?.id && !seenPomo.has(p.id)) {
      seenPomo.add(p.id);
      base.completedPomodoros.push(structuredClone(p));
    }
  }

  for (const [wk, r] of Object.entries(inc.reset || {})) {
    if (!base.reset[wk]) base.reset[wk] = structuredClone(r);
  }
  return hydrateState(base, dayFallback).state;
}

export function applyRemoteChangeToState(state, change, pendingOps = [], revMap = {}, dayFallback = "") {
  const s = state;
  const conflicts = [];
  const { entity, recordId, action, payload = {}, deletedAt, revision = 1 } = change || {};
  if (!entity || !recordId) return { state: s, conflicts };

  const key = `${entity}:${recordId}`;
  const prevEntry = revMap[key];
  const pendingForRec = (pendingOps || []).filter(
    (op) => op && op.entity === entity && op.recordId === recordId,
  );
  const pendingFields = new Set();
  for (const op of pendingForRec) {
    for (const k of Object.keys(op.fields || {})) pendingFields.add(k);
  }

  // Tombstone protection: deletion wins and prevents stale device resurrection
  if (action === "delete" || deletedAt) {
    revMap[key] = { rev: revision, deleted: true };
    if (entity === "tasks") s.tasks = s.tasks.filter((x) => x.id !== recordId);
    else if (entity === "habits") s.habits = s.habits.filter((x) => x.id !== recordId);
    else if (entity === "books") s.books = s.books.filter((x) => x.id !== recordId);
    else if (entity === "expenses") s.expenses = s.expenses.filter((x) => x.id !== recordId);
    else if (entity === "goals") s.goals = s.goals.filter((x) => x.id !== recordId);
    else if (entity === "habit_checkins") {
      const [hid, day] = recordId.split("|");
      const h = s.habits.find((x) => x.id === hid);
      if (h) h.days = (h.days || []).filter((d) => d !== day);
    } else if (entity === "weekly_resets") {
      delete s.reset[recordId];
    }
    return { state: s, conflicts };
  }

  if (prevEntry?.deleted && prevEntry.rev >= revision) {
    return { state: s, conflicts };
  }
  revMap[key] = { rev: revision, deleted: false };

  const applyFieldWithConflict = (targetObj, fieldKey, incomingVal, preserveText = false) => {
    if (pendingFields.has(fieldKey) && !stableJsonEq(targetObj[fieldKey], incomingVal)) {
      const pendingOp = pendingForRec.find((op) => Object.prototype.hasOwnProperty.call(op.fields || {}, fieldKey));
      if (pendingOp && Number(pendingOp.baseRevision || 0) < revision) {
        conflicts.push({
          entity,
          recordId,
          field: fieldKey,
          localValue: targetObj[fieldKey],
          remoteValue: incomingVal,
          ts: Date.now(),
        });
        if (preserveText && typeof targetObj[fieldKey] === "string" && typeof incomingVal === "string") {
          targetObj[fieldKey] = `${incomingVal}\n\n[Local edit kept]\n${targetObj[fieldKey]}`;
          return;
        }
        targetObj[fieldKey] = incomingVal;
      }
      return;
    }
    if (incomingVal === null) delete targetObj[fieldKey];
    else targetObj[fieldKey] = incomingVal;
  };

  if (entity === "planner_profile") {
    for (const k of PROFILE_SYNC_KEYS) {
      if (Object.prototype.hasOwnProperty.call(payload, k)) {
        applyFieldWithConflict(s, k, payload[k]);
      }
    }
  } else if (["tasks", "habits", "books", "expenses", "goals"].includes(entity)) {
    const list = s[entity];
    let rec = list.find((x) => x.id === recordId);
    if (!rec) {
      rec = { id: recordId, ...(entity === "habits" ? { days: [] } : {}) };
      list.push(rec);
    }
    delete rec.sample;
    for (const [k, v] of Object.entries(payload)) {
      if (k === "_deltas" || k === "sample" || k === "days") continue;
      applyFieldWithConflict(rec, k, v, k === "note" || k === "why");
    }
    if (payload._deltas && typeof payload._deltas.page === "number" && entity === "books") {
      rec.page = Math.max(0, Math.min(rec.total || 9999, Number(rec.page || 0) + payload._deltas.page));
    }
  } else if (entity === "habit_checkins") {
    const hid = payload.habitId || recordId.split("|")[0];
    const day = payload.day || recordId.split("|")[1];
    const h = s.habits.find((x) => x.id === hid);
    if (h && day) {
      h.days = Array.isArray(h.days) ? h.days : [];
      if (payload.completed !== false) {
        if (!h.days.includes(day)) h.days.push(day);
      } else {
        h.days = h.days.filter((d) => d !== day);
      }
    }
  } else if (entity === "daily_logs") {
    const d = s.days[recordId] || {};
    s.days[recordId] = d;
    if (payload._deltas && typeof payload._deltas.water === "number") {
      d.water = Math.max(0, Math.min(99, Number(d.water || 0) + payload._deltas.water));
    } else if (Object.prototype.hasOwnProperty.call(payload, "water")) {
      applyFieldWithConflict(d, "water", payload.water);
    }
    if (payload._deltas && typeof payload._deltas.breath === "number") {
      d.breath = Math.max(0, Math.min(240, Number(d.breath || 0) + payload._deltas.breath));
    } else if (Object.prototype.hasOwnProperty.call(payload, "breath")) {
      applyFieldWithConflict(d, "breath", payload.breath);
    }
    for (const k of ["waterGoal", "sleep", "mood", "tags", "note", "pomodoros", "catPets"]) {
      if (Object.prototype.hasOwnProperty.call(payload, k)) {
        applyFieldWithConflict(d, k, payload[k], k === "note");
      }
    }
  } else if (entity === "completed_pomodoros") {
    s.completedPomodoros = Array.isArray(s.completedPomodoros) ? s.completedPomodoros : [];
    if (!s.completedPomodoros.some((p) => p?.id === recordId)) {
      s.completedPomodoros.push({
        id: recordId,
        startedDay: payload.startedDay || dayFallback,
        mode: payload.mode || "focus",
        minutes: Number(payload.minutes || 25),
        completedAt: Number(payload.completedAt || Date.now()),
        ...(payload.taskId ? { taskId: payload.taskId } : {}),
      });
    }
  } else if (entity === "weekly_resets") {
    const wk = s.reset[recordId] || {};
    s.reset[recordId] = wk;
    for (const [k, v] of Object.entries(payload)) {
      if (k === "_deltas") continue;
      applyFieldWithConflict(wk, k, v, true);
    }
  }

  return { state: hydrateState(s, dayFallback).state, conflicts };
}

