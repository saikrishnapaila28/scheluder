import {
  colors,
  jewel,
  floatingLights,
  meadowPlants,
  meadowCat,
  miniBloom,
  positionLights,
  startScene,
  syncCursorHost,
} from "./scene.js";
import { draw } from "./assets/vendor.js";
import { createStore } from "./store.js";
import { createAudioManager } from "./audio.js";
import { createSyncEngine } from "./sync.js";
import { createGoogleDriveSyncEngine } from "./sync-gdrive.js";
import { MANUAL_TOPICS } from "./manual.js";
import {
  SCHEMA_VERSION,
  BUILTIN_TRACKERS,
  key,
  date,
  add,
  monday,
  uid,
  interpret,
  analyzeCapture,
  snapMinutes,
  parseTimeMinutes,
  formatMinutesTime,
  streak,
  seed,
  validateAndMigrateBackup,
  waterGoalForDay,
  focusMinutesForDay,
  resolveTrackerLayout,
  normalizeTrackerConfig,
  normalizeTimerPrefs,
  normalizeAudioPrefs,
  summarizeLocalDataForMerge,
  mergePlannerStates,
} from "./model.js";

const $ = (s, root = document) => root.querySelector(s),
  main = $("main"),
  modal = $("dialog"),
  today = () => key(new Date()),
  reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

let day = today(),
  view = "today",
  breatheTimer,
  toastTimer,
  storage = true,
  draft = "",
  captureChoice = 0,
  bookIncrement = 0,
  expanded = false,
  taskFilter = "all", // "all" | "priority"
  journalMoodFilter = "all", // "all" | "0".."4"
  shelfFilter = "all", // "all" | "reading" | "finished" | "queued"
  catReactionIdx = 0,
  kbGrab = null; // { id, origDay, origTime, curDay, curTime }

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2, "": 3 };
const PRIORITY_META = {
  high: ["P1", "High priority"],
  medium: ["P2", "Medium priority"],
  low: ["P3", "Low priority"],
  "": ["", "Set priority"],
};
const MOOD_TAGS = [
  "Calm",
  "Focused",
  "Grateful",
  "Energized",
  "Tired",
  "Stressed",
];
const CAT_REACTIONS = [
  "Purrr~ ♡",
  "Mrrp! ✦",
  "*happy stretch*",
  "*slow blink* ♡",
  "*kneads grass*",
  "Meow~ ✿",
];
const POMO_MODES = {
  focus: "Focus",
  short: "Short break",
  long: "Long break",
};
let pomoIdleMode = "focus";
let pomoIdleTaskId = "";
let pomoTicker = 0;
let pomoCompleting = false;

function getTimerPrefs() {
  return normalizeTimerPrefs(state?.timerPrefs);
}

function activePomoSnapshot(now = Date.now()) {
  const prefs = getTimerPrefs();
  const sess = state?.pomoSession;
  if (sess && (sess.state === "running" || sess.state === "paused")) {
    const mode = POMO_MODES[sess.mode] ? sess.mode : "focus";
    const total = Math.max(10, Number(sess.durationSec) || prefs[mode] * 60);
    const seconds =
      sess.state === "running" && Number.isFinite(sess.endAt)
        ? Math.max(0, Math.ceil((sess.endAt - now) / 1000))
        : Math.max(0, Math.round(sess.pausedRemaining ?? total));
    return {
      active: true,
      id: sess.id,
      mode,
      total,
      seconds,
      running: sess.state === "running",
      paused: sess.state === "paused",
      startedDay: sess.startedDay || today(),
      taskId: sess.taskId || "",
    };
  }
  const mode = POMO_MODES[pomoIdleMode] ? pomoIdleMode : "focus";
  const total = prefs[mode] * 60;
  return {
    active: false,
    id: "",
    mode,
    total,
    seconds: total,
    running: false,
    paused: false,
    startedDay: today(),
    taskId: pomoIdleTaskId,
  };
}

function getAudioPrefs() {
  return normalizeAudioPrefs(state?.audioPrefs);
}

const audioMgr = createAudioManager({
  getPrefs: () => getAudioPrefs(),
});

function playSoftSound(kind = "bell", opts = {}) {
  return audioMgr.playCue(kind, opts);
}

function formatClock(sec) {
  const s = Math.max(0, Math.round(sec));
  return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
}

function syncPomoUI() {
  const snap = activePomoSnapshot();
  const clock = formatClock(snap.seconds);
  const pct = snap.total > 0 ? ((snap.total - snap.seconds) / snap.total) * 100 : 0;
  document.querySelectorAll(".pomoClock").forEach((el) => (el.textContent = clock));
  document.querySelectorAll(".pomoArc").forEach((el) => {
    el.setAttribute("stroke-dashoffset", String((100 - pct).toFixed(2)));
  });
  document.querySelectorAll(".pomoToggleBtn").forEach((el) => {
    el.innerHTML =
      icon(snap.running ? "pause" : "play") +
      (snap.running ? "Pause" : snap.paused ? "Resume" : "Start");
  });
  document.querySelectorAll(".pomoMiniTime").forEach((el) => {
    el.textContent = snap.running
      ? `${POMO_MODES[snap.mode]} · ${clock}`
      : snap.paused
        ? `${clock} paused`
        : `${clock} focus`;
  });
  document.querySelectorAll(".pomoCard").forEach((el) => el.classList.toggle("isRunning", snap.running));
  draw();
}

function stopPomoTicker() {
  clearInterval(pomoTicker);
  pomoTicker = 0;
}

function startPomoTicker() {
  stopPomoTicker();
  if (state?.pomoSession?.state === "running") {
    pomoTicker = setInterval(reconcilePomo, 250);
  }
}

async function reconcilePomo() {
  const sess = state?.pomoSession;
  if (!sess || sess.state !== "running") {
    stopPomoTicker();
    return;
  }
  if (Date.now() >= sess.endAt) {
    await completePomoSession(false, true);
  } else {
    syncPomoUI();
  }
}

async function completePomoSession(manual = false, fromReconcile = false) {
  if (pomoCompleting) return;
  pomoCompleting = true;
  stopPomoTicker();
  try {
    const snap = activePomoSnapshot();
    if (fromReconcile && !snap.active) return;

    const sessionId = snap.id || uid();
    const completedMode = snap.mode;
    const creditDay = snap.startedDay || today();
    const durationMin = Math.max(1, Math.round(snap.total / 60));
    const taskId = snap.taskId || "";

    let alreadyLogged = false;
    await mutateState("Complete focus session", (draft) => {
      if (fromReconcile && !draft.pomoSession) {
        alreadyLogged = true;
        return false;
      }
      if (
        draft.pomoSession &&
        draft.pomoSession.id &&
        draft.pomoSession.id !== sessionId
      ) {
        alreadyLogged = true;
        return false;
      }
      draft.pomoSession = null;
      if (completedMode === "focus") {
        draft.completedPomodoros = Array.isArray(draft.completedPomodoros)
          ? draft.completedPomodoros
          : [];
        if (draft.completedPomodoros.some((p) => p.id === sessionId)) {
          alreadyLogged = true;
          return;
        }
        draft.completedPomodoros.push({
          id: sessionId,
          mode: "focus",
          minutes: durationMin,
          startedDay: creditDay,
          completedAt: Date.now(),
          ...(taskId ? { taskId } : {}),
        });
        if (draft.completedPomodoros.length > 300) {
          draft.completedPomodoros = draft.completedPomodoros.slice(-300);
        }
        const dd = (draft.days[creditDay] ??= {});
        dd.pomodoros = (dd.pomodoros || 0) + 1;
      }
    });

    if (alreadyLogged) {
      if (view === "today") render();
      else syncPomoUI();
      return;
    }

    if (completedMode === "focus") {
      const dCount = state.days[creditDay]?.pomodoros || 0;
      pomoIdleMode = dCount % 4 === 0 ? "long" : "short";
      playSoftSound("bell");
      const dayNote = creditDay !== day ? ` (logged for ${fmt(creditDay)})` : "";
      notify(
        (manual ? "Focus session logged (+15 XP)" : "Focus session complete! Take a short break.") +
          dayNote,
      );
    } else {
      pomoIdleMode = "focus";
      playSoftSound("bell");
      notify("Break finished · Ready to focus");
    }
    if (view === "today") render();
    else syncPomoUI();
  } finally {
    pomoCompleting = false;
  }
}

async function togglePomo() {
  const snap = activePomoSnapshot();
  if (snap.running) {
    stopPomoTicker();
    const rem = snap.seconds;
    await mutateState("Pause focus timer", (draft) => {
      if (!draft.pomoSession) return false;
      draft.pomoSession = {
        ...draft.pomoSession,
        state: "paused",
        pausedRemaining: rem,
        endAt: null,
      };
    });
    syncPomoUI();
    return;
  }
  const now = Date.now();
  if (snap.paused && state.pomoSession) {
    const rem = Math.max(1, snap.seconds);
    await mutateState("Resume focus timer", (draft) => {
      if (!draft.pomoSession) return false;
      draft.pomoSession = {
        ...draft.pomoSession,
        state: "running",
        pausedRemaining: rem,
        endAt: now + rem * 1000,
      };
    });
  } else {
    const mode = snap.mode;
    const durationSec = snap.total;
    const sessionId = uid();
    const startedDay = today();
    const taskId = pomoIdleTaskId;
    await mutateState("Start focus timer", (draft) => {
      draft.pomoSession = {
        id: sessionId,
        mode,
        durationSec,
        startAt: now,
        endAt: now + durationSec * 1000,
        pausedRemaining: durationSec,
        startedDay,
        taskId,
        state: "running",
      };
    });
  }
  startPomoTicker();
  syncPomoUI();
}

async function setPomoMode(mode) {
  if (!POMO_MODES[mode]) return;
  stopPomoTicker();
  pomoIdleMode = mode;
  if (state.pomoSession) {
    await mutateState("Switch timer mode", (draft) => {
      draft.pomoSession = null;
    });
  }
  if (view === "today") render();
  else syncPomoUI();
}

async function resetPomo() {
  stopPomoTicker();
  if (state.pomoSession) {
    pomoIdleMode = state.pomoSession.mode || pomoIdleMode;
    await mutateState("Reset focus timer", (draft) => {
      draft.pomoSession = null;
    });
  }
  if (view === "today") render();
  else syncPomoUI();
}

const undoStack = [];
const MAX_UNDO = 25;

const store = createStore({
  dayFn: today,
  onRemoteSync: (nextState, _rev, { rebased } = {}) => {
    state = nextState;
    applyMode();
    if (!modal.open) render();
    if (rebased) {
      announce("Merged recent changes from another tab");
    }
  },
  onStorageError: (errMsg) => {
    storage = false;
    notify("Storage unavailable: " + errMsg + ". Export a backup in Settings.");
  },
});

const boot = await store.load();
let state = boot.state;
storage = boot.storageHealthy;
let deferredInstallPrompt = null;
let swWaitingWorker = null;
let swReloadApproved = false;

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (modal.open && $(".installPwaBox")) updateSyncSettingsUi();
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    notify("Daybloom installed on this device!");
    if (modal.open && $(".installPwaBox")) updateSyncSettingsUi();
  });
}

function promptSyncMergeChoice(summary, email) {
  return new Promise((resolve) => {
    let settled = false;
    const origOnClose = modal.onclose;
    const finishChoice = (val) => {
      if (settled) return;
      settled = true;
      modal.onclose = origOnClose;
      if (modal.open) modal.close();
      resolve(val);
    };
    const counts = [
      summary.tasks && `${summary.tasks} task${summary.tasks === 1 ? "" : "s"}`,
      summary.habits && `${summary.habits} habit${summary.habits === 1 ? "" : "s"}`,
      summary.days && `${summary.days} daily log${summary.days === 1 ? "" : "s"}`,
      summary.books && `${summary.books} book${summary.books === 1 ? "" : "s"}`,
      summary.expenses && `${summary.expenses} expense${summary.expenses === 1 ? "" : "s"}`,
      summary.goals && `${summary.goals} goal${summary.goals === 1 ? "" : "s"}`,
      summary.photos && `${summary.photos} photo${summary.photos === 1 ? "" : "s"}`,
    ]
      .filter(Boolean)
      .join(" · ");
    open(
      "Bring local data to your account?",
      `<p>This browser has existing entries (<strong>${esc(counts || summary.total + " items")}</strong>). Untouched demo examples are never uploaded.</p>
       <p class="muted">Signing in as <strong>${esc(email || "your account")}</strong>:</p>
       <div class="syncMergeChoices">
         <button type="button" class="primary" data-merge-choice="merge">Merge local &amp; cloud account</button>
         <button type="button" class="soft" data-merge-choice="cloud">Use cloud account only (keep local offline separately)</button>
         <button type="button" class="textbutton" data-merge-choice="cancel">Cancel sign-in</button>
       </div>`,
      () => finishChoice("merge"),
      { className: "syncMergeDialog" },
    );
    modal.querySelectorAll("[data-merge-choice]").forEach((el) => {
      el.addEventListener("click", () => finishChoice(el.dataset.mergeChoice || "cancel"));
    });
    modal.onclose = () => {
      origOnClose?.();
      finishChoice("cancel");
    };
  });
}

async function canActivateSyncProvider(provider) {
  const current = await store.getGlobalMeta("syncProvider");
  if (current && current !== provider) {
    const label = current === "gdrive" ? "Google Drive" : "Cloud account";
    return {
      ok: false,
      error: `Already connected to ${label}. Sign out first to switch sync provider.`,
    };
  }
  return { ok: true };
}

async function onSyncProviderActivated(provider) {
  await store.setGlobalMeta("syncProvider", provider);
}

async function onSyncProviderDeactivated(provider) {
  const current = await store.getGlobalMeta("syncProvider");
  if (current === provider) {
    await store.setGlobalMeta("syncProvider", null);
  }
}

function getActiveSyncEngine() {
  if (gdriveSync?.getSession?.()?.userId) return gdriveSync;
  if (sync?.getSession?.()?.userId) return sync;
  const gCfg = gdriveSync?.getConfig?.();
  const sCfg = sync?.getConfig?.();
  const pref = (typeof window !== "undefined" && window.__DAYBLOOM_CONFIG__?.syncProvider) || "auto";
  if (pref === "gdrive" && gCfg) return gdriveSync;
  if (pref === "supabase" && sCfg) return sync;
  if (gCfg?.authMode === "proxy") return gdriveSync;
  if (gCfg && !sCfg) return gdriveSync;
  if (sCfg) return sync;
  return gCfg ? gdriveSync : sync;
}

function updateRailSyncBadge() {
  const eng = getActiveSyncEngine();
  const st = eng?.getStatus?.();
  const avatarBtn = $(".rail .avatar");
  if (!avatarBtn || !st) return;
  avatarBtn.dataset.sync = st.mode || "local";
  avatarBtn.title = st.userId
    ? `Profile (${st.email || "Signed in"} · ${st.mode}${st.pendingCount ? `, ${st.pendingCount} pending` : ""})`
    : "Profile (Local only)";
}

function updateSyncSettingsUi() {
  const box = $(".accountSyncBox");
  if (box) {
    box.outerHTML = renderAccountSyncSection();
    bindAccountSyncEvents();
  }
  const pwaBox = $(".installPwaBox");
  if (pwaBox) {
    pwaBox.outerHTML = renderInstallPwaSection();
    bindInstallPwaEvents();
  }
  draw();
}

const sync = createSyncEngine({
  store,
  summarizeLocalData: summarizeLocalDataForMerge,
  mergeStates: mergePlannerStates,
  notify,
  onStatusChange: () => {
    updateRailSyncBadge();
    if (modal.open && $(".accountSyncBox")) updateSyncSettingsUi();
  },
  onStatePulled: (nextState) => {
    state = nextState;
    applyMode();
    if (!modal.open || $(".accountSyncBox")) render();
  },
  promptMergeChoice: promptSyncMergeChoice,
  canActivateProvider: canActivateSyncProvider,
  onProviderActivated: onSyncProviderActivated,
  onProviderDeactivated: onSyncProviderDeactivated,
});

const gdriveSync = createGoogleDriveSyncEngine({
  store,
  summarizeLocalData: summarizeLocalDataForMerge,
  mergeStates: mergePlannerStates,
  notify,
  onStatusChange: () => {
    updateRailSyncBadge();
    if (modal.open && $(".accountSyncBox")) updateSyncSettingsUi();
  },
  onStatePulled: (nextState) => {
    state = nextState;
    applyMode();
    if (!modal.open || $(".accountSyncBox")) render();
  },
  promptMergeChoice: promptSyncMergeChoice,
  canActivateProvider: canActivateSyncProvider,
  onProviderActivated: onSyncProviderActivated,
  onProviderDeactivated: onSyncProviderDeactivated,
});

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      reconcilePomo();
    }
  });
}

function mutateState(label, mutatorFn, opts = {}) {
  const promise = store.mutate(label, mutatorFn, {
    fallbackDay: today(),
    ...opts,
  });
  state = store.getState();
  promise.then((res) => {
    if (res?.ok && !opts.silentSync) getActiveSyncEngine()?.scheduleSync?.();
  });
  return promise;
}

const save = () => store.flush();

const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const icon = (name) => '<i data-lucide="' + name + '"></i>';
const btn = (action, label, content, cls = "circle", id = "", extra = "") =>
  `<button type="button" data-do="${action}" data-id="${esc(id)}" title="${esc(label)}" aria-label="${esc(label)}" class="${cls}" ${extra}>${content}</button>`;
const ic = (a, l, i, c, id, extra = "") => btn(a, l, icon(i), c, id, extra);

const fmt = (d, o = { day: "numeric", month: "short" }) =>
    date(d).toLocaleDateString("en-GB", o),
  money = (amount, currency = "INR") =>
    amount.toLocaleString("en-IN", {
      style: "currency",
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }),
  timeLabel = (t) =>
    t
      ? (+t.slice(0, 2) % 12 || 12) +
        t.slice(2) +
        " " +
        (+t.slice(0, 2) < 12 ? "AM" : "PM")
      : "";

const getDay = () => (state.days[day] ??= {}),
  tasks = (d) =>
    state.tasks
      .filter((t) => t.day === d)
      .sort(
        (a, b) =>
          (PRIORITY_ORDER[a.priority || ""] ?? 3) -
            (PRIORITY_ORDER[b.priority || ""] ?? 3) ||
          (a.time || "z").localeCompare(b.time || "z"),
      );

const navs = {
  today: ["sun", "Today"],
  week: ["calendar-days", "Week"],
  garden: ["sprout", "Garden"],
  journal: ["notebook-pen", "Journal"],
  more: ["layout-grid", "More"],
};
const extras = {
  shelf: ["book-open", "Bookshelf"],
  money: ["wallet", "Money"],
  vision: ["image-plus", "Vision board"],
  project: ["sunrise", "Give it a year"],
  reset: ["rotate-ccw", "Sunday reset"],
  breathe: ["wind", "Breathe"],
  manual: ["book-open-text", "Manual"],
};
let manualOpenTopic = "";

function announce(msg) {
  const el = $("#srAnnounce");
  if (!el) return;
  el.textContent = "";
  requestAnimationFrame(() => {
    el.textContent = msg;
  });
}

function pushScopedUndo(label, undoMutatorFn, extra = {}) {
  undoStack.push({
    day,
    label,
    undoMutatorFn,
    ...extra,
  });
  if (undoStack.length > MAX_UNDO) undoStack.shift();
}

function pushUndo(label) {
  const snap = structuredClone(state);
  pushScopedUndo(label, (draft) => {
    Object.assign(draft, snap);
  });
}

async function performUndo() {
  const entry = undoStack.pop();
  if (!entry) return notify("Nothing to undo");
  if (entry.isRestoreRollback) {
    const res = await store.rollbackPreRestore();
    if (!res.ok) return notify(res.error || "Could not revert restored backup");
    state = store.getState();
    day = entry.day || today();
    kbGrab = null;
    applyMode();
    render();
    notify("Undone · " + entry.label);
    announce("Undone " + entry.label);
    return;
  }
  await mutateState("Undo " + entry.label, entry.undoMutatorFn);
  state = store.getState();
  day = entry.day;
  kbGrab = null;
  applyMode();
  render();
  notify("Undone · " + entry.label);
  announce("Undone " + entry.label);
}

let toastPinned = false;
const toastQueue = [];
let toastActive = false;

function scheduleToastHide(ms) {
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (!toastPinned) {
      $("#toast").classList.remove("visible");
      toastActive = false;
      if (toastQueue.length) {
        const next = toastQueue.shift();
        setTimeout(() => showToastNow(next.s, next.opts), 140);
      }
    }
  }, ms);
}

function showToastNow(s, { undo = false, updateWorker = false } = {}) {
  const toast = $("#toast");
  (modal.open ? modal : document.body).append(toast);
  clearTimeout(toastTimer);
  toastActive = true;
  toast.innerHTML =
    `<span class="toastMsg">${esc(s)}</span>` +
    (updateWorker
      ? `<button type="button" data-do="applySwUpdate" class="toastUndo" aria-label="Reload app update">Reload now</button>`
      : undo && undoStack.length
        ? `<button type="button" data-do="undo" class="toastUndo" aria-label="Undo last action">Undo</button>`
        : "");
  toast.classList.toggle("hasUndo", Boolean(updateWorker || (undo && undoStack.length)));
  toast.classList.add("visible");
  scheduleToastHide(updateWorker ? 12000 : undo ? 5200 : 3200);
}

function notify(s, opts = {}) {
  const isError = /error|failed|unable|could not|exceed|invalid|unavailable|blocked/i.test(String(s));
  if (toastActive && !opts.undo && isError && toastQueue.length < 3) {
    toastQueue.push({ s, opts });
    return;
  }
  toastQueue.length = 0;
  showToastNow(s, opts);
}

const toastEl = $("#toast");
toastEl.addEventListener("pointerenter", () => {
  toastPinned = true;
  clearTimeout(toastTimer);
});
toastEl.addEventListener("pointerleave", () => {
  toastPinned = false;
  if (toastEl.classList.contains("visible")) scheduleToastHide(1800);
});
toastEl.addEventListener("focusin", () => {
  toastPinned = true;
  clearTimeout(toastTimer);
});
toastEl.addEventListener("focusout", () => {
  toastPinned = false;
  if (toastEl.classList.contains("visible")) scheduleToastHide(1800);
});

function open(title, html, submitFn, opts = {}) {
  document.body.append($("#toast"));
  const cls = opts.className ? ` ${opts.className}` : "";
  const noval = opts.novalidate ? " novalidate" : "";
  const footer = opts.footer ? `<div class="dialogFoot">${opts.footer}</div>` : "";
  modal.innerHTML = `<form class="dialogForm${cls}"${noval}><div class="row dialogHead"><h2 id="modalTitle">${title}</h2>${ic("close", "Close", "x")}</div><div class="dialogBody">${html}</div>${footer}</form>`;
  if (!modal.open) modal.showModal();
  syncCursorHost();
  $("dialog form").onsubmit = (e) => {
    e.preventDefault();
    if (submitFn) submitFn(Object.fromEntries(new FormData(e.target)));
  };
  draw();
}

modal.onclose = () => {
  clearInterval(breatheTimer);
  document.body.append($("#toast"));
  syncCursorHost();
  if (!modal.open) bookIncrement = 0;
};
modal.onclick = (e) => {
  if (e.target === modal) modal.close();
};

const finish = (msg, opts) => {
  modal.close();
  render();
  save();
  if (msg) notify(msg, opts);
};

const field = (
  label,
  name,
  value = "",
  type = "text",
  opts = 'required maxlength="120"',
) =>
  `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${opts}></label>`;
const submit = (label = "Save", remove = "", id = "") =>
  `<div class="actions">${remove ? ic(remove, "Delete", "trash-2", "circle danger", id) : ""}<button class="primary">${label}</button></div>`;
const heading = (i, title, side = "", a = "") =>
  `<div class="row"><h2>${icon(i)}${a ? btn(a, title, title, "link") : title}</h2>${side}</div>`;

// Smart Habit Emblem / Logo Generator (replaces raster flower pots)
const HABIT_PRESETS = [
  {
    match: /move|walk|run|jog|gym|workout|lift|yoga|stretch|pilates|swim|cycle|sport|dance|cardio|step|fit|exercise/i,
    icon: "dumbbell",
    motif: "kinetic",
    hue: "#ff927a",
    tag: "Movement",
  },
  {
    match: /music|piano|guitar|sing|vocal|flute|tabla|violin|drum|beat|track|song|compose|audio|sitar|harmonium/i,
    icon: "music-2",
    motif: "harmonic",
    hue: "#c39bff",
    tag: "Music",
  },
  {
    match: /read|book|novel|ramayan|gita|story|library|chapter|page/i,
    icon: "book-open",
    motif: "folio",
    hue: "#7bdab5",
    tag: "Reading",
  },
  {
    match: /study|learn|code|data|math|science|course|exam|class|revise|research/i,
    icon: "graduation-cap",
    motif: "prism",
    hue: "#82caff",
    tag: "Study",
  },
  {
    match: /write|journal|essay|poem|diary|blog|note|letter/i,
    icon: "feather",
    motif: "folio",
    hue: "#f5be84",
    tag: "Writing",
  },
  {
    match: /happy|happi|joy|smile|gratitude|kind|laugh|love|cheer|mood|positive/i,
    icon: "smile",
    motif: "lotus",
    hue: "#ffd27a",
    tag: "Joy",
  },
  {
    match: /meditat|breath|calm|still|mindful|zen|pray|mantra|sleep|rest|nap|peace/i,
    icon: "wind",
    motif: "mandala",
    hue: "#9dbdff",
    tag: "Stillness",
  },
  {
    match: /water|hydrat|drink|tea|coffee|cook|eat|fruit|meal|nutrition/i,
    icon: "droplets",
    motif: "ripple",
    hue: "#72d0ff",
    tag: "Nourish",
  },
  {
    match: /nature|garden|plant|tree|outdoor|hike|sun/i,
    icon: "leaf",
    motif: "lotus",
    hue: "#95dfa4",
    tag: "Nature",
  },
  {
    match: /money|save|budget|invest|spend|finance/i,
    icon: "hand-coins",
    motif: "prism",
    hue: "#f8c06e",
    tag: "Finance",
  },
  {
    match: /art|draw|sketch|paint|photo|design|craft|create/i,
    icon: "palette",
    motif: "harmonic",
    hue: "#ff9ac8",
    tag: "Creative",
  },
];
const FALLBACK_EMBLEMS = [
  { icon: "sparkles", motif: "lotus", hue: "#e6b8ff", tag: "Ritual" },
  { icon: "sun", motif: "mandala", hue: "#ffd27d", tag: "Daily" },
  { icon: "heart", motif: "ripple", hue: "#ff9bb8", tag: "Care" },
  { icon: "flame", motif: "kinetic", hue: "#ff9f7c", tag: "Spark" },
  { icon: "star", motif: "prism", hue: "#89d2ff", tag: "Focus" },
  { icon: "sunrise", motif: "harmonic", hue: "#9ce0bc", tag: "Growth" },
];
const PICKABLE_ICONS = [
  ["auto", "Auto", "sparkles"],
  ["dumbbell", "Move", "dumbbell"],
  ["music-2", "Music", "music-2"],
  ["book-open", "Read", "book-open"],
  ["smile", "Joy", "smile"],
  ["wind", "Calm", "wind"],
  ["graduation-cap", "Study", "graduation-cap"],
  ["feather", "Write", "feather"],
  ["heart", "Care", "heart"],
  ["leaf", "Nature", "leaf"],
  ["flame", "Energy", "flame"],
  ["palette", "Art", "palette"],
];
function strHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}
function habitMeta(title, customIcon = "", customColor = "") {
  const clean = String(title ?? "").trim();
  const matched = HABIT_PRESETS.find((p) => p.match.test(clean));
  const base =
    matched || FALLBACK_EMBLEMS[strHash(clean || "habit") % FALLBACK_EMBLEMS.length];
  return {
    icon: customIcon && customIcon !== "auto" ? customIcon : base.icon,
    motif: base.motif,
    hue: customColor || base.hue,
    tag: base.tag,
  };
}
function habitEmblem(title, customIcon = "", tended = false, customColor = "") {
  const m = habitMeta(title, customIcon, customColor);
  const bgSvg =
    m.motif === "kinetic"
      ? `<circle cx="48" cy="48" r="39" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="14 7" opacity="0.45"/><path d="M18 32 A34 34 0 0 1 64 17 M78 64 A34 34 0 0 1 32 79" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="0.72"/>`
      : m.motif === "harmonic"
        ? `<circle cx="48" cy="48" r="38" fill="none" stroke="currentColor" stroke-width="0.9" opacity="0.34"/><circle cx="48" cy="48" r="30" fill="none" stroke="currentColor" stroke-width="1.1" stroke-dasharray="6 5" opacity="0.58"/><path d="M14 48 Q22 36 28 48 T42 48 M54 48 Q62 36 68 48 T82 48" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.42"/>`
        : m.motif === "folio"
          ? `<circle cx="48" cy="48" r="38" fill="none" stroke="currentColor" stroke-width="0.9" opacity="0.35"/><path d="M48 10 L52 20 L48 17 L44 20 Z M48 86 L52 76 L48 79 L44 76 Z M10 48 L20 44 L17 48 L20 52 Z M86 48 L76 44 L79 48 L76 52 Z" fill="currentColor" opacity="0.58"/>`
          : m.motif === "lotus"
            ? Array.from(
                { length: 8 },
                (_, i) =>
                  `<path d="M48 10 C53 20 53 29 48 34 C43 29 43 20 48 10 Z" fill="currentColor" opacity="0.22" transform="rotate(${i * 45} 48 48)"/>`,
              ).join("") +
              `<circle cx="48" cy="48" r="39" fill="none" stroke="currentColor" stroke-width="0.8" stroke-dasharray="2 5" opacity="0.55"/>`
            : m.motif === "mandala"
              ? `<circle cx="48" cy="48" r="40" fill="none" stroke="currentColor" stroke-width="0.9" stroke-dasharray="2.2 4.5" opacity="0.62"/><circle cx="48" cy="48" r="31" fill="none" stroke="currentColor" stroke-width="1" opacity="0.45"/>` +
                Array.from(
                  { length: 12 },
                  (_, i) =>
                    `<circle cx="48" cy="12" r="1.7" fill="currentColor" opacity="0.68" transform="rotate(${i * 30} 48 48)"/>`,
                ).join("")
              : m.motif === "ripple"
                ? `<circle cx="48" cy="48" r="40" fill="none" stroke="currentColor" stroke-width="0.9" opacity="0.28"/><circle cx="48" cy="48" r="32" fill="none" stroke="currentColor" stroke-width="1.15" opacity="0.48"/><circle cx="48" cy="48" r="24" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.65"/>`
                : `<polygon points="48,10 81,29 81,67 48,86 15,67 15,29" fill="none" stroke="currentColor" stroke-width="1.1" opacity="0.48"/><polygon points="48,17 75,33 75,63 48,79 21,63 21,33" fill="none" stroke="currentColor" stroke-width="0.8" opacity="0.32"/>`;
  return `<div class="habitEmblem ${tended ? "tended" : ""}" style="--ehue:${m.hue}" aria-hidden="true">
    <svg class="emblemRing" viewBox="0 0 96 96">${bgSvg}</svg>
    <span class="emblemCore">${icon(m.icon)}</span>
  </div>`;
}

