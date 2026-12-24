/**
 * Centralized Web Audio manager for Daybloom.
 * Handles autoplay/user-gesture unlock, suspended/interrupted context recovery,
 * active voice deduplication, visibility suspend cleanup, and persisted mute prefs.
 * Note: Zero bundled music/ambience audio tracks exist in dist/; only soft Web Audio
 * focus chimes and meadow cat feedback cues are synthesized on user interaction.
 */
export function createAudioManager({ getPrefs = () => ({}) } = {}) {
  let ctx = null;
  let mutedByVis = false;
  const activeVoices = new Set();

  function supported() {
    return typeof window !== "undefined" && !!(window.AudioContext || window.webkitAudioContext);
  }

  function ensureContext() {
    if (!supported()) return null;
    if (!ctx || ctx.state === "closed") {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      ctx = new Ctor();
    }
    return ctx;
  }

  function stopAll() {
    for (const voice of [...activeVoices]) {
      try {
        voice.gain.gain.cancelScheduledValues(0);
        voice.gain.gain.setValueAtTime(0.0001, ctx ? ctx.currentTime : 0);
        voice.osc.stop();
        voice.osc.disconnect();
        voice.gain.disconnect();
      } catch {
        // Ignore already stopped oscillators
      }
      activeVoices.delete(voice);
    }
  }

  async function resumeIfNeeded(audioCtx) {
    if (!audioCtx) return false;
    if (audioCtx.state === "running") return true;
    try {
      await audioCtx.resume();
      return audioCtx.state === "running";
    } catch {
      return false;
    }
  }

  function normalizePrefs() {
    const p = getPrefs() || {};
    const vol = Number(p.volume);
    return {
      masterMute: Boolean(p.masterMute),
      chimeEnabled: p.chimeEnabled !== false,
      sfxEnabled: p.sfxEnabled !== false,
      ambienceEnabled: false,
      volume: Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : 0.65,
    };
  }

  function canPlay(kind, { forcePreview = false } = {}) {
    if (mutedByVis && !forcePreview) return false;
    const prefs = normalizePrefs();
    if (prefs.masterMute && !forcePreview) return false;
    if (prefs.volume <= 0.005) return false;
    if (forcePreview) return true;
    if (kind === "cat") return prefs.sfxEnabled;
    if (kind === "bell") return prefs.chimeEnabled;
    return false;
  }

  async function playCue(kind = "bell", { forcePreview = false } = {}) {
    if (!canPlay(kind, { forcePreview })) return { played: false, reason: "muted" };
    const audioCtx = ensureContext();
    if (!audioCtx) return { played: false, reason: "unsupported" };

    const ready = await resumeIfNeeded(audioCtx);
    if (!ready) return { played: false, reason: "suspended" };

    const prefs = normalizePrefs();
    const masterGain = Math.max(0.05, Math.min(1, prefs.volume));

    // Prevent overlapping duplicate voices on rapid triggers
    stopAll();

    try {
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      const voice = { osc, gain };
      activeVoices.add(voice);
      const durMs = kind === "cat" ? 260 : 1520;
      const cleanup = () => {
        activeVoices.delete(voice);
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {}
      };
      osc.onended = cleanup;

      if (kind === "cat") {
        osc.type = "triangle";
        osc.frequency.setValueAtTime(420, now);
        osc.frequency.exponentialRampToValueAtTime(660, now + 0.11);
        osc.frequency.exponentialRampToValueAtTime(520, now + 0.2);
        gain.gain.setValueAtTime(0.0005, now);
        gain.gain.linearRampToValueAtTime(0.065 * masterGain, now + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.24);
        osc.start(now);
        osc.stop(now + 0.25);
      } else {
        osc.type = "sine";
        osc.frequency.setValueAtTime(528, now);
        osc.frequency.exponentialRampToValueAtTime(524, now + 1.3);
        gain.gain.setValueAtTime(0.0005, now);
        gain.gain.linearRampToValueAtTime(0.11 * masterGain, now + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0005, now + 1.45);
        osc.start(now);
        osc.stop(now + 1.5);
      }

      setTimeout(cleanup, durMs + 250);
      return { played: true, reason: "ok" };
    } catch {
      return { played: false, reason: "error" };
    }
  }

  function handleVisibility() {
    if (typeof document === "undefined") return;
    if (document.visibilityState === "hidden") {
      mutedByVis = true;
      stopAll();
      if (ctx && ctx.state === "running") {
        ctx.suspend().catch(() => {});
      }
    } else {
      mutedByVis = false;
    }
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibility);
  }

  return {
    playCue,
    stopAll,
    getStatus: () => ({
      supported: supported(),
      contextState: ctx ? ctx.state : "idle",
      hasMusicAssets: false,
      activeVoices: activeVoices.size,
      prefs: normalizePrefs(),
    }),
    dispose: () => {
      stopAll();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
      if (ctx && ctx.state !== "closed") {
        ctx.close().catch(() => {});
      }
      ctx = null;
    },
  };
}
