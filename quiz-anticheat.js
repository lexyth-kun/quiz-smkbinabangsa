/**
 * ProctorGuard Anti-Cheat Engine for SMK Bina Bangsa Quiz Arena
 * Detects:
 * - Tab switching / Home screen / Screen off (visibilitychange + pagehide)
 * - Recent Apps / App Switcher / Floating apps / Alt+Tab (window blur + hasFocus watchdog)
 * - Split-screen / Window shrink / Exit Fullscreen (fullscreenchange + viewport ratio monitor)
 * - Duplicate tab opening (BroadcastChannel + storage heartbeat)
 * - Copy/Cut/ContextMenu/Selection & DevTools/PrintScreen shortcuts
 *
 * Policy: Episode-coalesced strikes so 1 real action = 1 strike.
 * 2 warnings + real-time teacher log; 3rd strike locks screen until teacher unlocks.
 */
(function (global) {
  "use strict";

  const ProctorGuard = {
    active: false,
    pin: "",
    playerId: "",
    requireFullscreen: true,
    hadFullscreen: false,
    baselineWidth: 0,
    baselineHeight: 0,
    focusTimer: null,
    tabId: "tab_" + Math.random().toString(36).slice(2, 10) + "_" + Date.now(),
    channel: null,
    suppressUntil: 0,

    // Episode coalescing state
    inEpisode: false,
    episodeStartedAt: 0,
    episodeTypes: new Set(),
    episodeLabels: new Set(),
    episodeReported: false,
    episodeReportTimer: null,

    onStrike: null,       // async ({ type, label, awayMs, countAsStrike }) => void
    onCurtainChange: null // (concealed: boolean, headline: string) => void
  };

  function isTextEntryFocused() {
    const el = document.activeElement;
    if (!el) return false;
    const tag = (el.tagName || "").toUpperCase();
    return (
      (tag === "INPUT" && ["text", "email", "search", "number"].includes((el.type || "text").toLowerCase())) ||
      tag === "TEXTAREA"
    );
  }

  function setCurtain(concealed, headline) {
    if (typeof ProctorGuard.onCurtainChange === "function") {
      ProctorGuard.onCurtainChange(Boolean(concealed), headline || "");
    }
  }

  function flushEpisodeReport() {
    if (!ProctorGuard.inEpisode || ProctorGuard.episodeReported) return;
    ProctorGuard.episodeReported = true;
    if (ProctorGuard.episodeReportTimer) {
      clearTimeout(ProctorGuard.episodeReportTimer);
      ProctorGuard.episodeReportTimer = null;
    }

    const types = Array.from(ProctorGuard.episodeTypes);
    const labels = Array.from(ProctorGuard.episodeLabels);
    const awayMs = Math.max(0, Date.now() - ProctorGuard.episodeStartedAt);

    if (typeof ProctorGuard.onStrike === "function") {
      ProctorGuard.onStrike({
        type: types.join("+") || "focus_lost",
        label: labels.join(" + ") || "Keluar dari fokus layar kuis",
        awayMs,
        countAsStrike: true
      });
    }
  }

  function recordEpisodeSignal(type, label, immediateFlush) {
    if (!ProctorGuard.active) return;
    if (Date.now() < ProctorGuard.suppressUntil) return;

    setCurtain(true, label);

    if (!ProctorGuard.inEpisode) {
      ProctorGuard.inEpisode = true;
      ProctorGuard.episodeStartedAt = Date.now();
      ProctorGuard.episodeTypes = new Set([type]);
      ProctorGuard.episodeLabels = new Set([label]);
      ProctorGuard.episodeReported = false;

      if (immediateFlush) {
        flushEpisodeReport();
      } else {
        // Wait 450ms to coalesce blur + visibilitychange + fullscreenchange from a single gesture
        ProctorGuard.episodeReportTimer = setTimeout(() => {
          flushEpisodeReport();
        }, 450);
      }
    } else {
      ProctorGuard.episodeTypes.add(type);
      ProctorGuard.episodeLabels.add(label);
      if (immediateFlush && !ProctorGuard.episodeReported) {
        flushEpisodeReport();
      }
    }
  }

  function acknowledgeAndRearm() {
    ProctorGuard.suppressUntil = Date.now() + 1400;
    ProctorGuard.inEpisode = false;
    ProctorGuard.episodeReported = false;
    ProctorGuard.episodeTypes.clear();
    ProctorGuard.episodeLabels.clear();
    if (ProctorGuard.episodeReportTimer) {
      clearTimeout(ProctorGuard.episodeReportTimer);
      ProctorGuard.episodeReportTimer = null;
    }
    setCurtain(false, "");
    captureBaselineViewport();
  }

  function captureBaselineViewport() {
    ProctorGuard.baselineWidth = Math.max(window.innerWidth || 0, 1);
    ProctorGuard.baselineHeight = Math.max(window.innerHeight || 0, 1);
    ProctorGuard.baselinePortrait = (window.innerHeight || 0) >= (window.innerWidth || 0);
  }

  // --------------------------------------------------------------------------
  // DOM & WINDOW LISTENERS
  // --------------------------------------------------------------------------
  function handleVisibilityChange() {
    if (!ProctorGuard.active) return;
    if (document.hidden || document.visibilityState === "hidden") {
      recordEpisodeSignal(
        "tab_hidden",
        "Keluar Tab Browser / Menekan Tombol Home / Layar Utama",
        false
      );
    } else if (ProctorGuard.inEpisode && !ProctorGuard.episodeReported) {
      flushEpisodeReport();
    }
  }

  function handleWindowBlur() {
    if (!ProctorGuard.active) return;
    recordEpisodeSignal(
      "app_blur",
      "Membuka Recent Apps / Pindah ke Aplikasi Lain / Jendela Mengambang",
      false
    );
  }

  function handlePageHide() {
    if (!ProctorGuard.active) return;
    recordEpisodeSignal(
      "page_hide",
      "Keluar dari Aplikasi Browser (Home / Pindah Aplikasi)",
      true
    );
  }

  function handleFullscreenChange() {
    if (!ProctorGuard.active) return;
    if (document.fullscreenElement) {
      ProctorGuard.hadFullscreen = true;
      captureBaselineViewport();
      return;
    }
    if (ProctorGuard.hadFullscreen) {
      recordEpisodeSignal(
        "exit_fullscreen",
        "Keluar dari Mode Layar Penuh (Fullscreen)",
        false
      );
    }
  }

  function handleOrientationReset() {
    if (!ProctorGuard.active) return;
    ProctorGuard.suppressUntil = Date.now() + 900;
    setTimeout(captureBaselineViewport, 350);
  }

  function handleResizeCheck() {
    if (!ProctorGuard.active) return;
    if (Date.now() < ProctorGuard.suppressUntil) return;

    const w = window.innerWidth;
    const h = window.innerHeight;
    const isPortraitNow = h >= w;

    // Ignore natural phone rotation (portrait <-> landscape)
    if (typeof ProctorGuard.baselinePortrait === "boolean" && isPortraitNow !== ProctorGuard.baselinePortrait) {
      captureBaselineViewport();
      return;
    }

    const baseW = ProctorGuard.baselineWidth || w;
    const baseH = ProctorGuard.baselineHeight || h;
    const screenW = (window.screen && window.screen.availWidth) || baseW;

    const widthShrink = (baseW > 0 && w / baseW < 0.76) || (screenW >= 900 && w / screenW < 0.72);
    // Exempt mobile virtual keyboard & minor iOS/Android address-bar height changes
    const heightShrink = !isTextEntryFocused() && baseH > 0 && h / baseH < 0.62;

    if (widthShrink || heightShrink) {
      recordEpisodeSignal(
        "viewport_shrink",
        "Memperkecil Layar / Membuka Split-Screen (Layar Belah)",
        false
      );
    }
  }

  function handleKeydownGuard(e) {
    if (!ProctorGuard.active) return;
    const key = (e.key || "").toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    const shift = e.shiftKey;

    if (key === "printscreen") {
      e.preventDefault();
      recordEpisodeSignal("screenshot_key", "Menekan Tombol Tangkapan Layar (PrintScreen)", true);
      return;
    }

    if (
      e.key === "F12" ||
      (ctrl && shift && ["i", "j", "c"].includes(key)) ||
      (ctrl && key === "u")
    ) {
      e.preventDefault();
      recordEpisodeSignal("devtools_shortcut", "Membuka Pintasan Inspeksi / Developer Tools", true);
      return;
    }

    if (ctrl && ["c", "x", "p", "s"].includes(key) && !isTextEntryFocused()) {
      e.preventDefault();
      if (typeof ProctorGuard.onStrike === "function") {
        ProctorGuard.onStrike({
          type: "blocked_copy_shortcut",
          label: "Mencoba Menyalin atau Menyimpan Halaman Soal (" + key.toUpperCase() + ")",
          awayMs: 0,
          countAsStrike: false
        });
      }
    }
  }

  function handleClipboardBlock(e) {
    if (!ProctorGuard.active) return;
    if (isTextEntryFocused()) return;
    e.preventDefault();
  }

  function handleContextMenu(e) {
    if (!ProctorGuard.active) return;
    e.preventDefault();
  }

  function setupMultiTabGuard(pin, playerId) {
    teardownMultiTabGuard();
    const chanName = `bb_quiz_guard_${pin}_${playerId}`;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        ProctorGuard.channel = new BroadcastChannel(chanName);
        ProctorGuard.channel.onmessage = msg => {
          if (!ProctorGuard.active) return;
          const d = msg && msg.data;
          if (d && d.tabId && d.tabId !== ProctorGuard.tabId && d.type === "CLAIM_ACTIVE") {
            recordEpisodeSignal(
              "duplicate_tab",
              "Membuka Tab Kuis Ganda pada Browser yang Sama",
              true
            );
          }
        };
        ProctorGuard.channel.postMessage({ type: "CLAIM_ACTIVE", tabId: ProctorGuard.tabId });
      }
    } catch (e) {
      ProctorGuard.channel = null;
    }
  }

  function teardownMultiTabGuard() {
    if (ProctorGuard.channel) {
      try {
        ProctorGuard.channel.close();
      } catch (e) {}
      ProctorGuard.channel = null;
    }
  }

  function handleWindowFocus() {
    if (!ProctorGuard.active) return;
    ProctorGuard.sawFocus = true;
  }

  function startWatchdog() {
    stopWatchdog();
    ProctorGuard.sawFocus = typeof document.hasFocus === "function" ? document.hasFocus() : false;
    ProctorGuard.focusTimer = setInterval(() => {
      if (!ProctorGuard.active) return;
      if (Date.now() < ProctorGuard.suppressUntil) return;
      if (typeof document.hasFocus === "function") {
        if (document.hasFocus()) {
          ProctorGuard.sawFocus = true;
        } else if (ProctorGuard.sawFocus) {
          ProctorGuard.sawFocus = false;
          recordEpisodeSignal(
            "unfocused_window",
            "Layar Kuis Kehilangan Fokus (Recent Apps / Aplikasi Mengambang / Notifikasi)",
            false
          );
        }
      }
    }, 300);
  }

  function stopWatchdog() {
    if (ProctorGuard.focusTimer) {
      clearInterval(ProctorGuard.focusTimer);
      ProctorGuard.focusTimer = null;
    }
  }

  async function requestFullscreenSafe() {
    ProctorGuard.suppressUntil = Date.now() + 1200;
    const el = document.documentElement;
    if (!el) return false;
    try {
      if (!document.fullscreenElement && typeof el.requestFullscreen === "function") {
        await el.requestFullscreen();
      }
      if (document.fullscreenElement) {
        ProctorGuard.hadFullscreen = true;
      }
      captureBaselineViewport();
      return Boolean(document.fullscreenElement);
    } catch (e) {
      captureBaselineViewport();
      return false;
    }
  }

  function arm(options) {
    const opts = options || {};
    if (ProctorGuard.active) disarm();

    ProctorGuard.pin = String(opts.pin || "");
    ProctorGuard.playerId = String(opts.playerId || "");
    ProctorGuard.requireFullscreen = opts.requireFullscreen !== false;
    ProctorGuard.hadFullscreen = Boolean(document.fullscreenElement);
    ProctorGuard.onStrike = opts.onStrike || null;
    ProctorGuard.onCurtainChange = opts.onCurtainChange || null;
    ProctorGuard.inEpisode = false;
    ProctorGuard.episodeReported = false;
    ProctorGuard.suppressUntil = Date.now() + 900;
    ProctorGuard.active = true;

    captureBaselineViewport();
    document.body.classList.add("proctor-armed");

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("pagehide", handlePageHide);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    window.addEventListener("orientationchange", handleOrientationReset);
    window.addEventListener("resize", handleResizeCheck);
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", handleResizeCheck);
    }
    document.addEventListener("keydown", handleKeydownGuard, true);
    document.addEventListener("copy", handleClipboardBlock, true);
    document.addEventListener("cut", handleClipboardBlock, true);
    document.addEventListener("contextmenu", handleContextMenu, true);

    setupMultiTabGuard(ProctorGuard.pin, ProctorGuard.playerId);
    startWatchdog();
  }

  function disarm() {
    ProctorGuard.active = false;
    ProctorGuard.inEpisode = false;
    ProctorGuard.episodeReported = false;
    if (ProctorGuard.episodeReportTimer) {
      clearTimeout(ProctorGuard.episodeReportTimer);
      ProctorGuard.episodeReportTimer = null;
    }
    document.body.classList.remove("proctor-armed");
    setCurtain(false, "");

    document.removeEventListener("visibilitychange", handleVisibilityChange);
    window.removeEventListener("blur", handleWindowBlur);
    window.removeEventListener("pagehide", handlePageHide);
    document.removeEventListener("fullscreenchange", handleFullscreenChange);
    window.removeEventListener("orientationchange", handleOrientationReset);
    window.removeEventListener("resize", handleResizeCheck);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener("resize", handleResizeCheck);
    }
    document.removeEventListener("keydown", handleKeydownGuard, true);
    document.removeEventListener("copy", handleClipboardBlock, true);
    document.removeEventListener("cut", handleClipboardBlock, true);
    document.removeEventListener("contextmenu", handleContextMenu, true);

    teardownMultiTabGuard();
    stopWatchdog();
  }

  global.ProctorGuard = {
    arm,
    disarm,
    acknowledgeAndRearm,
    requestFullscreenSafe,
    isArmed: () => ProctorGuard.active
  };
})(typeof window !== "undefined" ? window : globalThis);