// Rich 3D Bookbinding Palettes (randomized per book)
const BOOK_PALETTES = [
  { bg1: "#33508a", bg2: "#17254a", sp1: "#263d6e", sp2: "#131e3d", foil: "#ebd08d" },
  { bg1: "#8f3040", bg2: "#4b141f", sp1: "#742433", sp2: "#3b0f18", foil: "#f6d899" },
  { bg1: "#256654", bg2: "#10332a", sp1: "#1c5042", sp2: "#0b261f", foil: "#ebd292" },
  { bg1: "#a96226", bg2: "#5a300e", sp1: "#8c4e1b", sp2: "#472509", foil: "#fce2a8" },
  { bg1: "#643875", bg2: "#30173d", sp1: "#4f2a5e", sp2: "#24102f", foil: "#f0d4a0" },
  { bg1: "#1f6576", bg2: "#0d3440", sp1: "#174f5e", sp2: "#092630", foil: "#ebd69c" },
  { bg1: "#9d4d37", bg2: "#522114", sp1: "#803b28", sp2: "#3f180e", foil: "#f7dcb0" },
  { bg1: "#853c5d", bg2: "#43182d", sp1: "#6c2d4a", sp2: "#331122", foil: "#f5d7b5" },
  { bg1: "#3c536b", bg2: "#1d2b3b", sp1: "#2e4155", sp2: "#15202c", foil: "#ead5a1" },
  { bg1: "#4e6338", bg2: "#263319", sp1: "#3d4f2b", sp2: "#1c2612", foil: "#eee0a4" },
];
function bookPalette(b) {
  const idx =
    Number.isInteger(b?.color) && b.color >= 0
      ? b.color % BOOK_PALETTES.length
      : strHash(String(b?.id || b?.title || "book")) % BOOK_PALETTES.length;
  return BOOK_PALETTES[idx];
}
function bookStyleVars(b) {
  const p = bookPalette(b);
  return `--b1:${p.bg1};--b2:${p.bg2};--bs1:${p.sp1};--bs2:${p.sp2};--bfoil:${p.foil}`;
}

const dateNav = () =>
  `<div class="datebar">${ic("prev", "Previous " + (view === "week" ? "week" : "day"), "chevron-left")}${btn("date", "Choose date", view === "week" ? fmt(monday(day)) + " – " + fmt(add(monday(day), 6), { day: "numeric", month: "long", year: "numeric" }) : fmt(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" }), "date")}${ic("next", "Next " + (view === "week" ? "week" : "day"), "chevron-right")}${day !== today() ? btn("now", "Go to today", "Today", "soft") : ""}</div>`;

const light = () => state.daylight === true;
const sceneKind = () => (state.scene === "meadow" ? "meadow" : "pond");
const weekMode = () => {
  if (state.weekModeChosen && ["compact", "grid", "agenda"].includes(state.weekMode)) {
    return state.weekMode;
  }
  if (typeof window !== "undefined" && window.innerWidth <= 600) {
    return "agenda";
  }
  return ["compact", "grid", "agenda"].includes(state.weekMode)
    ? state.weekMode
    : "compact";
};
const snap15 = () => state.snap15 !== false;
const DEFAULT_BREATH_QUOTE = "Be still like the pond; let the ripples settle.";

function applyMode() {
  const isDay = light();
  const sc = sceneKind();
  document.documentElement.dataset.theme = "plum";
  document.documentElement.dataset.mode = isDay ? "day" : "night";
  document.documentElement.dataset.scene = sc;
  const meta = $('meta[name="theme-color"]');
  if (meta)
    meta.setAttribute(
      "content",
      sc === "meadow"
        ? isDay
          ? "#e8ddf4"
          : "#18102e"
        : isDay
          ? "#82b88c"
          : "#161122",
    );
}

const builtins = {
  water: ["Drink water", "droplets"],
  sleep: ["Sleep", "moon"],
  breathe: ["Breathe", "wind"],
  mood: ["Mood", "smile"],
  note: ["Journal", "notebook-pen"],
};
const moods = ["Rough", "Low", "Okay", "Good", "Great"];

function displayTime(n) {
  return Math.floor(n) + "h " + Math.round((n % 1) * 60) + "m";
}

function sleepValueText(v) {
  if (v == null) return "No sleep logged";
  const hrs = Math.floor(v);
  const mins = Math.round((v % 1) * 60);
  return `${hrs} ${hrs === 1 ? "hour" : "hours"}${mins ? ` ${mins} minutes` : ""}`;
}

function goals(targetDay = day) {
  const d = state.days[targetDay] || {},
    w = d.water || 0,
    wGoal = waterGoalForDay(targetDay, d, state),
    bPref = getTimerPrefs().breathMinutes;
  const builtinMap = {
    "builtin:water": {
      key: "builtin:water",
      type: "water",
      on: w >= wGoal,
      progress: Math.min(1, w / wGoal),
      action: "pour",
      editDo: "manageHabits",
      editId: "water",
      editLabel: "Configure Drink water goal",
      info: w + " / " + wGoal + " glasses",
      label: "Pour a glass",
    },
    "builtin:sleep": {
      key: "builtin:sleep",
      type: "sleep",
      on: d.sleep != null,
      progress: d.sleep != null ? 1 : 0,
      action: "rest",
      editDo: "manageHabits",
      editId: "sleep",
      editLabel: "Configure Sleep tracker",
      info: d.sleep == null ? "Log hours" : displayTime(d.sleep),
      label: "Log sleep",
    },
    "builtin:breathe": {
      key: "builtin:breathe",
      type: "breathe",
      on: !!d.breath,
      progress: d.breath ? 1 : 0,
      action: "breathe",
      editDo: "manageHabits",
      editId: "breathe",
      editLabel: "Configure Breathe tracker",
      info: d.breath ? d.breath + " min" : bPref + " min",
      label: "Start breathing",
    },
    "builtin:mood": {
      key: "builtin:mood",
      type: "mood",
      on: d.mood != null,
      progress: d.mood != null ? 1 : 0,
      action: "feel",
      editDo: "manageHabits",
      editId: "mood",
      editLabel: "Configure Mood tracker",
      info: moods[d.mood] || "Check in",
      label: "Log mood",
    },
    "builtin:note": {
      key: "builtin:note",
      type: "note",
      on: !!d.note?.trim(),
      progress: d.note?.trim() ? 1 : 0,
      action: "note",
      editDo: "manageHabits",
      editId: "note",
      editLabel: "Configure Journal tracker",
      info: d.note?.trim() ? "Written" : "One line",
      label: "Write a note",
    },
  };
  for (const [k, b] of Object.entries(builtinMap)) {
    b.title = builtins[b.type][0];
    b.icon = builtins[b.type][1];
    b.id = b.id || "";
    builtinMap[k] = b;
  }

  const habitMap = {};
  for (const h of state.habits) {
    const on = h.days.includes(targetDay),
      n = streak(h.days, targetDay).count;
    habitMap[`habit:${h.id}`] = {
      key: `habit:${h.id}`,
      type: "habit",
      title: h.title,
      icon: habitMeta(h.title, h.icon, h.color).icon,
      color: h.color || "",
      id: h.id,
      action: "log",
      editDo: "habit",
      editId: h.id,
      editLabel: "Edit " + h.title,
      label: (on ? "Undo " : "Log ") + h.title,
      info: on ? "Done" : n ? n + " day streak" : "Daily",
      streakCount: n,
      progress: on ? 1 : 0,
      on,
    };
  }

  const { ordered } = resolveTrackerLayout(state);
  return ordered.map((k) => builtinMap[k] || habitMap[k]).filter(Boolean);
}

function greetingText() {
  const h = new Date().getHours();
  return day === today()
    ? "Good " +
        (light() ? (h >= 12 && h < 17 ? "afternoon" : "morning") : "evening") +
        ", " +
        state.profile
    : "Your day, " + state.profile;
}

function computeStats(items) {
  const lights = items.slice(0, 8);
  const total = lights.length;
  const n = lights.filter((i) => i.on).length;
  const all = n === total && total > 0;
  const xp =
    items.filter((i) => i.on).length * 20 +
    tasks(day).filter((t) => t.done && !t.sample).length * 5 +
    (getDay().pomodoros || 0) * 15;
  const active = Object.keys(state.days).filter((k) => {
    const d = state.days[k];
    return d.water || d.breath || d.note || d.mood != null || d.sleep != null;
  });
  const days = streak(
    [...active, ...state.habits.flatMap((h) => h.days)],
    day,
  ).count;
  return { lights, total, n, all, xp, days };
}

function rail() {
  const links = {
    today: ["house", "Today"],
    week: navs.week,
    garden: ["circle-check", "Habits"],
    journal: navs.journal,
    shelf: extras.shelf,
    money: extras.money,
    vision: extras.vision,
    reset: extras.reset,
    project: extras.project,
    more: navs.more,
  };
  const item = (a, l, i, cl = "", extra = "") =>
    btn(
      a,
      l,
      icon(i) + "<span>" + l + "</span>",
      "railbtn " + cl + (view === a ? " active" : ""),
      "",
      (view === a ? 'aria-current="page" ' : "") + extra,
    );
  const st = sync?.getStatus?.() || { mode: "local" };
  const avatarTitle = st.userId
    ? `Profile (${st.email || "Signed in"} · ${st.mode}${st.pendingCount ? `, ${st.pendingCount} pending` : ""})`
    : "Profile (Local only)";
  return `<div class="rail ${expanded ? "expanded" : ""}">${btn("expand", expanded ? "Collapse sidebar" : "Expand sidebar", icon(expanded ? "chevrons-left" : "chevrons-right") + `<span>${expanded ? "Collapse" : "Expand"}</span>`, "railbtn expand", "", `aria-expanded="${expanded}"`)}${item("quick", "Quick capture", "plus", "quick")}<nav aria-label="Primary">${Object.entries(
    links,
  )
    .map(([a, [i, l]]) => item(a, l, i, a === "more" ? "mobileMore" : ""))
    .join(
      "",
    )}</nav><div class="railend">${item("manual", "Manual", "book-open-text")}${item("settings", "Settings", "settings")}${btn("settings", avatarTitle, esc((state.profile || "S")[0].toUpperCase()), "avatar", "", `data-sync="${esc(st.mode || "local")}"`)}</div></div>`;
}

function meadowArt() {
  return `<div class="art art-night" aria-hidden="true"></div>
  <div class="art art-day" aria-hidden="true"></div>
  <div class="celestialSky" aria-hidden="true">
    <div class="celestialWheel">
      <div class="celestialBody celestialSun"><i></i></div>
      <div class="celestialBody celestialMoon"><i></i></div>
    </div>
  </div>`;
}

function hero(greet, items) {
  const { lights, total, n, all, xp, days } = computeStats(items);
  const sc = sceneKind();
  const isMeadow = sc === "meadow";
  const toggle = (on, i, label, a) =>
    ic(
      a,
      label,
      i,
      "toggle " + (on ? "pressed" : ""),
      "",
      `aria-pressed="${on ? "true" : "false"}"`,
    );
  const statusText = total === 0
    ? "No active habits shown — Manage"
    : isMeadow
      ? all
        ? "All flowers in bloom!"
        : n + " of " + total + " in bloom"
      : all
        ? "All lights glowing!"
        : n + " of " + total + " lights glowing";
  return `<section class="hero ${sc} ${light() ? "daylight" : ""} ${view === "today" ? "" : "minihero"}">
  ${
    isMeadow
      ? meadowArt()
      : '<div class="art art-night" aria-hidden="true"></div><div class="art art-day" aria-hidden="true"></div>'
  }
  <canvas class="weather" aria-hidden="true"></canvas>
  <div class="greeting">
    <h1>${view === "today" ? esc(greet) : esc((navs[view] || extras[view])[1])}</h1>
    <div class="dateline">${
      view === "today"
        ? btn(
            "date",
            "Choose date",
            fmt(day, { weekday: "long", day: "numeric", month: "long" }),
            "date",
          ) +
          '<span class="dotsep" aria-hidden="true">·</span><span class="lightsLabel">' +
          statusText +
          "</span>"
        : view === "manual"
          ? '<span class="lightsLabel">Offline guide</span>'
          : dateNav()
    }${view === "today" && day !== today() ? btn("now", "Go to today", "Today", "backtoday") : ""}</div>
  </div>
  <div class="sceneTools">
    <div class="stats">${btn("stats", "Daily streak", icon("flame") + `<span class="statVal">${days}${days === 1 ? " day" : " days"}</span>`, "stat", "", 'data-stat="streak"')}${btn("stats", "Daily points", icon("zap") + `<span class="statVal">${xp} XP today</span>`, "stat", "", 'data-stat="xp"')}</div>
    <div class="switches">${ic("toggleScene", isMeadow ? "Switch to Koi pond" : "Switch to Meadow home", isMeadow ? "droplets" : "flower-2", "toggle sceneBtn")}<div class="segment" role="group" aria-label="Time of day">${toggle(light(), "sun", "Daylight", "daylight")}${toggle(!light(), "moon", "Night", "nighttime")}</div>${ic("settings", "Settings", "settings", "toggle msettings")}</div>
  </div>
  ${
    view === "today"
      ? isMeadow
        ? meadowPlants(lights, btn, esc, all) + meadowCat()
        : floatingLights(lights, btn, esc, all)
      : ""
  }
</section>`;
}

let animateNextView = false;
function render() {
  applyMode();
  document.body.classList.toggle("wideRail", expanded);
  const hdr = $("header");
  const existingRail = $(".rail", hdr);
  if (existingRail) {
    existingRail.classList.toggle("expanded", expanded);
    const expBtn = $('[data-do="expand"]', existingRail);
    if (expBtn) expBtn.setAttribute("aria-expanded", String(expanded));
    const av = $(".avatar", existingRail);
    if (av) av.textContent = (state.profile || "S")[0].toUpperCase();
    existingRail.querySelectorAll(".railbtn[data-do]").forEach((b) => {
      const act = b.dataset.do;
      const active =
        act === view || (act === "more" && view in extras);
      b.classList.toggle("active", active);
      if (active) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
  } else {
    hdr.innerHTML = rail();
  }
  const items = goals();
  lastLitSnapshot = { day, all: computeStats(items).all };
  const shouldEnter = animateNextView && !reduceMotion.matches;
  animateNextView = false;
  main.innerHTML = `<div class="wrap">${hero(greetingText(), items)}${storage ? "" : "<p>Saving is unavailable. Export your entries before leaving.</p>"}<div class="viewStage ${shouldEnter ? "entering" : ""}">${{ today: dashboard, week: weekView, garden: gardenView, journal: journalView, shelf: shelfView, money: moneyView, vision: visionView, project: projectView, reset: resetView, manual: manualView }[view](items)}</div></div>`;
  draw();
  initSleep();
  positionLights();
  startScene();
  startPomoTicker();
  if (view === "week" && weekMode() === "grid") initTimeGrid();
  if (view === "week" && weekMode() === "agenda") initAgendaSwipe();
}

function initAgendaSwipe() {
  const listEl = $(".agendaList");
  if (!listEl) return;
  let sx = 0, sy = 0, tracking = false;
  listEl.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      tracking = true;
    },
    { passive: true },
  );
  listEl.addEventListener(
    "touchend",
    (e) => {
      if (!tracking || !e.changedTouches.length) return;
      tracking = false;
      const dx = e.changedTouches[0].clientX - sx;
      const dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) > 64 && Math.abs(dy) < 42) {
        day = add(day, dx < 0 ? 1 : -1);
        render();
      }
    },
    { passive: true },
  );
}

function sparkleTile(tile) {
  if (!tile || reduceMotion.matches) return;
  tile.querySelector(".tileSparkLayer")?.remove();
  const layer = document.createElement("span");
  layer.className = "tileSparkLayer";
  layer.setAttribute("aria-hidden", "true");
  const stars = [
    { x: "70%", y: "74%", dx: "-22px", dy: "-42px", s: 1.05, d: "0ms", ch: "✦" },
    { x: "82%", y: "66%", dx: "16px", dy: "-46px", s: 1.15, d: "30ms", ch: "✦" },
    { x: "62%", y: "64%", dx: "-34px", dy: "-26px", s: 0.72, d: "65ms", ch: "✧" },
    { x: "86%", y: "76%", dx: "22px", dy: "-24px", s: 0.85, d: "85ms", ch: "✦" },
    { x: "48%", y: "72%", dx: "-16px", dy: "-48px", s: 0.9, d: "100ms", ch: "✦" },
    { x: "74%", y: "52%", dx: "8px", dy: "-36px", s: 0.78, d: "120ms", ch: "✧" },
    { x: "34%", y: "64%", dx: "-12px", dy: "-34px", s: 0.75, d: "55ms", ch: "✦" },
    { x: "58%", y: "50%", dx: "20px", dy: "-30px", s: 0.65, d: "145ms", ch: "•" },
    { x: "78%", y: "44%", dx: "-10px", dy: "-26px", s: 0.7, d: "160ms", ch: "•" },
  ];
  layer.innerHTML =
    `<i class="tileGlowWave"></i>` +
    stars
      .map(
        (c) =>
          `<i class="tileSpark" style="left:${c.x};top:${c.y};--dx:${c.dx};--dy:${c.dy};--sc:${c.s};animation-delay:${c.d}">${c.ch}</i>`,
      )
      .join("") +
    `<em class="tileXpPop">+20 XP</em>`;
  tile.append(layer);
  setTimeout(() => layer.remove(), 980);
}

function sparklePlant(plant) {
  if (!plant || reduceMotion.matches) return;
  plant.querySelector(".plantSparkLayer")?.remove();
  const layer = document.createElement("span");
  layer.className = "plantSparkLayer";
  layer.setAttribute("aria-hidden", "true");
  const coords = [
    { x: "50%", y: "26%", dx: "-22px", dy: "-28px", d: "60ms", ch: "✦" },
    { x: "52%", y: "24%", dx: "22px", dy: "-26px", d: "110ms", ch: "✦" },
    { x: "44%", y: "36%", dx: "-26px", dy: "-14px", d: "140ms", ch: "✧" },
    { x: "58%", y: "36%", dx: "26px", dy: "-14px", d: "170ms", ch: "✧" },
    { x: "50%", y: "18%", dx: "0px", dy: "-30px", d: "30ms", ch: "✦" },
    { x: "48%", y: "44%", dx: "-14px", dy: "-36px", d: "190ms", ch: "•" },
  ];
  layer.innerHTML = coords
    .map(
      (c) =>
        `<i class="plantSpark" style="left:${c.x};top:${c.y};--dx:${c.dx};--dy:${c.dy};animation-delay:${c.d}">${c.ch}</i>`,
    )
    .join("");
  plant.append(layer);
  setTimeout(() => layer.remove(), 960);
}

// Surgical updates: animate only what changed on Today without rebuilding <main>
function syncTodayState(changedKey = null) {
  if (view !== "today") return false;
  const items = goals();
  const { lights, total, n, all, xp, days } = computeStats(items);
  const isMeadow = sceneKind() === "meadow";

  const label = $(".lightsLabel");
  if (label)
    label.textContent =
      total === 0
        ? "No active habits shown — Manage"
        : isMeadow
          ? all
            ? "All flowers in bloom!"
            : `${n} of ${total} in bloom`
          : all
            ? "All lights glowing!"
            : `${n} of ${total} lights glowing`;
  const streakEl = $('[data-stat="streak"] .statVal');
  if (streakEl) streakEl.textContent = `${days}${days === 1 ? " day" : " days"}`;
  const xpEl = $('[data-stat="xp"] .statVal');
  if (xpEl) xpEl.textContent = `${xp} XP today`;

  const cord = $(".cord");
  if (cord) cord.classList.toggle("allLit", all);
  const garden = $(".meadowGarden");
  if (garden) garden.classList.toggle("allBloomed", all);

  const doneCount = items.filter((a) => a.on).length;
  const trackerSub = $(".tracker .row p");
  if (trackerSub)
    trackerSub.textContent =
      doneCount === items.length
        ? "All habits complete"
        : `${doneCount} of ${items.length} done`;

  // Update Daily Focus Strip completion ring live in place
  const dayTasks = tasks(day);
  const flowTotal = items.length + dayTasks.length;
  const flowDone = doneCount + dayTasks.filter((t) => t.done).length;
  const flowPct = flowTotal ? Math.round((flowDone / flowTotal) * 100) : 0;
  const dsStrong = $(".dsProgress strong");
  if (dsStrong) dsStrong.textContent = flowPct + "%";
  const dsArc = $(".dsRing circle:nth-child(2)");
  if (dsArc) dsArc.setAttribute("stroke-dashoffset", String(100 - flowPct));

  const minis = document.querySelectorAll(
    isMeadow ? ".minis .miniBloom" : ".minis .jewel",
  );
  lights.forEach((a, i) => {
    const pendant = $(`.pendant[data-idx="${i}"]`);
    if (pendant) {
      const h = $(".hang", pendant);
      if (h) {
        h.classList.toggle("lit", a.on);
        h.setAttribute("aria-pressed", String(a.on));
        h.setAttribute("aria-label", a.label);
        h.title = a.label;
        const j = $(".jewel", h);
        if (j) j.classList.toggle("on", a.on);
        const sm = $(".tip small", h);
        if (sm) sm.textContent = a.info;
        pendant.style.setProperty("--hue", a.color || colors[i % 8]);
      }
    }
    const slot = $(`.meadowSlot[data-idx="${i}"]`);
    if (slot) {
      const plant = $(".meadowPlant", slot);
      if (plant) {
        const wasBloomed = plant.classList.contains("bloomed");
        plant.classList.toggle("bloomed", a.on);
        plant.setAttribute("aria-pressed", String(a.on));
        plant.setAttribute("aria-label", a.label);
        plant.title = a.label;
        const svg = $(".meadowSvg", plant);
        if (svg) svg.classList.toggle("bloomed", a.on);
        const sm = $(".tip small", plant);
        if (sm) sm.textContent = a.info;
        slot.style.setProperty("--hue", a.color || colors[i % 8]);
        if (!wasBloomed && a.on) sparklePlant(plant);
      }
    }
    if (minis[i]) {
      minis[i].classList.toggle(isMeadow ? "bloomed" : "on", a.on);
      minis[i].style.setProperty("--hue", a.color || colors[i % 8]);
    }
  });

  let needIcons = false;
  items.forEach((a, i) => {
    const tile = $(`.tile[data-key="${a.key}"]`) || $(`.tile[data-idx="${i}"]`);
    if (!tile) return;
    const wasOn = tile.classList.contains("marked");
    const prog = a.progress ?? (a.on ? 1 : 0);
    tile.classList.toggle("marked", a.on);
    tile.classList.toggle("partial", prog > 0 && prog < 1);
    tile.style.setProperty("--fill", String(prog));
    tile.style.setProperty("--hue", a.color || colors[i % 8]);
    tile.setAttribute("aria-pressed", String(a.on));
    tile.setAttribute("aria-label", a.label);
    tile.title = a.label;
    const sm = $(".caption small", tile);
    if (sm) sm.textContent = a.info;
    const j = $(".jewel", tile);
    if (j) j.classList.toggle("on", a.on);
    const tb = $(".tileBloom", tile);
    if (tb) tb.classList.toggle("bloomed", a.on);
    if (wasOn !== a.on) {
      const stamp = $(".stamp", tile);
      if (stamp) {
        stamp.innerHTML = icon(a.on ? "check" : a.icon);
        needIcons = true;
      }
      if (isMeadow && a.on) sparkleTile(tile);
    }
    const badge = $(".tileStreak", tile);
    if (badge) {
      if (a.streakCount > 0) {
        badge.hidden = false;
        badge.innerHTML = icon("flame") + `<span>${a.streakCount}</span>`;
        needIcons = true;
      } else {
        badge.hidden = true;
      }
    }
  });
  if (needIcons) draw();
  if (changedKey) celebrate(changedKey, true);
  if (lastLitSnapshot.day === day && all && changedKey && !lastLitSnapshot.all)
    showCelebration(
      isMeadow ? "Meadow in full bloom" : "All lights glowing",
      isMeadow
        ? "Every flower in your meadow is open today."
        : "Every light on the pond is awake today.",
    );
  lastLitSnapshot = { day, all };
  return true;
}
let lastLitSnapshot = { day: null, all: false };

function showCelebration(title, subtitle) {
  const existing = $("#celebrateOverlay");
  existing?.remove();
  const el = document.createElement("div");
  el.id = "celebrateOverlay";
  el.className = "celebrateOverlay";
  el.setAttribute("role", "status");
  const confettiColors = ["#ffd479", "#ff9ec4", "#b8a6ff", "#8ee0c4", "#8fd4ff", "#ffb894"];
  const dots = reduceMotion.matches
    ? ""
    : Array.from({ length: 48 }, (_, i) => {
        const left = ((i * 29 + (i % 5) * 7) % 96) + 2;
        const delay = ((i % 12) * 0.14).toFixed(2);
        const dur = (2.2 + (i % 5) * 0.35).toFixed(2);
        const col = confettiColors[i % confettiColors.length];
        const rot = ((i * 47) % 360) + "deg";
        return `<i class="cConfetti" style="left:${left}%;--cc:${col};--rot:${rot};animation-delay:${delay}s;animation-duration:${dur}s"></i>`;
      }).join("");
  el.innerHTML = `${dots}<div class="celebrateCard">
    <div class="celebrateEmblem">${icon("sprout")}</div>
    <span class="celebrateKicker">Milestone</span>
    <h2>${esc(title)}</h2>
    <p>${esc(subtitle)}</p>
    ${btn("closeCelebrate", "Dismiss celebration", "Lovely", "primary")}
  </div>`;
  document.body.append(el);
  draw();
  setTimeout(() => {
    if (el.isConnected) el.classList.add("shown");
  }, 16);
}

function toggleDaylightInPlace(isDay) {
  mutateState("Toggle daylight", (draft) => {
    draft.daylight = isDay;
  });
  applyMode();
  const heroEl = $(".hero");
  if (!heroEl) return render();
  heroEl.classList.toggle("daylight", isDay);
  const dayBtn = $('[data-do="daylight"]', heroEl);
  const nightBtn = $('[data-do="nighttime"]', heroEl);
  if (dayBtn) {
    dayBtn.classList.toggle("pressed", isDay);
    dayBtn.setAttribute("aria-pressed", String(isDay));
  }
  if (nightBtn) {
    nightBtn.classList.toggle("pressed", !isDay);
    nightBtn.setAttribute("aria-pressed", String(!isDay));
  }
  if (view === "today") {
    const h1 = $(".greeting h1", heroEl);
    if (h1) h1.textContent = greetingText();
  }
}

