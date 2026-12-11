/**
 * RuangKuis Audio Studio Engine (Lo-Fi Smooth Jazz + Tactile UI Foley SFX)
 * Zero external MP3 dependencies, zero network/CDN latency for 1,000++ concurrent students.
 * Synthesizes warm Fender Rhodes jazz voicings, mellow upright bass, whisper-soft
 * brushed swing percussion, and tailored tactile click/chime effects for every button.
 */
(function (global) {
  "use strict";

  const LS_SFX = "rk_sound_v2";
  const LS_MUSIC = "rk_music_v1";

  // Warm 8-bar Lo-Fi Jazz chord progression (Dm9 -> G13 -> Cmaj9 -> Am9 -> Fmaj9 -> Em7 -> Dm9 -> G9sus4)
  const CHORD_BARS = [
    { bass: 73.42, fifth: 110.0, notes: [146.83, 261.63, 329.63, 349.23, 440.0], mel: [523.25, 659.25, 587.33] },
    { bass: 98.0,  fifth: 146.83, notes: [196.0, 246.94, 329.63, 349.23, 440.0], mel: [587.33, 659.25, 493.88] },
    { bass: 65.41, fifth: 98.0,   notes: [130.81, 246.94, 293.66, 329.63, 392.0], mel: [523.25, 587.33, 659.25] },
    { bass: 110.0, fifth: 164.81, notes: [164.81, 246.94, 261.63, 329.63, 392.0], mel: [493.88, 523.25, 659.25] },
    { bass: 87.31, fifth: 130.81, notes: [174.61, 261.63, 329.63, 392.0, 440.0], mel: [523.25, 659.25, 783.99] },
    { bass: 82.41, fifth: 123.47, notes: [164.81, 246.94, 293.66, 329.63, 392.0], mel: [587.33, 493.88, 523.25] },
    { bass: 73.42, fifth: 110.0,  notes: [146.83, 261.63, 329.63, 349.23, 440.0], mel: [523.25, 587.33, 440.0] },
    { bass: 98.0,  fifth: 146.83, notes: [196.0, 261.63, 293.66, 349.23, 440.0], mel: [587.33, 523.25, 493.88] }
  ];

  const OPTION_SCALE = [523.25, 587.33, 659.25, 783.99, 880.0]; // C5 D5 E5 G5 A5
  const BPM = 74;
  const BEAT_SEC = 60 / BPM;
  const BAR_MS = Math.round(BEAT_SEC * 4 * 1000);

  const engine = {
    ctx: null,
    musicMaster: null,
    musicFilter: null,
    musicDelay: null,
    sfxMaster: null,
    noiseBuffer: null,
    sfxOn: true,
    musicOn: true,
    musicPlaying: false,
    barIdx: 0,
    loopTimer: null,
    duckTimer: null,
    unlocked: false,
    lastClickSfxAt: 0,
    listeners: new Set()
  };

  function loadPrefs() {
    try {
      const s = localStorage.getItem(LS_SFX);
      if (s === "off") engine.sfxOn = false;
      const m = localStorage.getItem(LS_MUSIC);
      if (m === "off") engine.musicOn = false;
    } catch (e) {}
  }

  function savePrefs() {
    try {
      localStorage.setItem(LS_SFX, engine.sfxOn ? "on" : "off");
      localStorage.setItem(LS_MUSIC, engine.musicOn ? "on" : "off");
    } catch (e) {}
  }

  function notify() {
    engine.listeners.forEach(fn => {
      try {
        fn({ sfxOn: engine.sfxOn, musicOn: engine.musicOn, musicPlaying: engine.musicPlaying });
      } catch (e) {}
    });
  }

  function ensureContext() {
    const AudioCtx = global.AudioContext || global.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!engine.ctx) {
      engine.ctx = new AudioCtx();

      // Master SFX bus
      engine.sfxMaster = engine.ctx.createGain();
      engine.sfxMaster.gain.value = 0.72;
      engine.sfxMaster.connect(engine.ctx.destination);

      // Warm Lo-Fi Jazz Master bus with gentle low-pass + mellow room delay
      engine.musicMaster = engine.ctx.createGain();
      engine.musicMaster.gain.value = 0.0001;

      engine.musicFilter = engine.ctx.createBiquadFilter();
      engine.musicFilter.type = "lowpass";
      engine.musicFilter.frequency.value = 1180;
      engine.musicFilter.Q.value = 0.7;

      const delay = engine.ctx.createDelay(0.5);
      delay.delayTime.value = 0.24;
      const delayFb = engine.ctx.createGain();
      delayFb.gain.value = 0.22;
      const delayWet = engine.ctx.createGain();
      delayWet.gain.value = 0.24;

      engine.musicFilter.connect(engine.musicMaster);
      engine.musicFilter.connect(delay);
      delay.connect(delayFb);
      delayFb.connect(delay);
      delay.connect(delayWet);
      delayWet.connect(engine.musicMaster);
      engine.musicMaster.connect(engine.ctx.destination);
      engine.musicDelay = delay;

      // Short filtered white-noise buffer for whisper-soft brushed jazz hi-hat
      const sampleRate = engine.ctx.sampleRate;
      const len = Math.floor(sampleRate * 0.12);
      const buf = engine.ctx.createBuffer(1, len, sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleRate * 0.025));
      }
      engine.noiseBuffer = buf;
    }

    if (engine.ctx.state === "suspended") {
      engine.ctx.resume().catch(() => {});
    }
    return engine.ctx;
  }

  // Warm Fender Rhodes electric piano voice
  function triggerRhodesNote(ctx, freq, startTime, duration, velocity) {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(velocity, startTime + 0.025);
    gain.gain.exponentialRampToValueAtTime(velocity * 0.42, startTime + duration * 0.45);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    // Warm fundamental sine
    const osc1 = ctx.createOscillator();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(freq, startTime);

    // Soft electric piano tine overtone (2x harmonic, fast decay)
    const osc2 = ctx.createOscillator();
    const tineGain = ctx.createGain();
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(freq * 2, startTime);
    tineGain.gain.setValueAtTime(velocity * 0.2, startTime);
    tineGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.28);

    osc1.connect(gain);
    osc2.connect(tineGain);
    tineGain.connect(gain);
    gain.connect(engine.musicFilter);

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + duration + 0.06);
    osc2.stop(startTime + 0.32);
  }

  // Mellow upright jazz bass pluck
  function triggerBassNote(ctx, freq, startTime, duration, velocity) {
    const osc = ctx.createOscillator();
    const filt = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, startTime);
    filt.type = "lowpass";
    filt.frequency.value = 240;

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(velocity, startTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(filt);
    filt.connect(gain);
    gain.connect(engine.musicMaster);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.05);
  }

  // Whisper-soft brushed jazz ride/hi-hat
  function triggerBrushTick(ctx, startTime, velocity) {
    if (!engine.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = engine.noiseBuffer;

    const hp = ctx.createBiquadFilter();
    hp.type = "bandpass";
    hp.frequency.value = 5400;
    hp.Q.value = 1.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(velocity, startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.075);

    src.connect(hp);
    hp.connect(gain);
    gain.connect(engine.musicMaster);
    src.start(startTime);
    src.stop(startTime + 0.09);
  }

  function scheduleJazzBar() {
    if (!engine.musicPlaying || !engine.musicOn || document.hidden) return;
    const ctx = ensureContext();
    if (!ctx || ctx.state !== "running") return;

    const bar = CHORD_BARS[engine.barIdx % CHORD_BARS.length];
    engine.barIdx = (engine.barIdx + 1) % CHORD_BARS.length;
    const t0 = ctx.currentTime + 0.05;

    // 1. Lush rolled Rhodes chord on beat 1
    bar.notes.forEach((f, idx) => {
      triggerRhodesNote(ctx, f, t0 + idx * 0.022, BEAT_SEC * 3.1, 0.095);
    });

    // 2. Soft syncopated Rhodes comp on beat 2.66 (jazz swing push)
    bar.notes.slice(1, 4).forEach((f, idx) => {
      triggerRhodesNote(ctx, f, t0 + BEAT_SEC * 2.66 + idx * 0.016, BEAT_SEC * 1.45, 0.055);
    });

    // 3. Mellow walking upright bass (beat 1, beat 2.66, beat 3.5)
    triggerBassNote(ctx, bar.bass, t0, BEAT_SEC * 1.9, 0.24);
    triggerBassNote(ctx, bar.fifth, t0 + BEAT_SEC * 2.0, BEAT_SEC * 1.2, 0.17);
    triggerBassNote(ctx, bar.bass * 1.122, t0 + BEAT_SEC * 3.33, BEAT_SEC * 0.75, 0.14);

    // 4. Delicate lo-fi jazz Rhodes motif on occasional beats
    if (bar.mel && bar.mel.length >= 2) {
      triggerRhodesNote(ctx, bar.mel[0], t0 + BEAT_SEC * 1.5, BEAT_SEC * 0.9, 0.048);
      if (engine.barIdx % 2 === 1) {
        triggerRhodesNote(ctx, bar.mel[1], t0 + BEAT_SEC * 2.33, BEAT_SEC * 0.85, 0.044);
        triggerRhodesNote(ctx, bar.mel[2], t0 + BEAT_SEC * 3.5, BEAT_SEC * 1.1, 0.042);
      }
    }

    // 5. Whisper-soft brushed swing hi-hat (1, 2, 2.67, 3, 4, 4.67)
    const brushBeats = [
      [0, 0.014],
      [1, 0.022],
      [1.67, 0.012],
      [2, 0.016],
      [3, 0.022],
      [3.67, 0.012]
    ];
    brushBeats.forEach(([b, v]) => {
      triggerBrushTick(ctx, t0 + b * BEAT_SEC, v);
    });
  }

  function startMusic() {
    if (!engine.musicOn || engine.musicPlaying) return;
    const ctx = ensureContext();
    if (!ctx) return;

    const kickOff = () => {
      if (!engine.musicOn || engine.musicPlaying) return;
      engine.musicPlaying = true;
      const now = ctx.currentTime;
      engine.musicMaster.gain.cancelScheduledValues(now);
      engine.musicMaster.gain.setValueAtTime(Math.max(0.0001, engine.musicMaster.gain.value), now);
      engine.musicMaster.gain.linearRampToValueAtTime(0.22, now + 0.9);
      scheduleJazzBar();
      engine.loopTimer = setInterval(scheduleJazzBar, BAR_MS);
      notify();
    };

    if (ctx.state === "running") {
      kickOff();
    } else {
      ctx.resume().then(kickOff).catch(() => {});
    }
  }

  function stopMusic() {
    if (engine.loopTimer) {
      clearInterval(engine.loopTimer);
      engine.loopTimer = null;
    }
    engine.musicPlaying = false;
    if (engine.ctx && engine.musicMaster) {
      const now = engine.ctx.currentTime;
      engine.musicMaster.gain.cancelScheduledValues(now);
      engine.musicMaster.gain.setValueAtTime(Math.max(0.0001, engine.musicMaster.gain.value), now);
      engine.musicMaster.gain.linearRampToValueAtTime(0.0001, now + 0.35);
    }
    notify();
  }

  function duckMusic(durationMs) {
    if (!engine.musicPlaying || !engine.ctx || !engine.musicMaster) return;
    const now = engine.ctx.currentTime;
    engine.musicMaster.gain.cancelScheduledValues(now);
    engine.musicMaster.gain.setValueAtTime(engine.musicMaster.gain.value, now);
    engine.musicMaster.gain.linearRampToValueAtTime(0.07, now + 0.12);
    if (engine.duckTimer) clearTimeout(engine.duckTimer);
    engine.duckTimer = setTimeout(() => {
      if (!engine.musicPlaying || !engine.ctx || !engine.musicMaster) return;
      const t = engine.ctx.currentTime;
      engine.musicMaster.gain.cancelScheduledValues(t);
      engine.musicMaster.gain.linearRampToValueAtTime(0.22, t + 0.55);
    }, durationMs || 1400);
  }

  // ==========================================================================
  // TACTILE BUTTON & EVENT SFX SYNTHESIZER
  // ==========================================================================
  function playToneVoice(ctx, type, fStart, fEnd, startOffset, dur, peak) {
    const t = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(fStart, t);
    if (fEnd && fEnd !== fStart) {
      osc.frequency.exponentialRampToValueAtTime(fEnd, t + dur);
    }
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(gain);
    gain.connect(engine.sfxMaster);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  function playSfx(kind, meta) {
    if (!engine.sfxOn) return;
    const ctx = ensureContext();
    if (!ctx) return;

    try {
      switch (kind) {
        case "click":
          // Crisp warm wooden marimba click for regular buttons & chips
          playToneVoice(ctx, "triangle", 640, 440, 0, 0.048, 0.14);
          playToneVoice(ctx, "sine", 1280, 920, 0, 0.026, 0.055);
          break;

        case "cta":
          // Smooth uplifting 2-note chime for primary / confirm actions
          playToneVoice(ctx, "triangle", 523.25, 523.25, 0, 0.085, 0.14);
          playToneVoice(ctx, "sine", 783.99, 783.99, 0.045, 0.12, 0.13);
          break;

        case "toggle":
          // Silky crisp tick for dropdowns, accordions, theme/sound toggles
          playToneVoice(ctx, "sine", 760, 560, 0, 0.038, 0.11);
          break;

        case "option": {
          // Musical pentatonic bell mapped subtly by option A-E
          const idx = typeof meta === "number" ? Math.abs(meta) % OPTION_SCALE.length : 0;
          const base = OPTION_SCALE[idx];
          playToneVoice(ctx, "triangle", base, base, 0, 0.11, 0.14);
          playToneVoice(ctx, "sine", base * 2, base * 2, 0, 0.06, 0.05);
          break;
        }

        case "emote":
          // Playful waiting-room character reaction pluck
          playToneVoice(ctx, "sine", 587.33, 587.33, 0, 0.08, 0.12);
          playToneVoice(ctx, "triangle", 880, 880, 0.05, 0.12, 0.11);
          break;

        case "lock":
        case "correct":
          // Lush jazz major-9th sparkle arpeggio
          [523.25, 659.25, 783.99, 987.77].forEach((f, i) => {
            playToneVoice(ctx, "triangle", f, f, i * 0.055, 0.18, 0.12);
          });
          break;

        case "wrong":
          playToneVoice(ctx, "sine", 349.23, 329.63, 0, 0.13, 0.13);
          playToneVoice(ctx, "sine", 261.63, 246.94, 0.09, 0.18, 0.12);
          break;

        case "tick":
          duckMusic(1200);
          playToneVoice(ctx, "triangle", 520, 480, 0, 0.08, 0.14);
          break;

        case "go":
          duckMusic(1400);
          playToneVoice(ctx, "triangle", 587.33, 587.33, 0, 0.1, 0.15);
          playToneVoice(ctx, "sine", 880, 880, 0.06, 0.24, 0.16);
          break;

        case "warn":
        case "alarm":
          duckMusic(2200);
          playToneVoice(ctx, "sawtooth", 392, 349.23, 0, 0.14, 0.11);
          playToneVoice(ctx, "sawtooth", 293.66, 261.63, 0.14, 0.22, 0.11);
          break;

        case "finish":
          // Warm jazz Cmaj9 completion fanfare
          [523.25, 659.25, 783.99, 987.77, 1174.66].forEach((f, i) => {
            playToneVoice(ctx, "triangle", f, f, i * 0.065, 0.34, 0.13);
          });
          break;

        case "danger":
          playToneVoice(ctx, "triangle", 340, 260, 0, 0.09, 0.13);
          break;

        default:
          playToneVoice(ctx, "triangle", 640, 460, 0, 0.045, 0.12);
      }
    } catch (e) {}
  }

  // Global delegated click SFX + automatic Lo-Fi Jazz unlock on first user interaction
  function bindGlobalUiAudio() {
    const unlockOnce = () => {
      if (!engine.unlocked) {
        engine.unlocked = true;
        ensureContext();
        if (engine.musicOn && !engine.musicPlaying) {
          startMusic();
        }
      }
    };

    document.addEventListener("pointerdown", unlockOnce, { passive: true });
    document.addEventListener("keydown", unlockOnce, { passive: true });

    document.addEventListener(
      "click",
      e => {
        const target = e.target && e.target.closest
          ? e.target.closest("button, summary, .rk-dropdown-option, label.btn")
          : null;
        if (!target || target.disabled) return;
        // Let dedicated mute buttons manage their own audio state cleanly
        if (target.id === "btnToggleSound" || target.id === "btnToggleMusic") return;

        const now = Date.now();
        if (now - engine.lastClickSfxAt < 45) return;
        engine.lastClickSfxAt = now;

        if (target.classList.contains("option")) {
          const parent = target.parentElement;
          const idx = parent ? Array.from(parent.children).indexOf(target) : 0;
          playSfx("option", idx);
        } else if (target.classList.contains("btn-danger")) {
          playSfx("danger");
        } else if (target.classList.contains("primary") || target.classList.contains("btn-success")) {
          playSfx("cta");
        } else if (
          target.tagName === "SUMMARY" ||
          target.classList.contains("rk-select-trigger") ||
          target.classList.contains("rk-dropdown-option") ||
          target.classList.contains("rk-suggest-toggle")
        ) {
          playSfx("toggle");
        } else if (target.closest("#lobbyReactionButtons") || target.classList.contains("lobby-actor")) {
          playSfx("emote");
        } else {
          playSfx("click");
        }
      },
      true
    );

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        if (engine.musicPlaying) {
          if (engine.loopTimer) {
            clearInterval(engine.loopTimer);
            engine.loopTimer = null;
          }
          if (engine.ctx && engine.musicMaster) {
            engine.musicMaster.gain.setTargetAtTime(0.0001, engine.ctx.currentTime, 0.08);
          }
        }
      } else if (engine.musicOn && engine.unlocked) {
        engine.musicPlaying = false;
        startMusic();
      }
    });
  }

  loadPrefs();
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bindGlobalUiAudio);
    } else {
      bindGlobalUiAudio();
    }
  }

  global.RuangKuisAudio = {
    playSfx,
    duckMusic,
    isSfxOn: () => engine.sfxOn,
    isMusicOn: () => engine.musicOn,
    isMusicPlaying: () => engine.musicPlaying,
    setSfxOn(flag) {
      engine.sfxOn = Boolean(flag);
      savePrefs();
      if (engine.sfxOn) playSfx("toggle");
      notify();
      return engine.sfxOn;
    },
    toggleSfx() {
      return this.setSfxOn(!engine.sfxOn);
    },
    setMusicOn(flag) {
      engine.musicOn = Boolean(flag);
      engine.unlocked = true;
      savePrefs();
      if (engine.musicOn) {
        startMusic();
      } else {
        stopMusic();
      }
      if (engine.sfxOn) playSfx("toggle");
      notify();
      return engine.musicOn;
    },
    toggleMusic() {
      return this.setMusicOn(!engine.musicOn);
    },
    onChange(fn) {
      if (typeof fn === "function") engine.listeners.add(fn);
    }
  };
})(typeof window !== "undefined" ? window : globalThis);
