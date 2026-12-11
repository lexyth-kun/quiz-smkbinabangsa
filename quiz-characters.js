/**
 * RuangKuis SMK Bina Bangsa: SMA/SMK Student Avatar Studio & Interactive Waiting Room
 * Full-body Indonesian SMA/SMK uniform (white shirt + grey tie + OSIS badge + grey pants/skirt)
 * Customizable gender (Pria/Wanita), hairstyles (incl. hijab), skin tone, glasses, expression, and bottom.
 * Plus animated interactive WaitingRoomStage where student avatars walk, blink, wave, jump, and greet peers.
 */
(function (global) {
  "use strict";

  const GENDERS = [
    { id: "male", label: "Pria" },
    { id: "female", label: "Wanita" }
  ];

  const HAIR_STYLES = {
    male: [
      { id: "side", label: "Belah Samping" },
      { id: "buzz", label: "Cepak Rapi" },
      { id: "undercut", label: "Undercut" },
      { id: "curly", label: "Ikal Pendek" },
      { id: "comma", label: "Comma Hair" },
      { id: "medium", label: "Poni Sedang" }
    ],
    female: [
      { id: "hijab_white", label: "Hijab Putih" },
      { id: "hijab_grey", label: "Hijab Abu-Abu" },
      { id: "long", label: "Panjang Lurus" },
      { id: "bob", label: "Bob Sebahu" },
      { id: "ponytail", label: "Kuncir Kuda" },
      { id: "twinbun", label: "Cepol Dua" }
    ]
  };

  const SKIN_TONES = [
    { id: "t1", label: "Cerah", fill: "#FCE0CA", shade: "#EDC3A4" },
    { id: "t2", label: "Kuning Langsat", fill: "#F2C49D", shade: "#DFA77D" },
    { id: "t3", label: "Sawo Matang", fill: "#DC9F74", shade: "#C48459" },
    { id: "t4", label: "Eksotis", fill: "#B77B54", shade: "#9D633E" }
  ];

  const HAIR_COLORS = [
    { id: "h1", label: "Hitam Alami", fill: "#1F1C2C", highlight: "#36314A" },
    { id: "h2", label: "Cokelat Tua", fill: "#3F2920", highlight: "#5C3E32" },
    { id: "h3", label: "Hitam Kebiruan", fill: "#1D2842", highlight: "#33446B" },
    { id: "h4", label: "Cokelat Hangat", fill: "#65402B", highlight: "#85573D" }
  ];

  const GLASSES_STYLES = [
    { id: "none", label: "Tanpa" },
    { id: "square", label: "Kotak" },
    { id: "round", label: "Bulat" },
    { id: "half", label: "Half-Rim" },
    { id: "cateye", label: "Trendi" }
  ];

  const EXPRESSIONS = [
    { id: "smile", label: "Senyum" },
    { id: "excited", label: "Semangat" },
    { id: "focus", label: "Fokus" },
    { id: "cool", label: "Keren" },
    { id: "surprised", label: "Terkejut" },
    { id: "wink", label: "Kedip" }
  ];

  const BOTTOMS = [
    { id: "pants", label: "Celana Abu-Abu" },
    { id: "skirt", label: "Rok Abu-Abu" }
  ];

  const LOBBY_REACTIONS = [
    { id: "wave", label: "Lambai", bubble: "Halo!" },
    { id: "jump", label: "Lompat", bubble: "Siap!" },
    { id: "cheer", label: "Semangat", bubble: "Semangat!" },
    { id: "ready", label: "Siap Kuis", bubble: "Siap Kuis!" },
    { id: "focus", label: "Fokus", bubble: "Fokus dulu" }
  ];

  const DEFAULT_CONFIG = {
    gender: "male",
    hair: "side",
    skin: "t2",
    hairColor: "h1",
    glasses: "none",
    expr: "smile",
    bottom: "pants"
  };

  function getSkin(id) {
    return SKIN_TONES.find(s => s.id === id) || SKIN_TONES[1];
  }

  function getHairColor(id) {
    return HAIR_COLORS.find(h => h.id === id) || HAIR_COLORS[0];
  }

  function normalizeConfig(input) {
    let cfg = { ...DEFAULT_CONFIG };
    if (typeof input === "string" && input.startsWith("v2|")) {
      const parts = input.split("|");
      cfg.gender = parts[1] === "female" ? "female" : "male";
      cfg.hair = parts[2] || (cfg.gender === "female" ? "hijab_white" : "side");
      cfg.skin = parts[3] || "t2";
      cfg.hairColor = parts[4] || "h1";
      cfg.glasses = parts[5] || "none";
      cfg.expr = parts[6] || "smile";
      cfg.bottom = parts[7] === "skirt" && cfg.gender === "female" ? "skirt" : "pants";
    } else if (input && typeof input === "object") {
      cfg = { ...cfg, ...input };
      cfg.gender = cfg.gender === "female" ? "female" : "male";
      if (cfg.gender === "male") cfg.bottom = "pants";
    }

    const validHairs = HAIR_STYLES[cfg.gender] || HAIR_STYLES.male;
    if (!validHairs.some(h => h.id === cfg.hair)) {
      cfg.hair = validHairs[0].id;
    }
    if (!SKIN_TONES.some(s => s.id === cfg.skin)) cfg.skin = "t2";
    if (!HAIR_COLORS.some(h => h.id === cfg.hairColor)) cfg.hairColor = "h1";
    if (!GLASSES_STYLES.some(g => g.id === cfg.glasses)) cfg.glasses = "none";
    if (!EXPRESSIONS.some(e => e.id === cfg.expr)) cfg.expr = "smile";
    if (cfg.bottom !== "skirt" || cfg.gender !== "female") cfg.bottom = "pants";

    return cfg;
  }

  function serializeConfig(input) {
    const c = normalizeConfig(input);
    return `v2|${c.gender}|${c.hair}|${c.skin}|${c.hairColor}|${c.glasses}|${c.expr}|${c.bottom}`;
  }

  function randomConfig(preferredGender) {
    const gender = preferredGender || (Math.random() > 0.5 ? "female" : "male");
    const hairs = HAIR_STYLES[gender];
    const pick = arr => arr[Math.floor(Math.random() * arr.length)].id;
    return normalizeConfig({
      gender,
      hair: pick(hairs),
      skin: pick(SKIN_TONES),
      hairColor: pick(HAIR_COLORS),
      glasses: Math.random() < 0.45 ? pick(GLASSES_STYLES.slice(1)) : "none",
      expr: pick(EXPRESSIONS),
      bottom: gender === "female" && Math.random() < 0.45 ? "skirt" : "pants"
    });
  }

  function describeConfig(input) {
    const c = normalizeConfig(input);
    const gLbl = c.gender === "female" ? "Siswi" : "Siswa";
    const hObj = (HAIR_STYLES[c.gender] || HAIR_STYLES.male).find(h => h.id === c.hair);
    const eObj = EXPRESSIONS.find(e => e.id === c.expr);
    const glObj = GLASSES_STYLES.find(g => g.id === c.glasses);
    const bits = [gLbl + " SMA/SMK", hObj ? hObj.label : "", eObj ? eObj.label : ""];
    if (glObj && glObj.id !== "none") bits.push("Kacamata " + glObj.label);
    return bits.filter(Boolean).join(" · ");
  }

  // --------------------------------------------------------------------------
  // SVG LAYERS FOR AUTHENTIC SMA/SMK WHITE-GREY UNIFORM CHARACTER
  // --------------------------------------------------------------------------
  function renderBackHair(c, hc) {
    if (c.hair === "hijab_white") {
      return `
        <path d="M29 44c0-20 13-32 31-32s31 12 31 32v28c0 11-11 19-31 19s-31-8-31-19V44z" fill="#F8F9FD" stroke="#D3D6E6" stroke-width="2"/>
        <path d="M35 76c7 8 15 12 25 12s18-4 25-12l-5 15c-7 4-13 6-20 6s-13-2-20-6l-5-15z" fill="#EFF1FA" stroke="#D3D6E6" stroke-width="1.6"/>
      `;
    }
    if (c.hair === "hijab_grey") {
      return `
        <path d="M29 44c0-20 13-32 31-32s31 12 31 32v28c0 11-11 19-31 19s-31-8-31-19V44z" fill="#8C94AA" stroke="#6E768D" stroke-width="2"/>
        <path d="M35 76c7 8 15 12 25 12s18-4 25-12l-5 15c-7 4-13 6-20 6s-13-2-20-6l-5-15z" fill="#7D859B" stroke="#687086" stroke-width="1.6"/>
      `;
    }
    if (c.hair === "long") {
      return `
        <path d="M31 44c0-19 13-30 29-30s29 11 29 30v43c0 7-6 11-13 11H44c-7 0-13-4-13-11V44z" fill="${hc.fill}"/>
        <path d="M36 45v44" stroke="${hc.highlight}" stroke-width="3" stroke-linecap="round" opacity=".45"/>
        <path d="M84 45v44" stroke="${hc.highlight}" stroke-width="3" stroke-linecap="round" opacity=".45"/>
      `;
    }
    if (c.hair === "bob") {
      return `
        <path d="M31 45c0-18 13-30 29-30s29 12 29 30v23c0 9-7 15-15 15H46c-8 0-15-6-15-15V45z" fill="${hc.fill}"/>
      `;
    }
    if (c.hair === "ponytail") {
      return `
        <path d="M77 32c14 2 22 14 19 32-2 10-7 16-12 20-3-8-2-17-6-26l-1-26z" fill="${hc.fill}"/>
        <circle cx="80" cy="34" r="5" fill="#6538E8"/>
        <path d="M33 44c0-17 12-29 27-29s27 12 27 29v12H33V44z" fill="${hc.fill}"/>
      `;
    }
    if (c.hair === "twinbun") {
      return `
        <circle cx="30" cy="30" r="11" fill="${hc.fill}"/>
        <circle cx="90" cy="30" r="11" fill="${hc.fill}"/>
        <circle cx="34" cy="34" r="3.6" fill="#6538E8"/>
        <circle cx="86" cy="34" r="3.6" fill="#6538E8"/>
        <path d="M33 45c0-17 12-29 27-29s27 12 27 29v14H33V45z" fill="${hc.fill}"/>
      `;
    }
    if (c.hair === "medium") {
      return `<path d="M32 45c0-17 12-29 28-29s28 12 28 29v15H32V45z" fill="${hc.fill}"/>`;
    }
    return "";
  }

  function renderFrontHair(c, hc) {
    if (c.hair === "hijab_white") {
      return `
        <path d="M35 48c0-15 11-26 25-26s25 11 25 26c0 12-6 23-15 27 9-2 17-9 19-20 2-18-10-37-29-37S29 37 31 55c2 11 10 18 19 20-9-4-15-15-15-27z" fill="#FFFFFF" stroke="#D3D6E6" stroke-width="1.8"/>
        <path d="M40 28c6-4 13-6 20-6s14 2 20 6" stroke="#E4E6F2" stroke-width="2" fill="none"/>
      `;
    }
    if (c.hair === "hijab_grey") {
      return `
        <path d="M35 48c0-15 11-26 25-26s25 11 25 26c0 12-6 23-15 27 9-2 17-9 19-20 2-18-10-37-29-37S29 37 31 55c2 11 10 18 19 20-9-4-15-15-15-27z" fill="#9AA2B8" stroke="#6E768D" stroke-width="1.8"/>
        <path d="M40 28c6-4 13-6 20-6s14 2 20 6" stroke="#B7BED1" stroke-width="2" fill="none"/>
      `;
    }
    if (c.hair === "side") {
      return `
        <path d="M33 46c0-17 11-28 27-28 15 0 27 10 27 26l-4 3c-2-10-10-14-18-14-9 0-17 4-25 12-3 2-5 2-7 1z" fill="${hc.fill}"/>
        <path d="M43 24c9-3 19-2 27 4" stroke="${hc.highlight}" stroke-width="3" stroke-linecap="round" fill="none" opacity=".6"/>
      `;
    }
    if (c.hair === "buzz") {
      return `
        <path d="M35 42c1-14 11-23 25-23s24 9 25 23c-7-5-16-7-25-7s-18 2-25 7z" fill="${hc.fill}"/>
      `;
    }
    if (c.hair === "undercut") {
      return `
        <path d="M34 41c-1-13 9-26 26-26 14 0 26 8 27 23l-5 2c-5-8-14-11-23-10-10 1-17 6-25 11z" fill="${hc.fill}"/>
        <path d="M38 28c10-10 28-11 40-2" stroke="${hc.highlight}" stroke-width="3.5" stroke-linecap="round" fill="none" opacity=".55"/>
      `;
    }
    if (c.hair === "curly") {
      return `
        <g fill="${hc.fill}">
          <circle cx="40" cy="30" r="10"/>
          <circle cx="52" cy="24" r="11"/>
          <circle cx="66" cy="24" r="11"/>
          <circle cx="79" cy="30" r="10"/>
          <circle cx="36" cy="40" r="7"/>
          <circle cx="84" cy="40" r="7"/>
        </g>
      `;
    }
    if (c.hair === "comma") {
      return `
        <path d="M33 46c0-17 11-29 27-29s27 12 27 29c-5-6-10-12-17-13-4 6-8 9-12 9 1-4 2-8 1-11-8 1-15 7-26 15z" fill="${hc.fill}"/>
      `;
    }
    if (c.hair === "medium") {
      return `
        <path d="M32 47c0-17 12-29 28-29s28 12 28 29c-6-7-12-12-19-14-4 5-10 7-18 7-7 0-13 2-19 7z" fill="${hc.fill}"/>
      `;
    }
    // Female front bangs (long, bob, ponytail, twinbun)
    return `
      <path d="M34 46c1-16 12-27 26-27s25 11 26 27c-5-7-11-11-18-13-4 5-12 6-18 5-7 0-12 3-16 8z" fill="${hc.fill}"/>
      <path d="M46 25c8-3 18-3 26 1" stroke="${hc.highlight}" stroke-width="2.6" stroke-linecap="round" fill="none" opacity=".5"/>
    `;
  }

  function renderExpression(c) {
    let eyes = "";
    let brows = "";
    let mouth = "";

    if (c.expr === "excited") {
      brows = `
        <path d="M44 43c2.5-2.5 5.5-2.5 8 0" stroke="#221E38" stroke-width="2.2" stroke-linecap="round" fill="none"/>
        <path d="M68 43c2.5-2.5 5.5-2.5 8 0" stroke="#221E38" stroke-width="2.2" stroke-linecap="round" fill="none"/>
      `;
      eyes = `
        <path d="M45 52c2-4 5.5-4 7.5 0" stroke="#221E38" stroke-width="2.8" stroke-linecap="round" fill="none"/>
        <path d="M67.5 52c2-4 5.5-4 7.5 0" stroke="#221E38" stroke-width="2.8" stroke-linecap="round" fill="none"/>
      `;
      mouth = `
        <path d="M51 61h18c0 6-4 9-9 9s-9-3-9-9z" fill="#D94862" stroke="#221E38" stroke-width="2" stroke-linejoin="round"/>
        <path d="M54 67c2 1.8 10 1.8 12 0" stroke="#FF9EAE" stroke-width="2.2" stroke-linecap="round" fill="none"/>
      `;
    } else if (c.expr === "focus") {
      brows = `
        <path d="M44 45l9 1.5" stroke="#221E38" stroke-width="2.4" stroke-linecap="round"/>
        <path d="M76 45l-9 1.5" stroke="#221E38" stroke-width="2.4" stroke-linecap="round"/>
      `;
      eyes = `
        <circle cx="49" cy="52" r="3.4" fill="#221E38"/>
        <circle cx="71" cy="52" r="3.4" fill="#221E38"/>
        <circle cx="50.2" cy="50.8" r="1.1" fill="#FFFFFF"/>
        <circle cx="72.2" cy="50.8" r="1.1" fill="#FFFFFF"/>
      `;
      mouth = `<path d="M54 63h12" stroke="#221E38" stroke-width="2.5" stroke-linecap="round"/>`;
    } else if (c.expr === "cool") {
      brows = `
        <path d="M44 45.5l9-1.5" stroke="#221E38" stroke-width="2.3" stroke-linecap="round"/>
        <path d="M67 44l9 1.5" stroke="#221E38" stroke-width="2.3" stroke-linecap="round"/>
      `;
      eyes = `
        <rect x="44" y="50" width="10" height="4.5" rx="2.2" fill="#221E38"/>
        <rect x="66" y="50" width="10" height="4.5" rx="2.2" fill="#221E38"/>
        <circle cx="50.5" cy="51.6" r="1.1" fill="#FFFFFF"/>
        <circle cx="72.5" cy="51.6" r="1.1" fill="#FFFFFF"/>
      `;
      mouth = `<path d="M53 63c4 2.5 10 2.5 15-1" stroke="#221E38" stroke-width="2.5" stroke-linecap="round" fill="none"/>`;
    } else if (c.expr === "surprised") {
      brows = `
        <path d="M45 42c2.5-2.5 5.5-2.5 8 0" stroke="#221E38" stroke-width="2.2" stroke-linecap="round" fill="none"/>
        <path d="M67 42c2.5-2.5 5.5-2.5 8 0" stroke="#221E38" stroke-width="2.2" stroke-linecap="round" fill="none"/>
      `;
      eyes = `
        <circle cx="49" cy="52" r="4.2" fill="#221E38"/>
        <circle cx="71" cy="52" r="4.2" fill="#221E38"/>
        <circle cx="50.4" cy="50.5" r="1.4" fill="#FFFFFF"/>
        <circle cx="72.4" cy="50.5" r="1.4" fill="#FFFFFF"/>
      `;
      mouth = `<ellipse cx="60" cy="64" rx="4.2" ry="5" fill="#D94862" stroke="#221E38" stroke-width="2.1"/>`;
    } else if (c.expr === "wink") {
      brows = `
        <path d="M45 44c2.5-2 5.5-2 8 0" stroke="#221E38" stroke-width="2.1" stroke-linecap="round" fill="none"/>
        <path d="M67 45c2.5-1.5 5.5-1.5 8 0" stroke="#221E38" stroke-width="2.1" stroke-linecap="round" fill="none"/>
      `;
      eyes = `
        <circle cx="49" cy="52" r="3.6" fill="#221E38"/>
        <circle cx="50.3" cy="50.7" r="1.2" fill="#FFFFFF"/>
        <path d="M66.5 52c2.5-3.2 6.5-3.2 9 0" stroke="#221E38" stroke-width="2.6" stroke-linecap="round" fill="none"/>
      `;
      mouth = `<path d="M53 62c3.5 4.2 10.5 4.2 14 0" stroke="#221E38" stroke-width="2.5" stroke-linecap="round" fill="none"/>`;
    } else {
      // default: smile
      brows = `
        <path d="M45 44.5c2.5-1.8 5.5-1.8 8 0" stroke="#221E38" stroke-width="2.1" stroke-linecap="round" fill="none"/>
        <path d="M67 44.5c2.5-1.8 5.5-1.8 8 0" stroke="#221E38" stroke-width="2.1" stroke-linecap="round" fill="none"/>
      `;
      eyes = `
        <circle cx="49" cy="52" r="3.6" fill="#221E38"/>
        <circle cx="71" cy="52" r="3.6" fill="#221E38"/>
        <circle cx="50.3" cy="50.7" r="1.2" fill="#FFFFFF"/>
        <circle cx="72.3" cy="50.7" r="1.2" fill="#FFFFFF"/>
      `;
      mouth = `<path d="M53 62c3.5 4 10.5 4 14 0" stroke="#221E38" stroke-width="2.5" stroke-linecap="round" fill="none"/>`;
    }

    const blush = `
      <ellipse cx="42" cy="57.5" rx="4" ry="2.2" fill="#FF7B93" opacity=".32"/>
      <ellipse cx="78" cy="57.5" rx="4" ry="2.2" fill="#FF7B93" opacity=".32"/>
    `;

    return `${brows}<g class="char-eyes">${eyes}</g>${blush}${mouth}`;
  }

  function renderGlasses(c) {
    if (c.glasses === "square") {
      return `
        <g stroke="#242038" stroke-width="2.4" fill="rgba(255,255,255,0.22)">
          <rect x="40" y="46.5" width="17" height="11.5" rx="3"/>
          <rect x="63" y="46.5" width="17" height="11.5" rx="3"/>
          <line x1="57" y1="51.5" x2="63" y2="51.5" fill="none"/>
          <line x1="35" y1="50.5" x2="40" y2="50.5" fill="none"/>
          <line x1="80" y1="50.5" x2="85" y2="50.5" fill="none"/>
        </g>
      `;
    }
    if (c.glasses === "round") {
      return `
        <g stroke="#4E2AC7" stroke-width="2.3" fill="rgba(243,238,255,0.25)">
          <circle cx="48.5" cy="52" r="8.2"/>
          <circle cx="71.5" cy="52" r="8.2"/>
          <line x1="56.7" y1="52" x2="63.3" y2="52" fill="none"/>
          <line x1="35" y1="51" x2="40.3" y2="51" fill="none"/>
          <line x1="79.7" y1="51" x2="85" y2="51" fill="none"/>
        </g>
      `;
    }
    if (c.glasses === "half") {
      return `
        <g fill="none" stroke="#1E293B" stroke-width="2.6" stroke-linecap="round">
          <path d="M40 48.5h17"/>
          <path d="M63 48.5h17"/>
          <path d="M57 50.5h6" stroke-width="2"/>
          <path d="M41 49.5v4.5a5 5 0 0 0 5 4h5a5 5 0 0 0 5-4v-4.5" stroke-width="1.2" opacity=".6"/>
          <path d="M64 49.5v4.5a5 5 0 0 0 5 4h5a5 5 0 0 0 5-4v-4.5" stroke-width="1.2" opacity=".6"/>
        </g>
      `;
    }
    if (c.glasses === "cateye") {
      return `
        <g stroke="#6538E8" stroke-width="2.4" fill="rgba(255,255,255,0.2)">
          <path d="M38 46.5l19 2.5v4.5c0 3.2-3 5.2-8.5 5.2S40 56 39 52l-1-5.5z"/>
          <path d="M82 46.5l-19 2.5v4.5c0 3.2 3 5.2 8.5 5.2S80 56 81 52l1-5.5z"/>
          <line x1="57" y1="50.5" x2="63" y2="50.5" fill="none"/>
        </g>
      `;
    }
    return "";
  }

  function renderUniformBody(c, skin) {
    const isHijab = c.hair === "hijab_white" || c.hair === "hijab_grey";
    const sleeveEndY = isHijab ? 112 : 98;
    const armSkin = isHijab
      ? `<circle cx="30" cy="114" r="5" fill="${skin.fill}"/>`
      : `<rect x="26" y="96" width="8.5" height="17" rx="4.2" fill="${skin.fill}"/>`;
    const armSkinR = isHijab
      ? `<circle cx="90" cy="114" r="5" fill="${skin.fill}"/>`
      : `<rect x="85.5" y="96" width="8.5" height="17" rx="4.2" fill="${skin.fill}"/>`;

    const legsHtml = c.bottom === "skirt"
      ? `
        <g class="char-leg-left">
          <rect x="44" y="136" width="11" height="15" rx="4" fill="${skin.fill}"/>
          <rect x="44" y="143" width="11" height="10" fill="#FFFFFF"/>
          <rect x="41" y="151" width="16" height="8.5" rx="4" fill="#232036"/>
        </g>
        <g class="char-leg-right">
          <rect x="65" y="136" width="11" height="15" rx="4" fill="${skin.fill}"/>
          <rect x="65" y="143" width="11" height="10" fill="#FFFFFF"/>
          <rect x="63" y="151" width="16" height="8.5" rx="4" fill="#232036"/>
        </g>
        <!-- Grey pleated SMA/SMK skirt -->
        <path d="M40 113h40l7 28H33l7-28z" fill="#7D869C" stroke="#626B82" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="M49 114l-3 26M60 114v26M71 114l3 26" stroke="#656E85" stroke-width="1.6"/>
      `
      : `
        <!-- Grey SMA/SMK trousers (celana abu-abu) -->
        <g class="char-leg-left">
          <path d="M40 113h19v39H42z" fill="#7D869C" stroke="#626B82" stroke-width="1.6" stroke-linejoin="round"/>
          <rect x="41" y="150" width="17" height="9" rx="4.2" fill="#232036"/>
          <rect x="44" y="148" width="11" height="3.2" fill="#FFFFFF"/>
        </g>
        <g class="char-leg-right">
          <path d="M61 113h19l-2 39H61z" fill="#747D94" stroke="#626B82" stroke-width="1.6" stroke-linejoin="round"/>
          <rect x="62" y="150" width="17" height="9" rx="4.2" fill="#232036"/>
          <rect x="65" y="148" width="11" height="3.2" fill="#FFFFFF"/>
        </g>
        <rect x="40" y="112" width="40" height="9" fill="#7D869C"/>
      `;

    return `
      <!-- Ground contact shadow -->
      <ellipse cx="60" cy="159" rx="25" ry="4.8" fill="#2B1C63" opacity=".16"/>
      ${legsHtml}
      <!-- Left Arm (white shirt sleeve) -->
      <g class="char-arm-left">
        ${armSkin}
        <path d="M37 82c-8 2-12 9-12 18v${sleeveEndY - 94}h12V82z" fill="#FFFFFF" stroke="#D3D6E6" stroke-width="1.6" stroke-linejoin="round"/>
      </g>
      <!-- Right Arm (waves during lobby interaction) -->
      <g class="char-arm-right">
        ${armSkinR}
        <path d="M83 82c8 2 12 9 12 18v${sleeveEndY - 94}H83V82z" fill="#FFFFFF" stroke="#D3D6E6" stroke-width="1.6" stroke-linejoin="round"/>
      </g>
      <!-- White SMA/SMK Shirt Torso -->
      <path d="M38 82c0-4 4-7 10-7h24c6 0 10 3 10 7v31H38V82z" fill="#FFFFFF" stroke="#D3D6E6" stroke-width="1.8" stroke-linejoin="round"/>
      <!-- Shirt button placket -->
      <line x1="60" y1="84" x2="60" y2="112" stroke="#E4E7F2" stroke-width="1.5"/>
      <!-- OSIS pocket badge (left chest) -->
      <rect x="66" y="90" width="10" height="10.5" rx="2" fill="#F4F6FC" stroke="#D3D6E6" stroke-width="1.2"/>
      <path d="M69 93h4v4.5l-2 1.4-2-1.4V93z" fill="#E5B73B" stroke="#8C6712" stroke-width=".8"/>
      <!-- Grey SMA/SMK Tie -->
      <polygon points="56.5,82 63.5,82 62,88 58,88" fill="#68728B"/>
      <polygon points="58,88 62,88 63.8,108 60,112 56.2,108" fill="#7D869C" stroke="#5E677E" stroke-width="1.1"/>
      <!-- White Shirt Collar -->
      <polygon points="48,76 60,84 52,88 45,80" fill="#FFFFFF" stroke="#CBD0E2" stroke-width="1.3" stroke-linejoin="round"/>
      <polygon points="72,76 60,84 68,88 75,80" fill="#FFFFFF" stroke="#CBD0E2" stroke-width="1.3" stroke-linejoin="round"/>
      <!-- Black school belt + silver buckle -->
      <rect x="38.5" y="111" width="43" height="5.5" rx="1.5" fill="#232036"/>
      <rect x="56.5" y="111.5" width="7" height="4.5" rx="1" fill="#CBD5E1"/>
    `;
  }

  function renderAvatarSVG(specOrConfig, opts) {
    const c = normalizeConfig(specOrConfig);
    const skin = getSkin(c.skin);
    const hc = getHairColor(c.hairColor);
    const options = typeof opts === "number" ? { size: opts } : (opts || {});
    const mode = options.mode || "portrait"; // "full" | "portrait"
    const size = Number(options.size) || (mode === "full" ? 112 : 48);
    const decorative = Boolean(options.decorative);
    const a11y = decorative
      ? `aria-hidden="true"`
      : `role="img" aria-label="${describeConfig(c)}"`;

    const isHijab = c.hair === "hijab_white" || c.hair === "hijab_grey";
    const ears = isHijab
      ? ""
      : `<circle cx="34.5" cy="52" r="5" fill="${skin.shade}"/><circle cx="85.5" cy="52" r="5" fill="${skin.shade}"/>`;

    const headGroup = `
      <g class="char-head">
        ${renderBackHair(c, hc)}
        <!-- Neck -->
        <rect x="53.5" y="67" width="13" height="12" rx="5" fill="${skin.shade}"/>
        ${ears}
        <!-- Face -->
        <ellipse cx="60" cy="50" rx="25" ry="26" fill="${skin.fill}"/>
        ${renderExpression(c)}
        ${renderFrontHair(c, hc)}
        ${renderGlasses(c)}
      </g>
    `;

    if (mode === "full") {
      const h = Math.round(size * 1.375);
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 165" width="${size}" height="${h}" class="student-char-svg is-full" ${a11y}>` +
        renderUniformBody(c, skin) +
        headGroup +
        `</svg>`
      );
    }

    // Portrait crop (head + collar + grey tie) inside soft lavender frame matching kuis-sas-pav.html
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="16 8 88 88" width="${size}" height="${size}" class="student-char-svg is-portrait" ${a11y}>` +
      `<rect x="16" y="8" width="88" height="88" rx="22" fill="#F0EBFF"/>` +
      `<g>` +
      renderUniformBody(c, skin) +
      headGroup +
      `</g>` +
      `</svg>`
    );
  }

  // Backward-compatible wrapper signature renderSVG(id, sizePx, decorative)
  function renderSVG(id, sizePx, decorative) {
    return renderAvatarSVG(id, { mode: "portrait", size: sizePx || 48, decorative: Boolean(decorative) });
  }

  // ==========================================================================
  // INTERACTIVE WAITING ROOM STAGE (MOVING & INTERACTING SMA/SMK CHARACTERS)
  // ==========================================================================
  function createWaitingRoomStage(containerEl, options) {
    const opts = options || {};
    const actors = new Map(); // playerId -> { el, x, y, tx, ty, facing, walkUntil, pauseUntil, lastEmoteAt, bubbleEl, bubbleTimer, data }
    let paused = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let rafId = null;
    let lastTick = 0;
    let lastProxCheck = 0;
    let destroyed = false;

    function ensureSceneMarkup() {
      if (!containerEl) return;
      if (!containerEl.querySelector(".lobby-floor-layer")) {
        containerEl.innerHTML =
          `<div class="lobby-sky-decor" aria-hidden="true">` +
          `<div class="lobby-board-banner">` +
          `<span class="lobby-board-title">RUANG TUNGGU KELAS</span>` +
          `<span class="lobby-board-sub">Klik lantai untuk berjalan atau klik teman untuk menyapa</span>` +
          `</div>` +
          `</div>` +
          `<div class="lobby-floor-layer"></div>`;
      }
    }

    function showBubble(actor, text, animClass, durationMs) {
      if (!actor || !actor.el) return;
      if (actor.bubbleTimer) clearTimeout(actor.bubbleTimer);
      actor.el.classList.remove("is-waving", "is-jumping", "is-cheering");
      if (animClass) {
        // Trigger reflow so animation replays cleanly
        void actor.el.offsetWidth;
        actor.el.classList.add(animClass);
      }
      if (text && actor.bubbleEl) {
        actor.bubbleEl.textContent = text;
        actor.bubbleEl.hidden = false;
      }
      actor.bubbleTimer = setTimeout(() => {
        if (actor.bubbleEl) actor.bubbleEl.hidden = true;
        if (actor.el) actor.el.classList.remove("is-waving", "is-jumping", "is-cheering");
      }, durationMs || 2600);
    }

    function emoteToAnim(emote) {
      if (emote === "jump") return "is-jumping";
      if (emote === "cheer" || emote === "ready") return "is-cheering";
      return "is-waving";
    }

    function pickRandomTarget(actor) {
      actor.tx = 18 + Math.random() * 64;
      actor.ty = 64 + Math.random() * 28;
      actor.pauseUntil = 0;
    }

    function syncPeers(peers, myPlayerId) {
      ensureSceneMarkup();
      const floor = containerEl ? containerEl.querySelector(".lobby-floor-layer") : null;
      if (!floor) return;

      const list = Array.isArray(peers) ? peers : [];
      const seen = new Set();

      list.forEach((peer, idx) => {
        seen.add(peer.playerId);
        const isMe = Boolean(myPlayerId && peer.playerId === myPlayerId);
        let actor = actors.get(peer.playerId);

        const serverX = peer.lobbyState && typeof peer.lobbyState.x === "number" ? peer.lobbyState.x : null;
        const serverY = peer.lobbyState && typeof peer.lobbyState.y === "number" ? peer.lobbyState.y : null;

        if (!actor) {
          const el = document.createElement("button");
          el.type = "button";
          el.className = "lobby-actor" + (isMe ? " is-me" : "");
          el.setAttribute("data-pid", peer.playerId);
          el.setAttribute("aria-label", `${peer.name}, kelas ${peer.classCode}, absen ${peer.absentNumber || "-"}`);

          const rawX = serverX !== null ? serverX : (20 + ((idx * 19) % 60));
          const rawY = serverY !== null ? serverY : (66 + ((idx * 11) % 24));
          const startX = Math.max(18, Math.min(82, rawX));
          const startY = Math.max(64, Math.min(92, rawY));

          el.innerHTML =
            `<span class="lobby-bubble" hidden></span>` +
            `<span class="lobby-actor-figure">${renderAvatarSVG(peer.characterId, { mode: "full", size: 70, decorative: true })}</span>` +
            `<span class="lobby-nametag">` +
            `<span class="lobby-absen">${peer.absentNumber ? "No." + peer.absentNumber : ""}</span>` +
            `<span class="lobby-name">${String(peer.name || "Siswa").replace(/</g, "&lt;")}</span>` +
            `<span class="lobby-cls">${String(peer.classCode || "").replace(/</g, "&lt;")}</span>` +
            `</span>`;

          el.addEventListener("click", ev => {
            ev.stopPropagation();
            if (typeof opts.onPeerClick === "function") {
              opts.onPeerClick(peer, actor);
            } else {
              showBubble(actor, isMe ? "Halo semua!" : `Halo ${peer.name.split(" ")[0]}!`, "is-waving", 2200);
            }
          });

          floor.appendChild(el);
          actor = {
            el,
            bubbleEl: el.querySelector(".lobby-bubble"),
            figureEl: el.querySelector(".lobby-actor-figure"),
            x: startX,
            y: startY,
            tx: startX,
            ty: startY,
            facing: Math.random() > 0.5 ? 1 : -1,
            speed: 9 + Math.random() * 5,
            pauseUntil: Date.now() + 800 + Math.random() * 2400,
            lastEmoteAt: 0,
            lastCharId: peer.characterId,
            data: peer
          };
          actors.set(peer.playerId, actor);
          positionActorEl(actor);
        } else {
          // Update avatar or label if student customized their profile in lobby
          actor.el.classList.toggle("is-me", isMe);
          if (actor.lastCharId !== peer.characterId) {
            actor.lastCharId = peer.characterId;
            actor.figureEl.innerHTML = renderAvatarSVG(peer.characterId, { mode: "full", size: 70, decorative: true });
          }
          const nameEl = actor.el.querySelector(".lobby-name");
          const clsEl = actor.el.querySelector(".lobby-cls");
          const absEl = actor.el.querySelector(".lobby-absen");
          if (nameEl) nameEl.textContent = peer.name || "Siswa";
          if (clsEl) clsEl.textContent = peer.classCode || "";
          if (absEl) absEl.textContent = peer.absentNumber ? "No." + peer.absentNumber : "";
          actor.data = peer;
        }

        // Apply remote lobby reaction / click destination if newly updated
        if (peer.lobbyState && peer.lobbyState.emoteAt && peer.lobbyState.emoteAt > actor.lastEmoteAt) {
          actor.lastEmoteAt = peer.lobbyState.emoteAt;
          if (typeof peer.lobbyState.x === "number" && typeof peer.lobbyState.y === "number") {
            actor.tx = Math.max(18, Math.min(82, peer.lobbyState.x));
            actor.ty = Math.max(64, Math.min(92, peer.lobbyState.y));
            actor.pauseUntil = 0;
          }
          const msg = peer.lobbyState.message || (LOBBY_REACTIONS.find(r => r.id === peer.lobbyState.emote)?.bubble || "Halo!");
          showBubble(actor, msg, emoteToAnim(peer.lobbyState.emote), 2800);
        }
      });

      // Remove peers who left
      actors.forEach((actor, pid) => {
        if (!seen.has(pid)) {
          if (actor.bubbleTimer) clearTimeout(actor.bubbleTimer);
          if (actor.el && actor.el.parentNode) actor.el.parentNode.removeChild(actor.el);
          actors.delete(pid);
        }
      });
    }

    function positionActorEl(actor) {
      actor.el.style.left = actor.x.toFixed(2) + "%";
      actor.el.style.top = actor.y.toFixed(2) + "%";
      actor.el.style.zIndex = String(Math.round(actor.y) + 10);
      if (actor.figureEl) {
        actor.figureEl.style.transform = actor.facing < 0 ? "scaleX(-1)" : "scaleX(1)";
      }
    }

    function moveActorTo(playerId, targetX, targetY, bubbleText, emote) {
      const actor = actors.get(playerId);
      if (!actor) return;
      actor.tx = Math.max(18, Math.min(82, targetX));
      actor.ty = Math.max(64, Math.min(92, targetY));
      actor.pauseUntil = 0;
      if (bubbleText || emote) {
        showBubble(actor, bubbleText, emoteToAnim(emote || "wave"), 2600);
      }
    }

    function triggerReaction(playerId, emote, bubbleText) {
      const actor = actors.get(playerId);
      if (!actor) return;
      showBubble(actor, bubbleText, emoteToAnim(emote), 2800);
    }

    function step(ts) {
      if (destroyed) return;
      if (!lastTick) lastTick = ts;
      const dt = Math.min(0.08, (ts - lastTick) / 1000);
      lastTick = ts;

      if (!paused) {
        const now = Date.now();
        actors.forEach(actor => {
          const dx = actor.tx - actor.x;
          const dy = actor.ty - actor.y;
          const dist = Math.hypot(dx, dy);

          if (dist > 1.2) {
            const move = Math.min(dist, actor.speed * dt);
            actor.x += (dx / dist) * move;
            actor.y += (dy / dist) * move;
            if (Math.abs(dx) > 0.3) actor.facing = dx < 0 ? -1 : 1;
            actor.el.classList.add("is-walking");
            positionActorEl(actor);
          } else {
            actor.el.classList.remove("is-walking");
            if (!actor.pauseUntil) {
              actor.pauseUntil = now + 2200 + Math.random() * 3600;
            } else if (now >= actor.pauseUntil) {
              pickRandomTarget(actor);
            }
          }
        });

        // Peer-to-peer friendly wave when two avatars pass close to each other
        if (now - lastProxCheck > 3200 && actors.size >= 2) {
          lastProxCheck = now;
          const list = Array.from(actors.values());
          for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
              const a = list[i];
              const b = list[j];
              const d = Math.hypot(a.x - b.x, a.y - b.y);
              if (d < 13 && Math.random() < 0.38) {
                a.facing = b.x >= a.x ? 1 : -1;
                b.facing = a.x >= b.x ? 1 : -1;
                positionActorEl(a);
                positionActorEl(b);
                if (a.bubbleEl && a.bubbleEl.hidden) showBubble(a, "Halo!", "is-waving", 1800);
                if (b.bubbleEl && b.bubbleEl.hidden) showBubble(b, "Siap!", "is-waving", 1800);
                break;
              }
            }
          }
        }
      } else {
        actors.forEach(a => a.el.classList.remove("is-walking"));
      }

      rafId = window.requestAnimationFrame(step);
    }

    function handleStageClick(ev) {
      if (typeof opts.onFloorClick !== "function") return;
      const floor = containerEl.querySelector(".lobby-floor-layer");
      if (!floor) return;
      const rect = floor.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const xPct = Math.max(18, Math.min(82, ((ev.clientX - rect.left) / rect.width) * 100));
      const yPct = Math.max(64, Math.min(92, ((ev.clientY - rect.top) / rect.height) * 100));
      opts.onFloorClick(Math.round(xPct), Math.round(yPct));
    }

    if (containerEl) {
      ensureSceneMarkup();
      containerEl.addEventListener("click", handleStageClick);
    }
    rafId = window.requestAnimationFrame(step);

    return {
      syncPeers,
      moveActorTo,
      triggerReaction,
      setPaused(flag) {
        paused = Boolean(flag);
        if (containerEl) containerEl.classList.toggle("is-paused", paused);
      },
      isPaused: () => paused,
      destroy() {
        destroyed = true;
        if (rafId) window.cancelAnimationFrame(rafId);
        if (containerEl) containerEl.removeEventListener("click", handleStageClick);
        actors.forEach(a => {
          if (a.bubbleTimer) clearTimeout(a.bubbleTimer);
        });
        actors.clear();
      }
    };
  }

  global.QuizCharacters = {
    GENDERS,
    HAIR_STYLES,
    SKIN_TONES,
    HAIR_COLORS,
    GLASSES_STYLES,
    EXPRESSIONS,
    BOTTOMS,
    LOBBY_REACTIONS,
    DEFAULT_CONFIG,
    normalizeConfig,
    serializeConfig,
    randomConfig,
    describeConfig,
    renderAvatarSVG,
    renderSVG,
    get: id => ({ id: serializeConfig(id), name: describeConfig(id), role: "Siswa SMA/SMK" }),
    createWaitingRoomStage
  };
})(typeof window !== "undefined" ? window : globalThis);