function patchWaterInPlace(before, after) {
  if (view !== "today") return false;
  const wGoal = waterGoalForDay(day, getDay(), state);
  const sub = $(".water .row p");
  if (sub) sub.textContent = `${after} of ${wGoal} glasses`;
  const mwSub = $(".water .mwOpen strong");
  if (mwSub) mwSub.textContent = `${after} / ${wGoal} glasses`;
  const modalSub = $("#modalWaterSub");
  if (modalSub) modalSub.textContent = `${after} of ${wGoal} glasses today`;

  const glasses = [
    $(".water .glass"),
    modal.open ? $(".waterSheet .glass") : null,
  ].filter(Boolean);
  if (!glasses.length) return false;

  const targetY = Math.round(171 - Math.min(1, after / wGoal) * 136);
  const prevY = Math.round(171 - Math.min(1, before / wGoal) * 136);

  for (const glassBtn of glasses) {
    const fluid = $(".fluid", glassBtn);
    const liquidBody = $(".waterSurface", glassBtn);
    const bubbles = $(".bubbles", glassBtn);
    const lemon = $(".lemonSlice", glassBtn);
    const caustic = $(".waterCaustic", glassBtn);

    if (liquidBody) liquidBody.style.opacity = after > 0 ? "1" : "0";
    if (bubbles) bubbles.style.opacity = after > 0 ? "1" : "0";
    if (caustic) caustic.style.opacity = after > 0 ? String((0.28 + Math.min(1, after / wGoal) * 0.36).toFixed(2)) : "0.18";

    if (fluid) {
      fluid.setAttribute("transform", `translate(0,${targetY})`);
      if (!reduceMotion.matches && before !== after) {
        fluid.animate(
          [
            { transform: `translateY(${prevY}px)` },
            { transform: `translateY(${targetY}px)` },
          ],
          { duration: 640, delay: after > before ? 160 : 0, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
      }
    }

    if (after > before && !reduceMotion.matches) {
      glassBtn.classList.remove("pouring");
      void glassBtn.offsetWidth;
      glassBtn.classList.add("pouring");
      clearTimeout(glassBtn._pourTimer);
      glassBtn._pourTimer = setTimeout(() => {
        glassBtn.classList.remove("pouring");
      }, 980);
    }

    if (lemon) {
      const unlocked = after >= wGoal;
      const wasUnlocked = before >= wGoal;
      lemon.classList.toggle("shown", unlocked);
      if (unlocked && !wasUnlocked && !reduceMotion.matches) {
        lemon.animate(
          [
            { opacity: 0, transform: "translate(158px, 18px) scale(0.55) rotate(-18deg)" },
            { opacity: 1, transform: "translate(158px, 27px) scale(1) rotate(0deg)" },
          ],
          { duration: 480, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
      }
    }
  }

  syncTodayState("water");
  return true;
}

function patchTaskInPlace(taskId) {
  const row = $(`.task[data-task="${taskId}"]`);
  const t = state.tasks.find((x) => x.id === taskId);
  if (!row || !t) return false;
  row.classList.toggle("done", t.done);
  const tick = $(".tick", row);
  if (tick) {
    tick.innerHTML = t.done ? icon("check") : "";
    const lbl = (t.done ? "Reopen " : "Complete ") + t.title;
    tick.setAttribute("aria-label", lbl);
    tick.setAttribute("aria-pressed", String(t.done));
    tick.title = lbl;
    draw();
  }
  const list = tasks(day);
  const done = list.filter((x) => x.done).length;
  const countEl = $(".tasks .count");
  if (countEl) countEl.textContent = `${done} of ${list.length} done`;
  if (view === "today") syncTodayState();
  return true;
}

function patchMoodInPlace(moodIdx) {
  document.querySelectorAll(".faces .face").forEach((el) => {
    const selected = +el.dataset.id === moodIdx;
    el.classList.toggle("selected", selected);
    el.setAttribute("aria-pressed", String(selected));
  });
  if (view === "today") syncTodayState("mood");
}

function patchMoodTagInPlace(tag) {
  const targetDay = day;
  const cur = Array.isArray(getDay().tags) ? [...getDay().tags] : [];
  const has = cur.includes(tag);
  const prevTags = [...cur];
  pushScopedUndo("Mood tag", (draft) => {
    const dd = (draft.days[targetDay] ??= {});
    if (prevTags.length) dd.tags = [...prevTags];
    else delete dd.tags;
  });
  mutateState("Mood tag", (draft) => {
    const dd = (draft.days[targetDay] ??= {});
    const list = Array.isArray(dd.tags) ? [...dd.tags] : [];
    dd.tags = has
      ? list.filter((x) => x !== tag)
      : list.includes(tag)
        ? list
        : [...list, tag];
  });
  document.querySelectorAll(`.moodTag[data-id="${tag}"]`).forEach((el) => {
    el.classList.toggle("selected", !has);
    el.setAttribute("aria-pressed", String(!has));
  });
}

function petMeadowCat() {
  const cat = $(".meadowCat");
  if (!cat) return;
  const targetDay = day;
  mutateState("Pet meadow cat", (draft) => {
    const dd = (draft.days[targetDay] ??= {});
    dd.catPets = (dd.catPets || 0) + 1;
  });
  playSoftSound("cat");

  const line = CAT_REACTIONS[catReactionIdx % CAT_REACTIONS.length];
  catReactionIdx++;
  const bubble = $(".catBubble", cat);
  if (bubble) {
    bubble.textContent = line;
    bubble.classList.remove("shown");
    void bubble.offsetWidth;
    bubble.classList.add("shown");
    clearTimeout(cat._bTimer);
    cat._bTimer = setTimeout(() => bubble.classList.remove("shown"), 1750);
  }
  cat.classList.remove("petted");
  void cat.offsetWidth;
  cat.classList.add("petted");
  clearTimeout(cat._pTimer);
  cat._pTimer = setTimeout(() => cat.classList.remove("petted"), 1450);

  const hearts = $(".catHearts", cat);
  if (hearts && !reduceMotion.matches) {
    hearts.innerHTML = [
      { x: "32%", dx: "-16px", dy: "-38px", d: "0ms", ch: "♥" },
      { x: "54%", dx: "12px", dy: "-44px", d: "65ms", ch: "♡" },
      { x: "66%", dx: "22px", dy: "-34px", d: "120ms", ch: "✦" },
      { x: "42%", dx: "-6px", dy: "-50px", d: "160ms", ch: "♥" },
      { x: "58%", dx: "18px", dy: "-46px", d: "210ms", ch: "♥" },
    ]
      .map(
        (h) =>
          `<i class="catHeart" style="left:${h.x};--dx:${h.dx};--dy:${h.dy};animation-delay:${h.d}">${h.ch}</i>`,
      )
      .join("");
    clearTimeout(cat._hTimer);
    cat._hTimer = setTimeout(() => {
      if (hearts.isConnected) hearts.innerHTML = "";
    }, 1100);
  }
}

function prettyCandidateSummary(item) {
  if (item.kind === "expense")
    return `${item.title} · ${money(item.amount, item.currency || "INR")}`;
  if (item.kind === "water")
    return `+${item.n} ${item.n === 1 ? "glass" : "glasses"} of water`;
  if (item.kind === "read")
    return `+${item.n} ${item.n === 1 ? "page" : "pages"} logged`;
  const parts = [];
  if (item.day) parts.push(fmt(item.day, { weekday: "short", day: "numeric", month: "short" }));
  if (item.time) parts.push(timeLabel(item.time));
  return parts.join(" · ") || "Today";
}

function renderCapturePreview() {
  const box = $("#capturePreview");
  if (!box) return;
  const analysis = analyzeCapture(draft, day);
  if (!analysis.primary) {
    box.innerHTML = "";
    box.hidden = true;
    return;
  }
  if (captureChoice >= analysis.candidates.length) captureChoice = 0;
  box.hidden = false;
  const kindIcon = (k) =>
    k === "expense"
      ? "wallet"
      : k === "water"
        ? "droplets"
        : k === "read"
          ? "book-open"
          : "list-checks";
  const kindTag = (k) =>
    k === "expense" ? "Expense" : k === "water" ? "Water" : k === "read" ? "Reading" : "Task";

  if (!analysis.ambiguous) {
    const c = analysis.candidates[0];
    const headline = c.item.title || c.label;
    box.innerHTML = `<div class="spotCard">
      <div class="spotLeft">${icon(kindIcon(c.item.kind))}<div><strong>${esc(headline)}</strong><small>${esc(prettyCandidateSummary(c.item))}</small></div></div>
      <span class="spotTag kind-${c.item.kind}">${kindTag(c.item.kind)}</span>
    </div>`;
  } else {
    box.innerHTML = `<div class="previewHead"><span>Choose how to save</span></div><div class="previewChoices" role="radiogroup" aria-label="Capture interpretation">${analysis.candidates
      .map((c, i) => {
        const headline = c.item.title || c.label;
        return `<button type="button" role="radio" aria-checked="${i === captureChoice}" data-do="pickCapture" data-id="${i}" class="previewChoice ${i === captureChoice ? "selected" : ""}">${icon(kindIcon(c.item.kind))}<span><b>${esc(headline)}</b><small>${esc(c.label)} · ${esc(prettyCandidateSummary(c.item))}</small></span><em class="spotTag kind-${c.item.kind}">${kindTag(c.item.kind)}</em></button>`;
      })
      .join("")}</div>`;
  }
  draw();
}

function showCapture() {
  captureChoice = 0;
  open(
    "Quick capture",
    `<div id="capture">${icon("sparkles")}<input autofocus aria-label="Quick capture" autocomplete="off" maxlength="180" placeholder="Piano Friday 3pm, metro ₹60, or read 15 pages…" value="${esc(draft)}"><button aria-label="Add entry" class="add">${icon("plus")}</button></div><div id="capturePreview" class="capturePreview" aria-live="polite" hidden></div><div class="captureFoot"><span><kbd>Enter</kbd> add · <kbd>Esc</kbd> close</span></div>`,
    () => capture({ preventDefault() {} }),
  );
  const input = $("#capture input");
  input.oninput = (e) => {
    draft = e.target.value;
    captureChoice = 0;
    renderCapturePreview();
  };
  renderCapturePreview();
  input.focus();
}

function taskRow(t, compact = false) {
  const isGrabbed = kbGrab && kbGrab.id === t.id;
  const prio = t.priority || "";
  const [pTag, pLabel] = PRIORITY_META[prio] || PRIORITY_META[""];
  const prioCtrl = btn(
    "cyclePriority",
    pLabel + " · click to cycle",
    pTag ? `<span>${pTag}</span>` : `<i class="prioDot"></i>`,
    "prioBtn " + (prio ? "is-" + prio : ""),
    t.id,
  );
  const tools = compact
    ? `<div class="taskCompactTools">${prioCtrl}${ic("scheduleQuick", "Move or reschedule " + t.title, "calendar-range", "circle moveBtn", t.id)}</div>`
    : prioCtrl;
  return `<div class="task ${t.done ? "done" : ""} ${prio ? "prio-" + prio : ""} ${isGrabbed ? "grabbed" : ""}" draggable="${compact}" data-task="${t.id}">${btn("check", (t.done ? "Reopen " : "Complete ") + t.title, t.done ? icon("check") : "", "tick", t.id, `aria-pressed="${t.done}"`)}${btn("editTask", "Edit " + t.title, `<span>${esc(t.title)}</span>${t.time ? `<small>${timeLabel(t.time)}${compact ? " · " + t.minutes + " min" : ""}</small>` : ""}`, "tasklabel", t.id)}${tools}</div>`;
}

function moodTagsHtml(tags = []) {
  const active = Array.isArray(tags) ? tags : [];
  return `<div class="moodTags" role="group" aria-label="Mood feelings">${MOOD_TAGS.map(
    (tag) =>
      btn(
        "toggleMoodTag",
        "Tag feeling " + tag,
        tag,
        "moodTag " + (active.includes(tag) ? "selected" : ""),
        tag,
        `aria-pressed="${active.includes(tag)}"`,
      ),
  ).join("")}</div>`;
}

function pomodoroCard(list, d) {
  const snap = activePomoSnapshot();
  const prefs = getTimerPrefs();
  const ap = getAudioPrefs();
  const soundOn = !ap.masterMute && ap.chimeEnabled && ap.volume > 0;
  const pct = snap.total > 0 ? ((snap.total - snap.seconds) / snap.total) * 100 : 0;
  const openTasks = list.filter((t) => !t.done);
  const sessions = d.pomodoros || 0;
  const minsToday = focusMinutesForDay(day, state);
  const crossDayNote =
    snap.active && snap.startedDay !== day
      ? `Running for ${fmt(snap.startedDay)}`
      : `${sessions} ${sessions === 1 ? "session" : "sessions"} · ${minsToday}m ${day === today() ? "today" : "logged"}`;
  return `<section class="card pomoCard ${snap.running ? "isRunning" : ""}">
    <div class="row">
      <div><h2>${icon("timer")}Focus</h2>${sessions || (snap.active && snap.startedDay !== day) ? `<p>${crossDayNote}</p>` : ""}</div>
      <div class="inline">
        ${ic("pomoSettings", "Focus timer settings", "sliders-horizontal", "circle tinted")}
        ${ic("pomoSound", soundOn ? "Mute focus chime" : "Enable focus chime", soundOn ? "volume-2" : "volume-x", "circle tinted " + (soundOn ? "" : "isMuted"), "", `aria-pressed="${!soundOn}"`)}
      </div>
    </div>
    <div class="pomoModes" role="tablist" aria-label="Timer mode">
      ${Object.entries(POMO_MODES)
        .map(([k, lbl]) =>
          btn(
            "pomoMode",
            `${lbl} (${prefs[k]}m)`,
            lbl,
            "pomoTab " + (snap.mode === k ? "active" : ""),
            k,
            `role="tab" aria-selected="${snap.mode === k}"`,
          ),
        )
        .join("")}
    </div>
    <div class="pomoDialWrap">
      <svg class="pomoDial" viewBox="0 0 148 148" aria-hidden="true">
        <circle cx="74" cy="74" r="62" fill="none" stroke="currentColor" stroke-opacity="0.14" stroke-width="7"/>
        <circle class="pomoArc" cx="74" cy="74" r="62" fill="none" stroke="var(--accent)" stroke-width="7" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="${(100 - pct).toFixed(2)}" transform="rotate(-90 74 74)"/>
      </svg>
      <div class="pomoCenter">
        <strong class="pomoClock">${formatClock(snap.seconds)}</strong>
        <small>${POMO_MODES[snap.mode]}</small>
      </div>
    </div>
    ${
      openTasks.length
        ? `<label class="pomoTaskPick"><span class="visually-hidden">Task to focus on</span><select class="glassSelect pomoSelect" data-pomo-task="1"><option value="">Focusing freely…</option>${openTasks
            .map(
              (t) =>
                `<option value="${esc(t.id)}" ${snap.taskId === t.id ? "selected" : ""}>${t.priority === "high" ? "★ " : ""}${esc(t.title)}</option>`,
            )
            .join("")}</select></label>`
        : ""
    }
    <div class="pomoControls">
      ${ic("pomoReset", "Reset timer", "rotate-ccw", "circle tinted")}
      ${btn("pomoToggle", snap.running ? "Pause timer" : snap.paused ? "Resume timer" : "Start focus timer", icon(snap.running ? "pause" : "play") + (snap.running ? "Pause" : snap.paused ? "Resume" : "Start"), "primary pomoToggleBtn")}
      ${ic("pomoSkip", "Log session & next", "chevrons-right", "circle tinted")}
    </div>
  </section>`;
}

function dailyFocusStrip(items, list, current) {
  const snap = activePomoSnapshot();
  const totalCount = items.length + list.length;
  const doneCount = items.filter((a) => a.on).length + list.filter((t) => t.done).length;
  const pct = totalCount ? Math.round((doneCount / totalCount) * 100) : 0;
  const topPrios = list.filter((t) => !t.done && (t.priority === "high" || t.priority === "medium")).slice(0, 3);
  return `<section class="card dailySummary" aria-label="Daily dashboard overview">
    <div class="dsProgress">
      <svg class="dsRing" viewBox="0 0 48 48" aria-hidden="true">
        <circle cx="24" cy="24" r="19" fill="none" stroke="currentColor" stroke-opacity="0.16" stroke-width="4.5"/>
        <circle cx="24" cy="24" r="19" fill="none" stroke="var(--accent)" stroke-width="4.5" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="${100 - pct}" transform="rotate(-90 24 24)"/>
      </svg>
      <div><strong>${pct}%</strong><small>Today’s flow</small></div>
    </div>
    <div class="dsPrios">
      <span class="dsLabel">${icon("star")}Top priorities</span>
      <div class="dsPrioList">
        ${
          topPrios.length
            ? topPrios
                .map((t) =>
                  btn(
                    "check",
                    "Complete priority " + t.title,
                    `<i class="dsDot is-${t.priority}"></i><span>${esc(t.title)}</span>`,
                    "dsChip",
                    t.id,
                  ),
                )
                .join("")
            : btn("newPriority", "Add a top priority", icon("plus") + "Pin a top priority", "dsChip emptyChip")
        }
      </div>
    </div>
    <div class="dsQuick">
      ${btn("pomoToggle", "Toggle focus timer", icon("timer") + `<span class="pomoMiniTime">${snap.running ? POMO_MODES[snap.mode] + " · " + formatClock(snap.seconds) : snap.paused ? formatClock(snap.seconds) + " paused" : formatClock(snap.seconds) + " focus"}</span>`, "dsPill")}
      ${current ? btn("book", "Update " + current.title, icon("book-open") + `<span>${esc(current.title)} · ${Math.round((current.page / (current.total || 1)) * 100)}%</span>`, "dsPill", current.id) : ""}
    </div>
  </section>`;
}

function getCurrentRead() {
  return (
    state.books.find((b) => b.id === state.activeBookId && b.page < b.total) ||
    state.books.find((b) => b.page < b.total) ||
    null
  );
}

function openMobileWidget(kind) {
  const d = getDay();
  if (kind === "water") {
    const wGoal = waterGoalForDay(day, d, state);
    open(
      "Drink water",
      `<div class="waterSheet">
        <p class="manageNote" id="modalWaterSub">${d.water || 0} of ${wGoal} glasses today</p>
        <div class="well">${glass(d.water || 0, wGoal)}</div>
        <div class="pourrow">${ic("less", "Remove a glass", "minus", "circle tinted")}${btn("pour", "Add one glass", icon("plus") + " Pour a glass", "pour")}</div>
      </div>`,
      null,
      { footer: `<div class="actions">${btn("close", "Done", "Done", "primary")}</div>` },
    );
    return;
  }
  if (kind === "sleep") {
    open(
      "Sleep",
      `<div class="sleepSheet">
        <div class="night">${sleep(d.sleep)}</div>
        <div class="sleepweek">${Array.from({ length: 7 }, (_, i) => {
          const dt = add(day, i - 6),
            v = state.days[dt]?.sleep;
          return btn(
            "goto",
            fmt(dt) + " · " + (v == null ? "No sleep logged" : displayTime(v)),
            `<span><i style="height:${((v || 0) / 12) * 100}%"></i></span>${fmt(dt, { weekday: "short" })}`,
            "sday" + (dt === day ? " activeDay" : ""),
            dt,
          );
        }).join("")}</div>
      </div>`,
      null,
      { footer: `<div class="actions">${btn("rest", "Enter exact hours", "Type hours", "soft")}${btn("close", "Done", "Done", "primary")}</div>` },
    );
    initSleep(modal);
    return;
  }
}

function dashboard(items) {
  const list = tasks(day),
    shownList =
      taskFilter === "priority"
        ? list.filter((t) => t.priority === "high" || t.priority === "medium" || t.priority === "low")
        : list,
    done = list.filter((t) => t.done).length,
    d = getDay(),
    wGoal = waterGoalForDay(day, d, state),
    w = d.water || 0,
    current = getCurrentRead(),
    unfinishedCount = state.books.filter((b) => b.page < b.total).length;
  const n = items.filter((a) => a.on).length;
  const isMeadow = sceneKind() === "meadow";
  const waterHidden = (state.trackerConfig?.hidden || []).some((x) => x === "water" || x === "builtin:water");
  const curMood = d.mood != null ? moods[d.mood] : "Check in";
  const tagCount = Array.isArray(d.tags) ? d.tags.length : 0;
  return `${dailyFocusStrip(items, list, current)}<div class="board">
 <section class="card tracker"><div class="row"><div><h2>Habits</h2><p>${items.length ? (n === items.length ? "All habits complete" : n + " of " + items.length + " done") : "No items on Today · Open Manage"}</p></div><div class="inline"><div class="minis ${isMeadow ? "minisMeadow" : ""}" aria-hidden="true">${items
   .slice(0, 8)
   .map((a, i) => (isMeadow ? miniBloom(i, a.on, "miniBloom", a.color || "") : jewel(i, a.on, a.color || "")))
   .join(
     "",
   )}</div>${btn("manageHabits", "Manage habits & trackers", icon("sliders-horizontal") + "<span>Manage</span>", "soft manageHabitsBtn")}${ic("newHabit", "New habit", "plus", "circle tinted")}</div></div>
 <div class="tiles">${items.map((a, i) => { const prog = a.progress ?? (a.on ? 1 : 0); const hue = a.color || colors[i % 8]; return `<div class="tileSlot"><button type="button" data-do="${a.action}" data-id="${esc(a.id)}" aria-label="${esc(a.label)}" aria-pressed="${a.on}" class="tile ${a.on ? "marked" : ""} ${prog > 0 && prog < 1 ? "partial" : ""}" data-idx="${i}" data-key="${esc(a.key || "")}" style="--hue:${hue};--fill:${prog}">${isMeadow ? '<span class="tileFill" aria-hidden="true"></span>' : ""}<div class="tileTop"><span class="stamp">${icon(a.on ? "check" : a.icon)}</span><span class="tileStreak" ${a.streakCount > 0 ? "" : "hidden"}>${a.streakCount > 0 ? icon("flame") + `<span>${a.streakCount}</span>` : ""}</span></div><span class="caption">${esc(a.title)}<small>${esc(a.info)}</small></span>${isMeadow ? miniBloom(i, a.on, "tileBloom", hue) : jewel(i, a.on, hue)}</button>${btn(a.editDo, a.editLabel, icon(a.type === "habit" ? "pencil" : "sliders-horizontal"), "tileEdit", a.editId)}</div>`; }).join("")}${btn("newHabit", "Add a habit", icon("plus") + "New habit", "tile another")}</div>
 </section>
 <section class="card water ${waterHidden ? "isDimmed" : ""}"><div class="row"><div><h2>Drink water</h2><p>${w} of ${wGoal} glasses</p></div>${ic("manageHabits", "Set daily water goal", "sliders-horizontal", "circle tinted", "water")}</div>
 <div class="mobileWidgetRow">${btn("openWidget", "Open interactive glass", `${icon("droplets")}<span><strong>${w} / ${wGoal} glasses</strong>${w >= wGoal ? "<small>Goal reached</small>" : ""}</span>`, "mwOpen", "water")}${btn("pour", "Pour one glass", icon("plus") + "Pour", "soft mwQuick")}</div>
 <div class="well">${glass(w, wGoal)}</div>
 <div class="pourrow">${ic("less", "Remove a glass", "minus", "circle tinted")}${btn("pour", "Add one glass", icon("plus") + " Pour a glass", "pour")}</div></section>
 <section class="card tasks">${heading("list-checks", "Priority & tasks", `<div class="inline"><div class="miniTabs" role="tablist" aria-label="Task filter">${btn("taskFilter", "All tasks", "All", "miniTab " + (taskFilter === "all" ? "active" : ""), "all")}${btn("taskFilter", "Priority tasks", "Priority", "miniTab " + (taskFilter === "priority" ? "active" : ""), "priority")}</div>${ic("newTask", "New task", "plus", "circle tinted")}</div>`)}
 <div class="tasklist">${shownList.map((t) => taskRow(t)).join("") || `<p>${taskFilter === "priority" ? "No priority tasks" : "Nothing planned yet"}</p>`}</div>
 <div class="taskFoot"><span class="count">${done} of ${list.length} done</span>${btn("newPriority", "Add a priority task", icon("star") + "Add priority", "textbutton")}</div></section>
 ${pomodoroCard(list, d)}
 <section class="card sleep">${heading("moon", "Sleep", ic("rest", "Enter sleep time", "pencil", "circle tinted"))}
 <div class="mobileWidgetRow">${btn("openWidget", "Open sleep moon arc", `${icon("moon")}<span><strong>${d.sleep == null ? "Log sleep" : displayTime(d.sleep)}</strong></span>`, "mwOpen", "sleep")}${btn("rest", "Edit sleep", "Log", "soft mwQuick")}</div>
 <div class="night">${sleep(d.sleep)}</div>
 <div class="sleepweek">${Array.from({ length: 7 }, (_, i) => {
   const dt = add(day, i - 6),
     v = state.days[dt]?.sleep;
   return btn(
     "goto",
     fmt(dt) + " · " + (v == null ? "No sleep logged" : displayTime(v)),
     `<span><i style="height:${((v || 0) / 12) * 100}%"></i></span>${fmt(dt, { weekday: "short" })}`,
     "sday" + (dt === day ? " activeDay" : ""),
     dt,
   );
 }).join("")}</div></section>
 <section class="card moods">${heading("smile", "Mood", "", "journal")}
 <div class="mobileWidgetRow">${btn("feel", "Open mood & feelings picker", `${icon("smile")}<span><strong>${esc(curMood)}</strong>${tagCount ? `<small>${tagCount} ${tagCount === 1 ? "tag" : "tags"}</small>` : ""}</span>`, "mwOpen")}${btn("note", "Write journal note", icon("pen-line") + "Note", "soft mwQuick")}</div>
 ${faces(d.mood)}${moodTagsHtml(d.tags)}${btn("note", "Write a journal entry", icon("pen-line") + esc(d.note || "Add a note…"), "noteline")}</section>
 <section class="card reading">${heading("book-open", "Bookshelf", `<div class="inline">${unfinishedCount > 1 ? btn("shelf", "Switch active read", "Switch", "textbutton") : ""}${ic("addBook", "Add a book", "plus", "circle tinted")}</div>`, "shelf")}${current ? bookRow(current) : btn("addBook", "Add a book", icon("plus") + "Add a book", "soft")}</section>
 <section class="card moneyCard">${heading("wallet", "Money", ic("expense", "Log expense", "plus", "circle tinted"), "money")}${balance()}</section>
 <section class="card breathingCard">${heading("wind", "Breathing")}${d.breath ? `<p>${d.breath} mindful ${d.breath === 1 ? "minute" : "minutes"}</p>` : ""}${state.breathQuote?.trim() ? `<blockquote class="cardQuote">“${esc(state.breathQuote.trim())}”</blockquote>` : ""}${btn("breathe", "Breathe for a minute", icon("play") + "Start a minute", "soft")}</section>
 </div>`;
}

function glass(n, waterGoal = 8) {
  const goal = Math.max(1, Number(waterGoal) || 8);
  const ratio = Math.min(1, n / goal);
  const y = Math.round(171 - ratio * 136);
  return btn(
    "pour",
    "Tap glass to fill",
    `<svg viewBox="0 0 220 245" aria-hidden="true">
 <defs><clipPath id="cup"><path d="M31 52 L47 214 Q100 228 153 214 L169 52Z"/></clipPath>
 <linearGradient id="crystal"><stop stop-color="#fff" stop-opacity=".88"/><stop offset=".07" stop-color="#def0ff" stop-opacity=".3"/><stop offset=".24" stop-color="white" stop-opacity=".1"/><stop offset=".55" stop-color="#e5edff" stop-opacity=".04"/><stop offset=".92" stop-color="#d9eeff" stop-opacity=".28"/><stop offset="1" stop-color="white" stop-opacity=".88"/></linearGradient>
 <linearGradient id="water" x1="0" x2=".25" y1="0" y2="1"><stop stop-color="#d4f6ff" stop-opacity=".92"/><stop offset=".75" stop-color="#4ba7ee" stop-opacity=".62"/><stop offset="1" stop-color="#68c6ff" stop-opacity=".94"/></linearGradient>
 <linearGradient id="ice" x2=".7" y2="1"><stop stop-color="#fff" stop-opacity=".94"/><stop offset="1" stop-color="#a3d9ff" stop-opacity=".24"/></linearGradient>
 <linearGradient id="streamGrad" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#f2fcff" stop-opacity=".95"/><stop offset=".6" stop-color="#9adfff" stop-opacity=".85"/><stop offset="1" stop-color="#5bb8f5" stop-opacity=".4"/></linearGradient></defs>
 <g class="waterPitcher" transform="translate(150 32)">
   <path d="M-26 -14 L-18 18 Q2 24 22 18 L28 -10 Q2 -14 -26 -14 Z" fill="url(#crystal)" stroke="#e6f5ffcc" stroke-width="1.6"/>
   <path d="M-26 -14 L-33 -10 L-22 -4" fill="none" stroke="#eefaffdd" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
   <path d="M26 -6 C38 -5 38 14 23 13" fill="none" stroke="#e2f3ffbb" stroke-width="2.6" stroke-linecap="round"/>
   <path d="M-20 4 Q0 8 22 4 L19 16 Q0 21 -17 16 Z" fill="#8bd6ff88"/>
 </g>
 <path class="pourStream" d="M112 24 Q109 102 106 200" fill="none" stroke="url(#streamGrad)" stroke-width="5.2" stroke-linecap="round"/>
 <g transform="translate(0 30)">
 <ellipse class="waterCaustic" cx="100" cy="197" rx="62" ry="9" fill="#9ed8ff" opacity="${n ? (0.28 + ratio * 0.36).toFixed(2) : "0.18"}" style="filter:blur(6px)"/>
 <path class="glassWall" d="M29 21L45 187Q45 203 155 192L171 21" stroke="#dbebff94" fill="url(#crystal)" stroke-width="1.5"/>
 <ellipse class="glassWall" cx="100" cy="190" rx="54" ry="7" stroke="#ddf5ff96" fill="#cceaff58"/>
 <g clip-path="url(#cup)" transform="translate(0 -30)"><g transform="translate(0 30)"><g class="fluid" transform="translate(0,${y})">
 <g class="waterSurface" style="opacity:${n ? 1 : 0};transition:opacity .35s"><path d="M0 0 Q55 -6 100 0 T200 0V200H0" fill="url(#water)"/><ellipse cx="100" cy="0" rx="72" ry="6" fill="#c4ecffa0" stroke="#f0ffff"/></g>
 <g class="pourSplash"><circle cx="104" cy="-3" r="4.5" fill="#fff" opacity=".85"/><circle cx="94" cy="-6" r="3" fill="#e6faff" opacity=".8"/><circle cx="114" cy="-5" r="3.4" fill="#fff" opacity=".8"/><circle cx="100" cy="4" r="2.6" fill="#dff6ff" opacity=".75"/></g>
 <g class="iceCubes">${[0, 1, 2].map((i) => `<g class="iceCube ic${i}" transform="translate(${71 + i * 28} ${i === 1 ? -2 : 1}) rotate(${[19, -18, 26][i]})"><rect x="-14" y="-12" width="28" height="25" rx="6" fill="url(#ice)" stroke="#eefeffb8"/><path d="M-11 -9L9 -9L3 -4L-9 -3Z" fill="white" opacity=".7"/><path d="M4 -3L10 -7V8L3 10Z" fill="#ccedff" opacity=".6"/></g>`).join("")}</g>
 <g class="bubbles" style="opacity:${n ? 1 : 0};transition:opacity .35s">${Array.from({ length: 12 }, (_, i) => `<circle class="bubble" cx="${60 + ((i * 19) % 81)}" cy="${13 + ((i * 17) % 109)}" r="${1 + (i % 3) * 0.67}" fill="none" stroke="#effaff" style="animation-delay:-${i * 0.32}s"/>`).join("")}</g></g></g></g>
 <ellipse class="glassRim" cx="100" cy="20" rx="71" ry="7" stroke="#ffffffcc" stroke-width="2" fill="#def3ff22"/>
 <path d="M42 36L55 169" stroke="#ffffff8a" stroke-width="3.5" stroke-linecap="round"/>
 ${Array.from({ length: 8 }, (_, i) => `<path class="glassTick" d="M${153 - 1.65 * i} ${36 + 17 * i}h-9" stroke="white" opacity=".58" stroke-width="1.7"/>`).join("")}
 <g class="lemonSlice ${n >= goal ? "shown" : ""}" transform="translate(158 27)"><circle r="24" fill="#ffcc40" stroke="#fffac5" stroke-width="4"/>${Array.from({ length: 8 }, (_, i) => `<path d="M0 0L0 22" stroke="#fff9d9" stroke-width="2" transform="rotate(${45 * i})"/>`).join("")}</g></g></svg>`,
    "glass",
  );
}

function moonCoords(v) {
  const t = Math.PI * (1 - (v ?? 7) / 12);
  return {
    x: +(135 + 104 * Math.cos(t)).toFixed(2),
    y: +(117 - 94 * Math.sin(t)).toFixed(2),
  };
}

function sleep(v) {
  const { x, y } = moonCoords(v);
  return `<svg viewBox="0 0 270 135" role="slider" tabindex="0" aria-label="Hours slept" aria-valuemin="0" aria-valuemax="12" aria-valuenow="${v ?? 0}" aria-valuetext="${esc(sleepValueText(v))}" id="moon">
 <path d="M31 117A104 94 0 0 1 239 117" fill="none" stroke="currentColor" stroke-width="9" opacity=".24" stroke-linecap="round"/><path id="sleepProgress" d="M31 117A104 94 0 0 1 239 117" fill="none" pathLength="12" stroke="#d9c4ff" stroke-width="9" stroke-linecap="round" stroke-dasharray="${v ?? 0} 20"/>
 <g fill="currentColor" opacity=".78"><path id="star" d="M0 -7Q1 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -1 0 -7" transform="translate(78,70)"/><use href="#star" x="112" y="5"/><use href="#star" x="-42" y="-36"/><circle cx="116" cy="51" r="1.6"/><circle cx="209" cy="23" r="2.5"/></g>
 <g id="moonThumb" transform="translate(${x},${y})"><circle r="23" fill="#d1cbff" opacity=".3"/><path d="M-3 -17A17 17 0 1 0 17 5A17 17 0 0 1 -3 -17" stroke="#fff" fill="#f7f4ff" style="filter:drop-shadow(0 0 6px #dbcbff)" stroke-width="1.3"/></g></svg>
 <strong id="sleepReadout">${v == null ? "– h – m" : displayTime(v)}</strong><small>Drag or arrow keys</small>`;
}

function updateSleepVisual(v) {
  const moonSvg = $("#moon");
  if (!moonSvg) return;
  const { x, y } = moonCoords(v);
  const prog = $("#sleepProgress", moonSvg);
  const thumb = $("#moonThumb", moonSvg);
  const readout = $("#sleepReadout");
  if (prog) prog.setAttribute("stroke-dasharray", `${v ?? 0} 20`);
  if (thumb) thumb.setAttribute("transform", `translate(${x},${y})`);
  moonSvg.setAttribute("aria-valuenow", String(v ?? 0));
  moonSvg.setAttribute("aria-valuetext", sleepValueText(v));
  if (readout) readout.textContent = v == null ? "– h – m" : displayTime(v);
  const activeBar = $(".sleepweek .sday.activeDay i");
  if (activeBar) activeBar.style.height = `${((v || 0) / 12) * 100}%`;
}

function initSleep(container = main) {
  const root = $(".night", container);
  if (!root) return;
  let dragging = false;
  let dragVal = null;
  let prevSleep = getDay().sleep ?? null;
  function changeVisual(v) {
    const next = Math.max(0, Math.min(12, Math.round(v * 4) / 4));
    dragVal = next;
    updateSleepVisual(next);
    return next;
  }
  function drag(e) {
    if (!dragging) return;
    const r = root.getBoundingClientRect();
    const a = Math.atan2(
      Math.max(0, r.top + (r.width * 117) / 270 - e.clientY),
      e.clientX - r.left - r.width / 2,
    );
    changeVisual(Math.round((1 - a / Math.PI) * 48) / 4);
  }
  root.onpointerdown = (e) => {
    e.preventDefault();
    dragging = true;
    prevSleep = getDay().sleep ?? null;
    dragVal = prevSleep;
    root.classList.add("dragging");
    root.setPointerCapture(e.pointerId);
    drag(e);
  };
  root.onpointermove = drag;
  root.onpointerup = root.onpointercancel = () => {
    if (!dragging) return;
    dragging = false;
    root.classList.remove("dragging");
    if (dragVal == null) return;
    const targetDay = day;
    const committedSleep = dragVal;
    const savedPrev = prevSleep;
    pushScopedUndo("Sleep change", (draft) => {
      const dd = (draft.days[targetDay] ??= {});
      if (savedPrev == null) delete dd.sleep;
      else dd.sleep = savedPrev;
    });
    mutateState("Sleep change", (draft) => {
      (draft.days[targetDay] ??= {}).sleep = committedSleep;
    });
    syncTodayState("sleep");
    notify("Sleep · " + displayTime(committedSleep), { undo: true });
  };
  root.onkeydown = (e) => {
    const stepMap = {
      ArrowLeft: -0.25,
      ArrowDown: -0.25,
      ArrowRight: 0.25,
      ArrowUp: 0.25,
      PageDown: -1,
      PageUp: 1,
    };
    if (e.key in stepMap || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const targetDay = day;
      const savedPrev = getDay().sleep ?? null;
      const cur = savedPrev ?? 7;
      const rawNext =
        e.key === "Home" ? 0 : e.key === "End" ? 12 : cur + stepMap[e.key];
      const next = changeVisual(rawNext);
      pushScopedUndo("Sleep change", (draft) => {
        const dd = (draft.days[targetDay] ??= {});
        if (savedPrev == null) delete dd.sleep;
        else dd.sleep = savedPrev;
      });
      mutateState("Sleep change", (draft) => {
        (draft.days[targetDay] ??= {}).sleep = next;
      });
      syncTodayState("sleep");
      notify("Sleep · " + displayTime(next), { undo: true });
    }
  };
}

const moodHues = ["#f2a194", "#f5be88", "#f6d77d", "#b5d494", "#8fd1b5"];
function faces(v) {
  return (
    '<div class="faces">' +
    moods
      .map((s, i) =>
        btn(
          "mood",
          s,
          `<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="21" fill="${moodHues[i]}"/><g stroke="#503f35" stroke-width="2.3" stroke-linecap="round" fill="none">${i === 4 ? '<path d="M13 21q3 -6 6 0m10 0q3 -6 6 0"/>' : '<path d="M16 19v2M32 19v2"/>'}<path d="M16 ${30 - (i - 2)}Q24 ${30 + (i - 2) * 4} 32 ${30 - (i - 2)}"/></g></svg><small>${s}</small>`,
          "face " + (v === i ? "selected" : ""),
          i,
          `aria-pressed="${v === i}" style="--mhue:${moodHues[i]}"`,
        ),
      )
      .join("") +
    "</div>"
  );
}

// Weekly Planner: Compact, Time Grid (with optional 15m snapping), and Touch-Friendly Single-Day Agenda
function weekToolbar() {
  const mode = weekMode();
  const snap = snap15();
  const tab = (id, label, icName) =>
    btn(
      "weekMode",
      label + " view",
      icon(icName) + `<span>${label}</span>`,
      "modeBtn " + (mode === id ? "active" : ""),
      id,
      `role="tab" aria-selected="${mode === id}"`,
    );
  return `<div class="weekBar">
    <div class="modeSwitch" role="tablist" aria-label="Week layout">
      ${tab("compact", "Compact", "layout-grid")}
      ${tab("grid", "Time grid", "clock-3")}
      ${tab("agenda", "Agenda", "calendar-days")}
    </div>
    <div class="weekMeta">
      ${
        mode === "grid"
          ? btn(
              "toggleSnap",
              snap ? "Disable 15-minute snapping" : "Enable 15-minute snapping",
              icon("sliders-horizontal") +
                `<span>${snap ? "15m snap · On" : "15m snap · Off"}</span>`,
              "soft snapToggle " + (snap ? "pressed" : ""),
              "",
              `aria-pressed="${snap}"`,
            )
          : ""
      }
      ${btn("bucket", "Add to bucket", icon("plus") + "Add to bucket", "soft")}
    </div>
  </div>`;
}

function weekCompact(queue) {
  return `<div class="bucketWrap"><div class="row"><h2>Unscheduled</h2><span class="count">${queue.length}</span></div><div class="bucket" data-drop="">${queue.map((t) => taskRow(t, true)).join("") || "<p>No unscheduled tasks</p>"}</div></div>
  <div class="week">${Array.from({ length: 7 }, (_, i) => {
    const d = add(monday(day), i);
    return `<section data-drop="${d}" class="${d === today() ? "current" : ""}"><div class="row">${btn("goto", "Open " + d, fmt(d, { weekday: "short", day: "numeric" }), "link", d)}${ic("newTask", "Plan " + d, "plus", "circle", d)}</div>${tasks(
      d,
    )
      .map((t) => taskRow(t, true))
      .join("")}</section>`;
  }).join("")}</div>`;
}

function timeGridBounds(weekDays) {
  let startH = 6;
  let endH = 22;
  for (const d of weekDays) {
    for (const t of tasks(d)) {
      const m = parseTimeMinutes(t.time);
      if (m == null) continue;
      startH = Math.min(startH, Math.floor(m / 60));
      endH = Math.max(endH, Math.min(24, Math.ceil((m + (t.minutes || 30)) / 60)));
    }
  }
  return { startH, endH };
}

function taskTone(t) {
  const s = String(t.title || "");
  if (/walk|run|gym|yoga|move|morning|breakfast|stretch/i.test(s)) return "tone-amber";
  if (/study|work|deep|code|data|revise|class|meeting|design|review|plan/i.test(s)) return "tone-sky";
  if (/dinner|lunch|coffee|call|friend|family|date|party|sofia/i.test(s)) return "tone-rose";
  if (/read|music|piano|guitar|track|write|journal|paint|art|book/i.test(s)) return "tone-sage";
  const m = parseTimeMinutes(t.time);
  if (m != null && m < 11 * 60) return "tone-amber";
  if (m != null && m >= 18 * 60) return "tone-rose";
  return "tone-violet";
}

function weekTimeGrid(queue) {
  const startMon = monday(day);
  const weekDays = Array.from({ length: 7 }, (_, i) => add(startMon, i));
  const { startH, endH } = timeGridBounds(weekDays);
  const hours = Array.from({ length: endH - startH }, (_, i) => startH + i);
  const HOUR_PX = 68;
  const totalPx = hours.length * HOUR_PX;
  const snap = snap15();
  const nowDate = new Date();
  const nowMins = nowDate.getHours() * 60 + nowDate.getMinutes();
  const nowTop =
    nowMins >= startH * 60 && nowMins <= endH * 60
      ? ((nowMins - startH * 60) / 60) * HOUR_PX
      : null;

  return `<div class="bucketWrap compactBucket"><div class="row"><h2>Unscheduled</h2><span class="count">${queue.length}</span></div><div class="bucket" data-drop="">${queue.map((t) => taskRow(t, true)).join("") || "<p>No unscheduled tasks</p>"}</div></div>
  <div class="timegridScroll" data-start-h="${startH}" data-end-h="${endH}" data-hour-px="${HOUR_PX}">
    <div class="timegridHead">
      <div class="timeCorner">Time</div>
      ${weekDays
        .map(
          (d) =>
            `<div class="tgDayHead ${d === today() ? "current" : ""}">${btn("goto", "Open " + d, fmt(d, { weekday: "short", day: "numeric" }), "link", d)}${ic("newTask", "Plan " + d, "plus", "circle", d)}</div>`,
        )
        .join("")}
    </div>
    <div class="tgAllDayRow">
      <div class="timeCorner">Anytime</div>
      ${weekDays
        .map((d) => {
          const untimed = tasks(d).filter((t) => !t.time);
          return `<div class="tgAllDayCell" data-drop="${d}">${untimed.map((t) => taskRow(t, true)).join("")}</div>`;
        })
        .join("")}
    </div>
    <div class="timegridBody ${snap ? "snapped15" : ""}" style="height:${totalPx}px">
      <div class="timeAxis">${hours
        .map(
          (h) =>
            `<div class="timeLabel" style="height:${HOUR_PX}px">${h === 0 ? "12 AM" : h < 12 ? h + " AM" : h === 12 ? "12 PM" : h - 12 + " PM"}</div>`,
        )
        .join("")}</div>
      ${weekDays
        .map((d) => {
          const timed = tasks(d).filter((t) => parseTimeMinutes(t.time) != null);
          return `<div class="tgCol ${d === today() ? "current" : ""}" data-tg-day="${d}" style="height:${totalPx}px">
            ${hours
              .map(
                (h) =>
                  `<button type="button" class="tgSlot" data-do="slotAdd" data-id="${d}|${String(h).padStart(2, "0")}:00" aria-label="Add task on ${fmt(d)} at ${timeLabel(String(h).padStart(2, "0") + ":00")}" style="height:${HOUR_PX}px"></button>`,
              )
              .join("")}
            ${timed
              .map((t) => {
                const startM = parseTimeMinutes(t.time);
                const top = ((startM - startH * 60) / 60) * HOUR_PX;
                const height = Math.max(44, ((t.minutes || 30) / 60) * HOUR_PX);
                const isGrabbed = kbGrab && kbGrab.id === t.id;
                return `<div class="gridTask ${taskTone(t)} ${t.done ? "done" : ""} ${isGrabbed ? "grabbed" : ""}" data-grid-task="${t.id}" data-task="${t.id}" style="top:${top}px;height:${height}px">
                  ${btn("check", (t.done ? "Reopen " : "Complete ") + t.title, t.done ? icon("check") : "", "tick", t.id, `aria-pressed="${t.done}"`)}
                  ${btn("editTask", "Edit " + t.title, `<strong>${esc(t.title)}</strong><small>${timeLabel(t.time)} · ${t.minutes || 30}m</small>`, "gridTaskBody", t.id)}
                  ${ic("grabTask", isGrabbed ? "Drop task here" : "Keyboard move " + t.title, "calendar-range", "gridMoveBtn", t.id, `aria-pressed="${isGrabbed}"`)}
                </div>`;
              })
              .join("")}
            ${d === today() && nowTop != null ? `<div class="nowLine" style="top:${nowTop}px" aria-hidden="true"><i></i></div>` : ""}
          </div>`;
        })
        .join("")}
    </div>
  </div>`;
}

function weekAgenda(queue) {
  const startMon = monday(day);
  const weekDays = Array.from({ length: 7 }, (_, i) => add(startMon, i));
  const dayTasks = tasks(day);
  const timed = dayTasks
    .filter((t) => t.time)
    .sort((a, b) => (parseTimeMinutes(a.time) ?? 0) - (parseTimeMinutes(b.time) ?? 0));
  const untimed = dayTasks.filter((t) => !t.time);
  const step = snap15() ? 15 : 5;

  const agendaCard = (t) => {
    const prio = t.priority || "";
    const [pTag, pLabel] = PRIORITY_META[prio] || PRIORITY_META[""];
    return `<article class="agendaItem ${t.done ? "done" : ""}" data-task="${t.id}">
    <div class="agendaMain">
      ${btn("check", (t.done ? "Reopen " : "Complete ") + t.title, t.done ? icon("check") : "", "tick", t.id, `aria-pressed="${t.done}"`)}
      ${btn(
        "editTask",
        "Edit " + t.title,
        `<span class="agendaTime">${t.time ? timeLabel(t.time) : "Anytime"}</span><span class="agendaTitle">${esc(t.title)}</span><small>${t.minutes || 30} min</small>`,
        "agendaLabel",
        t.id,
      )}
      ${btn("cyclePriority", pLabel + " · click to cycle", pTag ? `<span>${pTag}</span>` : `<i class="prioDot"></i>`, "prioBtn " + (prio ? "is-" + prio : ""), t.id)}
    </div>
    <div class="agendaActions" role="group" aria-label="Quick reschedule ${esc(t.title)}">
      ${btn("nudgeTask", `Earlier by ${step} minutes`, `−${step}m`, "chipBtn", `${t.id}|-${step}`)}
      ${btn("nudgeTask", `Later by ${step} minutes`, `+${step}m`, "chipBtn", `${t.id}|${step}`)}
      ${btn("shiftDay", "Move to next day", "Next day", "chipBtn", `${t.id}|1`)}
      ${btn("unscheduleTask", "Move to unscheduled bucket", "Bucket", "chipBtn", t.id)}
    </div>
  </article>`;
  };

  return `<div class="agendaWrap">
    <div class="dayStrip" role="tablist" aria-label="Days of the week">
      ${weekDays
        .map((d) => {
          const count = tasks(d).length;
          return `<button type="button" role="tab" aria-selected="${d === day}" data-do="selectAgendaDay" data-id="${d}" class="dayPill ${d === day ? "selected" : ""} ${d === today() ? "isToday" : ""}">
            <span class="dpW">${fmt(d, { weekday: "short" })}</span>
            <strong class="dpN">${date(d).getDate()}</strong>
            <span class="dpDot ${count ? "has" : ""}" aria-label="${count} tasks">${count || ""}</span>
          </button>`;
        })
        .join("")}
    </div>
    <div class="agendaHeader">
      <div>
        <h2>${fmt(day, { weekday: "long", day: "numeric", month: "long" })}</h2>
        <p>${dayTasks.length} ${dayTasks.length === 1 ? "task" : "tasks"} planned</p>
      </div>
      <div class="inline agendaHeaderBtns">
        ${ic("selectAgendaDay", "Previous day", "chevron-left", "circle tinted", add(day, -1))}
        ${day !== today() ? btn("selectAgendaDay", "Jump to today", "Today", "soft", today()) : ""}
        ${ic("selectAgendaDay", "Next day", "chevron-right", "circle tinted", add(day, 1))}
        ${btn("newTask", "Plan a task for " + fmt(day), icon("plus") + "Plan task", "primary", day)}
      </div>
    </div>
    <div class="agendaList">
      ${timed.map(agendaCard).join("")}
      ${untimed.length ? `<h3 class="agendaSub">Anytime</h3>${untimed.map(agendaCard).join("")}` : ""}
      ${!dayTasks.length ? `<div class="agendaEmpty"><p>No tasks scheduled</p></div>` : ""}
    </div>
    <div class="bucketWrap agendaBucket">
      <div class="row"><h2>Unscheduled</h2><span class="count">${queue.length}</span></div>
      ${
        queue.length
          ? `<div class="agendaQueue">${queue
              .map(
                (t) => `<div class="queueCard">
                  <span class="queueTitle">${esc(t.title)}</span>
                  <div class="agendaActions">
                    ${btn("quickPlace", "Schedule at 9 AM", "9 AM", "chipBtn", `${t.id}|09:00`)}
                    ${btn("quickPlace", "Schedule at 2 PM", "2 PM", "chipBtn", `${t.id}|14:00`)}
                    ${btn("quickPlace", "Schedule at 6 PM", "6 PM", "chipBtn", `${t.id}|18:00`)}
                    ${btn("scheduleQuick", "Pick date and time", "Pick…", "chipBtn", t.id)}
                  </div>
                </div>`,
              )
              .join("")}</div>`
          : "<p>No unscheduled tasks</p>"
      }
    </div>
  </div>`;
}

function weekView() {
  const queue = tasks("");
  const mode = weekMode();
  return `<section class="card weekShell">
    ${weekToolbar()}
    ${mode === "grid" ? weekTimeGrid(queue) : mode === "agenda" ? weekAgenda(queue) : weekCompact(queue)}
  </section>`;
}

// Pointer drag-and-drop on Time Grid (mouse + touch) with optional 15m snapping
function initTimeGrid() {
  const scroll = $(".timegridScroll");
  if (!scroll) return;
  const startH = +scroll.dataset.startH;
  const endH = +scroll.dataset.endH;
  const hourPx = +scroll.dataset.hourPx;

  let drag = null;
  let ghost = null;

  function calcTarget(clientX, clientY) {
    const bucketDrop = $(".compactBucket .bucket");
    if (bucketDrop) {
      const br = bucketDrop.getBoundingClientRect();
      if (clientX >= br.left && clientX <= br.right && clientY >= br.top && clientY <= br.bottom) {
        return { kind: "bucket", day: "", time: "", el: bucketDrop };
      }
    }
    const allDayCells = [...document.querySelectorAll(".tgAllDayCell[data-drop]")];
    const allDayHit = allDayCells.find((c) => {
      const r = c.getBoundingClientRect();
      return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
    });
    if (allDayHit) {
      return { kind: "anytime", day: allDayHit.dataset.drop, time: "", el: allDayHit };
    }
    const cols = [...document.querySelectorAll(".tgCol[data-tg-day]")];
    const col = cols.find((c) => {
      const r = c.getBoundingClientRect();
      return clientX >= r.left && clientX <= r.right;
    });
    if (!col) return null;
    const r = col.getBoundingClientRect();
    const relY = Math.max(0, Math.min(r.height - 10, clientY - r.top));
    const rawMins = startH * 60 + (relY / hourPx) * 60;
    const step = snap15() ? 15 : 5;
    const clamped = Math.max(
      startH * 60,
      Math.min((endH - 1) * 60 + 45, rawMins),
    );
    return {
      kind: "slot",
      day: col.dataset.tgDay,
      time: snapMinutes(clamped, step),
      col,
      top: ((parseTimeMinutes(snapMinutes(clamped, step)) - startH * 60) / 60) * hourPx,
    };
  }

  scroll.addEventListener("pointerdown", (e) => {
    const block = e.target.closest(".gridTask[data-grid-task]");
    if (!block || e.target.closest("button.tick, button.gridMoveBtn")) return;
    const task = state.tasks.find((t) => t.id === block.dataset.gridTask);
    if (!task) return;
    drag = {
      id: task.id,
      task,
      block,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      target: null,
      pointerId: e.pointerId,
    };
  });

  const clearDragHighlights = () => {
    document.querySelectorAll(".tgDropHover").forEach((el) => el.classList.remove("tgDropHover"));
  };

  const onMove = (e) => {
    if (!drag) return;
    const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
    if (!drag.active && dist < 7) return;
    if (!drag.active) {
      drag.active = true;
      drag.block.classList.add("dragging");
      ghost = document.createElement("div");
      ghost.className = "gridGhost";
      ghost.setAttribute("aria-hidden", "true");
    }
    const target = calcTarget(e.clientX, e.clientY);
    drag.target = target;
    clearDragHighlights();
    if (target?.kind === "bucket" || target?.kind === "anytime") {
      ghost?.remove();
      target.el.classList.add("tgDropHover");
    } else if (target?.kind === "slot") {
      if (ghost.parentElement !== target.col) target.col.append(ghost);
      ghost.style.top = target.top + "px";
      ghost.style.height =
        Math.max(44, ((drag.task.minutes || 30) / 60) * hourPx) + "px";
      ghost.textContent = `${fmt(target.day, { weekday: "short", day: "numeric" })} · ${timeLabel(target.time)}`;
    } else {
      ghost?.remove();
    }
  };

  const onUp = () => {
    if (!drag) return;
    const cur = drag;
    drag = null;
    cur.block.classList.remove("dragging");
    clearDragHighlights();
    ghost?.remove();
    ghost = null;
    if (cur.active && cur.target) {
      const moved =
        cur.task.day !== cur.target.day || cur.task.time !== cur.target.time;
      if (moved) {
        const tid = cur.task.id;
        const prevDay = cur.task.day;
        const prevTime = cur.task.time;
        const prevSample = !!cur.task.sample;
        const nextDay = cur.target.day;
        const nextTime = cur.target.time;
        pushScopedUndo("Reschedule " + cur.task.title, (draft) => {
          const tx = draft.tasks.find((x) => x.id === tid);
          if (!tx) return;
          tx.day = prevDay;
          tx.time = prevTime;
          tx.sample = prevSample;
        });
        mutateState("Reschedule " + cur.task.title, (draft) => {
          const tx = draft.tasks.find((x) => x.id === tid);
          if (!tx) return false;
          tx.day = nextDay;
          tx.time = nextTime;
          tx.sample = false;
        });
        // Suppress the trailing click on editTask after dragging
        main.dataset.suppressClick = String(Date.now() + 260);
        const msg =
          cur.target.kind === "bucket"
            ? "Moved to unscheduled bucket"
            : cur.target.kind === "anytime"
              ? `Moved to Anytime · ${fmt(nextDay, { weekday: "short", day: "numeric" })}`
              : `Moved to ${fmt(nextDay, { weekday: "short", day: "numeric" })} · ${timeLabel(nextTime)}`;
        finish(msg, { undo: true });
      }
    }
  };

  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pointerup", onUp, { passive: true });
  window.addEventListener("pointercancel", onUp, { passive: true });

  // Clean up listeners when grid unmounts
  const obs = new MutationObserver(() => {
    if (!scroll.isConnected) {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      obs.disconnect();
    }
  });
  obs.observe(main, { childList: true });
}

main.ondragstart = (e) => {
  const t = e.target.closest("[data-task]");
  if (t) e.dataTransfer.setData("text/plain", t.dataset.task);
};
main.ondragover = (e) => {
  const drop = e.target.closest("[data-drop], .tgCol[data-tg-day]");
  if (drop) e.preventDefault();
};
main.ondrop = (e) => {
  const tgCol = e.target.closest(".tgCol[data-tg-day]");
  const drop = e.target.closest("[data-drop]");
  if (!tgCol && !drop) return;
  e.preventDefault();
  const task = state.tasks.find(
    (t) => t.id === e.dataTransfer.getData("text/plain"),
  );
  if (!task) return;
  const tid = task.id;
  const prevDay = task.day;
  const prevTime = task.time;
  const prevSample = !!task.sample;
  pushScopedUndo("Move " + task.title, (draft) => {
    const tx = draft.tasks.find((x) => x.id === tid);
    if (!tx) return;
    tx.day = prevDay;
    tx.time = prevTime;
    tx.sample = prevSample;
  });
  if (tgCol) {
    const scroll = $(".timegridScroll");
    const startH = +(scroll?.dataset.startH || 6);
    const hourPx = +(scroll?.dataset.hourPx || 58);
    const r = tgCol.getBoundingClientRect();
    const rawMins = startH * 60 + (Math.max(0, e.clientY - r.top) / hourPx) * 60;
    const nextDay = tgCol.dataset.tgDay;
    const nextTime = snapMinutes(rawMins, snap15() ? 15 : 5);
    mutateState("Move " + task.title, (draft) => {
      const tx = draft.tasks.find((x) => x.id === tid);
      if (!tx) return false;
      tx.day = nextDay;
      tx.time = nextTime;
      tx.sample = false;
    });
    finish(
      `Scheduled · ${fmt(nextDay, { weekday: "short", day: "numeric" })} ${timeLabel(nextTime)}`,
      { undo: true },
    );
    return;
  }
  const nextDay = drop.dataset.drop;
  mutateState("Move " + task.title, (draft) => {
    const tx = draft.tasks.find((x) => x.id === tid);
    if (!tx) return false;
    tx.day = nextDay;
    if (!nextDay) tx.time = "";
    tx.sample = false;
  });
  finish(nextDay ? "Task moved" : "Moved to bucket", { undo: true });
};

function gardenView() {
  const activeHabits = state.habits.filter((h) => !h.hidden && !h.archived);
  const hiddenHabits = state.habits.filter((h) => h.hidden || h.archived);
  const curToday = today();
  return `<div class="row topbar gardenTopBar"><div class="inline">${btn("manageHabits", "Manage habits and trackers", icon("sliders-horizontal") + "Manage", "soft")}${btn("newHabit", "New habit", icon("plus") + "New habit", "primary")}</div></div><div class="grid">${activeHabits
    .map((h) => {
      const s = streak(h.days, day);
      const tended = h.days.includes(day);
      return `<section class="card centered garden ${tended ? "isTended" : ""}"><div class="row"><h2>${esc(h.title)}</h2><div class="inline">${ic("toggleHideTracker", "Hide from Today", "eye-off", "circle", `habit:${h.id}`)}${ic("habit", "Edit habit", "pencil", "circle", h.id)}</div></div>${habitEmblem(h.title, h.icon, tended, h.color || "")}<p>${s.count} in a row · ${s.bank} rest days · ${s.total} total</p><div class="minical">${Array.from(
        { length: 7 },
        (_, i) => {
          const d = add(day, i - 6);
          const isFuture = d > curToday;
          return btn(
            "past",
            isFuture ? `${fmt(d)} · Future day` : fmt(d),
            fmt(d, { weekday: "narrow" }) +
              "<span>" +
              (h.days.includes(d) ? icon("check") : date(d).getDate()) +
              "</span>",
            "mini " + (h.days.includes(d) ? "isdone" : "") + (isFuture ? " isFuture" : ""),
            h.id + "|" + d,
            isFuture ? 'aria-disabled="true"' : "",
          );
        },
      ).join(
        "",
      )}</div>${btn("log", "Toggle " + h.title, tended ? icon("check") + "Tended today" : "Tend this habit", tended ? "soft tendedBtn" : "soft", h.id)}</section>`;
    })
    .join("") || `<section class="card full emptyCard"><h2>No visible habits</h2>${btn("manageHabits", "Manage habits", "Manage", "soft")}</section>`}</div>${
      hiddenHabits.length
        ? `<section class="card full hiddenHabitsCard"><div class="row"><h2>Hidden habits</h2>${btn("manageHabits", "Manage habits", "Manage", "soft")}</div><div class="hiddenHabitList">${hiddenHabits
            .map(
              (h) =>
                `<div class="hiddenHabitRow"><span>${esc(h.title)} · ${streak(h.days, day).total} check-ins</span><div class="inline">${btn("toggleHideTracker", "Restore " + h.title, "Restore", "soft", `habit:${h.id}`)}${btn("habit", "Edit " + h.title, "Edit", "soft", h.id)}</div></div>`,
            )
            .join("")}</div></section>`
        : ""
    }`;
}

function journalView() {
  const d = getDay();
  const last14 = Array.from({ length: 14 }, (_, i) => {
    const dt = add(day, i - 13);
    const rec = state.days[dt] || {};
    return { dt, mood: rec.mood, tags: Array.isArray(rec.tags) ? rec.tags : [] };
  });
  const loggedMoods = last14.filter((x) => x.mood != null);
  const avgMood = loggedMoods.length
    ? moods[Math.round(loggedMoods.reduce((s, x) => s + x.mood, 0) / loggedMoods.length)]
    : "No check-ins yet";
  const tagCounts = new Map();
  for (const x of last14) {
    for (const t of x.tags) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
  }
  const topTags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  const entries = Object.keys(state.days)
    .sort()
    .reverse()
    .filter((dt) => state.days[dt].note || state.days[dt].mood != null)
    .filter(
      (dt) =>
        journalMoodFilter === "all" ||
        String(state.days[dt].mood) === journalMoodFilter,
    );

  return `<div class="grid">
    <section class="card half moods">${heading("heart", "How was your day?")}${faces(d.mood)}${moodTagsHtml(d.tags)}${btn("note", "Edit note", icon("pen-line") + esc(d.note || "Add a note…"), "noteline")}</section>
    <section class="card half">${heading("moon", "Sleep this week")}<div class="chart">${Array.from(
      { length: 7 },
      (_, i) => {
        const dt = add(monday(day), i),
          v = state.days[dt]?.sleep;
        return `<div><small>${v ?? "–"}</small><div style="height:${(v || 0) * 7 + 2}px"></div><small>${fmt(dt, { weekday: "short" })}</small></div>`;
      },
    ).join("")}</div></section>
    <section class="card full moodTrackerCard">
      <div class="row">
        <div><h2>${icon("heart")}14-day mood tracker</h2><p>Average: <b>${esc(avgMood)}</b>${topTags.length ? " · Most felt: " + topTags.map(([t]) => esc(t)).join(", ") : ""}</p></div>
        <span class="yearBadge">${loggedMoods.length} / 14 days</span>
      </div>
      <div class="moodTimeline">${last14
        .map((x) =>
          btn(
            "goto",
            `${fmt(x.dt)} · ${x.mood != null ? moods[x.mood] : "Unlogged"}`,
            `<i class="mtDot ${x.mood != null ? "filled" : ""}" style="${x.mood != null ? `--mhue:${moodHues[x.mood]}` : ""}"></i><span>${date(x.dt).getDate()}</span>`,
            "mtDay " + (x.dt === day ? "isCurrent" : ""),
            x.dt,
          ),
        )
        .join("")}</div>
    </section>
    <section class="card full">
      <div class="row">
        <h2>${icon("notebook")}Journal entries</h2>
        <div class="moodFilterRow" role="tablist" aria-label="Filter journal by mood">
          ${btn("journalFilter", "All moods", "All", "chipBtn " + (journalMoodFilter === "all" ? "active" : ""), "all")}
          ${moods
            .map((m, i) =>
              btn(
                "journalFilter",
                "Filter " + m,
                m,
                "chipBtn " + (journalMoodFilter === String(i) ? "active" : ""),
                String(i),
              ),
            )
            .join("")}
        </div>
      </div>
      ${
        entries
          .map((dt) => {
            const rec = state.days[dt];
            const tagList = Array.isArray(rec.tags) ? rec.tags : [];
            const tagPills = tagList
              .map((t) => `<em class="entryTag">${esc(t)}</em>`)
              .join("");
            return btn(
              "entry",
              fmt(dt),
              `<div class="entryMeta"><b>${fmt(dt, { day: "numeric", month: "short", year: "numeric" })} · ${moods[rec.mood] || "Note"}</b>${tagPills ? `<div class="entryTagWrap">${tagPills}</div>` : ""}</div><span>${esc(rec.note)}</span>`,
              "history",
              dt,
            );
          })
          .join("") || "<p>No matching entries yet.</p>"
      }
    </section>
  </div>`;
}

function bookStatus(b) {
  if (b.total && b.page >= b.total) return "finished";
  if (b.page > 0) return "reading";
  return "queued";
}

function bookRow(b, showActiveToggle = false) {
  const pct = b.total ? Math.round((b.page / b.total) * 100) : 0;
  const activeCur = getCurrentRead();
  const isCurrent = activeCur?.id === b.id;
  const stars = b.rating
    ? `<span class="bookStars" aria-label="${b.rating} out of 5 stars">${"★".repeat(b.rating)}</span>`
    : "";
  const rowBtn = btn(
    "book",
    "Update " + b.title,
    `<div class="bookCardRow"><span class="miniBook3d" style="${bookStyleVars(b)}" aria-hidden="true"><i></i></span><div class="bookCardMeta"><div class="bookCardHead"><b>${esc(b.title)}</b><span class="bookCardPct">${pct}%</span></div>${b.author || stars ? `<div class="bookSubLine">${b.author ? `<span class="bookAuthor">${esc(b.author)}</span>` : ""}${stars}</div>` : ""}<p>${b.page} of ${b.total} pages</p><progress max="${b.total}" value="${b.page}"></progress>${b.note ? `<small class="bookQuoteSnippet">“${esc(b.note)}”</small>` : ""}</div></div>`,
    "book",
    b.id,
  );
  if (!showActiveToggle || b.page >= b.total) return rowBtn;
  return `<div class="bookCardWrap">${rowBtn}${isCurrent ? `<span class="bookActiveBadge">Current read</span>` : btn("setActiveBook", "Set " + b.title + " as current read", "Set current", "textbutton bookPinBtn", b.id)}</div>`;
}

function shelfView() {
  const totalPages = state.books.reduce((s, b) => s + (b.page || 0), 0);
  const finished = state.books.filter((b) => bookStatus(b) === "finished").length;
  const reading = state.books.filter((b) => bookStatus(b) === "reading").length;
  const shown =
    shelfFilter === "all"
      ? state.books
      : state.books.filter((b) => bookStatus(b) === shelfFilter);

  return `<section class="card shelfCard">
  <div class="row shelfTopRow">
    <div><h2>${icon("library-big")}Bookshelf</h2><p>${finished} finished · ${reading} reading · ${totalPages.toLocaleString("en-IN")} pages read</p></div>
    <div class="inline">
      <div class="modeSwitch" role="tablist" aria-label="Filter bookshelf">
        ${[
          ["all", "All"],
          ["reading", "Reading"],
          ["finished", "Finished"],
          ["queued", "Queue"],
        ]
          .map(([k, lbl]) =>
            btn(
              "shelfFilter",
              lbl,
              lbl,
              "modeBtn " + (shelfFilter === k ? "active" : ""),
              k,
              `role="tab" aria-selected="${shelfFilter === k}"`,
            ),
          )
          .join("")}
      </div>
      ${btn("addBook", "Add a book", icon("plus") + "Add book", "primary")}
    </div>
  </div>
  <div class="shelfStage">
    <div class="shelf3d" role="list" aria-label="3D Bookshelf">${
      shown
        .map((b, i) => {
          const thick = Math.max(42, Math.min(56, Math.round(34 + (b.total || 200) / 18)));
          const tall = 174 + (strHash(b.id || b.title) % 22);
          const pct = b.total ? Math.round((b.page / b.total) * 100) : 0;
          return `<div class="bookSlot" role="listitem" style="--slotW:${thick}px">${btn(
            "book",
            "Open " + b.title,
            `<span class="book3d" style="${bookStyleVars(b)};--thick:${thick}px;--tall:${tall}px;--idx:${i}">
              <span class="bookPagesTop"></span>
              <span class="bookSpine">
                <span class="spineBand top"></span>
                <span class="spineText">${esc(b.title)}</span>
                <span class="spineBand bot"></span>
              </span>
              <span class="bookCover3d">
                <span class="coverFrame">
                  <span class="coverCrest">✦</span>
                  <span class="coverLabel">${esc(b.title)}</span>
                  <span class="coverFoot">${pct}% · ${b.page}/${b.total}p</span>
                </span>
              </span>
              <span class="bookPagesSide"></span>
            </span>`,
            "bookBtn3d",
            b.id,
          )}</div>`;
        })
        .join("") || `<p class="shelfEmpty">${shelfFilter === "all" ? "No books yet" : "No books here"}</p>`
    }</div>
    <div class="shelfPlank" aria-hidden="true"></div>
  </div>
  <div class="grid shelfGrid">${shown.map((b) => '<div class="item bookItem">' + bookRow(b, true) + "</div>").join("")}</div></section>`;
}

function monthly() {
  return state.expenses
    .filter((e) => e.day.slice(0, 7) === day.slice(0, 7))
    .sort((a, b) => b.day.localeCompare(a.day));
}

function balance() {
  const total = monthly()
    .filter((e) => e.currency === "INR")
    .reduce((a, e) => a + e.amount, 0);
  const usd = monthly()
    .filter((e) => e.currency === "USD")
    .reduce((a, e) => a + e.amount, 0);
  return btn(
    "budget",
    "Set monthly budget",
    `<strong>${money(state.budget ? state.budget - total : total)}</strong><p>${state.budget ? "left from " + money(state.budget) : "spent · Set a budget"} in ${fmt(day, { month: "long" })}</p>${usd ? "<small>" + money(usd, "USD") + " separate USD spending</small>" : ""}`,
    "book",
  );
}

function moneyView() {
  return `<section class="card">${heading("wallet", "Monthly budget", btn("expense", "Log expense", icon("plus") + "Log expense", "soft"))}${balance()}${
    monthly()
      .map((e) =>
        btn(
          "expense",
          "Edit expense",
          fmt(e.day) +
            " · " +
            esc(e.title) +
            "<b>" +
            money(e.amount, e.currency) +
            "</b>",
          "history",
          e.id,
        ),
      )
      .join("") || "<p>No expenses logged this month.</p>"
  }</section>`;
}

const GOAL_CATEGORIES = [
  ["Growth", "sprout", "#9edab8"],
  ["Health & Body", "dumbbell", "#ff9887"],
  ["Mind", "wind", "#83ceff"],
  ["Work & Study", "graduation-cap", "#bfacff"],
  ["Creative", "music-2", "#ff9ac8"],
  ["Finance", "hand-coins", "#fdca78"],
];
function goalCategoryMeta(name) {
  return GOAL_CATEGORIES.find(([n]) => n === name) || GOAL_CATEGORIES[0];
}
function goalMilestones(g) {
  if (Array.isArray(g.milestones) && g.milestones.length) return g.milestones;
  if (g.step?.trim()) return [{ text: g.step.trim(), done: Boolean(g.done) }];
  return [];
}
function goalProgress(g) {
  const ms = goalMilestones(g);
  if (!ms.length) return { done: 0, total: 0, pct: 0 };
  const done = ms.filter((m) => m.done).length;
  return { done, total: ms.length, pct: Math.round((done / ms.length) * 100) };
}
function visionMode() {
  return ["goals", "collage", "board"].includes(state.visionMode)
    ? state.visionMode
    : "collage";
}

function visionView() {
  const vMode = visionMode();
  const activeGoals = state.goals.length;
  const doneGoals = state.goals.filter((g) => {
    const p = goalProgress(g);
    return p.total > 0 && p.done === p.total;
  }).length;
  const yearLabel = date(day).getFullYear();

  const headerBar = `<div class="row topbar visionTop">
    <div>
      <h2>Where you’re headed</h2>
      <p>${activeGoals} ${activeGoals === 1 ? "vision" : "visions"} · ${doneGoals} complete</p>
    </div>
    <div class="inline">
      <div class="modeSwitch" role="tablist" aria-label="Vision layout">
        ${btn("visionMode", "Vision board collage", "Vision board", "modeBtn " + (vMode === "collage" ? "active" : ""), "collage", `role="tab" aria-selected="${vMode === "collage"}"`)}
        ${btn("visionMode", "Goals list", "Goals", "modeBtn " + (vMode === "goals" ? "active" : ""), "goals", `role="tab" aria-selected="${vMode === "goals"}"`)}
        ${btn("visionMode", "Year board", yearLabel + " board", "modeBtn " + (vMode === "board" ? "active" : ""), "board", `role="tab" aria-selected="${vMode === "board"}"`)}
      </div>
      ${btn("goal", "Pin a vision or goal", icon("plus") + "Pin vision", "primary")}
    </div>
  </div>`;

  if (vMode === "collage") {
    return `${headerBar}
    ${
      state.goals.length
        ? `<div class="visionMasonry">${state.goals
            .map((g) => {
              const [catName, catIc, catHue] = goalCategoryMeta(g.category);
              const pr = goalProgress(g);
              const gPhoto = store.getPhotoUrl(g);
              return `<article class="card visionTile ${gPhoto ? "hasPhoto" : ""}" style="--ghue:${catHue}">
                ${gPhoto ? `<div class="visionImgWrap"><img class="pin" alt="" src="${esc(gPhoto)}"><span class="visionImgBadge">${icon(catIc)}${esc(catName)}</span></div>` : `<div class="visionTileHead"><span class="goalCat">${icon(catIc)}${esc(catName)}</span>${g.year ? `<span class="visionYear">${esc(g.year)}</span>` : ""}</div>`}
                <div class="visionTileBody">
                  <div class="row"><h3>${esc(g.title)}</h3>${ic("goal", "Edit " + g.title, "pencil", "circle", g.id)}</div>
                  ${g.why ? `<blockquote class="visionQuote">“${esc(g.why)}”</blockquote>` : ""}
                  ${pr.total ? `<div class="visionProgRow"><div class="goalTrack"><i style="width:${pr.pct}%"></i></div><span>${pr.pct}%</span></div>` : ""}
                </div>
              </article>`;
            })
            .join("")}</div>`
        : `<section class="card full visionEmpty"><h2>Vision board</h2><p>Pin goals, photos, or milestones for ${yearLabel}.</p>${btn("goal", "Pin a vision", icon("image-plus") + "Pin vision", "primary")}</section>`
    }`;
  }

  if (vMode === "board") {
    const groups = GOAL_CATEGORIES.map(([cat, icName, hue]) => ({
      cat,
      icName,
      hue,
      items: state.goals.filter((g) => (g.category || "Growth") === cat),
    })).filter((grp) => grp.items.length);

    return `${headerBar}
    <section class="card yearBoardHero">
      <div class="ybHead">
        <strong class="ybYear">${yearLabel}</strong>
        <p>${activeGoals} ${activeGoals === 1 ? "goal" : "goals"} · ${doneGoals} done</p>
      </div>
      ${
        groups.length
          ? `<div class="ybGroups">${groups
              .map(
                (grp) => `<div class="ybGroup" style="--ghue:${grp.hue}">
                  <h3>${icon(grp.icName)}<span>${esc(grp.cat)}</span></h3>
                  <div class="ybCards">${grp.items
                    .map((g) => {
                      const pr = goalProgress(g);
                      return `<button type="button" class="ybGoalCard" data-do="goal" data-id="${esc(g.id)}">
                        <div class="ybCardTop"><strong>${esc(g.title)}</strong><span>${pr.pct}%</span></div>
                        ${g.why ? `<small>“${esc(g.why)}”</small>` : ""}
                        <div class="goalTrack"><i style="width:${pr.pct}%"></i></div>
                      </button>`;
                    })
                    .join("")}</div>
                </div>`,
              )
              .join("")}</div>`
          : `<div class="agendaEmpty"><p>Add your first goal to populate your ${yearLabel} board.</p></div>`
      }
    </section>`;
  }

  return `${headerBar}<div class="grid goalGrid">${
    state.goals
      .map((g) => {
        const [catName, catIc, catHue] = goalCategoryMeta(g.category);
        const ms = goalMilestones(g);
        const pr = goalProgress(g);
        return `<section class="card goalCard" style="--ghue:${catHue}">
          ${store.getPhotoUrl(g) ? `<img class="pin" alt="" src="${esc(store.getPhotoUrl(g))}">` : ""}
          <div class="row goalMetaRow">
            <span class="goalCat">${icon(catIc)}${esc(catName)}${g.year ? " · " + esc(g.year) : ""}</span>
            <div class="inline">
              ${pr.total ? `<span class="goalPct">${pr.pct}%</span>` : ""}
              ${ic("goal", "Edit goal", "pencil", "circle", g.id)}
            </div>
          </div>
          <h2>${esc(g.title)}</h2>
          ${g.why ? `<p class="goalWhy">“${esc(g.why)}”</p>` : ""}
          ${pr.total ? `<div class="goalTrack"><i style="width:${pr.pct}%"></i></div>` : ""}
          ${
            ms.length
              ? `<div class="milestoneList">${ms
                  .map(
                    (m, idx) =>
                      `<button type="button" class="milestoneRow ${m.done ? "done" : ""}" data-do="toggleMilestone" data-id="${esc(g.id)}|${idx}" aria-pressed="${Boolean(m.done)}"><span class="mBox">${m.done ? icon("check") : ""}</span><span>${esc(m.text)}</span></button>`,
                  )
                  .join("")}</div>`
              : ""
          }
        </section>`;
      })
      .join("") ||
    '<section class="card full"><h2>Goals</h2><p>Add a goal and break it into checkable steps.</p></section>'
  }</div>`;
}

function resetDraftKey(wk) {
  return `daybloom-reset-draft-${wk}`;
}
function readResetDraft(wk) {
  try {
    const raw = sessionStorage.getItem(resetDraftKey(wk));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function writeResetDraft(wk, data) {
  try {
    sessionStorage.setItem(resetDraftKey(wk), JSON.stringify(data));
  } catch {}
}
function clearResetDraft(wk) {
  try {
    sessionStorage.removeItem(resetDraftKey(wk));
  } catch {}
}

function resetView() {
  const id = monday(day),
    saved = state.reset[id] || {},
    draft = readResetDraft(id),
    hasDraft =
      draft &&
      ["q0", "q1", "q2"].some(
        (k) => String(draft[k] || "") !== String(saved[k] || ""),
      ),
    r = hasDraft ? draft : saved;
  return `<section class="card">${heading("rotate-ccw", "Week of " + fmt(id))}${hasDraft ? `<div class="resetDraftBar"><span>Unsaved draft restored</span>${btn("discardResetDraft", "Discard unsaved draft", "Discard draft", "textbutton", id)}</div>` : ""}<form id="resetForm" data-week="${id}">${["What went well?", "What can wait?", "What’s next?"].map((q, i) => `<label>${q}<textarea name="q${i}" maxlength="1400">${esc(r["q" + i])}</textarea></label>`).join("")}${submit("Save reflection")}</form></section>`;
}

function manualView() {
  const openId = manualOpenTopic || MANUAL_TOPICS[0].id;
  return `<section class="card manualCard" aria-label="Daybloom Manual">
    <div class="manualList">
      ${MANUAL_TOPICS.map(
        (t) => `<details class="manualTopic" data-topic="${esc(t.id)}" ${t.id === openId ? "open" : ""}>
          <summary class="manualSummary">
            <span class="manualIcon">${icon(t.icon)}</span>
            <span class="manualTitleWrap">
              <span class="manualTitle">${esc(t.title)}</span>
              <small class="manualSub">${esc(t.summary)}</small>
            </span>
            <span class="manualChev" aria-hidden="true">${icon("chevron-down")}</span>
          </summary>
          <div class="manualBody">${t.body}</div>
        </details>`,
      ).join("")}
    </div>
  </section>`;
}

function forecastMetrics(mins, pgs) {
  const hours = (mins * 365) / 60;
  const totalPages = pgs * 365;
  const books = totalPages / 250;
  const fullDays = hours / 24;
  const craftNote =
    mins === 0
      ? "Slide to imagine a daily rhythm"
      : hours >= 500
        ? `≈ ${fullDays.toFixed(1)} full days · Mastery pace`
        : hours >= 180
          ? `≈ ${fullDays.toFixed(1)} full days · Deep fluency`
          : `≈ ${fullDays.toFixed(1)} full days of steady craft`;
  const readNote =
    pgs === 0
      ? "Even 5 pages a day builds a library"
      : `≈ ${books >= 10 ? Math.round(books) : books.toFixed(1)} books a year (at 250 pages each)`;
  return { hours, totalPages, books, craftNote, readNote };
}

function miniStackHtml(books) {
  const rounded = Math.round(books);
  const shown = Math.max(0, Math.min(12, rounded));
  if (!shown) return `<span class="stackEmpty">Slide to fill your yearly shelf</span>`;
  const extra = rounded > 12 ? `<span class="miniShelfMore">+${rounded - 12} more</span>` : "";
  const items = Array.from({ length: shown }, (_, i) => {
    const p = BOOK_PALETTES[(i * 3 + 1) % BOOK_PALETTES.length];
    const h = 44 + ((i * 11) % 20);
    const w = 13 + (i % 3) * 2;
    return `<span class="miniStandBook" style="--sb1:${p.bg1};--sb2:${p.bg2};--sfoil:${p.foil};--sh:${h}px;--sw:${w}px;--si:${i}"><i></i></span>`;
  }).join("");
  return `<div class="miniShelfRow">${items}</div><div class="miniShelfLedge"></div>${extra}`;
}

function horizonBarsHtml(mins, pgs) {
  const maxH = Math.max(60, (180 * 365) / 60);
  const maxP = Math.max(5000, 100 * 365);
  return Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    const hVal = ((mins * 365) / 60) * (m / 12);
    const pVal = pgs * 365 * (m / 12);
    const hPct = Math.min(100, Math.max(mins ? 6 : 0, (hVal / maxH) * 100));
    const pPct = Math.min(100, Math.max(pgs ? 6 : 0, (pVal / maxP) * 100));
    return `<div class="hMonth" title="Month ${m}: ${hVal.toFixed(0)} hrs · ${Math.round(pVal).toLocaleString("en-IN")} pages">
      <div class="hPair"><i class="hBar craft" style="height:${hPct.toFixed(1)}%"></i><i class="hBar read" style="height:${pPct.toFixed(1)}%"></i></div>
      <span>M${m}</span>
    </div>`;
  }).join("");
}

function craftArchDot(minPct) {
  // Wide 180-degree sunrise arch: center (120, 114), radius 92, from 180deg (left) to 0deg (right)
  const angle = Math.PI * (1 - minPct / 100);
  return {
    cx: (120 + 92 * Math.cos(angle)).toFixed(2),
    cy: (114 - 92 * Math.sin(angle)).toFixed(2),
  };
}

function updateForecastUI(mins, pgs) {
  const f = forecastMetrics(mins, pgs);
  const minPct = (mins / 180) * 100;
  const pgPct = (pgs / 100) * 100;
  const minEl = $("#minutes");
  const pgEl = $("#pages");
  if (minEl) minEl.style.setProperty("--pct", minPct.toFixed(1) + "%");
  if (pgEl) pgEl.style.setProperty("--pct", pgPct.toFixed(1) + "%");
  const minOut = $("#minutesOut");
  if (minOut) minOut.textContent = mins + " min / day";
  const pgOut = $("#pagesOut");
  if (pgOut) pgOut.textContent = pgs + " pages / day";
  const mTot = $("#musicTotal");
  if (mTot)
    mTot.textContent = f.hours.toLocaleString("en-IN", {
      maximumFractionDigits: 1,
    });
  const mSub = $("#musicMilestone");
  if (mSub) mSub.textContent = f.craftNote;
  const pTot = $("#pageTotal");
  if (pTot) pTot.textContent = f.totalPages.toLocaleString("en-IN") + " pages";
  const pSub = $("#pageMilestone");
  if (pSub) pSub.textContent = f.readNote;

  // Wide 180-degree sunrise arch gauge update
  const gaugeArc = $("#craftArc");
  if (gaugeArc)
    gaugeArc.setAttribute("stroke-dashoffset", String((100 - minPct).toFixed(2)));
  const gaugeDot = $("#craftDot");
  if (gaugeDot) {
    const { cx, cy } = craftArchDot(minPct);
    gaugeDot.setAttribute("cx", cx);
    gaugeDot.setAttribute("cy", cy);
  }

  // Animated mini standing bookshelf
  const stack = $("#yearBookStack");
  if (stack) stack.innerHTML = miniStackHtml(f.books);

  // 12-month compounding chart
  const chart = $("#horizonBars");
  if (chart) chart.innerHTML = horizonBarsHtml(mins, pgs);

  // Combined headline summary
  const combo = $("#horizonSummary");
  if (combo) {
    const bLabel =
      f.books >= 10 ? Math.round(f.books) : Number(f.books.toFixed(1));
    combo.textContent = `${f.hours.toLocaleString("en-IN", { maximumFractionDigits: 1 })} hours of craft & ≈ ${bLabel} books in 365 days`;
  }

  document.querySelectorAll('[data-do="presetMin"]').forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.id) === mins);
  });
  document.querySelectorAll('[data-do="presetPage"]').forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.id) === pgs);
  });
}

