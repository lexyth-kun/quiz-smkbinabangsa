/**
 * RuangKuis Audio Studio Engine: "Cozy Cafe" Lo-Fi Jazz + Tactile UI Foley SFX
 * Zero external MP3 / CDN dependencies (synthesized live with WebAudio), so 1,000++ students
 * on school Wi-Fi never download an audio file.
 *
 * Music bus:  keys (Rhodes/Wurli, chorus + room) + walking bass + boom-bap drums + vibes/guitar lead
 *             -> warm lowpass (~2500 Hz) -> DynamicsCompressor (-18 dB, knee 18, 3.5:1, 8 ms / 220 ms)
 *             -> musicMaster (~0.65) -> speakers.   Hi-hats & vinyl crackle join after the lowpass.
 * The compressor lets the arrangement sit loud, warm and clear on phone & classroom laptop speakers;
 * the walking bass carries 140-350 Hz overtones so it stays audible where speakers have no sub bass.
 */
(function (global) {
  "use strict";

  const LS_SFX = "rk_sound_v2";
  const LS_MUSIC = "rk_music_v1";

  const OPTION_SCALE = [523.25, 587.33, 659.25, 783.99, 880.0]; // C5 D5 E5 G5 A5 (SFX)

  // ---------------------------------------------------------------------------
  // 16-BAR COZY CAFE LO-FI JAZZ ARRANGEMENT (key of F, 78 BPM, swung 8ths)
  // ---------------------------------------------------------------------------
  const BPM = 78;
  const BEAT = 60 / BPM;
  const BAR = BEAT * 4;
  const SWING = 0.66; // swung "and" position inside a beat (triplet feel)
  const MUSIC_LEVEL = 0.65;

  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  // root: pitch class (0=C) | tones: chord tones above root for the walking bass | keys: Rhodes voicing (MIDI)
  const PROGRESSION = [
    { name: "Fmaj9", root: 5, tones: [4, 7, 11], keys: [57, 60, 64, 67] },
    { name: "Dm9", root: 2, tones: [3, 7, 10], keys: [53, 57, 60, 64] },
    { name: "Gm9", root: 7, tones: [3, 7, 10], keys: [58, 62, 65, 69] },
    { name: "C13", root: 0, tones: [4, 7, 10], keys: [52, 58, 62, 69] },
    { name: "Am7", root: 9, tones: [3, 7, 10], keys: [55, 60, 64, 67] },
    { name: "D9", root: 2, tones: [4, 7, 10], keys: [54, 60, 64, 69] },
    { name: "Gm9", root: 7, tones: [3, 7, 10], keys: [58, 62, 65, 69] },
    { name: "C9sus4", root: 0, tones: [5, 7, 10], keys: [58, 62, 65, 67] },
    { name: "Bbmaj9", root: 10, tones: [4, 7, 11], keys: [57, 60, 62, 65] },
    { name: "Eb9", root: 3, tones: [4, 7, 10], keys: [55, 61, 65, 70] },
    { name: "Am7", root: 9, tones: [3, 7, 10], keys: [55, 60, 64, 67] },
    { name: "D9", root: 2, tones: [4, 7, 10], keys: [54, 60, 64, 69] },
    { name: "Gm9", root: 7, tones: [3, 7, 10], keys: [58, 62, 65, 69] },
    { name: "C13", root: 0, tones: [4, 7, 10], keys: [52, 58, 62, 69] },
    { name: "Fmaj9", root: 5, tones: [4, 7, 11], keys: [57, 60, 64, 67] },
    { name: "C7alt", root: 0, tones: [4, 10, 8], keys: [52, 58, 63, 68] }
  ];

  // Lead melody per bar: [beatPosition, midi, durationBeats]
  const MELODY = [
    [[0, 72, 1], [1.66, 74, 0.5], [2, 76, 1.5]],
    [[0.66, 77, 0.5], [1, 76, 0.5], [1.66, 74, 1.5]],
    [[0, 70, 1], [1, 74, 1], [2.66, 72, 1]],
    [[0, 69, 2], [3, 67, 0.66]],
    [[0.66, 72, 0.5], [1, 76, 1], [2, 79, 1.5]],
    [[0, 78, 1], [1.66, 76, 0.5], [2, 74, 1.5]],
    [[0, 74, 0.66], [0.66, 77, 0.66], [1.33, 81, 1.5]],
    [[0, 79, 1], [1, 77, 1], [2, 74, 2]],
    [[0, 77, 1.5], [2, 81, 1], [3, 79, 0.66]],
    [[0, 79, 1], [1, 77, 0.66], [1.66, 73, 1.5]],
    [[0, 76, 1.5], [2, 72, 1], [3, 74, 0.66]],
    [[0, 78, 1], [1, 81, 1], [2, 78, 1.5]],
    [[0, 77, 1], [1, 74, 0.66], [1.66, 70, 1.5]],
    [[0, 76, 1], [1, 74, 0.5], [1.66, 69, 1.5]],
    [[0, 72, 0.66], [0.66, 76, 0.66], [1.33, 79, 0.66], [2, 81, 2]],
    [[1, 80, 0.66], [1.66, 79, 0.66], [2.33, 75, 1.2]]
  ];

  const engine = {
    ctx: null,
    musicMaster: null,
    musicBus: null,     // pre-lowpass sum
    keysBus: null,      // Rhodes -> chorus
    airBus: null,       // hats & vinyl (post-lowpass, pre-compressor)
    compressor: null,
    musicFilter: null,
    roomSend: null,
    sfxMaster: null,
    noiseBuffer: null,
    vinylBuffer: null,
    vinylSrc: null,
    sfxOn: true,
    musicOn: true,
    musicPlaying: false,
    barIdx: 0,
    loopCount: 0,
    nextBarTime: 0,
    prevBassMidi: 41,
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

  function buildVinylBuffer(ctx) {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 3);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < len; i++) {
      brown = (brown + (Math.random() * 2 - 1) * 0.02) * 0.985; // soft warm hiss
      d[i] = brown * 0.6;
    }
    const pops = 22;
    for (let k = 0; k < pops; k++) {
      const at = Math.floor(Math.random() * (len - 200));
      const amp = 0.18 + Math.random() * 0.35;
      for (let j = 0; j < 90; j++) d[at + j] += amp * Math.exp(-j / 12) * (j % 2 ? -1 : 1);
    }
    return buf;
  }

  function ensureContext() {
    const AudioCtx = global.AudioContext || global.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!engine.ctx) {
      const ctx = new AudioCtx();
      engine.ctx = ctx;

      // SFX bus (independent from the music compressor)
      engine.sfxMaster = ctx.createGain();
      engine.sfxMaster.gain.value = 0.72;
      engine.sfxMaster.connect(ctx.destination);

      // Music master chain
      engine.musicMaster = ctx.createGain();
      engine.musicMaster.gain.value = 0.0001;

      engine.compressor = ctx.createDynamicsCompressor();
      engine.compressor.threshold.value = -18;
      engine.compressor.knee.value = 18;
      engine.compressor.ratio.value = 3.5;
      engine.compressor.attack.value = 0.008;
      engine.compressor.release.value = 0.22;

      engine.musicFilter = ctx.createBiquadFilter();
      engine.musicFilter.type = "lowpass";
      engine.musicFilter.frequency.value = 2500;
      engine.musicFilter.Q.value = 0.5;

      engine.musicBus = ctx.createGain();
      engine.musicBus.gain.value = 1;
      engine.airBus = ctx.createGain();
      engine.airBus.gain.value = 1;

      engine.musicBus.connect(engine.musicFilter);
      engine.musicFilter.connect(engine.compressor);
      engine.airBus.connect(engine.compressor);
      engine.compressor.connect(engine.musicMaster);
      engine.musicMaster.connect(ctx.destination);

      // Warm chorus on the keys (slowly modulated short delay)
      engine.keysBus = ctx.createGain();
      engine.keysBus.gain.value = 1;
      const chorusDelay = ctx.createDelay(0.05);
      chorusDelay.delayTime.value = 0.014;
      const chorusLfo = ctx.createOscillator();
      chorusLfo.frequency.value = 0.45;
      const chorusDepth = ctx.createGain();
      chorusDepth.gain.value = 0.0032;
      chorusLfo.connect(chorusDepth);
      chorusDepth.connect(chorusDelay.delayTime);
      chorusLfo.start();
      const chorusWet = ctx.createGain();
      chorusWet.gain.value = 0.5;
      engine.keysBus.connect(engine.musicBus);
      engine.keysBus.connect(chorusDelay);
      chorusDelay.connect(chorusWet);
      chorusWet.connect(engine.musicBus);

      // Mellow cafe room (feedback delay send) for keys & lead
      const room = ctx.createDelay(0.6);
      room.delayTime.value = 0.27;
      const roomFb = ctx.createGain();
      roomFb.gain.value = 0.24;
      const roomWet = ctx.createGain();
      roomWet.gain.value = 0.2;
      engine.roomSend = ctx.createGain();
      engine.roomSend.gain.value = 1;
      engine.roomSend.connect(room);
      room.connect(roomFb);
      roomFb.connect(room);
      room.connect(roomWet);
      roomWet.connect(engine.musicBus);

      // Noise for brushed hats & snare, plus a looping dusty vinyl bed
      const sr = ctx.sampleRate;
      const len = Math.floor(sr * 0.25);
      const buf = ctx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      engine.noiseBuffer = buf;
      engine.vinylBuffer = buildVinylBuffer(ctx);
    }

    if (engine.ctx.state === "suspended") {
      engine.ctx.resume().catch(() => {});
    }
    return engine.ctx;
  }

  function envGain(ctx, t, peak, attack, decayTo, decayAt, end) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    if (decayAt) g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * decayTo), t + decayAt);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    return g;
  }

  // Fender Rhodes / Wurlitzer voice: detuned warm sines + bell tine + soft bark
  function rhodesNote(ctx, midi, t, dur, vel) {
    const f = mtof(midi);
    const end = t + dur;
    const g = envGain(ctx, t, vel, 0.012, 0.45, dur * 0.4, end);
    [[f, "sine", 1], [f * 1.0035, "sine", 0.55], [f * 0.9968, "triangle", 0.25]].forEach(([freq, type, amt]) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      const a = ctx.createGain();
      a.gain.value = amt;
      o.connect(a);
      a.connect(g);
      o.start(t);
      o.stop(end + 0.05);
    });
    const tine = ctx.createOscillator();
    tine.type = "sine";
    tine.frequency.setValueAtTime(f * 4.02, t);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(vel * 0.16, t);
    tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    tine.connect(tg);
    tg.connect(g);
    tine.start(t);
    tine.stop(t + 0.26);

    g.connect(engine.keysBus);
    const send = ctx.createGain();
    send.gain.value = 0.35;
    g.connect(send);
    send.connect(engine.roomSend);
  }

  // Audible walking upright bass: sine fundamental + 2nd/3rd harmonics + 140-350 Hz body band
  function bassNote(ctx, midi, t, dur, vel) {
    const f = mtof(midi);
    const end = t + dur;
    const g = envGain(ctx, t, vel, 0.018, 0.55, dur * 0.5, end);
    const parts = [[f, "sine", 1], [f * 2, "triangle", 0.42], [f * 3, "sine", 0.2]];
    parts.forEach(([freq, type, amt]) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(freq * 1.012, t);
      o.frequency.exponentialRampToValueAtTime(freq, t + 0.05); // finger "thump" pitch settle
      const a = ctx.createGain();
      a.gain.value = amt;
      o.connect(a);
      a.connect(g);
      o.start(t);
      o.stop(end + 0.05);
    });
    const body = ctx.createBiquadFilter();
    body.type = "peaking";
    body.frequency.value = 230;
    body.Q.value = 0.8;
    body.gain.value = 6;
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 900;
    g.connect(body);
    body.connect(tone);
    tone.connect(engine.musicBus);
  }

  // Lead: vibraphone (odd loops) / muted jazz guitar (even loops)
  function leadNote(ctx, midi, t, dur, vel, guitar) {
    const f = mtof(midi);
    const end = t + dur + (guitar ? 0.05 : 0.6);
    const g = envGain(ctx, t, vel, guitar ? 0.006 : 0.01, guitar ? 0.25 : 0.5, guitar ? 0.12 : dur * 0.5, end);
    if (guitar) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.setValueAtTime(f, t);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(2200, t);
      lp.frequency.exponentialRampToValueAtTime(700, t + 0.18);
      lp.Q.value = 2;
      o.connect(lp);
      lp.connect(g);
      o.start(t);
      o.stop(end + 0.05);
    } else {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(f, t);
      const o2 = ctx.createOscillator();
      o2.type = "sine";
      o2.frequency.setValueAtTime(f * 4, t);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.22, t);
      g2.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      const trem = ctx.createOscillator();
      trem.frequency.value = 5.2;
      const tremDepth = ctx.createGain();
      tremDepth.gain.value = vel * 0.18;
      trem.connect(tremDepth);
      tremDepth.connect(g.gain);
      o.connect(g);
      o2.connect(g2);
      g2.connect(g);
      [o, o2, trem].forEach(node => {
        node.start(t);
        node.stop(end + 0.05);
      });
    }
    g.connect(engine.musicBus);
    const send = ctx.createGain();
    send.gain.value = 0.45;
    g.connect(send);
    send.connect(engine.roomSend);
  }

  // Warm dusty boom-bap kick
  function kick(ctx, t, vel) {
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(118, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.13);
    const g = envGain(ctx, t, vel, 0.004, 0.4, 0.09, t + 0.32);
    o.connect(g);
    g.connect(engine.musicBus);
    o.start(t);
    o.stop(t + 0.34);
    // soft beater knock so the kick reads on small speakers
    const k = ctx.createOscillator();
    k.type = "triangle";
    k.frequency.setValueAtTime(260, t);
    k.frequency.exponentialRampToValueAtTime(120, t + 0.03);
    const kg = envGain(ctx, t, vel * 0.35, 0.002, 0, 0, t + 0.045);
    k.connect(kg);
    kg.connect(engine.musicBus);
    k.start(t);
    k.stop(t + 0.06);
  }

  // Mellow wooden rimshot / brushed snare on 2 & 4
  function rimSnare(ctx, t, vel) {
    const wood = ctx.createOscillator();
    wood.type = "triangle";
    wood.frequency.setValueAtTime(410, t);
    wood.frequency.exponentialRampToValueAtTime(300, t + 0.04);
    const wg = envGain(ctx, t, vel * 0.55, 0.002, 0, 0, t + 0.07);
    wood.connect(wg);
    wg.connect(engine.musicBus);
    wood.start(t);
    wood.stop(t + 0.09);

    const body = ctx.createOscillator();
    body.type = "sine";
    body.frequency.setValueAtTime(185, t);
    const bg = envGain(ctx, t, vel * 0.45, 0.003, 0, 0, t + 0.11);
    body.connect(bg);
    bg.connect(engine.musicBus);
    body.start(t);
    body.stop(t + 0.13);

    const n = ctx.createBufferSource();
    n.buffer = engine.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1900;
    bp.Q.value = 0.9;
    const ng = envGain(ctx, t, vel * 0.5, 0.003, 0, 0, t + 0.16);
    n.connect(bp);
    bp.connect(ng);
    ng.connect(engine.musicBus);
    n.start(t);
    n.stop(t + 0.18);
  }

  // Swung brushed hi-hat (joins after the lowpass so it stays crisp)
  function brushHat(ctx, t, vel, open) {
    const n = ctx.createBufferSource();
    n.buffer = engine.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 6500;
    const len = open ? 0.22 : 0.055;
    const g = envGain(ctx, t, vel, 0.002, 0, 0, t + len);
    n.connect(hp);
    hp.connect(g);
    g.connect(engine.airBus);
    n.start(t);
    n.stop(t + len + 0.02);
  }

  function startVinyl(ctx) {
    stopVinyl();
    if (!engine.vinylBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = engine.vinylBuffer;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 2400;
    bp.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.value = 0.05;
    src.connect(bp);
    bp.connect(g);
    g.connect(engine.airBus);
    src.start();
    engine.vinylSrc = src;
  }

  function stopVinyl() {
    if (engine.vinylSrc) {
      try {
        engine.vinylSrc.stop();
      } catch (e) {}
      engine.vinylSrc = null;
    }
  }

  const human = () => (Math.random() - 0.5) * 0.012; // +-6 ms laid-back feel

  function nearestOctave(pc, target) {
    let best = pc;
    let bestDist = Infinity;
    for (let m = pc; m <= 60; m += 12) {
      if (m < 33) continue;
      const d = Math.abs(m - target);
      if (d < bestDist) {
        best = m;
        bestDist = d;
      }
    }
    return best;
  }

  function scheduleBar(ctx, idx, t0) {
    const bar = PROGRESSION[idx];
    const next = PROGRESSION[(idx + 1) % PROGRESSION.length];
    const loopOdd = engine.loopCount % 2 === 0;

    // 1. Keys: lush rolled chord on 1 + swung push (alternating comping)
    bar.keys.forEach((m, i) => rhodesNote(ctx, m, t0 + i * 0.018 + human(), BEAT * 2.6, 0.11));
    if (idx % 2 === 0) {
      bar.keys.slice(1).forEach((m, i) => rhodesNote(ctx, m, t0 + BEAT * (2 + SWING) + i * 0.012, BEAT * 1.1, 0.075));
    } else {
      bar.keys.slice(0, 3).forEach((m, i) => rhodesNote(ctx, m, t0 + BEAT * (1 + SWING) + i * 0.012, BEAT * 1.2, 0.08));
      rhodesNote(ctx, next.keys[2], t0 + BEAT * (3 + SWING), BEAT * 0.6, 0.05);
    }

    // 2. Walking bass: root, chord tone, chord tone, chromatic approach into next root
    const root = nearestOctave(bar.root, engine.prevBassMidi);
    const nextRoot = nearestOctave(next.root, root);
    const approach = nextRoot + (idx % 2 === 0 ? -1 : 1);
    const walk = [root, root + bar.tones[0], root + bar.tones[1], approach];
    walk.forEach((m, i) => bassNote(ctx, m, t0 + i * BEAT + human(), BEAT * 0.92, i === 0 ? 0.42 : 0.34));
    engine.prevBassMidi = nextRoot;

    // 3. Laid-back boom-bap groove
    kick(ctx, t0 + human(), 0.62);
    kick(ctx, t0 + BEAT * (2 + SWING) + human(), 0.5);
    if (idx % 2 === 1) kick(ctx, t0 + BEAT * (3 + SWING), 0.28);
    rimSnare(ctx, t0 + BEAT + human(), 0.34);
    rimSnare(ctx, t0 + BEAT * 3 + human(), 0.36);
    const hats = [[0, 0.07], [SWING, 0.04], [1, 0.06], [1 + SWING, 0.04], [2, 0.07], [2 + SWING, 0.04], [3, 0.06], [3 + SWING, 0.045]];
    hats.forEach(([b, v], i) => {
      const open = idx % 4 === 3 && i === hats.length - 1;
      brushHat(ctx, t0 + b * BEAT + human(), open ? 0.05 : v, open);
    });

    // 4. Soft lead melody (vibes, then muted guitar on the next 16 bars)
    (MELODY[idx] || []).forEach(([b, m, d]) => {
      leadNote(ctx, m, t0 + b * BEAT + human(), d * BEAT, loopOdd ? 0.13 : 0.1, !loopOdd);
    });
  }

  function schedulerTick() {
    if (!engine.musicPlaying || !engine.musicOn) return;
    const ctx = engine.ctx;
    if (!ctx || ctx.state !== "running") return;
    if (engine.nextBarTime < ctx.currentTime) engine.nextBarTime = ctx.currentTime + 0.06;
    while (engine.nextBarTime < ctx.currentTime + 0.4) {
      scheduleBar(ctx, engine.barIdx, engine.nextBarTime);
      engine.nextBarTime += BAR;
      engine.barIdx = (engine.barIdx + 1) % PROGRESSION.length;
      if (engine.barIdx === 0) engine.loopCount++;
    }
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
      engine.musicMaster.gain.linearRampToValueAtTime(MUSIC_LEVEL, now + 1.2);
      engine.nextBarTime = now + 0.08;
      startVinyl(ctx);
      schedulerTick();
      if (engine.loopTimer) clearInterval(engine.loopTimer);
      engine.loopTimer = setInterval(schedulerTick, 120);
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
    setTimeout(() => {
      if (!engine.musicPlaying) stopVinyl();
    }, 400);
    notify();
  }

  // Only countdowns & proctor alarms dip the music; ordinary button clicks never duck it.
  function duckMusic(durationMs, depth) {
    if (!engine.musicPlaying || !engine.ctx || !engine.musicMaster) return;
    const now = engine.ctx.currentTime;
    const target = MUSIC_LEVEL * (typeof depth === "number" ? depth : 0.45);
    engine.musicMaster.gain.cancelScheduledValues(now);
    engine.musicMaster.gain.setValueAtTime(engine.musicMaster.gain.value, now);
    engine.musicMaster.gain.linearRampToValueAtTime(target, now + 0.12);
    if (engine.duckTimer) clearTimeout(engine.duckTimer);
    engine.duckTimer = setTimeout(() => {
      if (!engine.musicPlaying || !engine.ctx || !engine.musicMaster) return;
      const t = engine.ctx.currentTime;
      engine.musicMaster.gain.cancelScheduledValues(t);
      engine.musicMaster.gain.setValueAtTime(engine.musicMaster.gain.value, t);
      engine.musicMaster.gain.linearRampToValueAtTime(MUSIC_LEVEL, t + 0.55);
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

        case "correct":
          // Bright "Jawaban Benar" chime: rising major arpeggio + sparkle on top
          [659.25, 830.61, 987.77, 1318.51].forEach((f, i) => {
            playToneVoice(ctx, "triangle", f, f, i * 0.06, 0.26, 0.16);
          });
          playToneVoice(ctx, "sine", 2637.02, 2637.02, 0.24, 0.32, 0.06);
          break;

        case "lock":
          // Neutral sealed-answer confirmation (closed exam mode)
          playToneVoice(ctx, "triangle", 523.25, 523.25, 0, 0.12, 0.12);
          playToneVoice(ctx, "sine", 783.99, 783.99, 0.06, 0.16, 0.1);
          break;

        case "wrong":
          playToneVoice(ctx, "sine", 349.23, 329.63, 0, 0.16, 0.15);
          playToneVoice(ctx, "triangle", 261.63, 233.08, 0.11, 0.26, 0.13);
          break;

        case "tick":
          duckMusic(900, 0.6);
          playToneVoice(ctx, "triangle", 520, 480, 0, 0.08, 0.14);
          break;

        case "go":
          duckMusic(1100, 0.6);
          playToneVoice(ctx, "triangle", 587.33, 587.33, 0, 0.1, 0.15);
          playToneVoice(ctx, "sine", 880, 880, 0.06, 0.24, 0.16);
          break;

        case "warn":
        case "alarm":
          duckMusic(2000, 0.35);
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
          stopVinyl();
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
