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
export function seed(day) {
  return {
    profile: "Sai",
    theme: "cream",
    days: {},
    reset: {},
    budget: 0,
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