function projectView() {
  const mins = state.forecast?.minutes ?? 30;
  const pgs = state.forecast?.pages ?? 15;
  const f = forecastMetrics(mins, pgs);
  const minPct = (mins / 180) * 100;
  const pgPct = (pgs / 100) * 100;
  const { cx: dotX, cy: dotY } = craftArchDot(minPct);
  const bLabel =
    f.books >= 10 ? Math.round(f.books) : Number(f.books.toFixed(1));

  return `<div class="yearStudio">
    <section class="card yearCard craftCard">
      <div class="row">
        <h2>Daily craft</h2>
        <span class="yearBadge" id="minutesOut">${mins} min / day</span>
      </div>
      <div class="orbitWrap">
        <svg class="orbitGauge" viewBox="0 0 240 132" aria-hidden="true">
          <defs>
            <linearGradient id="craftGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" style="stop-color:var(--yg-1)"/>
              <stop offset="52%" style="stop-color:var(--yg-2)"/>
              <stop offset="100%" style="stop-color:var(--yg-3)"/>
            </linearGradient>
          </defs>
          <path d="M28 114 A92 92 0 0 1 212 114" fill="none" stroke="currentColor" stroke-opacity="0.16" stroke-width="10" stroke-linecap="round"/>
          <path id="craftArc" d="M28 114 A92 92 0 0 1 212 114" fill="none" stroke="url(#craftGrad)" stroke-width="10" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="${(100 - minPct).toFixed(2)}"/>
          <circle id="craftDot" cx="${dotX}" cy="${dotY}" r="6.5" fill="#fffdf5" stroke="var(--yg-2)" stroke-width="2.5"/>
        </svg>
        <div class="orbitReadout">
          <strong id="musicTotal">${f.hours.toLocaleString("en-IN", { maximumFractionDigits: 1 })}</strong>
          <small>hours in one year</small>
        </div>
      </div>
      <p class="yearMilestone" id="musicMilestone">${esc(f.craftNote)}</p>
      <label class="sliderLabel">
        <span class="visually-hidden">Minutes of practice a day</span>
        <input id="minutes" class="glassRange craftRange" type="range" value="${mins}" min="0" max="180" step="5" style="--pct:${minPct.toFixed(1)}%">
      </label>
      <div class="presetRow" role="group" aria-label="Quick daily practice presets">
        ${[15, 30, 45, 60, 90]
          .map((n) =>
            btn(
              "presetMin",
              n + " minutes a day",
              n + "m",
              "chipBtn " + (mins === n ? "active" : ""),
              n,
            ),
          )
          .join("")}
      </div>
    </section>

    <section class="card yearCard readCard">
      <div class="row">
        <h2>Daily reading</h2>
        <span class="yearBadge" id="pagesOut">${pgs} pages / day</span>
      </div>
      <div class="stackShowcase">
        <div class="yearBookShelf" id="yearBookStack" aria-hidden="true">${miniStackHtml(f.books)}</div>
        <div class="stackReadout">
          <strong id="pageTotal">${f.totalPages.toLocaleString("en-IN")} pages</strong>
          <p class="yearMilestone" id="pageMilestone">${esc(f.readNote)}</p>
        </div>
      </div>
      <label class="sliderLabel">
        <span class="visually-hidden">Pages read a day</span>
        <input id="pages" class="glassRange readRange" type="range" value="${pgs}" min="0" max="100" step="1" style="--pct:${pgPct.toFixed(1)}%">
      </label>
      <div class="presetRow" role="group" aria-label="Quick daily reading presets">
        ${[10, 15, 25, 40, 60]
          .map((n) =>
            btn(
              "presetPage",
              n + " pages a day",
              n + "p",
              "chipBtn " + (pgs === n ? "active" : ""),
              n,
            ),
          )
          .join("")}
      </div>
    </section>

    <section class="card yearHorizon">
      <div class="row">
        <div>
          <h2>12-month compounding horizon</h2>
          <p id="horizonSummary">${f.hours.toLocaleString("en-IN", { maximumFractionDigits: 1 })} hours of craft & ≈ ${bLabel} books in 365 days</p>
        </div>
        <div class="horizonLegend" aria-hidden="true">
          <span><i class="lgDot craft"></i>Craft hours</span>
          <span><i class="lgDot read"></i>Reading pages</span>
        </div>
      </div>
      <div class="horizonBars" id="horizonBars">${horizonBarsHtml(mins, pgs)}</div>
    </section>
  </div>`;
}

main.addEventListener("change", (e) => {
  if (e.target.matches("[data-pomo-task]")) {
    const val = e.target.value;
    pomoIdleTaskId = val;
    if (state.pomoSession) {
      mutateState("Link focus task", (draft) => {
        if (draft.pomoSession) draft.pomoSession.taskId = val;
      });
    }
  }
});

let forecastTimer = 0;
let pendingForecast = null;
function flushForecastSave() {
  clearTimeout(forecastTimer);
  forecastTimer = 0;
  if (!pendingForecast) return;
  const { minutes, pages } = pendingForecast;
  pendingForecast = null;
  mutateState("Update forecast", (draft) => {
    draft.forecast = { minutes, pages };
  });
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushForecastSave);
}

main.addEventListener("input", (e) => {
  if (e.target.id === "minutes" || e.target.id === "pages") {
    const mins = +$("#minutes").value;
    const pgs = +$("#pages").value;
    updateForecastUI(mins, pgs);
    pendingForecast = { minutes: mins, pages: pgs };
    clearTimeout(forecastTimer);
    forecastTimer = setTimeout(flushForecastSave, 280);
    return;
  }
  const resetForm = e.target.closest("#resetForm");
  if (resetForm) {
    const wk = resetForm.dataset.week || monday(day);
    writeResetDraft(wk, Object.fromEntries(new FormData(resetForm)));
  }
});

main.addEventListener("change", (e) => {
  if (e.target.id === "minutes" || e.target.id === "pages") {
    flushForecastSave();
  }
});

main.addEventListener("submit", (e) => {
  if (e.target.id === "resetForm") {
    e.preventDefault();
    const wk = e.target.dataset.week || monday(day);
    const nextReset = Object.fromEntries(new FormData(e.target));
    const prevReset = state.reset[wk] ? structuredClone(state.reset[wk]) : null;
    clearResetDraft(wk);
    pushScopedUndo("Weekly reflection", (draft) => {
      if (prevReset) draft.reset[wk] = prevReset;
      else delete draft.reset[wk];
    });
    mutateState("Weekly reflection", (draft) => {
      draft.reset[wk] = nextReset;
    });
    finish("Reflection saved", { undo: true });
  }
});

function capture(e) {
  e.preventDefault();
  const raw = draft.trim();
  if (!raw) return editTask();
  const analysis = analyzeCapture(raw, day);
  const chosen =
    analysis.candidates[captureChoice]?.item || interpret(raw, day);
  draft = "";
  captureChoice = 0;
  const input = $("#capture input");
  if (input) input.value = "";
  if (chosen.kind === "expense") return editExpense({ ...chosen });
  if (chosen.kind === "water") {
    const targetDay = day;
    const before = getDay().water || 0;
    const delta = chosen.n;
    const after = Math.min(99, before + delta);
    pushScopedUndo("Water capture", (draft) => {
      const dd = (draft.days[targetDay] ??= {});
      dd.water = Math.max(0, Math.min(99, (dd.water || 0) - delta));
    });
    mutateState("Water capture", (draft) => {
      const dd = (draft.days[targetDay] ??= {});
      dd.water = Math.min(99, (dd.water || 0) + delta);
      if (dd.waterGoal == null) dd.waterGoal = waterGoalForDay(targetDay, dd, draft);
    });
    modal.close();
    if (!patchWaterInPlace(before, after)) {
      render();
    }
    notify(`Water logged · +${delta}`, { undo: true });
    return;
  }
  if (chosen.kind === "read") {
    const books = state.books.filter((b) => b.page < b.total);
    if (books.length === 1) {
      const b = books[0];
      const bid = b.id;
      const prevPage = b.page;
      const delta = chosen.n;
      pushScopedUndo("Reading log", (draft) => {
        const bx = draft.books.find((x) => x.id === bid);
        if (bx) bx.page = prevPage;
      });
      mutateState("Reading log", (draft) => {
        const bx = draft.books.find((x) => x.id === bid);
        if (bx) bx.page = Math.min(bx.total, bx.page + delta);
      });
      const updated = state.books.find((x) => x.id === bid);
      return finish((updated?.title || b.title) + " · page " + (updated?.page ?? prevPage), {
        undo: true,
      });
    }
    if (books.length === 0) return addBook({ page: chosen.n });
    bookIncrement = chosen.n;
    return open("Which book?", books.map(bookRow).join(""));
  }
  const newTask = { ...chosen, id: uid(), minutes: 30, done: false };
  pushScopedUndo("Add task", (draft) => {
    draft.tasks = draft.tasks.filter((x) => x.id !== newTask.id);
  });
  mutateState("Add task", (draft) => {
    draft.tasks.push(structuredClone(newTask));
  });
  finish(
    "Task added · " +
      fmt(chosen.day) +
      (chosen.time ? " " + timeLabel(chosen.time) : ""),
    { undo: true },
  );
}

function put(col, item, data) {
  if (item.id) {
    const itemId = item.id;
    const prevItem = structuredClone(item);
    pushScopedUndo("Update entry", (draft) => {
      const idx = draft[col].findIndex((x) => x.id === itemId);
      if (idx >= 0) draft[col][idx] = structuredClone(prevItem);
    });
    mutateState("Update entry", (draft) => {
      const idx = draft[col].findIndex((x) => x.id === itemId);
      if (idx >= 0) draft[col][idx] = { ...draft[col][idx], ...data, sample: false };
    });
  } else {
    const created = { id: uid(), ...data };
    pushScopedUndo("Add entry", (draft) => {
      draft[col] = draft[col].filter((x) => x.id !== created.id);
    });
    mutateState("Add entry", (draft) => {
      if (col === "habits") draft.habits.unshift(structuredClone(created));
      else draft[col].push(structuredClone(created));
    });
  }
  finish("Saved", { undo: true });
}

function editTask(t = { day }) {
  const curPrio = t.priority || "";
  open(
    t.id ? "Edit task" : "New task",
    field("Task", "title", t.title) +
      `<div class="prioField"><span class="fileFieldLabel">Priority</span><div class="prioPicker" role="radiogroup" aria-label="Task priority">${[
        ["", "Normal"],
        ["low", "Low"],
        ["medium", "Medium"],
        ["high", "High"],
      ]
        .map(
          ([val, lbl]) =>
            `<label class="prioOpt ${val ? "is-" + val : ""}"><input type="radio" name="priority" value="${val}" ${curPrio === val ? "checked" : ""}><span>${lbl}</span></label>`,
        )
        .join("")}</div></div>` +
      field("Date · clear to leave unscheduled", "day", t.day, "date", "") +
      '<div class="pair">' +
      field("Start time", "time", t.time, "time", "") +
      field(
        "Minutes",
        "minutes",
        t.minutes ?? 30,
        "number",
        'min="1" max="1440" required',
      ) +
      "</div>" +
      submit("Save task", t.id ? "deleteTasks" : "", t.id),
    (v) =>
      put("tasks", t, {
        ...v,
        priority: v.priority || "",
        minutes: +v.minutes,
        done: t.done || false,
      }),
  );
}

function quickScheduleModal(task) {
  if (!task) return;
  const startMon = monday(day);
  const weekDays = Array.from({ length: 7 }, (_, i) => add(startMon, i));
  open(
    "Schedule task",
    `<p class="schedTitle">${esc(task.title)}</p>
    <div class="schedDays">${weekDays
      .map((d) =>
        btn(
          "applyQuickDay",
          fmt(d, { weekday: "long", day: "numeric" }),
          `<b>${fmt(d, { weekday: "short" })}</b><small>${date(d).getDate()}</small>`,
          "schedDay " + (task.day === d ? "selected" : ""),
          `${task.id}|${d}`,
        ),
      )
      .join("")}</div>
    <div class="schedTimes">${[
      ["08:00", "8:00 AM"],
      ["10:00", "10:00 AM"],
      ["13:00", "1:00 PM"],
      ["15:00", "3:00 PM"],
      ["18:00", "6:00 PM"],
      ["20:00", "8:00 PM"],
      ["", "Anytime"],
    ]
      .map(([tm, lb]) =>
        btn(
          "applyQuickTime",
          "Set time " + lb,
          lb,
          "soft " + (task.time === tm ? "pressed" : ""),
          `${task.id}|${tm}`,
        ),
      )
      .join("")}</div>
    <div class="actions">${btn("unscheduleTask", "Move to unscheduled bucket", "Unschedule", "soft", task.id)}${btn("editTask", "Edit full details", "Custom time…", "primary", task.id)}</div>`,
  );
}

function editHabit(h = {}) {
  const curIcon = h.icon || "auto";
  const curColor = h.color || "";
  const isShown = !h.hidden && !h.archived;
  const colorChoices = [
    ["", "Auto"],
    ...colors.map((hex, i) => [hex, "Color " + (i + 1)]),
  ];
  open(
    h.id ? "Edit habit" : "New habit",
    `<div class="emblemPreviewWrap" id="habitEmblemPreview">${habitEmblem(h.title || "New habit", curIcon, true, curColor)}<span class="emblemTag" id="habitEmblemTag">${esc(habitMeta(h.title || "New habit", curIcon, curColor).tag)} emblem</span></div>` +
      field("Habit name", "title", h.title, "text", 'required maxlength="36" id="habitTitleInput"') +
      `<div class="iconPickerLabel">Emblem style</div><div class="iconPicker" role="radiogroup" aria-label="Habit emblem">` +
      PICKABLE_ICONS.map(
        ([val, lbl, icName]) =>
          `<label class="iconOpt"><input type="radio" name="icon" value="${val}" ${curIcon === val ? "checked" : ""}><span>${icon(icName)}<small>${lbl}</small></span></label>`,
      ).join("") +
      `</div>` +
      `<div class="iconPickerLabel">Glow color</div><div class="colorPicker" role="radiogroup" aria-label="Habit glow color">` +
      colorChoices
        .map(
          ([val, lbl]) =>
            `<label class="colorOpt"><input type="radio" name="color" value="${esc(val)}" ${curColor === val ? "checked" : ""}><span class="colorSwatch ${val ? "" : "isAuto"}" style="${val ? `--sw:${val}` : ""}" title="${lbl}">${val ? "" : "Auto"}</span></label>`,
        )
        .join("") +
      `</div>` +
      `<label class="toggleCard"><input type="checkbox" name="showToday" value="1" ${isShown ? "checked" : ""}><span class="toggleCopy"><strong>Show on Today</strong><small>History and streaks stay saved if hidden</small></span><span class="switchPill" aria-hidden="true"><i></i></span></label>`,
    (v) => {
      const payload = {
        title: String(v.title || "").trim() || "Habit",
        icon: v.icon === "auto" ? "" : v.icon,
        color: String(v.color || "").trim(),
        hidden: v.showToday !== "1",
        archived: false,
        days: Array.isArray(h.days) ? [...h.days] : [],
      };
      if ([0, 1, 2].includes(h.flower)) payload.flower = h.flower;
      put("habits", h, payload);
    },
    {
      className: "habitDialog",
      footer: `<div class="actions">${h.id ? ic("deleteHabits", "Delete", "trash-2", "circle danger", h.id) : ""}${btn("close", "Cancel", "Cancel", "soft")}<button type="submit" class="primary">Save habit</button></div>`,
    },
  );
  const updatePreview = () => {
    const titleVal = $("#habitTitleInput")?.value || "New habit";
    const chosen = $('dialog input[name="icon"]:checked')?.value || "auto";
    const chosenCol = $('dialog input[name="color"]:checked')?.value || "";
    const wrap = $("#habitEmblemPreview");
    if (wrap) {
      wrap.innerHTML =
        habitEmblem(titleVal, chosen, true, chosenCol) +
        `<span class="emblemTag" id="habitEmblemTag">${esc(habitMeta(titleVal, chosen, chosenCol).tag)} emblem</span>`;
      draw();
    }
  };
  $("#habitTitleInput")?.addEventListener("input", updatePreview);
  modal.querySelectorAll('input[name="icon"], input[name="color"]').forEach((r) =>
    r.addEventListener("change", updatePreview),
  );
}

function trackerItemLabel(itemKey) {
  if (itemKey.startsWith("builtin:")) {
    const t = itemKey.slice(8);
    return {
      title: builtins[t]?.[0] || t,
      iconName: builtins[t]?.[1] || "sparkles",
      kind: "Built-in",
      habit: null,
      builtin: t,
    };
  }
  const hid = itemKey.slice(6);
  const h = state.habits.find((x) => x.id === hid);
  if (!h) return null;
  return {
    title: h.title,
    iconName: habitMeta(h.title, h.icon, h.color).icon,
    color: h.color || "",
    kind: "Custom",
    habit: h,
    builtin: "",
  };
}

function manageHabits(focusTarget = "") {
  const { ordered, hiddenKeys, waterGoal } = resolveTrackerLayout(state);
  const activeRows = ordered
    .map((k, idx) => {
      const meta = trackerItemLabel(k);
      if (!meta) return "";
      const isSceneLight = idx < 8;
      return `<div class="manageRow" data-mkey="${esc(k)}">
        <div class="manageMeta">
          <span class="managePos ${isSceneLight ? "isScene" : ""}" title="${isSceneLight ? "Shown in scene lights" : "Today only"}">${idx + 1}</span>
          <span class="manageIcon" style="${meta.color ? `--ehue:${meta.color}` : ""}">${icon(meta.iconName)}</span>
          <div class="manageLabelCol"><strong>${esc(meta.title)}</strong>${isSceneLight ? `<small>Scene</small>` : ""}</div>
        </div>
        <div class="manageBtns">
          ${ic("moveTrackerItem", "Move " + meta.title + " up", "arrow-up", "circle tinted", `${k}|-1`, idx === 0 ? "disabled" : "")}
          ${ic("moveTrackerItem", "Move " + meta.title + " down", "arrow-down", "circle tinted", `${k}|1`, idx === ordered.length - 1 ? "disabled" : "")}
          ${meta.habit ? ic("habit", "Edit " + meta.title, "pencil", "circle tinted", meta.habit.id) : ""}
          ${ic("toggleHideTracker", "Hide " + meta.title + " from Today", "eye-off", "circle tinted", k)}
        </div>
      </div>`;
    })
    .join("");

  const hiddenRows = hiddenKeys
    .map((k) => {
      const meta = trackerItemLabel(k);
      if (!meta) return "";
      return `<div class="manageRow isHidden">
        <div class="manageMeta">
          <span class="manageIcon">${icon(meta.iconName)}</span>
          <div class="manageLabelCol"><strong>${esc(meta.title)}</strong></div>
        </div>
        <div class="manageBtns">
          ${btn("toggleHideTracker", "Show " + meta.title + " on Today", "Show", "soft", k)}
          ${meta.habit ? ic("deleteHabits", "Delete " + meta.title, "trash-2", "circle danger", meta.habit.id) : ""}
        </div>
      </div>`;
    })
    .join("");

  open(
    "Manage habits",
    `<div class="waterGoalBox ${focusTarget === "water" ? "isHighlighted" : ""}">
       <label>Daily water goal (glasses)
         <div class="inline">
           <input id="waterGoalInput" type="number" min="1" max="24" value="${waterGoal}" required>
           ${btn("saveWaterGoal", "Save daily water goal", "Update", "soft")}
         </div>
       </label>
     </div>
     <div class="manageSectionHead"><h3>Visible on Today</h3>${btn("newHabit", "Add new habit", icon("plus") + "New habit", "soft")}</div>
     <div class="manageList">${activeRows || '<p class="emptyNote">No visible habits.</p>'}</div>
     ${hiddenRows ? `<div class="manageSectionHead"><h3>Hidden from Today</h3></div><div class="manageList">${hiddenRows}</div>` : ""}`,
    () => modal.close(),
    {
      className: "manageHabitsDialog",
      footer: `<div class="actions">${btn("manual", "Open habits guide", icon("book-open-text") + "Guide", "textbutton", "habits-streaks")}${btn("close", "Done", "Done", "primary")}</div>`,
    },
  );
}

function pomoSettings() {
  const prefs = getTimerPrefs();
  const snap = activePomoSnapshot();
  open(
    "Focus timer settings",
    `${snap.active ? '<p class="manageNote">Active timer continues; new durations apply next.</p>' : ""}
    <div class="presetRow" role="group" aria-label="Timer presets">
      ${btn("applyTimerPreset", "Classic 25m focus, 5m short, 15m long", "25 / 5 / 15", "soft", "25|5|15")}
      ${btn("applyTimerPreset", "Deep work 50m focus, 10m short, 20m long", "50 / 10 / 20", "soft", "50|10|20")}
      ${btn("applyTimerPreset", "Reset to defaults", "Reset", "textbutton", "25|5|15")}
    </div>
    <div class="pair">
      ${field("Focus (min)", "focus", prefs.focus, "number", 'id="pomoFocusInput" required min="1" max="180"')}
      ${field("Short break (min)", "short", prefs.short, "number", 'id="pomoShortInput" required min="1" max="60"')}
    </div>
    ${field("Long break (min)", "long", prefs.long, "number", 'id="pomoLongInput" required min="1" max="90"')}`,
    async (v) => {
      const nextPrefs = {
        ...getTimerPrefs(),
        focus: Math.max(1, Math.min(180, Math.round(Number(v.focus) || 25))),
        short: Math.max(1, Math.min(60, Math.round(Number(v.short) || 5))),
        long: Math.max(1, Math.min(90, Math.round(Number(v.long) || 15))),
      };
      const prevPrefs = { ...getTimerPrefs() };
      pushScopedUndo("Focus timer settings", (draft) => {
        draft.timerPrefs = prevPrefs;
      });
      await mutateState("Focus timer settings", (draft) => {
        draft.timerPrefs = nextPrefs;
      });
      modal.close();
      if (view === "today") render();
      else syncPomoUI();
      notify(
        snap.active
          ? "Saved · Applies next session"
          : `Saved (${nextPrefs.focus}/${nextPrefs.short}/${nextPrefs.long}m)`,
        { undo: true },
      );
    },
    {
      className: "pomoSettingsDialog",
      footer: `<div class="actions">${btn("close", "Cancel", "Cancel", "soft")}<button type="submit" class="primary">Save durations</button></div>`,
    },
  );
}

let savingBook = false;
let pageTurnAnim = null;

function playPageTurnAnimation() {
  const leaf = $("#bookLeaf");
  if (!leaf || reduceMotion.matches) return;
  if (pageTurnAnim) {
    try {
      pageTurnAnim.cancel();
    } catch {}
    pageTurnAnim = null;
  }
  pageTurnAnim = leaf.animate(
    [
      { opacity: 0.94, transform: "rotateY(0deg)" },
      { opacity: 0.88, transform: "rotateY(-64deg)", offset: 0.55 },
      { opacity: 0, transform: "rotateY(-128deg)" },
    ],
    { duration: 380, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
  );
  pageTurnAnim.onfinish = () => {
    pageTurnAnim = null;
  };
}

function showBookFormError(msg, focusSel = "") {
  const el = $("#bookFormError");
  if (el) {
    el.textContent = msg;
    el.hidden = false;
  } else {
    notify(msg);
  }
  if (focusSel) $(focusSel)?.focus();
}

function pickUnusedBookColor(existingBooks) {
  const usedColors = new Set(
    existingBooks.map((x) => (Number.isInteger(x.color) ? x.color : -1)),
  );
  const availColors = BOOK_PALETTES.map((_, i) => i).filter(
    (i) => !usedColors.has(i),
  );
  const pool = availColors.length
    ? availColors
    : BOOK_PALETTES.map((_, i) => i);
  return pool[Math.floor(Math.random() * pool.length)];
}

async function saveBookRecord(existingBook, v) {
  if (savingBook) return;
  const errEl = $("#bookFormError");
  if (errEl) errEl.hidden = true;

  const title = String(v.title || "").trim();
  if (!title) {
    return showBookFormError("Enter a book title.", "#bookTitleInput");
  }
  const total = Number(v.total);
  const rawPage = String(v.page ?? "0").trim();
  const page = rawPage === "" ? 0 : Number(rawPage);

  if (!Number.isFinite(total) || total < 1 || Math.floor(total) !== total) {
    return showBookFormError("Enter a valid total number of pages (at least 1).", "#bookTotalInput");
  }
  if (!Number.isFinite(page) || page < 0 || Math.floor(page) !== page) {
    return showBookFormError("Current page must be 0 or higher.", "#bookPageInput");
  }
  if (page > total) {
    return showBookFormError(
      `Current page (${page}) cannot exceed total pages (${total}).`,
      "#bookPageInput",
    );
  }

  savingBook = true;
  const saveBtn = $("dialog button.primary[type='submit']");
  if (saveBtn) saveBtn.disabled = true;

  try {
    const isEdit = Boolean(existingBook?.id);
    const stableId = isEdit ? existingBook.id : uid();
    const record = {
      id: stableId,
      title: title.slice(0, 140),
      author: String(v.author || "").trim().slice(0, 100),
      page,
      total,
      rating: Math.max(0, Math.min(5, Math.round(Number(v.rating) || 0))),
      note: String(v.note || "").trim().slice(0, 500),
      color: Number.isFinite(Number(v.color))
        ? Math.max(0, Math.floor(Number(v.color)))
        : pickUnusedBookColor(state.books),
      updatedAt: Date.now(),
    };

    const prevBook = isEdit ? structuredClone(existingBook) : null;
    const prevActive = state.activeBookId || "";

    pushScopedUndo(isEdit ? "Update book" : "Add book", (draft) => {
      if (isEdit) {
        const idx = draft.books.findIndex((x) => x.id === stableId);
        if (idx >= 0) draft.books[idx] = structuredClone(prevBook);
      } else {
        draft.books = draft.books.filter((x) => x.id !== stableId);
      }
      draft.activeBookId = prevActive;
    });

    const res = await mutateState(isEdit ? "Update book" : "Add book", (draft) => {
      if (isEdit) {
        const idx = draft.books.findIndex((x) => x.id === stableId);
        if (idx >= 0) draft.books[idx] = { ...draft.books[idx], ...record };
        else draft.books.push(structuredClone(record));
      } else {
        draft.books.push(structuredClone(record));
        if (!draft.activeBookId && record.page < record.total) {
          draft.activeBookId = stableId;
        }
      }
    });

    if (!res.ok) {
      undoStack.pop();
      showBookFormError("Could not save book: " + (res.error || "Storage error"));
      return;
    }

    if (!isEdit && view === "shelf" && shelfFilter !== "all") {
      const nextStatus = bookStatus(record);
      if (shelfFilter !== nextStatus) shelfFilter = nextStatus;
    }

    finish(isEdit ? `Updated “${record.title}”` : `Added “${record.title}”`, {
      undo: true,
    });
  } finally {
    savingBook = false;
    if (saveBtn && saveBtn.isConnected) saveBtn.disabled = false;
  }
}

function addBook(prefill = {}) {
  const chosenColor = pickUnusedBookColor(state.books);
  const startPage = Math.max(0, Math.round(Number(prefill.page ?? bookIncrement ?? 0) || 0));
  bookIncrement = 0;

  open(
    "Add book",
    `<input type="hidden" name="color" id="bookColorInput" value="${chosenColor}">
     <p class="formError" id="bookFormError" hidden role="alert"></p>
     ${field("Title", "title", prefill.title || "", "text", 'id="bookTitleInput" required autofocus maxlength="140" placeholder="e.g. The Left Hand of Darkness"')}
     ${field("Author · optional", "author", prefill.author || "", "text", 'id="bookAuthorInput" maxlength="80" placeholder="Author name"')}
     <div class="pair">
       ${field("Total pages", "total", prefill.total || "", "number", 'id="bookTotalInput" required min="1" max="50000" placeholder="e.g. 320"')}
       ${field("Current page", "page", startPage, "number", 'id="bookPageInput" required min="0"')}
     </div>
     <div class="bookPaletteField">
       <span class="fileFieldLabel">Cover color · optional</span>
       <div class="bookSwatchRow" role="radiogroup" aria-label="Book cover color">
         ${BOOK_PALETTES.map(
           (p, idx) =>
             `<label class="bookSwatchOpt"><input type="radio" name="bookSwatch" value="${idx}" ${idx === chosenColor ? "checked" : ""}><span class="bookSwatch" style="background:linear-gradient(145deg,${p.bg1},${p.bg2});border-color:${p.foil}" title="Cover theme ${idx + 1}"></span></label>`,
         ).join("")}
       </div>
     </div>`,
    (v) => saveBookRecord(null, v),
    {
      className: "addBookDialog",
      novalidate: true,
      footer: `<div class="actions">${btn("close", "Cancel", "Cancel", "soft")}<button type="submit" class="primary">Save book</button></div>`,
    },
  );

  modal.querySelectorAll('input[name="bookSwatch"]').forEach((r) => {
    r.addEventListener("change", () => {
      if ($("#bookColorInput")) $("#bookColorInput").value = r.value;
    });
  });
}

function editBook(b = {}) {
  if (!b || !b.id) return addBook(b || {});
  const p = Math.min(b.total || Infinity, (b.page || 0) + bookIncrement);
  bookIncrement = 0;
  const pct = b.total ? Math.round((p / b.total) * 100) : 0;
  const chosenColor = Number.isInteger(b.color)
    ? b.color
    : pickUnusedBookColor(state.books);
  const previewBook = { ...b, color: chosenColor };
  const isCurrentActive = getCurrentRead()?.id === b.id;

  open(
    "Reading progress",
    `<input type="hidden" name="color" id="bookColorInput" value="${chosenColor}">
     <div class="bookEditorWide">
       <div class="bookStageCol">
         <div class="flipbookStage">
           <div class="flipbook" id="modalBook3d" style="${bookStyleVars(previewBook)}">
             <div class="bookPages"><span class="bookPct">${pct}%</span><strong class="bookCount">${p} / ${b.total} pages</strong><div class="bookBar"><i style="width:${pct}%"></i></div></div>
             <div class="bookLeaf" id="bookLeaf" aria-hidden="true"></div>
             <div class="cover"><div class="coverFront"><span class="coverSpine"></span><span class="coverFrameInner"><span class="coverEmblemTop">✦</span><span class="coverTitle">${esc(b.title)}</span></span></div><div class="coverBack"><span class="coverEmblem">✦</span></div></div>
           </div>
         </div>
         <div class="pagecontrols">${[5, 10, 25]
           .map((n) => btn("pages", "Read " + n + " pages", "+ " + n, "soft", n))
           .join("")}${ic("shuffleBookColor", "Shuffle cover color", "palette", "circle tinted")}</div>
         ${b.page < b.total ? (isCurrentActive ? `<span class="bookCurrentBadge">${icon("star")}Current active read</span>` : btn("setActiveBook", "Make this your current read", icon("star") + "Set as current read", "soft bookActiveToggle", b.id)) : ""}
       </div>
       <div class="bookFieldsCol">
         <p class="formError" id="bookFormError" hidden role="alert"></p>
         ${field("Title", "title", b.title, "text", 'id="bookTitleInput" required maxlength="140"')}
         ${field("Author · optional", "author", b.author || "", "text", 'id="bookAuthorInput" maxlength="80" placeholder="Author name"')}
         <div class="pair">
           ${field("Current page", "page", p, "number", 'id="bookPageInput" required min="0"')}
           ${field("Total pages", "total", b.total, "number", 'id="bookTotalInput" required min="1" max="50000"')}
         </div>
         <div class="ratingField"><span class="fileFieldLabel">Rating · optional</span><div class="starPicker" role="radiogroup" aria-label="Book rating">${[0, 1, 2, 3, 4, 5]
           .map(
             (r) =>
               `<label class="starOpt"><input type="radio" name="rating" value="${r}" ${(b.rating || 0) === r ? "checked" : ""}><span>${r === 0 ? "None" : "★".repeat(r)}</span></label>`,
           )
           .join("")}</div></div>
         <label>Favorite quote or note · optional<textarea name="note" class="bookNoteArea" maxlength="320" placeholder="A line worth remembering…">${esc(b.note || "")}</textarea></label>
       </div>
     </div>`,
    (v) => saveBookRecord(b, v),
    {
      className: "editBookDialog",
      novalidate: true,
      footer: `<div class="actions">${ic("deleteBooks", "Delete", "trash-2", "circle danger", b.id)}${btn("close", "Cancel", "Cancel", "soft")}<button type="submit" class="primary">Save progress</button></div>`,
    },
  );

  const syncBookPreview = () => {
    const cur = Math.max(0, Number($("#bookPageInput")?.value) || 0);
    const tot = Math.max(1, Number($("#bookTotalInput")?.value) || 1);
    const clampedPct = Math.min(100, Math.round((cur / tot) * 100));
    const countEl = $(".flipbook .bookCount");
    if (countEl) countEl.textContent = `${cur} / ${tot} pages`;
    const pctEl = $(".flipbook .bookPct");
    if (pctEl) pctEl.textContent = `${clampedPct}%`;
    const bar = $(".flipbook .bookBar i");
    if (bar) bar.style.width = `${clampedPct}%`;
    playPageTurnAnimation();
  };
  $("#bookPageInput")?.addEventListener("input", syncBookPreview);
  $("#bookTotalInput")?.addEventListener("input", syncBookPreview);
}

function editExpense(t = {}) {
  const curCurrency = ["INR", "USD"].includes(t.currency) ? t.currency : "INR";
  open(
    t.id ? "Edit expense" : "Log an expense",
    field("What was it for?", "title", t.title) +
      `<div class="pair">
        ${field("Amount", "amount", t.amount, "number", 'required min=".01" step=".01"')}
        <label>Currency<select name="currency" class="glassSelect"><option value="INR" ${curCurrency === "INR" ? "selected" : ""}>INR (₹)</option><option value="USD" ${curCurrency === "USD" ? "selected" : ""}>USD ($)</option></select></label>
      </div>` +
      field("Date", "day", t.day || day, "date") +
      submit("Save expense", t.id ? "deleteExpenses" : "", t.id),
    (v) =>
      put("expenses", t, {
        ...v,
        currency: ["INR", "USD"].includes(v.currency) ? v.currency : "INR",
        amount: +v.amount,
      }),
  );
}

async function compressGoalImage(file, maxDim = 1280) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Read error"));
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      if (file.size <= 260000) return resolve(dataUrl);
      const img = new Image();
      img.onerror = () => resolve(dataUrl);
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        if (scale >= 0.99 && file.size <= 450000) return resolve(dataUrl);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
        const outType = file.type === "image/png" ? "image/png" : "image/webp";
        resolve(canvas.toDataURL(outType, 0.85));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function editGoal(g = {}) {
  const existingMs = goalMilestones(g);
  const msText = existingMs.map((m) => m.text).join("\n");
  const curCat = g.category || "Growth";
  const curYear = g.year || String(date(day).getFullYear());
  const curPhotoUrl = store.getPhotoUrl(g);
  open(
    g.id ? "Edit goal" : "New goal",
    field("Goal", "title", g.title, "text", 'required maxlength="120" placeholder="e.g. Learn to surf"') +
      field("Why it matters · optional", "why", g.why || "", "text", 'maxlength="160" placeholder="I say it every summer"') +
      `<div class="pair">
        <label>Life area<select name="category" class="glassSelect">${GOAL_CATEGORIES.map(
          ([cat]) =>
            `<option value="${esc(cat)}" ${cat === curCat ? "selected" : ""}>${esc(cat)}</option>`,
        ).join("")}</select></label>
        ${field("Target year", "year", curYear, "number", 'min="2024" max="2040"')}
      </div>` +
      `<label>Milestones · one small step per line<textarea name="milestones" class="msTextarea" maxlength="1000" placeholder="Book first lesson&#10;Practice 3 times&#10;Stand up on a wave">${esc(msText)}</textarea></label>` +
      `<div class="fileField">
        <span class="fileFieldLabel">Photo · optional, up to 3 MB</span>
        <label class="filePicker" for="goalPhotoInput">
          <input id="goalPhotoInput" class="visually-hidden" name="photo" type="file" accept="image/png,image/jpeg,image/webp">
          <span class="filePickBtn">${icon("image-plus")}<span id="goalPhotoBtnText">${curPhotoUrl ? "Change photo" : "Choose photo"}</span></span>
          <span class="filePickName" id="goalPhotoName">${curPhotoUrl ? "Current photo attached" : "JPG, PNG or WebP"}</span>
        </label>
        <div class="fileThumbWrap" id="goalPhotoPreview" ${curPhotoUrl ? "" : "hidden"}>${curPhotoUrl ? `<img src="${esc(curPhotoUrl)}" alt="">` : ""}</div>
      </div>` +
      submit(g.id ? "Save goal" : "Create goal", g.id ? "deleteGoals" : "", g.id),
    async (v) => {
      const doneMap = new Map(existingMs.map((m) => [m.text, Boolean(m.done)]));
      const lines = String(v.milestones || "")
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const milestones = lines.map((text) => ({
        text,
        done: doneMap.get(text) || false,
      }));
      const payload = {
        title: v.title,
        why: String(v.why || "").trim(),
        category: v.category || "Growth",
        year: String(v.year || "").trim(),
        step: milestones[0]?.text || "",
        milestones,
        photo: "",
        ...(g.photoId ? { photoId: g.photoId } : {}),
      };
      if (!v.photo?.size) return put("goals", g, payload);
      if (
        v.photo.size > 3000000 ||
        !["image/png", "image/jpeg", "image/webp"].includes(v.photo.type)
      )
        return notify("Choose a JPG, PNG or WebP under 3 MB");
      const dataUrl = await compressGoalImage(v.photo);
      const pid = g.photoId || uid();
      await store.savePhoto(pid, dataUrl);
      put("goals", g, { ...payload, photoId: pid, photo: "" });
    },
  );
  const inp = $("#goalPhotoInput");
  if (inp) {
    inp.onchange = () => {
      const f = inp.files?.[0];
      const nameEl = $("#goalPhotoName");
      const btnText = $("#goalPhotoBtnText");
      const prev = $("#goalPhotoPreview");
      if (!f) return;
      if (nameEl) nameEl.textContent = f.name;
      if (btnText) btnText.textContent = "Change photo";
      if (prev && f.type.startsWith("image/")) {
        const reader = new FileReader();
        reader.onload = () => {
          prev.hidden = false;
          prev.innerHTML = `<img src="${esc(reader.result)}" alt="">`;
        };
        reader.readAsDataURL(f);
      }
    };
  }
}

function mandalaSvg() {
  const outerPetals = Array.from({ length: 16 }, (_, i) => {
    const deg = i * 22.5;
    return `<g transform="rotate(${deg})">
      <path d="M0 -86 C9 -73 11 -60 0 -52 C-11 -60 -9 -73 0 -86 Z" fill="url(#mandalaOuter)" stroke="url(#mandalaGold)" stroke-width="0.9"/>
      <circle cx="0" cy="-93" r="1.8" fill="url(#mandalaGold)" opacity="0.88"/>
    </g>`;
  }).join("");
  const midPetals = Array.from({ length: 12 }, (_, i) => {
    const deg = i * 30;
    return `<g transform="rotate(${deg})">
      <path d="M0 -68 C11 -55 12 -38 0 -28 C-12 -38 -11 -55 0 -68 Z" fill="url(#mandalaMid)" stroke="url(#mandalaGold)" stroke-width="1"/>
      <path d="M0 -59 C5 -49 5 -40 0 -34 C-5 -40 -5 -49 0 -59 Z" fill="none" stroke="url(#mandalaPearl)" stroke-width="0.7" opacity="0.72"/>
      <circle cx="0" cy="-47" r="1.5" fill="url(#mandalaPearl)" opacity="0.85"/>
    </g>`;
  }).join("");
  const innerPetals = Array.from({ length: 8 }, (_, i) => {
    const deg = i * 45;
    return `<g transform="rotate(${deg})">
      <path d="M0 -42 C9 -31 9 -18 0 -10 C-9 -18 -9 -31 0 -42 Z" fill="url(#mandalaInner)" stroke="url(#mandalaPearl)" stroke-width="0.95"/>
      <path d="M0 -34 L0 -15" stroke="url(#mandalaGold)" stroke-width="0.7" opacity="0.8"/>
    </g>`;
  }).join("");

  return `<svg class="mandalaSvg" viewBox="-114 -114 228 228" aria-hidden="true">
    <defs>
      <radialGradient id="mandalaAura" cx="50%" cy="50%" r="50%">
        <stop offset="0%" style="stop-color:var(--m-aura-1);stop-opacity:0.58"/>
        <stop offset="48%" style="stop-color:var(--m-aura-2);stop-opacity:0.24"/>
        <stop offset="82%" style="stop-color:var(--m-aura-3);stop-opacity:0.08"/>
        <stop offset="100%" style="stop-color:var(--m-aura-3);stop-opacity:0"/>
      </radialGradient>
      <linearGradient id="mandalaGold" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" style="stop-color:var(--m-gold-1)"/>
        <stop offset="50%" style="stop-color:var(--m-gold-2)"/>
        <stop offset="100%" style="stop-color:var(--m-gold-3)"/>
      </linearGradient>
      <linearGradient id="mandalaPearl" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" style="stop-color:var(--m-pearl-1)"/>
        <stop offset="100%" style="stop-color:var(--m-pearl-2)"/>
      </linearGradient>
      <linearGradient id="mandalaOuter" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" style="stop-color:var(--m-outer-1);stop-opacity:0.32"/>
        <stop offset="100%" style="stop-color:var(--m-outer-2);stop-opacity:0.16"/>
      </linearGradient>
      <linearGradient id="mandalaMid" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" style="stop-color:var(--m-mid-1);stop-opacity:0.48"/>
        <stop offset="100%" style="stop-color:var(--m-mid-2);stop-opacity:0.28"/>
      </linearGradient>
      <linearGradient id="mandalaInner" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" style="stop-color:var(--m-inner-1);stop-opacity:0.9"/>
        <stop offset="65%" style="stop-color:var(--m-inner-2);stop-opacity:0.68"/>
        <stop offset="100%" style="stop-color:var(--m-inner-3);stop-opacity:0.48"/>
      </linearGradient>
    </defs>
    <circle class="mandalaGlow" r="106" fill="url(#mandalaAura)"/>
    <circle r="102" fill="none" stroke="currentColor" stroke-opacity="0.16" stroke-width="2"/>
    <circle id="breathRing" r="102" fill="none" stroke="url(#mandalaGold)" stroke-width="2.4" stroke-linecap="round" pathLength="60" stroke-dasharray="60" stroke-dashoffset="60" transform="rotate(-90)"/>
    <g class="mandalaLayer outerRing">
      <circle r="88" fill="none" stroke="url(#mandalaGold)" stroke-width="0.65" stroke-dasharray="2 4.5" opacity="0.68"/>
      ${outerPetals}
    </g>
    <g class="mandalaLayer midRing">
      <circle r="54" fill="none" stroke="url(#mandalaGold)" stroke-width="0.7" opacity="0.55"/>
      ${midPetals}
    </g>
    <g class="mandalaLayer innerRing">
      ${innerPetals}
      <circle r="13" fill="url(#mandalaGold)" opacity="0.28"/>
      <circle r="8.5" fill="url(#mandalaPearl)" stroke="url(#mandalaGold)" stroke-width="1.2"/>
      <circle r="3.2" fill="#fff"/>
    </g>
  </svg>`;
}

function breathe() {
  const quoteText = (state.breathQuote ?? "").trim();
  let chosenMin = getTimerPrefs().breathMinutes || 1;
  let totalSec = chosenMin * 60;
  let startMs = Date.now();
  let rafId = 0;
  let completed = false;
  const startedDay = today();

  const renderDurPills = () =>
    [1, 2, 5]
      .map((m) =>
        btn(
          "breatheDur",
          `${m} minute session`,
          `${m}m`,
          `chipBtn ${chosenMin === m ? "active" : ""}`,
          String(m),
        ),
      )
      .join("") +
    `<label class="breatheCustomLbl" title="Custom minutes (1–15)"><input id="breatheCustomMin" type="number" min="1" max="15" value="${chosenMin}" aria-label="Custom breathing minutes"><span>min</span></label>`;

  open(
    "Breathing space",
    `<div class="centered breatheView">
      <div class="breatheDurs" id="breatheDurs" role="group" aria-label="Session duration">${renderDurPills()}</div>
      <div class="mandalaStage ${reduceMotion.matches ? "" : "inhale"}" id="mandalaStage">${mandalaSvg()}</div>
      <h2 id="cue" class="breatheCue">Breathe in</h2>
      <p id="left" class="breatheLeft">${totalSec} seconds</p>
      <div class="breathQuoteBox" id="breathQuoteBox">
        <blockquote class="breathQuoteText" id="breathQuoteDisplay">${quoteText ? `“${esc(quoteText)}”` : `“${DEFAULT_BREATH_QUOTE}”`}</blockquote>
        ${btn("editBreathQuote", quoteText ? "Edit your breathing quote" : "Add your own quote", icon("pen-line") + (quoteText ? "Edit quote" : "Add your quote"), "textbutton quoteEditBtn")}
        <div class="quoteEditor" id="quoteEditor" hidden>
          <label for="breathQuoteInput" class="visually-hidden">Your breathing quote</label>
          <input id="breathQuoteInput" type="text" maxlength="160" value="${esc(quoteText)}" placeholder="Write a quiet mantra or quote…"/>
          <div class="quoteEditorBtns">
            ${btn("cancelBreathQuote", "Cancel editing quote", "Cancel", "soft")}
            ${btn("saveBreathQuote", "Save breathing quote", "Save quote", "primary")}
          </div>
        </div>
      </div>
    </div>`,
    () => {
      if (!$("#quoteEditor")?.hidden) {
        $('[data-do="saveBreathQuote"]')?.click();
      }
    },
  );

  const stopLoop = () => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  };

  const applyDuration = async (mins) => {
    const clean = Math.max(1, Math.min(15, Math.round(Number(mins) || 1)));
    chosenMin = clean;
    totalSec = clean * 60;
    startMs = Date.now();
    const dursEl = $("#breatheDurs");
    if (dursEl) dursEl.innerHTML = renderDurPills();
    await mutateState("Breathing duration", (draft) => {
      draft.timerPrefs = { ...getTimerPrefs(), breathMinutes: clean };
    });
    updateVisual();
  };

  const updateVisual = async () => {
    if (completed || !modal.open) {
      stopLoop();
      return;
    }
    const elapsedSec = (Date.now() - startMs) / 1000;
    if (elapsedSec >= totalSec) {
      completed = true;
      stopLoop();
      const logMins = chosenMin;
      pushScopedUndo("Breathing session", (draft) => {
        const dd = (draft.days[startedDay] ??= {});
        if ((dd.breath || 0) <= logMins) delete dd.breath;
        else dd.breath = dd.breath - logMins;
      });
      await mutateState("Breathing session", (draft) => {
        const dd = (draft.days[startedDay] ??= {});
        dd.breath = (dd.breath || 0) + logMins;
      });
      finish(`${logMins} mindful ${logMins === 1 ? "minute" : "minutes"} logged`, { undo: true });
      return;
    }
    const phase = elapsedSec % 10;
    const inhaling = phase < 4;
    const stage = $("#mandalaStage");
    if (stage && !reduceMotion.matches) {
      stage.classList.toggle("inhale", inhaling);
      stage.classList.toggle("exhale", !inhaling);
    }
    const ring = $("#breathRing");
    if (ring) {
      const remFrac = Math.max(0, 1 - elapsedSec / totalSec);
      ring.setAttribute("stroke-dashoffset", String((remFrac * 60).toFixed(3)));
    }
    const cue = $("#cue");
    if (cue) cue.textContent = inhaling ? "Breathe in" : "Breathe out";
    const left = $("#left");
    if (left) {
      const remSec = Math.max(0, Math.ceil(totalSec - elapsedSec));
      left.textContent =
        remSec >= 60
          ? `${Math.floor(remSec / 60)}m ${String(remSec % 60).padStart(2, "0")}s`
          : `${remSec} seconds`;
    }
  };

  const loop = () => {
    rafId = 0;
    if (!modal.open || completed || document.visibilityState !== "visible") return;
    updateVisual();
    if (!completed && modal.open) {
      rafId = requestAnimationFrame(loop);
    }
  };

  const onVis = () => {
    if (!modal.open || completed) {
      document.removeEventListener("visibilitychange", onVis);
      stopLoop();
      return;
    }
    if (document.visibilityState === "visible") {
      updateVisual();
      if (!completed && !rafId) rafId = requestAnimationFrame(loop);
    } else {
      stopLoop();
    }
  };
  document.addEventListener("visibilitychange", onVis);

  const prevClose = modal.onclose;
  modal.onclose = () => {
    stopLoop();
    document.removeEventListener("visibilitychange", onVis);
    modal.onclose = prevClose;
    prevClose?.();
  };

  const dursBox = $("#breatheDurs");
  dursBox?.addEventListener("click", (e) => {
    const b = e.target.closest('[data-do="breatheDur"]');
    if (b) applyDuration(b.dataset.id);
  });
  dursBox?.addEventListener("change", (e) => {
    if (e.target.id === "breatheCustomMin") applyDuration(e.target.value);
  });

  updateVisual();
  if (document.visibilityState === "visible") {
    rafId = requestAnimationFrame(loop);
  }
}

function syncModeLabel(st) {
  switch (st.mode) {
    case "synced":
      return "Synced";
    case "syncing":
      return "Syncing…";
    case "offline":
      return st.pendingCount ? `Offline · ${st.pendingCount} pending` : "Offline";
    case "pending":
      return `${st.pendingCount || 1} pending`;
    case "auth_expired":
      return "Reconnect needed";
    case "quota_exceeded":
      return "Storage full";
    case "error":
      return "Retrying";
    default:
      return "Local only";
  }
}

function formatBytes(bytes) {
  const b = Math.max(0, Number(bytes) || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function isDevConfigMode() {
  try {
    return new URLSearchParams(location.search).get("dev") === "1";
  } catch {
    return false;
  }
}

function openDevServerConfig() {
  const sCfg = sync.getConfig();
  const gCfg = gdriveSync.getConfig();
  open(
    "Developer sync server",
    `<div class="syncSetupFields">
      <p class="muted">Configure one authoritative provider for testing.</p>
      <label>Supabase Project URL<input id="syncUrlInput" type="url" value="${esc(sCfg?.supabaseUrl || "")}" placeholder="https://your-project.supabase.co" autocomplete="off"></label>
      <label>Supabase Publishable key<input id="syncKeyInput" type="text" value="${esc(sCfg?.supabaseAnonKey || "")}" placeholder="sb_publishable_..." autocomplete="off"></label>
      <label>Google OAuth Web Client ID (Drive appDataFolder)<input id="gdriveClientIdInput" type="text" value="${esc(gCfg?.googleClientId || "")}" placeholder="xxxx.apps.googleusercontent.com" autocomplete="off"></label>
      <p class="formError" id="syncFormError" hidden role="alert"></p>
    </div>`,
    async () => {
      const sUrl = ($("#syncUrlInput")?.value || "").trim();
      const sKey = ($("#syncKeyInput")?.value || "").trim();
      const gCid = ($("#gdriveClientIdInput")?.value || "").trim();
      if (sUrl || sKey) {
        const res = await sync.saveRuntimeConfig({ supabaseUrl: sUrl, supabaseAnonKey: sKey });
        if (!res.ok) {
          const err = $("#syncFormError");
          if (err) {
            err.hidden = false;
            err.textContent = res.error;
          }
          return;
        }
      } else {
        await sync.saveRuntimeConfig({ supabaseUrl: "", supabaseAnonKey: "" });
      }
      if (gCid) {
        const gRes = await gdriveSync.saveRuntimeConfig({ googleClientId: gCid });
        if (!gRes.ok) {
          const err = $("#syncFormError");
          if (err) {
            err.hidden = false;
            err.textContent = gRes.error;
          }
          return;
        }
      } else {
        await gdriveSync.saveRuntimeConfig(null);
      }
      modal.close();
      notify("Sync settings updated");
      settings();
    },
    {
      className: "devSyncDialog",
      footer: `<div class="actions">${sCfg || gCfg ? `<button type="button" class="textbutton" id="syncClearConfigBtn">Disconnect</button>` : ""}${btn("close", "Cancel", "Cancel", "soft")}<button type="submit" class="primary" id="syncSaveConfigBtn">Save</button></div>`,
    },
  );
  $("#syncClearConfigBtn")?.addEventListener("click", async () => {
    await sync.saveRuntimeConfig({ supabaseUrl: "", supabaseAnonKey: "" });
    await gdriveSync.saveRuntimeConfig(null);
    modal.close();
    notify("Sync server disconnected");
    settings();
  });
}

function renderAccountSyncSection() {
  const eng = getActiveSyncEngine();
  const isGdrive = eng === gdriveSync;
  const st = eng.getStatus();
  const cfg = eng.getConfig();
  const signedIn = Boolean(st.userId);
  const statusBadge = `<span class="syncPill ${esc(st.mode || "local")}">${esc(syncModeLabel(st))}</span>`;

  if (signedIn) {
    const lastSyncText = st.lastSyncAt
      ? `Synced ${new Date(st.lastSyncAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
      : "Sync pending";
    const sizeText = isGdrive && st.storageBytes ? ` · ${formatBytes(st.storageBytes)} in Drive` : "";
    const conflictsHtml =
      st.conflicts && st.conflicts.length
        ? `<p class="syncConflictNote">${icon("circle-alert")}${st.conflicts.length} edit merged safely.</p>`
        : "";
    const primaryAction =
      isGdrive && st.mode === "auth_expired"
        ? `<button type="button" class="primary" id="gdriveReconnectBtn">${icon("refresh-cw")}Reconnect Google Drive</button>`
        : cfg
          ? `<button type="button" class="soft" id="syncNowBtn">${icon("refresh-cw")}Sync now</button>`
          : "";
    return `<section class="settingsSec accountSyncBox">
      <div class="row"><h3>${icon("user")}Account${isGdrive ? " · Google Drive" : ""}</h3>${statusBadge}</div>
      <p class="syncIdentity"><strong>${esc(st.email || st.userId)}</strong> · <span>${esc(lastSyncText)}${esc(sizeText)}</span>${st.pendingCount ? ` · <strong>${st.pendingCount} queued</strong>` : ""}</p>
      ${st.lastError ? `<p class="formError" role="alert">${esc(st.lastError)}</p>` : ""}
      ${conflictsHtml}
      <div class="inline">
        ${primaryAction}
        <button type="button" class="soft" id="syncSignOutBtn">Sign out</button>
        <button type="button" class="textbutton" id="syncDeleteCloudBtn">Manage data</button>
      </div>
    </section>`;
  }

  if (!cfg) {
    return `<section class="settingsSec accountSyncBox">
      <div class="row"><h3>${icon("user")}Account</h3>${statusBadge}</div>
      <p class="muted">Sync isn’t enabled here. Your planner stays private on this device.</p>
    </section>`;
  }

  if (isGdrive) {
    return `<section class="settingsSec accountSyncBox">
      <div class="row"><h3>${icon("user")}Account</h3>${statusBadge}</div>
      <p class="muted">Store your encrypted-in-transit planner privately inside your own Google Drive.</p>
      <div class="syncAuthFields">
        <button type="button" class="soft syncGoogleBtn" id="gdriveSignInBtn">${icon("globe")}Continue with Google Drive</button>
      </div>
      <p class="formError" id="syncFormError" hidden role="alert"></p>
    </section>`;
  }

  return `<section class="settingsSec accountSyncBox">
    <div class="row"><h3>${icon("user")}Account</h3>${statusBadge}</div>
    <div class="syncAuthFields">
      <label>Email<input id="syncEmailInput" type="email" placeholder="you@example.com" autocomplete="email"></label>
      <label>Password<input id="syncPassInput" type="password" placeholder="At least 6 characters" autocomplete="current-password"></label>
      <div class="inline syncAuthBtns">
        <button type="button" class="soft" id="syncSignInBtn">Sign in</button>
        <button type="button" class="soft" id="syncSignUpBtn">Create account</button>
        <button type="button" class="textbutton" id="syncOtpBtn">Email link</button>
      </div>
      ${cfg.enableGoogleOAuth !== false ? `<button type="button" class="soft syncGoogleBtn" id="syncGoogleBtn">${icon("globe")}Continue with Google</button>` : ""}
    </div>
    <p class="formError" id="syncFormError" hidden role="alert"></p>
  </section>`;
}

function renderInstallPwaSection() {
  const isStandalone =
    matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isIos = /iPad|iPhone|iPod/i.test(ua);
  return `<section class="settingsSec installPwaBox">
    <div class="row"><h3>${icon("smartphone")}Install App</h3>${isStandalone ? `<span class="syncPill synced">Installed</span>` : btn("manual", "Open installation guide", "Guide", "textbutton", "install")}</div>
    ${
      isStandalone
        ? `<p class="muted">Installed for offline access.</p>`
        : deferredInstallPrompt
          ? `<button type="button" class="soft" id="installPwaBtn">${icon("download")}Install app</button>`
          : isIos
            ? `<p class="muted">In Safari: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.</p>`
            : `<p class="muted">Use your browser’s <strong>Install</strong> button to keep Daybloom offline.</p>`
    }
  </section>`;
}

function bindAccountSyncEvents() {
  const eng = getActiveSyncEngine();
  const isGdrive = eng === gdriveSync;
  const errEl = $("#syncFormError");
  const showErr = (msg) => {
    if (!errEl) return;
    errEl.hidden = !msg;
    errEl.textContent = msg || "";
  };
  $("#gdriveSignInBtn")?.addEventListener("click", async () => {
    showErr("");
    const res = await gdriveSync.signIn();
    if (!res.ok && !res.cancelled) return showErr(res.error);
    if (res.ok && modal.open && $(".accountSyncBox")) updateSyncSettingsUi();
  });
  $("#gdriveReconnectBtn")?.addEventListener("click", async () => {
    const res = await gdriveSync.reconnect();
    if (!res.ok && res.error) notify(res.error);
    else if (res.ok) notify("Google Drive reconnected & synced");
    if (modal.open && $(".accountSyncBox")) updateSyncSettingsUi();
  });
  $("#syncSignInBtn")?.addEventListener("click", async () => {
    const email = $("#syncEmailInput")?.value || "";
    const pass = $("#syncPassInput")?.value || "";
    if (!email || !pass) return showErr("Enter email and password, or tap Email link.");
    showErr("");
    const res = await sync.signInWithPassword(email, pass);
    if (!res.ok && !res.cancelled) return showErr(res.error);
    if (res.ok && modal.open && $(".accountSyncBox")) updateSyncSettingsUi();
  });
  $("#syncSignUpBtn")?.addEventListener("click", async () => {
    const email = $("#syncEmailInput")?.value || "";
    const pass = $("#syncPassInput")?.value || "";
    if (!email || pass.length < 6) return showErr("Enter email and a password of at least 6 characters.");
    showErr("");
    const res = await sync.signUpWithPassword(email, pass, state.profile);
    if (!res.ok && !res.cancelled) return showErr(res.error);
    if (res.needsEmailConfirm) notify(res.message);
    if (res.ok && modal.open && $(".accountSyncBox")) updateSyncSettingsUi();
  });
  $("#syncOtpBtn")?.addEventListener("click", async () => {
    const email = $("#syncEmailInput")?.value || "";
    if (!email) return showErr("Enter your email address first.");
    showErr("");
    const res = await sync.signInWithOtp(email);
    if (!res.ok) return showErr(res.error);
    notify(res.message);
  });
  $("#syncGoogleBtn")?.addEventListener("click", async () => {
    const res = await sync.signInWithGoogle();
    if (!res.ok) showErr(res.error);
  });
  $("#syncNowBtn")?.addEventListener("click", async () => {
    const res = await eng.syncNow();
    if (!res.ok && res.error) notify(res.error);
    else if (res.ok) notify("Synced");
    updateSyncSettingsUi();
  });
  $("#syncSignOutBtn")?.addEventListener("click", async () => {
    const res = await eng.signOut({ discardPending: false });
    if (res.needsConfirm) {
      open(
        "Unsynced changes pending",
        `<p><strong>${res.pendingCount} offline edit(s)</strong> haven’t synced yet. Signing out now will discard them from this device.</p>` +
          `<div class="actions">${btn("close", "Stay signed in", "Keep editing", "soft")}<button type="button" class="primary" id="confirmForceSignOut">Sign out anyway</button></div>`,
      );
      $("#confirmForceSignOut")?.addEventListener("click", async () => {
        modal.close();
        await eng.signOut({ discardPending: true });
      });
      return;
    }
    if (modal.open && $(".accountSyncBox")) updateSyncSettingsUi();
  });
  $("#syncDeleteCloudBtn")?.addEventListener("click", async () => {
    if (isGdrive) {
      let summary = null;
      try {
        summary = await gdriveSync.getStorageSummary();
      } catch {}
      const quotaLine =
        summary?.driveQuota?.limit && Number(summary.driveQuota.limit) > 0
          ? `<p class="muted">Google Drive usage: <strong>${formatBytes(summary.driveQuota.usage)}</strong> of <strong>${formatBytes(summary.driveQuota.limit)}</strong></p>`
          : "";
      const snapsHtml =
        summary?.snapshots?.length
          ? `<div class="driveManageList"><h4>Recoverable snapshots</h4>${summary.snapshots
              .map(
                (s) =>
                  `<div class="driveSnapRow"><span>Snapshot v${s.lamport} · ${formatBytes(s.size)}</span><button type="button" class="soft" data-recover-snap="${esc(s.id)}">Restore</button></div>`,
              )
              .join("")}</div>`
          : `<p class="muted">No compacted snapshots yet.</p>`;
      open(
        "Manage Google Drive data",
        `<p>Daybloom storage: <strong>${summary?.ok ? formatBytes(summary.totalBytes) : "Unavailable offline"}</strong>${summary?.ok ? ` (${summary.snapshotCount} snapshot${summary.snapshotCount === 1 ? "" : "s"}, ${summary.opLogCount} log${summary.opLogCount === 1 ? "" : "s"}, ${summary.photoCount} photo${summary.photoCount === 1 ? "" : "s"})` : ""}.</p>` +
          quotaLine +
          snapsHtml +
          `<div class="actions">${btn("close", "Close", "Close", "soft")}<button type="button" class="soft" id="gdriveCompactBtn">Compact now</button><button type="button" class="soft danger" id="confirmDeleteCloud">Delete cloud copy</button></div>`,
        null,
        { className: "driveManageDialog" },
      );
      modal.querySelectorAll("[data-recover-snap]").forEach((b) => {
        b.addEventListener("click", async () => {
          const r = await gdriveSync.recoverSnapshot(b.dataset.recoverSnap);
          if (!r.ok) return notify(r.error || "Could not restore snapshot");
          modal.close();
          notify(`Restored snapshot v${r.lamport}`);
          render();
        });
      });
      $("#gdriveCompactBtn")?.addEventListener("click", async () => {
        try {
          const r = await gdriveSync.compactNow();
          if (r.ok) {
            modal.close();
            notify(`Compacted to snapshot v${r.lamport}`);
          } else notify(r.error || "Compaction failed");
        } catch (err) {
          notify(err?.message || "Compaction failed");
        }
      });
      $("#confirmDeleteCloud")?.addEventListener("click", async () => {
        modal.close();
        const res = await gdriveSync.deleteAllCloudData();
        if (!res.ok) notify(res.error);
      });
      return;
    }

    open(
      "Manage synced data",
      `<p>Deleting your cloud copy permanently removes synced entries for this account and signs you out here. Export a backup first if you want a local file.</p>` +
        `<div class="actions">${btn("close", "Cancel", "Cancel", "soft")}<button type="button" class="danger" id="confirmDeleteCloud">Delete cloud copy</button></div>`,
    );
    $("#confirmDeleteCloud")?.addEventListener("click", async () => {
      modal.close();
      const res = await sync.deleteAllCloudData();
      if (!res.ok) notify(res.error);
    });
  });
}

function bindInstallPwaEvents() {
  $("#installPwaBtn")?.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const res = await deferredInstallPrompt.userChoice.catch(() => null);
    deferredInstallPrompt = null;
    if (res?.outcome === "accepted") notify("Installing Daybloom…");
    if (modal.open && $(".installPwaBox")) updateSyncSettingsUi();
  });
}

async function settings() {
  const sc = sceneKind();
  const ap = getAudioPrefs();
  const hasPre = (await store.hasPreRestoreBackup()).exists;
  const hasSamples = state.tasks.concat(state.habits).some((t) => t.sample);
  open(
    "Settings",
    `<section class="settingsSec">
        <div class="row"><h3>${icon("palette")}Appearance</h3></div>
        ${field("Name", "name", state.profile, "text", 'required maxlength="24"')}
        <div class="sceneSetting"><span class="fileFieldLabel">Scene</span><div class="sceneSwitchRow" role="radiogroup" aria-label="Scene theme">${btn("setScene", "Koi pond scene", icon("droplets") + "<span>Koi pond</span>", "sceneOpt " + (sc === "pond" ? "active" : ""), "pond", `role="radio" aria-checked="${sc === "pond"}"`)}${btn("setScene", "Meadow home scene", icon("flower-2") + "<span>Meadow home</span>", "sceneOpt " + (sc === "meadow" ? "active" : ""), "meadow", `role="radio" aria-checked="${sc === "meadow"}"`)}</div></div>
      </section>` +
      renderAccountSyncSection() +
      `<section class="settingsSec audioSettingBox">
        <div class="row"><h3>${icon("volume-2")}Sound</h3><span class="audioVolBadge" id="audioVolLabel">${Math.round(ap.volume * 100)}%</span></div>
        <label class="toggleCard compact"><input type="checkbox" id="audMasterMute" ${ap.masterMute ? "checked" : ""}><span class="toggleCopy"><strong>Master mute</strong></span><span class="switchPill" aria-hidden="true"><i></i></span></label>
        <div class="audioChanRow"><label class="toggleCard compact"><input type="checkbox" id="audChime" ${ap.chimeEnabled ? "checked" : ""}><span class="toggleCopy"><strong>Focus chime</strong></span><span class="switchPill" aria-hidden="true"><i></i></span></label>${btn("testSound", "Test focus chime", icon("play") + "Test", "soft", "bell")}</div>
        <div class="audioChanRow"><label class="toggleCard compact"><input type="checkbox" id="audSfx" ${ap.sfxEnabled ? "checked" : ""}><span class="toggleCopy"><strong>Meadow cues</strong></span><span class="switchPill" aria-hidden="true"><i></i></span></label>${btn("testSound", "Test meadow cue", icon("play") + "Test", "soft", "cat")}</div>
        <label class="audioVolLabel">Volume<input id="audVolume" type="range" min="0" max="100" value="${Math.round(ap.volume * 100)}"></label>
      </section>` +
      `<section class="settingsSec">
        <div class="row"><h3>${icon("shield-check")}Data &amp; Privacy</h3>${btn("manual", "Open backup guide", "Manual", "textbutton", "backup-troubleshooting")}</div>
        <div class="inline">
          ${btn("export", "Export backup", "Export backup", "soft")}
          ${btn("import", "Restore backup", "Restore", "soft")}
          <a class="textbutton privacyLink" href="./privacy.html" target="_blank" rel="noopener">Privacy policy</a>
          ${hasPre ? btn("revertBackup", "Revert last restore", "Revert restore", "textbutton") : ""}
          ${hasSamples ? btn("clear", "Remove sample entries", "Remove examples", "textbutton") : ""}
          ${isDevConfigMode() ? btn("devSyncConfig", "Configure sync server", "Developer server", "textbutton") : ""}
        </div>
        <input hidden type="file" id="restore" accept=".json">
      </section>` +
      renderInstallPwaSection(),
    (v) => {
      const nextName = v.name.trim() || "Sai";
      const prevName = state.profile;
      pushScopedUndo("Rename profile", (draft) => {
        draft.profile = prevName;
      });
      mutateState("Rename profile", (draft) => {
        draft.profile = nextName;
      });
      finish("Settings saved", { undo: true });
    },
    {
      className: "settingsDialog",
      footer: `<div class="actions">${btn("close", "Close settings", "Cancel", "soft")}<button type="submit" class="primary">Save</button></div>`,
    },
  );
  const saveAudioUi = async () => {
    const nextAudio = {
      masterMute: Boolean($("#audMasterMute")?.checked),
      chimeEnabled: Boolean($("#audChime")?.checked),
      sfxEnabled: Boolean($("#audSfx")?.checked),
      ambienceEnabled: false,
      volume: Math.max(0, Math.min(1, (Number($("#audVolume")?.value) || 0) / 100)),
    };
    if ($("#audioVolLabel")) {
      $("#audioVolLabel").textContent = Math.round(nextAudio.volume * 100) + "%";
    }
    if (nextAudio.masterMute || nextAudio.volume <= 0.005) audioMgr.stopAll();
    await mutateState("Audio preferences", (draft) => {
      draft.audioPrefs = nextAudio;
    });
    if (view === "today") render();
  };
  ["#audMasterMute", "#audChime", "#audSfx", "#audVolume"].forEach((sel) => {
    $(sel)?.addEventListener("change", saveAudioUi);
  });
  $("#audVolume")?.addEventListener("input", () => {
    if ($("#audioVolLabel")) {
      $("#audioVolLabel").textContent = (Number($("#audVolume")?.value) || 0) + "%";
    }
  });
  bindAccountSyncEvents();
  bindInstallPwaEvents();
  $("#restore").onchange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      return notify("Could not parse this file as valid JSON.");
    }
    const check = validateAndMigrateBackup(parsed, today());
    if (!check.ok) {
      return notify(check.error || "Could not read this Daybloom backup.");
    }
    const incoming = check.state;
    open(
      "Restore backup?",
      `<p>A safety copy of your current entries will be saved automatically before replacing them with <strong>${esc(incoming.profile)}</strong> (${incoming.tasks.length} tasks, ${incoming.habits.length} habits, ${incoming.books.length} books).</p>` +
        submit("Replace entries"),
      async () => {
        const res = await store.restoreBackup(incoming);
        if (!res.ok) {
          notify("Could not save restored backup: " + (res.error || "Storage error"));
          return;
        }
        state = store.getState();
        pushScopedUndo("Restore backup", null, { isRestoreRollback: true });
        day = today();
        view = "today";
        modal.close();
        applyMode();
        render();
        sync.scheduleSync();
        notify("Backup restored · Previous data kept in safety snapshot", { undo: true });
      },
    );
  };
}

function celebrate(k, strong) {
  if (view !== "today" || reduceMotion.matches) return;
  const list = goals();
  const i = list.findIndex((x) => x.type === k || x.id === k);
  if (i < 0) return;
  const el = $(`.pendant[data-idx="${i}"]`);
  const plant = $(`.meadowPlant[data-idx="${i}"]`);
  const tile = $(`.tile[data-idx="${i}"]`);
  if (tile) {
    tile.animate(
      [{ transform: "scale(0.97)" }, { transform: "scale(1.015)" }, { transform: "scale(1)" }],
      { duration: 360, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  }
  if (plant && strong && list[i].on) {
    plant.animate(
      [
        { transform: "translateX(-50%) scale(0.92)" },
        { transform: "translateX(-50%) scale(1.09)" },
        { transform: "translateX(-50%) scale(1)" },
      ],
      { duration: 640, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  }
  if (el) {
    el.animate(
      [
        { transform: "translateY(0)" },
        { transform: "translateY(-6px)" },
        { transform: "translateY(0)" },
      ],
      { duration: 540, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
    if (strong && list[i].on) {
      el.querySelector(".jewel")?.animate(
        [
          { filter: "brightness(1)" },
          { filter: "brightness(2.1)" },
          { filter: "brightness(1)" },
        ],
        { duration: 760, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    }
  }
}

function navigate(a) {
  kbGrab = null;
  if (view !== a) animateNextView = true;
  view = a;
  modal.close();
  render();
  window.scrollTo(0, 0);
}

document.addEventListener("click", async (e) => {
  if (
    main.dataset.suppressClick &&
    Date.now() < Number(main.dataset.suppressClick)
  ) {
    return;
  }
  const el = e.target.closest("[data-do]");
  if (!el) return;
  const { do: a, id } = el.dataset,
    find = (c) => state[c].find((x) => x.id === id);

  if (a.startsWith("delete")) {
    const col = a.slice(6).toLowerCase();
    const itemIdx = state[col].findIndex((x) => x.id === id);
    const item = itemIdx >= 0 ? state[col][itemIdx] : null;
    if (!item) return;
    return open(
      "Delete this entry?",
      "<p>" + esc(item.title) + " and its history will be removed.</p>" + submit("Delete"),
      () => {
        const snapshotItem = structuredClone(item);
        const delId = item.id;
        pushScopedUndo("Delete " + item.title, (draft) => {
          if (!draft[col].some((x) => x.id === delId)) {
            const pos = Math.min(itemIdx, draft[col].length);
            draft[col].splice(pos, 0, structuredClone(snapshotItem));
          }
        });
        mutateState("Delete " + item.title, (draft) => {
          draft[col] = draft[col].filter((t) => t.id !== delId);
        });
        finish("Deleted", { undo: true });
      },
    );
  }

  switch (a) {
    case "revertBackup":
      return open(
        "Revert last restore?",
        "<p>This will restore the entries saved right before your previous backup import.</p>" +
          submit("Revert entries"),
        async () => {
          const res = await store.rollbackPreRestore();
          if (!res.ok) {
            return notify(res.error || "Could not revert backup");
          }
          state = store.getState();
          day = today();
          view = "today";
          modal.close();
          applyMode();
          render();
          notify("Reverted to pre-restore snapshot");
        },
      );
    case "undo":
      return performUndo();
    case "today":
      day = today();
      return navigate(a);
    case "manual":
      manualOpenTopic = id || "";
      return navigate("manual");
    case "devSyncConfig":
      return openDevServerConfig();
    case "more":
      return open(
        "More",
        '<div class="more">' +
          Object.entries(extras)
            .map(([k, [i, s]]) => btn(k, s, icon(i) + s, "soft"))
            .join("") +
          btn("manageHabits", "Manage habits", icon("sliders-horizontal") + "Manage habits", "soft") +
          btn("settings", "Settings", icon("settings") + "Settings", "soft") +
          "</div>",
      );
    case "openWidget":
      return openMobileWidget(id);
    case "discardResetDraft":
      clearResetDraft(id || monday(day));
      render();
      notify("Unsaved reflection draft discarded");
      return;
    case "close":
      return modal.close();
    case "prev":
    case "next":
      day = add(day, (a === "next" ? 1 : -1) * (view === "week" ? 7 : 1));
      break;
    case "now":
      day = today();
      break;
    case "date":
      return open(
        "Choose a date",
        field("Date", "d", day, "date") + submit("Go to date"),
        (v) => {
          day = v.d;
          finish();
        },
      );
    case "goto":
      day = id;
      return navigate("today");
    case "settings":
      return settings();
    case "expand": {
      expanded = !expanded;
      document.body.classList.toggle("wideRail", expanded);
      const railEl = $(".rail");
      if (railEl) {
        railEl.classList.toggle("expanded", expanded);
        const expBtn = $('[data-do="expand"]', railEl);
        if (expBtn) {
          const lbl = expanded ? "Collapse sidebar" : "Expand sidebar";
          const txt = expanded ? "Collapse" : "Expand";
          expBtn.setAttribute("aria-expanded", String(expanded));
          expBtn.setAttribute("aria-label", lbl);
          expBtn.title = lbl;
          expBtn.innerHTML =
            icon(expanded ? "chevrons-left" : "chevrons-right") +
            `<span>${txt}</span>`;
          draw();
          expBtn.focus({ preventScroll: true });
        }
      } else {
        $("header").innerHTML = rail();
        draw();
      }
      return;
    }
    case "quick":
      return showCapture();
    case "pickCapture":
      captureChoice = +id;
      renderCapturePreview();
      return;
    case "daylight":
      return toggleDaylightInPlace(true);
    case "nighttime":
      return toggleDaylightInPlace(false);
    case "toggleScene": {
      const nextScene = sceneKind() === "meadow" ? "pond" : "meadow";
      mutateState("Scene theme", (draft) => {
        draft.scene = nextScene;
      });
      finish(nextScene === "meadow" ? "Meadow home theme" : "Koi pond theme");
      return;
    }
    case "setScene": {
      const nextScene = id === "meadow" ? "meadow" : "pond";
      mutateState("Scene theme", (draft) => {
        draft.scene = nextScene;
      });
      finish(nextScene === "meadow" ? "Meadow home theme" : "Koi pond theme");
      return;
    }
    case "editBreathQuote": {
      const ed = $("#quoteEditor");
      const btnEl = $(".quoteEditBtn");
      if (ed) ed.hidden = false;
      if (btnEl) btnEl.hidden = true;
      const inp = $("#breathQuoteInput");
      if (inp) {
        inp.focus();
        inp.select();
      }
      return;
    }
    case "cancelBreathQuote": {
      const ed = $("#quoteEditor");
      const btnEl = $(".quoteEditBtn");
      if (ed) ed.hidden = true;
      if (btnEl) btnEl.hidden = false;
      return;
    }
    case "saveBreathQuote": {
      const inp = $("#breathQuoteInput");
      if (!inp) return;
      const val = inp.value.trim();
      const prevQuote = state.breathQuote || "";
      pushScopedUndo("Update breathing quote", (draft) => {
        draft.breathQuote = prevQuote;
      });
      mutateState("Update breathing quote", (draft) => {
        draft.breathQuote = val;
      });
      const disp = $("#breathQuoteDisplay");
      if (disp) disp.textContent = `“${val || DEFAULT_BREATH_QUOTE}”`;
      const ed = $("#quoteEditor");
      const btnEl = $(".quoteEditBtn");
      if (ed) ed.hidden = true;
      if (btnEl) {
        btnEl.hidden = false;
        btnEl.innerHTML = icon("pen-line") + (val ? "Edit quote" : "Add your quote");
        draw();
      }
      // Update Today breathing card quote quietly in place if visible behind dialog
      const card = $(".breathingCard");
      if (card) {
        let bq = $(".cardQuote", card);
        if (val) {
          if (!bq) {
            bq = document.createElement("blockquote");
            bq.className = "cardQuote";
            card.insertBefore(bq, $('[data-do="breathe"]', card));
          }
          bq.textContent = `“${val}”`;
        } else {
          bq?.remove();
        }
      }
      notify(val ? "Quote saved" : "Reset to default quote", { undo: true });
      return;
    }
    case "weekMode":
      await mutateState("Week layout", (draft) => {
        draft.weekMode = id;
        draft.weekModeChosen = true;
      });
      kbGrab = null;
      finish();
      return;
    case "toggleSnap": {
      const nextSnap = !snap15();
      mutateState("Toggle snapping", (draft) => {
        draft.snap15 = nextSnap;
      });
      finish(nextSnap ? "15-minute snapping on" : "Free 5-minute placement");
      return;
    }
    case "selectAgendaDay":
      day = id;
      render();
      return;
    case "slotAdd": {
      const [d, tm] = id.split("|");
      return editTask({ day: d, time: tm, minutes: 30 });
    }
    case "scheduleQuick":
      return quickScheduleModal(find("tasks"));
    case "applyQuickDay": {
      const [tid, d] = id.split("|");
      const t = state.tasks.find((x) => x.id === tid);
      if (!t) return;
      const prevDay = t.day, prevSample = !!t.sample;
      pushScopedUndo("Move " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (tx) { tx.day = prevDay; tx.sample = prevSample; }
      });
      mutateState("Move " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (!tx) return false;
        tx.day = d;
        tx.sample = false;
      });
      finish("Moved to " + fmt(d, { weekday: "short", day: "numeric" }), {
        undo: true,
      });
      return;
    }
    case "applyQuickTime": {
      const [tid, tm] = id.split("|");
      const t = state.tasks.find((x) => x.id === tid);
      if (!t) return;
      const prevTime = t.time, prevDay = t.day, prevSample = !!t.sample;
      const fallbackD = t.day || day;
      pushScopedUndo("Set time for " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (tx) { tx.time = prevTime; tx.day = prevDay; tx.sample = prevSample; }
      });
      mutateState("Set time for " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (!tx) return false;
        tx.time = tm;
        if (!tx.day) tx.day = fallbackD;
        tx.sample = false;
      });
      finish(tm ? "Time set · " + timeLabel(tm) : "Set to anytime", {
        undo: true,
      });
      return;
    }
    case "quickPlace": {
      const [tid, tm] = id.split("|");
      const t = state.tasks.find((x) => x.id === tid);
      if (!t) return;
      const targetDay = day;
      const prevTime = t.time, prevDay = t.day, prevSample = !!t.sample;
      pushScopedUndo("Schedule " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (tx) { tx.time = prevTime; tx.day = prevDay; tx.sample = prevSample; }
      });
      mutateState("Schedule " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (!tx) return false;
        tx.day = targetDay;
        tx.time = tm;
        tx.sample = false;
      });
      finish(`Scheduled · ${timeLabel(tm)}`, { undo: true });
      return;
    }
    case "nudgeTask": {
      const [tid, deltaStr] = id.split("|");
      const t = state.tasks.find((x) => x.id === tid);
      if (!t) return;
      const delta = Number(deltaStr);
      const prevTime = t.time, prevSample = !!t.sample;
      const base = parseTimeMinutes(t.time) ?? 9 * 60;
      const nextTime = formatMinutesTime(base + delta);
      pushScopedUndo("Shift " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (tx) { tx.time = prevTime; tx.sample = prevSample; }
      });
      mutateState("Shift " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (!tx) return false;
        tx.time = nextTime;
        tx.sample = false;
      });
      finish(`${t.title} · ${timeLabel(nextTime)}`, { undo: true });
      return;
    }
    case "shiftDay": {
      const [tid, dStr] = id.split("|");
      const t = state.tasks.find((x) => x.id === tid);
      if (!t) return;
      const prevDay = t.day, prevSample = !!t.sample;
      const nextDay = add(t.day || day, Number(dStr));
      pushScopedUndo("Move " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (tx) { tx.day = prevDay; tx.sample = prevSample; }
      });
      mutateState("Move " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (!tx) return false;
        tx.day = nextDay;
        tx.sample = false;
      });
      finish(`Moved to ${fmt(nextDay, { weekday: "short", day: "numeric" })}`, {
        undo: true,
      });
      return;
    }
    case "unscheduleTask": {
      const t = find("tasks");
      if (!t) return;
      const tid = t.id, prevDay = t.day, prevTime = t.time, prevSample = !!t.sample;
      pushScopedUndo("Unschedule " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (tx) { tx.day = prevDay; tx.time = prevTime; tx.sample = prevSample; }
      });
      mutateState("Unschedule " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (!tx) return false;
        tx.day = "";
        tx.time = "";
        tx.sample = false;
      });
      finish("Moved to unscheduled bucket", { undo: true });
      return;
    }
    case "grabTask": {
      const t = find("tasks");
      if (!t) return;
      if (kbGrab && kbGrab.id === t.id) {
        const changed =
          kbGrab.origDay !== t.day || kbGrab.origTime !== t.time;
        const tid = t.id;
        const origDay = kbGrab.origDay, origTime = kbGrab.origTime, origSample = kbGrab.origSample;
        const destDay = t.day, destTime = t.time;
        kbGrab = null;
        if (changed) {
          pushScopedUndo("Move " + t.title, (draft) => {
            const tx = draft.tasks.find((x) => x.id === tid);
            if (tx) { tx.day = origDay; tx.time = origTime; tx.sample = origSample; }
          });
          mutateState("Move " + t.title, (draft) => {
            const tx = draft.tasks.find((x) => x.id === tid);
            if (!tx) return false;
            tx.day = destDay;
            tx.time = destTime;
            tx.sample = false;
          });
        }
        render();
        if (changed) {
          notify(
            `Dropped · ${fmt(destDay, { weekday: "short", day: "numeric" })} ${timeLabel(destTime)}`,
            { undo: true },
          );
          announce(`Dropped ${t.title}`);
        } else {
          announce(`Released ${t.title}`);
        }
        $(`.gridMoveBtn[data-id="${tid}"]`)?.focus({ preventScroll: true });
        return;
      }
      kbGrab = {
        id: t.id,
        origDay: t.day,
        origTime: t.time,
        origSample: !!t.sample,
      };
      render();
      $(`.gridMoveBtn[data-id="${t.id}"]`)?.focus({ preventScroll: true });
      notify("Use arrow keys to move · Enter to drop · Esc to cancel");
      announce(
        `Grabbed ${t.title}. Use arrow keys to change day or time, Enter to drop, Escape to cancel.`,
      );
      return;
    }
    case "stats":
      return open(
        "Your daily glow",
        "<p>Each lit habit or tracker earns 20 XP (the first eight shine in the scene). Finishing a task earns 5 XP, and each Focus session earns 15 XP. Sample tasks don’t count.</p><p>Log a habit or a wellness entry to keep your daily streak going. Each habit also keeps its own protected rest days.</p>" +
          btn("garden", "View habits", "View habits", "soft"),
      );
    case "rest":
      return open(
        "Last night’s sleep",
        field(
          "Hours slept · quarter-hour steps",
          "sleep",
          getDay().sleep ?? 7,
          "number",
          'required min="0" max="12" step=".25"',
        ) + submit("Save sleep"),
        (v) => {
          const targetDay = day;
          const prevSleep = getDay().sleep ?? null;
          const nextSleep = +v.sleep;
          pushScopedUndo("Sleep log", (draft) => {
            const dd = (draft.days[targetDay] ??= {});
            if (prevSleep == null) delete dd.sleep;
            else dd.sleep = prevSleep;
          });
          mutateState("Sleep log", (draft) => {
            (draft.days[targetDay] ??= {}).sleep = nextSleep;
          });
          finish("Sleep logged", { undo: true });
        },
      );
    case "feel":
      return open(
        "How are you feeling?",
        `${faces(getDay().mood)}${moodTagsHtml(getDay().tags)}<div class="actions">${btn("note", "Write a note for today", icon("pen-line") + "Write a note", "soft")}${btn("close", "Done", "Done", "primary")}</div>`,
      );
    case "clear": {
      const removedTasks = structuredClone(state.tasks.filter((t) => t.sample));
      const removedHabits = structuredClone(state.habits.filter((h) => h.sample));
      pushScopedUndo("Remove sample entries", (draft) => {
        const haveT = new Set(draft.tasks.map((t) => t.id));
        const haveH = new Set(draft.habits.map((h) => h.id));
        for (const rt of removedTasks) if (!haveT.has(rt.id)) draft.tasks.push(structuredClone(rt));
        for (const rh of removedHabits) if (!haveH.has(rh.id)) draft.habits.push(structuredClone(rh));
      });
      mutateState("Remove sample entries", (draft) => {
        draft.tasks = draft.tasks.filter((t) => !t.sample);
        draft.habits = draft.habits.filter((h) => !h.sample);
      });
      finish("Removed untouched examples", { undo: true });
      return;
    }
    case "export": {
      const fullPayload = await store.exportPortableBackup();
      const anchor = document.createElement("a");
      anchor.href = URL.createObjectURL(
        new Blob([JSON.stringify(fullPayload)], { type: "application/json" }),
      );
      anchor.download = "daybloom-" + today() + ".json";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 8000);
      return;
    }
    case "import":
      return $("#restore").click();
    case "bucket":
      return editTask({ day: "" });
    case "newTask":
      return editTask({ day: id || day });
    case "editTask":
      return editTask(find("tasks"));
    case "check": {
      const t = find("tasks");
      if (!t) return;
      const tid = t.id, prevDone = !!t.done, prevSample = !!t.sample;
      const nextDone = !prevDone;
      pushScopedUndo((prevDone ? "Reopen " : "Complete ") + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (tx) { tx.done = prevDone; tx.sample = prevSample; }
      });
      mutateState((nextDone ? "Complete " : "Reopen ") + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (!tx) return false;
        tx.done = nextDone;
        tx.sample = false;
      });
      if (view === "today" && patchTaskInPlace(tid)) {
        notify(nextDone ? "Task completed" : "Task reopened", { undo: true });
        return;
      }
      finish(nextDone ? "Task completed" : "Task reopened", { undo: true });
      return;
    }
    case "newHabit":
    case "habit":
      return editHabit(find("habits"));
    case "past":
    case "log": {
      const [hid, d = day] = id.split("|");
      if (d > today()) return notify("Check in when the day arrives.");
      const h = state.habits.find((x) => x.id === hid);
      if (!h) return;
      const wasDone = h.days.includes(d);
      const prevSample = !!h.sample;
      pushScopedUndo((wasDone ? "Uncheck " : "Log ") + h.title, (draft) => {
        const hx = draft.habits.find((x) => x.id === hid);
        if (!hx) return;
        hx.days = wasDone
          ? hx.days.includes(d) ? hx.days : [...hx.days, d]
          : hx.days.filter((k) => k !== d);
        hx.sample = prevSample;
      });
      mutateState((wasDone ? "Uncheck " : "Log ") + h.title, (draft) => {
        const hx = draft.habits.find((x) => x.id === hid);
        if (!hx) return false;
        hx.days = wasDone
          ? hx.days.filter((k) => k !== d)
          : hx.days.includes(d) ? hx.days : [...hx.days, d];
        hx.sample = false;
      });
      if (view === "today" && a === "log" && syncTodayState(h.id)) {
        notify(wasDone ? `${h.title} unchecked` : `${h.title} logged`, {
          undo: true,
        });
        return;
      }
      const pos = window.scrollY;
      finish(wasDone ? `${h.title} unchecked` : `${h.title} logged`, {
        undo: true,
      });
      window.scrollTo(0, pos);
      return;
    }
    case "manageHabits":
      return manageHabits(id);
    case "saveWaterGoal": {
      const inp = $("#waterGoalInput");
      const nextGoal = Math.max(1, Math.min(24, Math.round(Number(inp?.value) || 8)));
      const curToday = today();
      const prevCfg = structuredClone(normalizeTrackerConfig(state.trackerConfig));
      const prevTodayGoal = state.days[curToday]?.waterGoal;
      const stampedDays = [];
      pushScopedUndo("Water goal", (draft) => {
        draft.trackerConfig = prevCfg;
        for (const [k, oldG] of stampedDays) {
          if (draft.days[k]) {
            if (oldG == null) delete draft.days[k].waterGoal;
            else draft.days[k].waterGoal = oldG;
          }
        }
        if (draft.days[curToday]) {
          if (prevTodayGoal == null) delete draft.days[curToday].waterGoal;
          else draft.days[curToday].waterGoal = prevTodayGoal;
        }
      });
      await mutateState("Water goal", (draft) => {
        const cfg = normalizeTrackerConfig(draft.trackerConfig);
        const oldGoal = cfg.waterGoal;
        for (const [k, rec] of Object.entries(draft.days)) {
          if (k < curToday && rec && rec.water != null && rec.waterGoal == null) {
            stampedDays.push([k, undefined]);
            rec.waterGoal = oldGoal;
          }
        }
        if (draft.days[curToday] && draft.days[curToday].water != null) {
          draft.days[curToday].waterGoal = nextGoal;
        }
        cfg.waterGoal = nextGoal;
        draft.trackerConfig = cfg;
      });
      render();
      manageHabits("water");
      notify(`Daily water goal · ${nextGoal} glasses`, { undo: true });
      return;
    }
    case "moveTrackerItem": {
      const splitAt = id.lastIndexOf("|");
      const itemKey = id.slice(0, splitAt);
      const dir = Number(id.slice(splitAt + 1));
      const { ordered } = resolveTrackerLayout(state);
      const idx = ordered.indexOf(itemKey);
      const dest = idx + dir;
      if (idx < 0 || dest < 0 || dest >= ordered.length) return;
      const prevOrder = [...ordered];
      const nextOrder = [...ordered];
      [nextOrder[idx], nextOrder[dest]] = [nextOrder[dest], nextOrder[idx]];
      pushScopedUndo("Reorder habits", (draft) => {
        const cfg = normalizeTrackerConfig(draft.trackerConfig);
        cfg.order = prevOrder;
        draft.trackerConfig = cfg;
      });
      await mutateState("Reorder habits", (draft) => {
        const cfg = normalizeTrackerConfig(draft.trackerConfig);
        cfg.order = nextOrder;
        draft.trackerConfig = cfg;
      });
      render();
      manageHabits();
      return;
    }
    case "toggleHideTracker": {
      if (id.startsWith("habit:")) {
        const hid = id.slice(6);
        const h = state.habits.find((x) => x.id === hid);
        if (!h) return;
        const wasHidden = !!(h.hidden || h.archived);
        pushScopedUndo((wasHidden ? "Show " : "Hide ") + h.title, (draft) => {
          const hx = draft.habits.find((x) => x.id === hid);
          if (hx) {
            hx.hidden = wasHidden;
            hx.archived = false;
          }
        });
        await mutateState((wasHidden ? "Show " : "Hide ") + h.title, (draft) => {
          const hx = draft.habits.find((x) => x.id === hid);
          if (!hx) return false;
          hx.hidden = !wasHidden;
          hx.archived = false;
        });
        render();
        if (modal.open) manageHabits();
        notify(wasHidden ? `${h.title} shown on Today` : `${h.title} hidden (streak saved)`, { undo: true });
        return;
      }
      if (id.startsWith("builtin:")) {
        const bType = id.slice(8);
        const bTitle = builtins[bType]?.[0] || bType;
        const prevHidden = [...normalizeTrackerConfig(state.trackerConfig).hidden];
        const isCurrentlyHidden = prevHidden.includes(id) || prevHidden.includes(bType);
        const nextHidden = isCurrentlyHidden
          ? prevHidden.filter((x) => x !== id && x !== bType)
          : [...prevHidden, id];
        pushScopedUndo((isCurrentlyHidden ? "Show " : "Hide ") + bTitle, (draft) => {
          const cfg = normalizeTrackerConfig(draft.trackerConfig);
          cfg.hidden = prevHidden;
          draft.trackerConfig = cfg;
        });
        await mutateState((isCurrentlyHidden ? "Show " : "Hide ") + bTitle, (draft) => {
          const cfg = normalizeTrackerConfig(draft.trackerConfig);
          cfg.hidden = nextHidden;
          draft.trackerConfig = cfg;
        });
        render();
        if (modal.open) manageHabits();
        notify(isCurrentlyHidden ? `${bTitle} shown on Today` : `${bTitle} hidden from Today`, { undo: true });
        return;
      }
      return;
    }
    case "pour":
    case "less": {
      const targetDay = day;
      const delta = a === "pour" ? 1 : -1;
      const curRec = state.days[targetDay] || {};
      const wGoal = waterGoalForDay(targetDay, curRec, state);
      const before = curRec.water || 0;
      const after = Math.min(99, Math.max(0, before + delta));
      if (after === before) return;
      const applied = after - before;
      const hadExplicitGoal = curRec.waterGoal != null;
      pushScopedUndo(a === "pour" ? "Pour glass" : "Remove glass", (draft) => {
        const dd = (draft.days[targetDay] ??= {});
        dd.water = Math.max(0, Math.min(99, (dd.water || 0) - applied));
        if (!hadExplicitGoal) delete dd.waterGoal;
      });
      mutateState(
        a === "pour" ? "Pour glass" : "Remove glass",
        (draft) => {
          const dd = (draft.days[targetDay] ??= {});
          dd.water = Math.min(99, Math.max(0, (dd.water || 0) + delta));
          if (dd.waterGoal == null) dd.waterGoal = waterGoalForDay(targetDay, dd, draft);
        },
        { waterDeltaDay: targetDay },
      );
      if (patchWaterInPlace(before, after)) {
        notify(
          after >= wGoal && before < wGoal
            ? `${wGoal} glasses reached · Lemon unlocked!`
            : `Water · ${after} / ${wGoal} glasses`,
          { undo: true },
        );
        return;
      }
      finish(`Water · ${after} / ${wGoal} glasses`, { undo: true });
      return;
    }
    case "mood": {
      const targetDay = day;
      const prevMood = getDay().mood ?? null;
      const nextMood = +id;
      pushScopedUndo("Mood check-in", (draft) => {
        const dd = (draft.days[targetDay] ??= {});
        if (prevMood == null) delete dd.mood;
        else dd.mood = prevMood;
      });
      mutateState("Mood check-in", (draft) => {
        (draft.days[targetDay] ??= {}).mood = nextMood;
      });
      if (modal.open) modal.close();
      if (view === "today") {
        patchMoodInPlace(nextMood);
        notify("Mood · " + moods[nextMood], { undo: true });
        return;
      }
      finish("Mood · " + moods[nextMood], { undo: true });
      return;
    }
    case "entry":
      day = id;
      render();
    case "note":
      return open(
        "A note for " + fmt(day),
        '<label>How did it feel?<textarea name="note" autofocus maxlength="1500">' +
          esc(getDay().note) +
          "</textarea></label>" +
          submit("Save note"),
        (v) => {
          const targetDay = day;
          const prevNote = getDay().note;
          const nextNote = v.note;
          pushScopedUndo("Journal note", (draft) => {
            const dd = (draft.days[targetDay] ??= {});
            if (prevNote == null) delete dd.note;
            else dd.note = prevNote;
          });
          mutateState("Journal note", (draft) => {
            (draft.days[targetDay] ??= {}).note = nextNote;
          });
          finish("Note saved", { undo: true });
        },
      );
    case "pages": {
      const input = $("#bookPageInput") || $("dialog [name=page]");
      const total = +($("dialog [name=total]")?.value || 1);
      const next = Math.min(total, (+input.value || 0) + Number(id));
      input.value = next;
      const pct = Math.min(100, Math.round((next / total) * 100));
      const countEl = $(".flipbook .bookCount");
      if (countEl) countEl.textContent = `${next} / ${total} pages`;
      const pctEl = $(".flipbook .bookPct");
      if (pctEl) pctEl.textContent = `${pct}%`;
      const bar = $(".flipbook .bookBar i");
      if (bar) bar.style.width = `${pct}%`;
      playPageTurnAnimation();
      return;
    }
    case "shuffleBookColor": {
      const inp = $("#bookColorInput");
      const bookEl = $("#modalBook3d");
      if (!inp || !bookEl) return;
      const cur = Number(inp.value) || 0;
      const next = (cur + 1 + Math.floor(Math.random() * (BOOK_PALETTES.length - 1))) % BOOK_PALETTES.length;
      inp.value = String(next);
      const p = BOOK_PALETTES[next];
      bookEl.style.setProperty("--b1", p.bg1);
      bookEl.style.setProperty("--b2", p.bg2);
      bookEl.style.setProperty("--bs1", p.sp1);
      bookEl.style.setProperty("--bs2", p.sp2);
      bookEl.style.setProperty("--bfoil", p.foil);
      return;
    }
    case "presetMin": {
      const mins = Number(id);
      const pgs = state.forecast?.pages ?? 15;
      const el = $("#minutes");
      if (el) el.value = String(mins);
      updateForecastUI(mins, pgs);
      mutateState("Update forecast", (draft) => {
        draft.forecast = { ...(draft.forecast || {}), minutes: mins };
      });
      return;
    }
    case "presetPage": {
      const pgs = Number(id);
      const mins = state.forecast?.minutes ?? 30;
      const el = $("#pages");
      if (el) el.value = String(pgs);
      updateForecastUI(mins, pgs);
      mutateState("Update forecast", (draft) => {
        draft.forecast = { ...(draft.forecast || {}), pages: pgs };
      });
      return;
    }
    case "petCat":
      return petMeadowCat();
    case "toggleMoodTag":
      return patchMoodTagInPlace(id);
    case "taskFilter":
      taskFilter = id === "priority" ? "priority" : "all";
      render();
      return;
    case "journalFilter":
      journalMoodFilter = id;
      render();
      return;
    case "shelfFilter":
      shelfFilter = id;
      render();
      return;
    case "newPriority":
      return editTask({ day, priority: "high" });
    case "cyclePriority": {
      const t = find("tasks");
      if (!t) return;
      const order = ["", "high", "medium", "low"];
      const tid = t.id, prevPrio = t.priority || "", prevSample = !!t.sample;
      const next = order[(order.indexOf(prevPrio) + 1) % order.length];
      pushScopedUndo("Set priority for " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (tx) { tx.priority = prevPrio; tx.sample = prevSample; }
      });
      mutateState("Set priority for " + t.title, (draft) => {
        const tx = draft.tasks.find((x) => x.id === tid);
        if (!tx) return false;
        tx.priority = next;
        tx.sample = false;
      });
      finish(next ? `${t.title} · ${PRIORITY_META[next][1]}` : `${t.title} · Normal priority`, { undo: true });
      return;
    }
    case "pomoToggle":
      return togglePomo();
    case "pomoMode":
      return setPomoMode(id);
    case "pomoReset":
      return resetPomo();
    case "pomoSkip":
      return completePomoSession(true);
    case "pomoSettings":
      return pomoSettings();
    case "applyTimerPreset": {
      const [f, s, l] = id.split("|");
      if ($("#pomoFocusInput")) $("#pomoFocusInput").value = f;
      if ($("#pomoShortInput")) $("#pomoShortInput").value = s;
      if ($("#pomoLongInput")) $("#pomoLongInput").value = l;
      return;
    }
    case "pomoSound": {
      const cur = getAudioPrefs();
      const wasActive = !cur.masterMute && cur.chimeEnabled && cur.volume > 0;
      const nextAudio = wasActive
        ? { ...cur, chimeEnabled: false }
        : { ...cur, masterMute: false, chimeEnabled: true, volume: cur.volume > 0.05 ? cur.volume : 0.65 };
      if (!nextAudio.chimeEnabled) audioMgr.stopAll();
      await mutateState("Audio chime setting", (draft) => {
        draft.audioPrefs = nextAudio;
      });
      if (nextAudio.chimeEnabled) playSoftSound("bell");
      render();
      notify(nextAudio.chimeEnabled ? "Focus chime enabled" : "Focus chime muted");
      return;
    }
    case "testSound": {
      const kind = id === "cat" ? "cat" : "bell";
      const res = await playSoftSound(kind, { forcePreview: true });
      notify(
        res.played
          ? kind === "cat"
            ? "Previewed Meadow cat cue"
            : "Previewed Focus chime"
          : "Audio blocked by browser until gesture",
      );
      return;
    }
    case "breatheDur":
      return;
    case "addBook":
      return addBook();
    case "book":
      return id ? editBook(find("books")) : addBook();
    case "applySwUpdate":
      if (swWaitingWorker) {
        swReloadApproved = true;
        swWaitingWorker.postMessage({ type: "SKIP_WAITING" });
      }
      return;
    case "setActiveBook": {
      const bx = find("books");
      if (!bx) return;
      const prevActive = state.activeBookId || "";
      pushScopedUndo("Set active book", (draft) => {
        draft.activeBookId = prevActive;
      });
      await mutateState("Set active book", (draft) => {
        draft.activeBookId = bx.id;
      });
      if (modal.open) {
        const pinBtn = $("dialog .bookActiveToggle");
        if (pinBtn) {
          const badge = document.createElement("span");
          badge.className = "bookCurrentBadge";
          badge.innerHTML = `${icon("star")}Current active read`;
          pinBtn.replaceWith(badge);
          draw();
        }
        render();
      } else {
        render();
      }
      notify(`Active read · ${bx.title}`, { undo: true });
      return;
    }
    case "closeCelebrate":
      $("#celebrateOverlay")?.remove();
      return;
    case "visionMode":
      mutateState("Vision layout", (draft) => {
        draft.visionMode = id;
      });
      finish();
      return;
    case "toggleMilestone": {
      const [gid, idxStr] = id.split("|");
      const g = state.goals.find((x) => x.id === gid);
      if (!g) return;
      const prevMs = goalMilestones(g).map((m) => ({ ...m }));
      const prevStep = g.step || "";
      const idx = Number(idxStr);
      if (!prevMs[idx]) return;
      const nextDone = !prevMs[idx].done;
      const nextMs = prevMs.map((m, i) => (i === idx ? { ...m, done: nextDone } : m));
      pushScopedUndo("Toggle milestone", (draft) => {
        const gx = draft.goals.find((x) => x.id === gid);
        if (gx) { gx.milestones = prevMs; gx.step = prevStep; }
      });
      mutateState("Toggle milestone", (draft) => {
        const gx = draft.goals.find((x) => x.id === gid);
        if (!gx) return false;
        gx.milestones = nextMs;
        gx.step = nextMs[0]?.text || gx.step || "";
      });
      const allDone = nextMs.length > 0 && nextMs.every((m) => m.done);
      finish(nextDone ? "Milestone complete!" : "Milestone reopened", {
        undo: true,
      });
      if (allDone) showCelebration(g.title, "Every milestone reached. Quiet consistency wins.");
      return;
    }
    case "goal":
      return editGoal(find("goals"));
    case "expense":
      return editExpense(find("expenses"));
    case "budget":
      return open(
        "Monthly budget",
        field(
          "Monthly limit in ₹ · 0 to disable",
          "budget",
          state.budget,
          "number",
          'required min="0" step=".01"',
        ) + submit(),
        (v) => {
          const prevBudget = state.budget;
          const nextBudget = +v.budget;
          pushScopedUndo("Update budget", (draft) => {
            draft.budget = prevBudget;
          });
          mutateState("Update budget", (draft) => {
            draft.budget = nextBudget;
          });
          finish("Budget updated", { undo: true });
        },
      );
    case "breathe":
      return breathe();
    default:
      return navigate(a);
  }
  const pos = window.scrollY;
  finish();
  window.scrollTo(0, pos);
});

document.addEventListener("keydown", (e) => {
  // Keyboard drag-and-drop sensor for Time Grid (dnd-kit inspired)
  if (kbGrab && view === "week" && weekMode() === "grid") {
    const t = state.tasks.find((x) => x.id === kbGrab.id);
    if (!t) {
      kbGrab = null;
      return;
    }
    const step = snap15() ? 15 : 5;
    if (e.key === "Escape") {
      e.preventDefault();
      t.day = kbGrab.origDay;
      t.time = kbGrab.origTime;
      t.sample = kbGrab.origSample;
      const tid = t.id;
      kbGrab = null;
      render();
      $(`.gridMoveBtn[data-id="${tid}"]`)?.focus({ preventScroll: true });
      announce("Move cancelled");
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const tid = t.id;
      const origDay = kbGrab.origDay, origTime = kbGrab.origTime, origSample = kbGrab.origSample;
      const destDay = t.day, destTime = t.time;
      const changed = origDay !== destDay || origTime !== destTime;
      kbGrab = null;
      if (changed) {
        pushScopedUndo("Move " + t.title, (draft) => {
          const tx = draft.tasks.find((x) => x.id === tid);
          if (tx) { tx.day = origDay; tx.time = origTime; tx.sample = origSample; }
        });
        mutateState("Move " + t.title, (draft) => {
          const tx = draft.tasks.find((x) => x.id === tid);
          if (!tx) return false;
          tx.day = destDay;
          tx.time = destTime;
          tx.sample = false;
        });
      }
      render();
      $(`.gridMoveBtn[data-id="${tid}"]`)?.focus({ preventScroll: true });
      if (changed) {
        notify(
          `Moved · ${fmt(destDay, { weekday: "short", day: "numeric" })} ${timeLabel(destTime)}`,
          { undo: true },
        );
      }
      announce(`Dropped ${t.title}`);
      return;
    }
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      const startMon = monday(day);
      const endSun = add(startMon, 6);
      if (e.key === "ArrowLeft" && t.day > startMon) t.day = add(t.day, -1);
      if (e.key === "ArrowRight" && t.day < endSun) t.day = add(t.day, 1);
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        const cur = parseTimeMinutes(t.time) ?? 9 * 60;
        const next = Math.max(
          0,
          Math.min(23 * 60 + 45, cur + (e.key === "ArrowDown" ? step : -step)),
        );
        t.time = formatMinutesTime(next);
      }
      t.sample = false;
      render();
      $(`.gridMoveBtn[data-id="${t.id}"]`)?.focus({ preventScroll: true });
      announce(
        `${t.title} moved to ${fmt(t.day, { weekday: "long", day: "numeric" })} at ${timeLabel(t.time)}`,
      );
      return;
    }
  }

  const inField = ["INPUT", "TEXTAREA", "SELECT"].includes(
    document.activeElement?.tagName,
  );
  if (e.key === "/" && !modal.open && !inField) {
    e.preventDefault();
    showCapture();
  }
  if (
    (e.ctrlKey || e.metaKey) &&
    !e.shiftKey &&
    e.key.toLowerCase() === "z" &&
    !modal.open &&
    !inField
  ) {
    if (undoStack.length) {
      e.preventDefault();
      performUndo();
    }
  }
});

await Promise.all([sync.init(), gdriveSync.init()]);
state = store.getState();
await reconcilePomo();
applyMode();
render();
updateRailSyncBadge();

if (typeof window !== "undefined") {
  window.__daybloom = {
    store,
    sync,
    gdriveSync,
    getActiveSync: getActiveSyncEngine,
    getState: () => state,
    openDevServerConfig,
  };
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (swReloadApproved) location.reload();
  });
  navigator.serviceWorker
    .register("./sw.js")
    .then((reg) => {
      const announceUpdate = (worker) => {
        if (!worker || !navigator.serviceWorker.controller) return;
        swWaitingWorker = worker;
        showToastNow("App update ready", { updateWorker: true });
      };
      if (reg.waiting) announceUpdate(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const next = reg.installing;
        if (!next) return;
        next.addEventListener("statechange", () => {
          if (next.state === "installed" && navigator.serviceWorker.controller) {
            announceUpdate(next);
          }
        });
      });
    })
    .catch(() => notify("Offline mode unavailable in this browser."));
}
