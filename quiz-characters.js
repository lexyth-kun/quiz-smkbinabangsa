/**
 * RuangKuis SMK Bina Bangsa: "Lemari Dandan" Avatar Studio & Interactive Waiting Room
 *
 * Dress-up wardrobe for full-body Indonesian SMK students:
 *  13 male hairstyles, 14 female hairstyles / hijab, 6 skin tones, 8 hair + 8 hijab colors,
 *  10 expressions + 4 cheek details, 8 SMK outfits with matching bottoms, 7 headwear,
 *  8 glasses, 8 hand props, 4 shoes and 6 stage auras, plus 5 one-click presets.
 *
 * Spec format (server keeps it opaque, max 180 chars):
 *  v3|gender|hair|skin|hairColor|glasses|expr|bottom|outfit|headwear|prop|cheek|shoes|aura
 *  Legacy v2|gender|hair|skin|hairColor|glasses|expr|bottom specs still render (new fields default).
 *
 * Performance for 25+ classes x 40 students on one projector or phone:
 *  - LRU SVG string cache (MAX_SVG_CACHE = 1200)
 *  - WaitingRoomStage moves actors with GPU transform: translate3d(...)
 *  - max 45 actors on stage (+ "+N peserta lainnya" badge)
 *  - requestAnimationFrame pauses while the tab is hidden or the quiz screen is active
 */
(function (global) {
  "use strict";

  // ==========================================================================
  // WARDROBE CATALOG
  // ==========================================================================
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
      { id: "medium", label: "Poni Sedang" },
      { id: "wolf", label: "Wolf Cut" },
      { id: "curtain", label: "Curtain Bangs" },
      { id: "mullet", label: "Mullet Rapi" },
      { id: "manbun", label: "Man Bun" },
      { id: "spiky", label: "Jabrik Spike" },
      { id: "quiff", label: "Quiff Fade" },
      { id: "messy", label: "Messy Textured" }
    ],
    female: [
      { id: "hijab_white", label: "Hijab Putih" },
      { id: "hijab_grey", label: "Hijab Abu-Abu" },
      { id: "hijab_pashmina", label: "Hijab Pashmina" },
      { id: "hijab_sport", label: "Hijab Sport" },
      { id: "long", label: "Panjang Lurus" },
      { id: "bob", label: "Bob Sebahu" },
      { id: "ponytail", label: "Kuncir Kuda" },
      { id: "twinbun", label: "Twin Bun" },
      { id: "braids", label: "Kepang Dua" },
      { id: "hime", label: "Hime Cut" },
      { id: "wavy", label: "Wavy Panjang" },
      { id: "curtain_f", label: "Curtain Bangs" },
      { id: "pixie", label: "Pixie Cut" },
      { id: "halfup", label: "Half Up Bun" }
    ]
  };

  const SKIN_TONES = [
    { id: "t1", label: "Cerah", fill: "#FCE0CA", shade: "#EDC3A4" },
    { id: "t2", label: "Kuning Langsat", fill: "#F2C49D", shade: "#DFA77D" },
    { id: "t3", label: "Sawo Matang", fill: "#DC9F74", shade: "#C48459" },
    { id: "t4", label: "Eksotis", fill: "#B77B54", shade: "#9D633E" },
    { id: "t5", label: "Cokelat Tua", fill: "#92603F", shade: "#7A4D31" },
    { id: "t6", label: "Porselen", fill: "#FFEFE4", shade: "#F3D7C5" }
  ];

  const HAIR_COLORS = [
    { id: "h1", label: "Hitam Alami", fill: "#1F1C2C", highlight: "#36314A" },
    { id: "h2", label: "Cokelat Tua", fill: "#3F2920", highlight: "#5C3E32" },
    { id: "h3", label: "Hitam Kebiruan", fill: "#1D2842", highlight: "#33446B" },
    { id: "h4", label: "Cokelat Hangat", fill: "#65402B", highlight: "#85573D" },
    { id: "h5", label: "Karamel", fill: "#8C5A32", highlight: "#B07A4A" },
    { id: "h6", label: "Abu Ash", fill: "#6B6E7E", highlight: "#9195A6" },
    { id: "h7", label: "Burgundy", fill: "#5E1F2E", highlight: "#86344A" },
    { id: "h8", label: "Pirang Madu", fill: "#B88A45", highlight: "#D8AE62" }
  ];

  // Same h1..h8 slot, used as hijab fabric color for Pashmina & Sport hijab
  const HIJAB_COLORS = [
    { id: "h1", label: "Navy", fill: "#2B3A67", shade: "#1F2B4F" },
    { id: "h2", label: "Hitam", fill: "#2A2834", shade: "#18161F" },
    { id: "h3", label: "Mocca", fill: "#A47E62", shade: "#8A6650" },
    { id: "h4", label: "Sage", fill: "#93A98A", shade: "#78906F" },
    { id: "h5", label: "Dusty Pink", fill: "#D8A1A6", shade: "#C0868C" },
    { id: "h6", label: "Lilac", fill: "#B6A3E0", shade: "#9A85CC" },
    { id: "h7", label: "Maroon", fill: "#7A2E3B", shade: "#5F222D" },
    { id: "h8", label: "Putih Gading", fill: "#F3EEE2", shade: "#DDD5C2" }
  ];

  const GLASSES_STYLES = [
    { id: "none", label: "Tanpa" },
    { id: "square", label: "Kotak" },
    { id: "round", label: "Bulat" },
    { id: "half", label: "Half-Rim" },
    { id: "cateye", label: "Cat Eye" },
    { id: "aviator", label: "Aviator" },
    { id: "shades", label: "Kacamata Hitam" },
    { id: "heart", label: "Hati" },
    { id: "sport", label: "Visor Sport" }
  ];

  const EXPRESSIONS = [
    { id: "smile", label: "Senyum" },
    { id: "excited", label: "Semangat" },
    { id: "focus", label: "Fokus" },
    { id: "cool", label: "Keren" },
    { id: "surprised", label: "Terkejut" },
    { id: "wink", label: "Kedip" },
    { id: "laugh", label: "Tertawa" },
    { id: "shy", label: "Malu-Malu" },
    { id: "smirk", label: "Percaya Diri" },
    { id: "calm", label: "Tenang" }
  ];

  const CHEEKS = [
    { id: "blush", label: "Merona" },
    { id: "none", label: "Natural" },
    { id: "freckles", label: "Bintik Manis" },
    { id: "star", label: "Stiker Bintang" }
  ];

  const OUTFITS = [
    { id: "osis", label: "Seragam OSIS" },
    { id: "vest", label: "Rompi Rajut" },
    { id: "varsity", label: "Jaket Varsity" },
    { id: "cardigan", label: "Kardigan" },
    { id: "batik", label: "Kemeja Batik" },
    { id: "pramuka", label: "Pramuka" },
    { id: "almamater", label: "Jas Almamater" },
    { id: "hoodie", label: "Hoodie" }
  ];

  const BOTTOMS = [
    { id: "pants", label: "Celana" },
    { id: "skirt", label: "Rok" }
  ];

  const HEADWEAR = [
    { id: "none", label: "Tanpa" },
    { id: "school_cap", label: "Topi Sekolah" },
    { id: "beret", label: "Baret" },
    { id: "beanie", label: "Beanie" },
    { id: "headphone", label: "Headphone Studio" },
    { id: "ribbon", label: "Pita" },
    { id: "bucket", label: "Bucket Hat" },
    { id: "headband", label: "Bando" }
  ];

  const PROPS = [
    { id: "none", label: "Tanpa" },
    { id: "camera", label: "Kamera" },
    { id: "clapper", label: "Clapperboard" },
    { id: "pentab", label: "Pen Tablet" },
    { id: "sketchbook", label: "Sketchbook" },
    { id: "laptop", label: "Laptop" },
    { id: "tumbler", label: "Tumbler" },
    { id: "trophy", label: "Piala" },
    { id: "mic", label: "Mikrofon" }
  ];

  const SHOES = [
    { id: "sneaker", label: "Sneakers Putih" },
    { id: "pantofel", label: "Pantofel Hitam" },
    { id: "canvas", label: "Kanvas Klasik" },
    { id: "sport", label: "Sepatu Sport" }
  ];

  const AURAS = [
    { id: "none", label: "Tanpa" },
    { id: "sparkle", label: "Kilau Bintang" },
    { id: "glow", label: "Cahaya Ungu" },
    { id: "hearts", label: "Hujan Hati" },
    { id: "notes", label: "Not Lo-Fi" },
    { id: "fire", label: "Api Semangat" },
    { id: "confetti", label: "Konfeti" }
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
    bottom: "pants",
    outfit: "osis",
    headwear: "none",
    prop: "none",
    cheek: "blush",
    shoes: "sneaker",
    aura: "none"
  };

  const SPEC_FIELDS = [
    "gender", "hair", "skin", "hairColor", "glasses", "expr", "bottom",
    "outfit", "headwear", "prop", "cheek", "shoes", "aura"
  ];

  // 5 one-click presets for the "Lemari Dandan"
  const PRESETS = [
    {
      id: "kreator_dkv",
      label: "Kreator DKV",
      config: { gender: "male", hair: "curtain", skin: "t2", hairColor: "h2", glasses: "round", expr: "excited", bottom: "pants", outfit: "varsity", headwear: "beret", prop: "camera", cheek: "blush", shoes: "canvas", aura: "sparkle" }
    },
    {
      id: "ketua_osis",
      label: "Ketua OSIS",
      config: { gender: "female", hair: "hijab_white", skin: "t1", hairColor: "h1", glasses: "half", expr: "smile", bottom: "skirt", outfit: "almamater", headwear: "none", prop: "trophy", cheek: "blush", shoes: "pantofel", aura: "glow" }
    },
    {
      id: "pramuka",
      label: "Pramuka Siaga",
      config: { gender: "male", hair: "buzz", skin: "t3", hairColor: "h1", glasses: "none", expr: "smirk", bottom: "pants", outfit: "pramuka", headwear: "school_cap", prop: "tumbler", cheek: "none", shoes: "pantofel", aura: "fire" }
    },
    {
      id: "ilustrator",
      label: "Ilustrator Kalem",
      config: { gender: "female", hair: "hime", skin: "t6", hairColor: "h7", glasses: "cateye", expr: "shy", bottom: "skirt", outfit: "cardigan", headwear: "ribbon", prop: "pentab", cheek: "star", shoes: "sneaker", aura: "hearts" }
    },
    {
      id: "hijab_sporty",
      label: "Hijab Sporty",
      config: { gender: "female", hair: "hijab_sport", skin: "t4", hairColor: "h6", glasses: "sport", expr: "wink", bottom: "pants", outfit: "hoodie", headwear: "headphone", prop: "laptop", cheek: "freckles", shoes: "sport", aura: "notes" }
    }
  ];

  const byId = (list, id) => list.find(x => x.id === id);
  const hasId = (list, id) => list.some(x => x.id === id);

  function getSkin(id) {
    return byId(SKIN_TONES, id) || SKIN_TONES[1];
  }

  function getHairColor(id) {
    return byId(HAIR_COLORS, id) || HAIR_COLORS[0];
  }

  function getHijabColor(id) {
    return byId(HIJAB_COLORS, id) || HIJAB_COLORS[0];
  }

  function isHijabStyle(hairId) {
    return String(hairId || "").startsWith("hijab_");
  }

  // Pashmina & Sport hijab use the h1..h8 color slot; white/grey hijab have a fixed fabric color.
  function usesHairColorSlot(hairId) {
    return !isHijabStyle(hairId) || hairId === "hijab_pashmina" || hairId === "hijab_sport";
  }

  function normalizeConfig(input) {
    let cfg = { ...DEFAULT_CONFIG };
    if (typeof input === "string" && /^v[23]\|/.test(input)) {
      const parts = input.split("|");
      SPEC_FIELDS.forEach((field, i) => {
        if (parts[i + 1]) cfg[field] = parts[i + 1];
      });
      if (!parts[2]) cfg.hair = cfg.gender === "female" ? "hijab_white" : "side";
    } else if (input && typeof input === "object") {
      cfg = { ...cfg, ...input };
    }

    cfg.gender = cfg.gender === "female" ? "female" : "male";
    const validHairs = HAIR_STYLES[cfg.gender];
    if (!hasId(validHairs, cfg.hair)) cfg.hair = validHairs[0].id;
    if (!hasId(SKIN_TONES, cfg.skin)) cfg.skin = DEFAULT_CONFIG.skin;
    if (!hasId(HAIR_COLORS, cfg.hairColor)) cfg.hairColor = DEFAULT_CONFIG.hairColor;
    if (!hasId(GLASSES_STYLES, cfg.glasses)) cfg.glasses = "none";
    if (!hasId(EXPRESSIONS, cfg.expr)) cfg.expr = "smile";
    if (!hasId(OUTFITS, cfg.outfit)) cfg.outfit = DEFAULT_CONFIG.outfit;
    if (!hasId(HEADWEAR, cfg.headwear)) cfg.headwear = "none";
    if (!hasId(PROPS, cfg.prop)) cfg.prop = "none";
    if (!hasId(CHEEKS, cfg.cheek)) cfg.cheek = DEFAULT_CONFIG.cheek;
    if (!hasId(SHOES, cfg.shoes)) cfg.shoes = DEFAULT_CONFIG.shoes;
    if (!hasId(AURAS, cfg.aura)) cfg.aura = "none";
    cfg.bottom = cfg.bottom === "skirt" && cfg.gender === "female" ? "skirt" : "pants";

    // Keep only known fields (drops stray keys from old localStorage)
    const out = {};
    SPEC_FIELDS.forEach(f => {
      out[f] = cfg[f];
    });
    return out;
  }

  function serializeConfig(input) {
    const c = normalizeConfig(input);
    return "v3|" + SPEC_FIELDS.map(f => c[f]).join("|");
  }

  function randomConfig(preferredGender) {
    const gender = preferredGender || (Math.random() > 0.5 ? "female" : "male");
    const pick = arr => arr[Math.floor(Math.random() * arr.length)].id;
    const maybe = (arr, chance) => (Math.random() < chance ? pick(arr.filter(x => x.id !== "none")) : "none");
    return normalizeConfig({
      gender,
      hair: pick(HAIR_STYLES[gender]),
      skin: pick(SKIN_TONES),
      hairColor: pick(HAIR_COLORS),
      glasses: maybe(GLASSES_STYLES, 0.45),
      expr: pick(EXPRESSIONS),
      bottom: gender === "female" && Math.random() < 0.5 ? "skirt" : "pants",
      outfit: pick(OUTFITS),
      headwear: maybe(HEADWEAR, 0.5),
      prop: maybe(PROPS, 0.65),
      cheek: pick(CHEEKS),
      shoes: pick(SHOES),
      aura: maybe(AURAS, 0.6)
    });
  }

  function describeConfig(input) {
    const c = normalizeConfig(input);
    const gLbl = c.gender === "female" ? "Siswi" : "Siswa";
    const hObj = byId(HAIR_STYLES[c.gender], c.hair);
    const oObj = byId(OUTFITS, c.outfit);
    const eObj = byId(EXPRESSIONS, c.expr);
    const bits = [gLbl + " SMK", hObj ? hObj.label : "", oObj ? oObj.label : "", eObj ? eObj.label : ""];
    const glObj = byId(GLASSES_STYLES, c.glasses);
    if (glObj && glObj.id !== "none") bits.push("Kacamata " + glObj.label);
    const hwObj = byId(HEADWEAR, c.headwear);
    if (hwObj && hwObj.id !== "none") bits.push(hwObj.label);
    const pObj = byId(PROPS, c.prop);
    if (pObj && pObj.id !== "none") bits.push(pObj.label);
    return bits.filter(Boolean).join(" · ");
  }

  // ==========================================================================
  // SVG LAYERS: HAIR & HIJAB
  // ==========================================================================
  function hijabPalette(c) {
    if (c.hair === "hijab_white") return { fill: "#F8F9FD", shade: "#EFF1FA", stroke: "#D3D6E6", front: "#FFFFFF", line: "#E4E6F2" };
    if (c.hair === "hijab_grey") return { fill: "#8C94AA", shade: "#7D859B", stroke: "#6E768D", front: "#9AA2B8", line: "#B7BED1" };
    const h = getHijabColor(c.hairColor);
    return { fill: h.fill, shade: h.shade, stroke: h.shade, front: h.fill, line: h.shade };
  }

  function renderBackHair(c, hc) {
    if (isHijabStyle(c.hair)) {
      const p = hijabPalette(c);
      if (c.hair === "hijab_sport") {
        return `
          <path d="M30 44c0-19 13-31 30-31s30 12 30 31v24c0 9-11 15-30 15s-30-6-30-15V44z" fill="${p.fill}" stroke="${p.stroke}" stroke-width="1.8"/>
          <path d="M37 75c7 6 15 9 23 9s16-3 23-9l-3 10c-6 4-13 5-20 5s-14-1-20-5l-3-10z" fill="${p.shade}"/>
        `;
      }
      const drape = c.hair === "hijab_pashmina"
        ? `<path d="M83 62c9 10 10 26 3 40l-12 12c3-15 2-30-6-44z" fill="${p.shade}" stroke="${p.stroke}" stroke-width="1.2"/>`
        : "";
      return `
        <path d="M29 44c0-20 13-32 31-32s31 12 31 32v28c0 11-11 19-31 19s-31-8-31-19V44z" fill="${p.fill}" stroke="${p.stroke}" stroke-width="2"/>
        <path d="M35 76c7 8 15 12 25 12s18-4 25-12l-5 15c-7 4-13 6-20 6s-13-2-20-6l-5-15z" fill="${p.shade}" stroke="${p.stroke}" stroke-width="1.6"/>
        ${drape}
      `;
    }
    const F = hc.fill;
    const H = hc.highlight;
    switch (c.hair) {
      case "long":
        return `
          <path d="M31 44c0-19 13-30 29-30s29 11 29 30v43c0 7-6 11-13 11H44c-7 0-13-4-13-11V44z" fill="${F}"/>
          <path d="M36 45v44M84 45v44" stroke="${H}" stroke-width="3" stroke-linecap="round" opacity=".45"/>
        `;
      case "bob":
        return `<path d="M31 45c0-18 13-30 29-30s29 12 29 30v23c0 9-7 15-15 15H46c-8 0-15-6-15-15V45z" fill="${F}"/>`;
      case "ponytail":
        return `
          <path d="M77 32c14 2 22 14 19 32-2 10-7 16-12 20-3-8-2-17-6-26l-1-26z" fill="${F}"/>
          <circle cx="80" cy="34" r="5" fill="#6538E8"/>
          <path d="M33 44c0-17 12-29 27-29s27 12 27 29v12H33V44z" fill="${F}"/>
        `;
      case "twinbun":
        return `
          <circle cx="30" cy="30" r="11" fill="${F}"/>
          <circle cx="90" cy="30" r="11" fill="${F}"/>
          <circle cx="34" cy="34" r="3.6" fill="#6538E8"/>
          <circle cx="86" cy="34" r="3.6" fill="#6538E8"/>
          <path d="M33 45c0-17 12-29 27-29s27 12 27 29v14H33V45z" fill="${F}"/>
        `;
      case "braids":
        return `
          <path d="M32 45c0-17 12-29 28-29s28 12 28 29v16H32V45z" fill="${F}"/>
          <g fill="${F}" stroke="${H}" stroke-width="1">
            <ellipse cx="35" cy="66" rx="5.5" ry="6.5"/><ellipse cx="34" cy="77" rx="5" ry="6"/><ellipse cx="33.5" cy="87" rx="4.6" ry="5.6"/>
            <ellipse cx="85" cy="66" rx="5.5" ry="6.5"/><ellipse cx="86" cy="77" rx="5" ry="6"/><ellipse cx="86.5" cy="87" rx="4.6" ry="5.6"/>
          </g>
          <circle cx="33.5" cy="94" r="3" fill="#FF6F91"/><circle cx="86.5" cy="94" r="3" fill="#FF6F91"/>
          <path d="M32 95l-2 6M34.5 95l1 6M87.5 95l2 6M85 95l-1 6" stroke="${F}" stroke-width="2.4" stroke-linecap="round"/>
        `;
      case "hime":
        return `
          <path d="M31 44c0-19 13-30 29-30s29 11 29 30v46c0 5-4 8-9 8H40c-5 0-9-3-9-8V44z" fill="${F}"/>
          <path d="M37 47v45M83 47v45" stroke="${H}" stroke-width="2.6" stroke-linecap="round" opacity=".4"/>
        `;
      case "wavy":
        return `
          <path d="M31 44c0-19 13-30 29-30s29 11 29 30v14c3 5-3 9 0 14s-3 9 0 14-4 10-10 10H42c-6 0-10-5-10-10 3-5-3-9 0-14s-3-9 0-14V44z" fill="${F}"/>
          <path d="M37 52c3 6-3 11 0 17s-3 11 0 16M83 52c-3 6 3 11 0 17s3 11 0 16" stroke="${H}" stroke-width="2.4" fill="none" stroke-linecap="round" opacity=".5"/>
        `;
      case "curtain_f":
        return `
          <path d="M31 44c0-19 13-30 29-30s29 11 29 30v40c0 6-5 10-11 10H42c-6 0-11-4-11-10V44z" fill="${F}"/>
          <path d="M37 50v38M83 50v38" stroke="${H}" stroke-width="2.4" stroke-linecap="round" opacity=".42"/>
        `;
      case "halfup":
        return `
          <circle cx="60" cy="15" r="8" fill="${F}"/>
          <path d="M55 14c3-3 7-3 10 0" stroke="${H}" stroke-width="2" fill="none" stroke-linecap="round"/>
          <path d="M31 44c0-19 13-30 29-30s29 11 29 30v38c0 6-5 10-11 10H42c-6 0-11-4-11-10V44z" fill="${F}"/>
        `;
      case "medium":
        return `<path d="M32 45c0-17 12-29 28-29s28 12 28 29v15H32V45z" fill="${F}"/>`;
      case "wolf":
        return `<path d="M31 46c0-19 13-31 29-31s29 12 29 31v14c-3 4-6 6-9 6l-2-11-3 9-4-7H47l-4 7-3-9-2 11c-3 0-6-2-9-6V46z" fill="${F}"/>`;
      case "mullet":
        return `<path d="M32 44c0-17 12-28 28-28s28 11 28 28v24c0 5-3 8-7 8h-4V62H43v14h-4c-4 0-7-3-7-8V44z" fill="${F}"/>`;
      case "manbun":
        return `
          <circle cx="60" cy="15" r="8.5" fill="${F}"/>
          <path d="M54 13c4-3 8-3 12 0" stroke="${H}" stroke-width="2" fill="none" stroke-linecap="round"/>
          <path d="M34 44c0-16 11-27 26-27s26 11 26 27v8H34v-8z" fill="${F}"/>
        `;
      case "messy":
        return `<path d="M32 46c0-18 12-29 28-29s28 11 28 29v10l-4-3-2 5-3-4H41l-3 4-2-5-4 3V46z" fill="${F}"/>`;
      case "pixie":
        return `<path d="M33 46c0-17 12-28 27-28s27 11 27 28v8l-4 2-2-6H39l-2 6-4-2v-8z" fill="${F}"/>`;
      default:
        return "";
    }
  }

  function renderFrontHair(c, hc) {
    if (isHijabStyle(c.hair)) {
      const p = hijabPalette(c);
      const sportStripe = c.hair === "hijab_sport"
        ? `<path d="M37 35c6-7 14-10 23-10s17 3 23 10" stroke="#FFFFFF" stroke-width="2.6" fill="none" opacity=".75"/>`
        : `<path d="M40 28c6-4 13-6 20-6s14 2 20 6" stroke="${p.line}" stroke-width="2" fill="none"/>`;
      const pin = c.hair === "hijab_pashmina"
        ? `<circle cx="80" cy="70" r="2.2" fill="#E5B73B" stroke="#8C6712" stroke-width=".6"/>`
        : "";
      return `
        <path d="M35 48c0-15 11-26 25-26s25 11 25 26c0 12-6 23-15 27 9-2 17-9 19-20 2-18-10-37-29-37S29 37 31 55c2 11 10 18 19 20-9-4-15-15-15-27z" fill="${p.front}" stroke="${p.stroke}" stroke-width="1.8"/>
        ${sportStripe}
        ${pin}
      `;
    }
    const F = hc.fill;
    const H = hc.highlight;
    switch (c.hair) {
      case "side":
        return `
          <path d="M33 46c0-17 11-28 27-28 15 0 27 10 27 26l-4 3c-2-10-10-14-18-14-9 0-17 4-25 12-3 2-5 2-7 1z" fill="${F}"/>
          <path d="M43 24c9-3 19-2 27 4" stroke="${H}" stroke-width="3" stroke-linecap="round" fill="none" opacity=".6"/>
        `;
      case "buzz":
        return `<path d="M35 42c1-14 11-23 25-23s24 9 25 23c-7-5-16-7-25-7s-18 2-25 7z" fill="${F}"/>`;
      case "undercut":
        return `
          <path d="M34 41c-1-13 9-26 26-26 14 0 26 8 27 23l-5 2c-5-8-14-11-23-10-10 1-17 6-25 11z" fill="${F}"/>
          <path d="M38 28c10-10 28-11 40-2" stroke="${H}" stroke-width="3.5" stroke-linecap="round" fill="none" opacity=".55"/>
        `;
      case "curly":
        return `
          <g fill="${F}">
            <circle cx="40" cy="30" r="10"/><circle cx="52" cy="24" r="11"/><circle cx="66" cy="24" r="11"/>
            <circle cx="79" cy="30" r="10"/><circle cx="36" cy="40" r="7"/><circle cx="84" cy="40" r="7"/>
          </g>
        `;
      case "comma":
        return `<path d="M33 46c0-17 11-29 27-29s27 12 27 29c-5-6-10-12-17-13-4 6-8 9-12 9 1-4 2-8 1-11-8 1-15 7-26 15z" fill="${F}"/>`;
      case "medium":
        return `<path d="M32 47c0-17 12-29 28-29s28 12 28 29c-6-7-12-12-19-14-4 5-10 7-18 7-7 0-13 2-19 7z" fill="${F}"/>`;
      case "wolf":
        return `
          <path d="M33 47c0-18 12-30 27-30s27 12 27 30l-5-6-3 7-5-9-4 8-5-10-5 10-4-8-5 9-3-7z" fill="${F}"/>
          <path d="M44 24c8-4 17-4 25 0" stroke="${H}" stroke-width="2.6" stroke-linecap="round" fill="none" opacity=".55"/>
        `;
      case "curtain":
      case "curtain_f":
        return `
          <path d="M33 48c0-18 12-30 27-30s27 12 27 30c-4-9-9-15-16-17-3 3-6 5-11 6-5-1-8-3-11-6-7 2-12 8-16 17z" fill="${F}"/>
          <path d="M60 19v12" stroke="${H}" stroke-width="1.6" opacity=".6"/>
        `;
      case "mullet":
        return `
          <path d="M34 44c0-15 11-26 26-26s26 11 26 26l-5-3-2 4-4-6-6 4-6-5-6 5-6-4-4 6-2-4z" fill="${F}"/>
          <path d="M44 25c7-3 16-3 24 1" stroke="${H}" stroke-width="2.4" stroke-linecap="round" fill="none" opacity=".55"/>
        `;
      case "manbun":
        return `
          <path d="M34 44c0-16 11-27 26-27s26 11 26 27c-6-8-15-12-26-12s-20 4-26 12z" fill="${F}"/>
          <path d="M45 24c5 3 9 8 10 12M60 22v12M75 24c-5 3-9 8-10 12" stroke="${H}" stroke-width="1.8" fill="none" opacity=".55"/>
        `;
      case "spiky":
        return `<path d="M33 44l2-14 6 6 4-14 7 9 8-13 6 12 7-9 4 13 6-5 2 15c-8-5-17-8-27-8s-19 3-25 8z" fill="${F}"/>`;
      case "quiff":
        return `
          <path d="M35 42c0-12 9-20 22-22 4-6 14-8 22-4 4 2 7 6 8 12l-4 4c-4-6-11-9-20-9-11 0-19 6-28 19z" fill="${F}"/>
          <path d="M34 44c0-4 1-7 2-10M86 44c0-4-1-7-2-10" stroke="${F}" stroke-width="3" opacity=".45"/>
          <path d="M57 19c6-4 14-4 20 1" stroke="${H}" stroke-width="2.6" stroke-linecap="round" fill="none" opacity=".6"/>
        `;
      case "messy":
        return `
          <path d="M33 47c0-18 12-30 27-30s27 12 27 30l-4-5-1 6-6-8-2 7-5-9-4 8-5-9-3 8-6-7-1 6z" fill="${F}"/>
          <path d="M42 26l6-4M56 21l6 1M70 23l6 4" stroke="${H}" stroke-width="2.2" stroke-linecap="round" opacity=".55"/>
        `;
      case "hime":
        return `
          <path d="M35 44c0-14 11-24 25-24s25 10 25 24v2H35z" fill="${F}"/>
          <rect x="33.5" y="44" width="6.5" height="27" rx="1.5" fill="${F}"/>
          <rect x="80" y="44" width="6.5" height="27" rx="1.5" fill="${F}"/>
          <path d="M46 24c8-3 18-3 26 1" stroke="${H}" stroke-width="2.4" stroke-linecap="round" fill="none" opacity=".5"/>
        `;
      case "pixie":
        return `
          <path d="M33 46c0-17 12-28 27-28 14 0 26 10 27 25-8-6-16-9-26-6-8 2-14 6-20 11-3 2-6 1-8-2z" fill="${F}"/>
          <path d="M47 24c8-3 16-2 22 2" stroke="${H}" stroke-width="2.4" stroke-linecap="round" fill="none" opacity=".55"/>
        `;
      default:
        // Female bangs (long, bob, ponytail, twinbun, braids, wavy, halfup)
        return `
          <path d="M34 46c1-16 12-27 26-27s25 11 26 27c-5-7-11-11-18-13-4 5-12 6-18 5-7 0-12 3-16 8z" fill="${F}"/>
          <path d="M46 25c8-3 18-3 26 1" stroke="${H}" stroke-width="2.6" stroke-linecap="round" fill="none" opacity=".5"/>
        `;
    }
  }

  // ==========================================================================
  // SVG LAYERS: FACE (EXPRESSIONS & CHEEK DETAILS)
  // ==========================================================================
  const INK = "#221E38";

  function renderExpression(c) {
    let eyes = "";
    let brows = "";
    let mouth = "";
    const browPair = (l, r, w) =>
      `<path d="${l}" stroke="${INK}" stroke-width="${w || 2.1}" stroke-linecap="round" fill="none"/>` +
      `<path d="${r}" stroke="${INK}" stroke-width="${w || 2.1}" stroke-linecap="round" fill="none"/>`;
    const dotEyes = (r, hl) =>
      `<circle cx="49" cy="52" r="${r}" fill="${INK}"/><circle cx="71" cy="52" r="${r}" fill="${INK}"/>` +
      `<circle cx="50.3" cy="50.7" r="${hl}" fill="#FFFFFF"/><circle cx="72.3" cy="50.7" r="${hl}" fill="#FFFFFF"/>`;

    switch (c.expr) {
      case "excited":
        brows = browPair("M44 43c2.5-2.5 5.5-2.5 8 0", "M68 43c2.5-2.5 5.5-2.5 8 0", 2.2);
        eyes =
          `<path d="M45 52c2-4 5.5-4 7.5 0" stroke="${INK}" stroke-width="2.8" stroke-linecap="round" fill="none"/>` +
          `<path d="M67.5 52c2-4 5.5-4 7.5 0" stroke="${INK}" stroke-width="2.8" stroke-linecap="round" fill="none"/>`;
        mouth =
          `<path d="M51 61h18c0 6-4 9-9 9s-9-3-9-9z" fill="#D94862" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>` +
          `<path d="M54 67c2 1.8 10 1.8 12 0" stroke="#FF9EAE" stroke-width="2.2" stroke-linecap="round" fill="none"/>`;
        break;
      case "focus":
        brows = browPair("M44 45l9 1.5", "M76 45l-9 1.5", 2.4);
        eyes = dotEyes(3.4, 1.1);
        mouth = `<path d="M54 63h12" stroke="${INK}" stroke-width="2.5" stroke-linecap="round"/>`;
        break;
      case "cool":
        brows = browPair("M44 45.5l9-1.5", "M67 44l9 1.5", 2.3);
        eyes =
          `<rect x="44" y="50" width="10" height="4.5" rx="2.2" fill="${INK}"/><rect x="66" y="50" width="10" height="4.5" rx="2.2" fill="${INK}"/>` +
          `<circle cx="50.5" cy="51.6" r="1.1" fill="#FFFFFF"/><circle cx="72.5" cy="51.6" r="1.1" fill="#FFFFFF"/>`;
        mouth = `<path d="M53 63c4 2.5 10 2.5 15-1" stroke="${INK}" stroke-width="2.5" stroke-linecap="round" fill="none"/>`;
        break;
      case "surprised":
        brows = browPair("M45 42c2.5-2.5 5.5-2.5 8 0", "M67 42c2.5-2.5 5.5-2.5 8 0", 2.2);
        eyes = dotEyes(4.2, 1.4);
        mouth = `<ellipse cx="60" cy="64" rx="4.2" ry="5" fill="#D94862" stroke="${INK}" stroke-width="2.1"/>`;
        break;
      case "wink":
        brows = browPair("M45 44c2.5-2 5.5-2 8 0", "M67 45c2.5-1.5 5.5-1.5 8 0");
        eyes =
          `<circle cx="49" cy="52" r="3.6" fill="${INK}"/><circle cx="50.3" cy="50.7" r="1.2" fill="#FFFFFF"/>` +
          `<path d="M66.5 52c2.5-3.2 6.5-3.2 9 0" stroke="${INK}" stroke-width="2.6" stroke-linecap="round" fill="none"/>`;
        mouth = `<path d="M53 62c3.5 4.2 10.5 4.2 14 0" stroke="${INK}" stroke-width="2.5" stroke-linecap="round" fill="none"/>`;
        break;
      case "laugh":
        brows = browPair("M44 43.5c2.5-2.2 5.5-2.2 8 0", "M68 43.5c2.5-2.2 5.5-2.2 8 0", 2.2);
        eyes =
          `<path d="M45 49.5l6.5 2.7-6.5 2.7" stroke="${INK}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
          `<path d="M75 49.5l-6.5 2.7 6.5 2.7" stroke="${INK}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
        mouth =
          `<path d="M49.5 60h21c0 8-4.7 12.5-10.5 12.5S49.5 68 49.5 60z" fill="#C93D57" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>` +
          `<path d="M53.5 68.5c3.6 2.6 9.4 2.6 13 0" fill="#FF8FA3"/>` +
          `<path d="M52 60.5h16v2.6H52z" fill="#FFFFFF"/>`;
        break;
      case "shy":
        brows = browPair("M45 45.5c2.5 1 5.5.8 8-1", "M67 44.5c2.5 1.8 5.5 2 8 1");
        eyes =
          `<circle cx="48.5" cy="54" r="3" fill="${INK}"/><circle cx="70.5" cy="54" r="3" fill="${INK}"/>` +
          `<circle cx="49.4" cy="53" r=".9" fill="#FFFFFF"/><circle cx="71.4" cy="53" r=".9" fill="#FFFFFF"/>`;
        mouth =
          `<path d="M55 64c1.5-1.6 3-1.6 5 0s3.5 1.6 5 0" stroke="${INK}" stroke-width="2.2" stroke-linecap="round" fill="none"/>` +
          `<ellipse cx="42" cy="58" rx="5" ry="2.8" fill="#FF6F8C" opacity=".45"/><ellipse cx="78" cy="58" rx="5" ry="2.8" fill="#FF6F8C" opacity=".45"/>`;
        break;
      case "smirk":
        brows = browPair("M45 45c2.5-1.2 5.5-1.2 8 0", "M67 43c2.5-2.4 5.5-2.6 8-.6");
        eyes = dotEyes(3.4, 1.1);
        mouth = `<path d="M54 63.5c4.5 1.8 9 1.2 13-2.8" stroke="${INK}" stroke-width="2.5" stroke-linecap="round" fill="none"/>`;
        break;
      case "calm":
        brows = browPair("M45 45c2.5-1.2 5.5-1.2 8 0", "M67 45c2.5-1.2 5.5-1.2 8 0", 2);
        eyes =
          `<path d="M45 52.5c2.5 2 5.5 2 8 0" stroke="${INK}" stroke-width="2.4" stroke-linecap="round" fill="none"/>` +
          `<path d="M67 52.5c2.5 2 5.5 2 8 0" stroke="${INK}" stroke-width="2.4" stroke-linecap="round" fill="none"/>`;
        mouth = `<path d="M55 62.5c2.8 2.4 7.2 2.4 10 0" stroke="${INK}" stroke-width="2.3" stroke-linecap="round" fill="none"/>`;
        break;
      default:
        brows = browPair("M45 44.5c2.5-1.8 5.5-1.8 8 0", "M67 44.5c2.5-1.8 5.5-1.8 8 0");
        eyes = dotEyes(3.6, 1.2);
        mouth = `<path d="M53 62c3.5 4 10.5 4 14 0" stroke="${INK}" stroke-width="2.5" stroke-linecap="round" fill="none"/>`;
    }

    return `${brows}<g class="char-eyes">${eyes}</g>${renderCheek(c)}${mouth}`;
  }

  function renderCheek(c) {
    if (c.cheek === "none") return "";
    if (c.cheek === "freckles") {
      return `<g fill="#9B5A3C" opacity=".55">` +
        `<circle cx="40" cy="57" r=".9"/><circle cx="43" cy="59" r=".9"/><circle cx="44" cy="56" r=".8"/>` +
        `<circle cx="80" cy="57" r=".9"/><circle cx="77" cy="59" r=".9"/><circle cx="76" cy="56" r=".8"/></g>`;
    }
    if (c.cheek === "star") {
      return `<ellipse cx="42" cy="57.5" rx="4" ry="2.2" fill="#FF7B93" opacity=".3"/>` +
        `<path d="M78 53.5l1.3 2.7 3 .4-2.2 2.1.5 3-2.6-1.4-2.6 1.4.5-3-2.2-2.1 3-.4z" fill="#FFC83D" stroke="#E09A12" stroke-width=".6"/>`;
    }
    return `<ellipse cx="42" cy="57.5" rx="4" ry="2.2" fill="#FF7B93" opacity=".32"/>` +
      `<ellipse cx="78" cy="57.5" rx="4" ry="2.2" fill="#FF7B93" opacity=".32"/>`;
  }

  function renderGlasses(c) {
    switch (c.glasses) {
      case "square":
        return `<g stroke="#242038" stroke-width="2.4" fill="rgba(255,255,255,0.22)">
          <rect x="40" y="46.5" width="17" height="11.5" rx="3"/><rect x="63" y="46.5" width="17" height="11.5" rx="3"/>
          <line x1="57" y1="51.5" x2="63" y2="51.5" fill="none"/><line x1="35" y1="50.5" x2="40" y2="50.5" fill="none"/><line x1="80" y1="50.5" x2="85" y2="50.5" fill="none"/></g>`;
      case "round":
        return `<g stroke="#4E2AC7" stroke-width="2.3" fill="rgba(243,238,255,0.25)">
          <circle cx="48.5" cy="52" r="8.2"/><circle cx="71.5" cy="52" r="8.2"/>
          <line x1="56.7" y1="52" x2="63.3" y2="52" fill="none"/><line x1="35" y1="51" x2="40.3" y2="51" fill="none"/><line x1="79.7" y1="51" x2="85" y2="51" fill="none"/></g>`;
      case "half":
        return `<g fill="none" stroke="#1E293B" stroke-width="2.6" stroke-linecap="round">
          <path d="M40 48.5h17"/><path d="M63 48.5h17"/><path d="M57 50.5h6" stroke-width="2"/>
          <path d="M41 49.5v4.5a5 5 0 0 0 5 4h5a5 5 0 0 0 5-4v-4.5" stroke-width="1.2" opacity=".6"/>
          <path d="M64 49.5v4.5a5 5 0 0 0 5 4h5a5 5 0 0 0 5-4v-4.5" stroke-width="1.2" opacity=".6"/></g>`;
      case "cateye":
        return `<g stroke="#6538E8" stroke-width="2.4" fill="rgba(255,255,255,0.2)">
          <path d="M38 46.5l19 2.5v4.5c0 3.2-3 5.2-8.5 5.2S40 56 39 52l-1-5.5z"/>
          <path d="M82 46.5l-19 2.5v4.5c0 3.2 3 5.2 8.5 5.2S80 56 81 52l1-5.5z"/>
          <line x1="57" y1="50.5" x2="63" y2="50.5" fill="none"/></g>`;
      case "aviator":
        return `<g stroke="#B8860B" stroke-width="1.8" fill="rgba(96,70,24,0.38)">
          <path d="M40 47h17v4c0 5-3 8-8 8s-9-4-9-9z"/><path d="M63 47h17v3c0 5-4 9-9 9s-8-3-8-8z"/>
          <path d="M57 48.5h6M35 49h5M80 49h5" fill="none"/></g>`;
      case "shades":
        return `<g stroke="#15131F" stroke-width="2"><rect x="39.5" y="47" width="18" height="10.5" rx="4" fill="#1E1B2E"/>
          <rect x="62.5" y="47" width="18" height="10.5" rx="4" fill="#1E1B2E"/>
          <path d="M57.5 50h5M35 49.5h4.5M80.5 49.5H85" fill="none"/></g>
          <path d="M42 49.5l4-1.6M65 49.5l4-1.6" stroke="#FFFFFF" stroke-width="1.4" stroke-linecap="round" opacity=".55"/>`;
      case "heart":
        return `<g stroke="#E0457B" stroke-width="2" fill="rgba(255,105,150,0.5)">
          <path d="M48.5 59l-7.6-7.4a4.6 4.6 0 0 1 7.6-5.1 4.6 4.6 0 0 1 7.6 5.1z"/>
          <path d="M71.5 59l-7.6-7.4a4.6 4.6 0 0 1 7.6-5.1 4.6 4.6 0 0 1 7.6 5.1z"/>
          <path d="M56 50h8M35 50h6M79 50h6" fill="none"/></g>`;
      case "sport":
        return `<path d="M35.5 47c8-3.4 41-3.4 49 0v7.5c-8 3.2-41 3.2-49 0z" fill="rgba(70,200,255,0.45)" stroke="#1E293B" stroke-width="2"/>
          <path d="M40 49.5c7-1.6 14-2 20-2" stroke="#FFFFFF" stroke-width="1.5" stroke-linecap="round" opacity=".6" fill="none"/>`;
      default:
        return "";
    }
  }

  function renderHeadwear(c) {
    switch (c.headwear) {
      case "school_cap":
        return `<path d="M34 34c0-14 12-22 26-22s26 8 26 22z" fill="#4B5469" stroke="#363D50" stroke-width="1.4"/>
          <path d="M58 33c11-2 26-1 34 3-6 3-22 4-34 1z" fill="#363D50"/>
          <circle cx="60" cy="24" r="4" fill="#E5B73B" stroke="#8C6712" stroke-width=".8"/>
          <circle cx="60" cy="12.6" r="1.8" fill="#363D50"/>`;
      case "beret":
        return `<ellipse cx="57" cy="22" rx="28" ry="10" transform="rotate(-9 57 22)" fill="#C0392B" stroke="#922B21" stroke-width="1.4"/>
          <path d="M57 11.5l1.5-4" stroke="#922B21" stroke-width="2.4" stroke-linecap="round"/>`;
      case "beanie":
        return `<path d="M33 38c0-17 12-26 27-26s27 9 27 26z" fill="#6538E8"/>
          <rect x="32" y="32" width="56" height="9" rx="4" fill="#4E2AC7"/>
          <path d="M38 33v7M45 33v7M52 33v7M59 33v7M66 33v7M73 33v7M80 33v7" stroke="#7A55F0" stroke-width="1.4"/>
          <circle cx="60" cy="10" r="5" fill="#F4EBD9"/>`;
      case "headphone":
        return `<path d="M31 52c0-25 12-37 29-37s29 12 29 37" stroke="#1F1C2C" stroke-width="4.4" fill="none" stroke-linecap="round"/>
          <rect x="26" y="43" width="10" height="18" rx="4.5" fill="#2A2738"/><rect x="84" y="43" width="10" height="18" rx="4.5" fill="#2A2738"/>
          <rect x="28.5" y="46" width="5" height="12" rx="2.4" fill="#6538E8"/><rect x="86.5" y="46" width="5" height="12" rx="2.4" fill="#6538E8"/>`;
      case "ribbon":
        return `<g transform="translate(78 20) rotate(14)">
          <path d="M0 0l-11-7v14z" fill="#FF6F91" stroke="#D94872" stroke-width="1.2" stroke-linejoin="round"/>
          <path d="M0 0l11-7v14z" fill="#FF6F91" stroke="#D94872" stroke-width="1.2" stroke-linejoin="round"/>
          <circle r="3.2" fill="#D94872"/></g>`;
      case "bucket":
        return `<path d="M35 34c2-14 12-21 25-21s23 7 25 21z" fill="#D9C7A3" stroke="#B49F78" stroke-width="1.4"/>
          <ellipse cx="60" cy="35" rx="35" ry="6.5" fill="#CDB98F" stroke="#B49F78" stroke-width="1.4"/>
          <path d="M37 30h46" stroke="#8C7A55" stroke-width="2.4"/>`;
      case "headband":
        return `<path d="M35 40c5-15 15-22 25-22s20 7 25 22" stroke="#FF6F91" stroke-width="4.6" fill="none" stroke-linecap="round"/>
          <circle cx="44" cy="25" r="2" fill="#FFFFFF" opacity=".8"/>`;
      default:
        return "";
    }
  }

  // ==========================================================================
  // SVG LAYERS: OUTFIT, BOTTOMS, SHOES, PROPS & AURA
  // ==========================================================================
  const OUTFIT_SLEEVES = {
    osis: { fill: "#FFFFFF", stroke: "#D3D6E6", long: false },
    vest: { fill: "#FFFFFF", stroke: "#D3D6E6", long: false },
    varsity: { fill: "#F4EBD9", stroke: "#D8CBAE", long: true, cuff: "#6538E8" },
    cardigan: { fill: "#C9A9E9", stroke: "#A784CF", long: true },
    batik: { fill: "#7B4A2D", stroke: "#5E3720", long: false },
    pramuka: { fill: "#B99662", stroke: "#957543", long: false },
    almamater: { fill: "#3B2B8E", stroke: "#2A1E6B", long: true },
    hoodie: { fill: "#2F3A56", stroke: "#222B42", long: true }
  };

  const BOTTOM_COLORS = {
    grey: { a: "#7D869C", b: "#747D94", s: "#626B82", pleat: "#656E85" },
    brown: { a: "#5B4630", b: "#544029", s: "#3E2F1F", pleat: "#46361F" }
  };

  function renderShoe(x, y, w, h, type) {
    if (type === "pantofel") {
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4.2" fill="#232036"/>` +
        `<path d="M${x + 3} ${y + 2.4}h${w * 0.42}" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round" opacity=".45"/>`;
    }
    if (type === "canvas") {
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4.2" fill="#2A2838"/>` +
        `<rect x="${x}" y="${y + h - 2.6}" width="${w}" height="2.6" rx="1.3" fill="#F4F5FA"/>` +
        `<path d="M${x + w - 6} ${y + 1.2}a4 4 0 0 1 4 4" stroke="#F4F5FA" stroke-width="2" fill="none"/>`;
    }
    if (type === "sport") {
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4.2" fill="#6538E8"/>` +
        `<rect x="${x}" y="${y + h - 2.6}" width="${w}" height="2.6" rx="1.3" fill="#FFFFFF"/>` +
        `<path d="M${x + 4} ${y + 3.2}l${w * 0.5} 2" stroke="#3EE0C0" stroke-width="1.8" stroke-linecap="round"/>`;
    }
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4.2" fill="#F4F5FA" stroke="#C7CBDA" stroke-width="1"/>` +
      `<rect x="${x}" y="${y + h - 2.4}" width="${w}" height="2.4" rx="1.2" fill="#DADDE8"/>` +
      `<path d="M${x + 4} ${y + 3}l${w * 0.45} 1.6" stroke="#6538E8" stroke-width="1.6" stroke-linecap="round"/>`;
  }

  function renderLegs(c, skin) {
    const col = c.outfit === "pramuka" ? BOTTOM_COLORS.brown : BOTTOM_COLORS.grey;
    if (c.bottom === "skirt") {
      const skirtLong = isHijabStyle(c.hair);
      const sockFill = skirtLong ? col.a : "#FFFFFF";
      return `
        <g class="char-leg-left">
          <rect x="44" y="136" width="11" height="15" rx="4" fill="${skirtLong ? col.a : skin.fill}"/>
          <rect x="44" y="143" width="11" height="10" fill="${sockFill}"/>
          ${renderShoe(41, 151, 16, 8.5, c.shoes)}
        </g>
        <g class="char-leg-right">
          <rect x="65" y="136" width="11" height="15" rx="4" fill="${skirtLong ? col.a : skin.fill}"/>
          <rect x="65" y="143" width="11" height="10" fill="${sockFill}"/>
          ${renderShoe(63, 151, 16, 8.5, c.shoes)}
        </g>
        <path d="M40 113h40l${skirtLong ? 9 : 7} ${skirtLong ? 38 : 28}H${skirtLong ? 31 : 33}l${skirtLong ? 9 : 7}-${skirtLong ? 38 : 28}z" fill="${col.a}" stroke="${col.s}" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="M49 114l-3 ${skirtLong ? 36 : 26}M60 114v${skirtLong ? 36 : 26}M71 114l3 ${skirtLong ? 36 : 26}" stroke="${col.pleat}" stroke-width="1.6"/>
      `;
    }
    return `
      <g class="char-leg-left">
        <path d="M40 113h19v39H42z" fill="${col.a}" stroke="${col.s}" stroke-width="1.6" stroke-linejoin="round"/>
        <rect x="44" y="148" width="11" height="3.2" fill="#FFFFFF"/>
        ${renderShoe(41, 150, 17, 9, c.shoes)}
      </g>
      <g class="char-leg-right">
        <path d="M61 113h19l-2 39H61z" fill="${col.b}" stroke="${col.s}" stroke-width="1.6" stroke-linejoin="round"/>
        <rect x="65" y="148" width="11" height="3.2" fill="#FFFFFF"/>
        ${renderShoe(62, 150, 17, 9, c.shoes)}
      </g>
      <rect x="40" y="112" width="40" height="9" fill="${col.a}"/>
    `;
  }

  function renderProp(c) {
    switch (c.prop) {
      case "camera":
        return `<g class="char-prop"><path d="M92 104l4-6" stroke="#2A2738" stroke-width="1.6"/>
          <rect x="85" y="107" width="22" height="14" rx="3" fill="#2A2738"/><rect x="88" y="104.5" width="7" height="3.5" rx="1" fill="#2A2738"/>
          <circle cx="97" cy="114" r="5" fill="#5C6B8A" stroke="#11101A" stroke-width="1.6"/><circle cx="98.4" cy="112.6" r="1.3" fill="#FFFFFF" opacity=".7"/>
          <rect x="102" y="109" width="3" height="2" rx=".6" fill="#FFC83D"/></g>`;
      case "clapper":
        return `<g class="char-prop"><rect x="84" y="111" width="24" height="15" rx="1.6" fill="#232036"/>
          <path d="M86 115h20M86 119h20M86 123h12" stroke="#F4F5FA" stroke-width="1.1" opacity=".75"/>
          <g transform="rotate(-16 84 110)"><rect x="84" y="105" width="24" height="5.5" rx="1" fill="#F4F5FA"/>
          <path d="M87 105l3 5.5M93 105l3 5.5M99 105l3 5.5M105 105l2 3.6" stroke="#232036" stroke-width="2.4"/></g></g>`;
      case "pentab":
        return `<g class="char-prop"><rect x="83" y="104" width="25" height="18" rx="2.6" fill="#2D2A3E"/>
          <rect x="86" y="107" width="19" height="12" rx="1.4" fill="#7C66F2"/>
          <path d="M88 116c3-4 6-1 9-4s5-2 6-3" stroke="#FFFFFF" stroke-width="1.2" fill="none" stroke-linecap="round"/>
          <path d="M104 100l6 16" stroke="#E5E7F0" stroke-width="2.2" stroke-linecap="round"/></g>`;
      case "sketchbook":
        return `<g class="char-prop"><rect x="85" y="101" width="21" height="25" rx="2" fill="#F7E7B8" stroke="#C9A85A" stroke-width="1.2"/>
          <path d="M88 101v-2M92 101v-2M96 101v-2M100 101v-2M104 101v-2" stroke="#6B6E7E" stroke-width="1.4" stroke-linecap="round"/>
          <circle cx="95.5" cy="111" r="4.2" fill="none" stroke="#6538E8" stroke-width="1.3"/>
          <path d="M89 120c3-2 6 1 9-1s5-1 6 0" stroke="#D94862" stroke-width="1.2" fill="none"/></g>`;
      case "laptop":
        return `<g class="char-prop"><rect x="83" y="100" width="26" height="17" rx="2" fill="#C9CEDA" stroke="#8A90A3" stroke-width="1.2"/>
          <rect x="85.5" y="102.5" width="21" height="12" rx="1" fill="#2D2A3E"/>
          <path d="M88 107h9M88 110h13" stroke="#3EE0C0" stroke-width="1.2" stroke-linecap="round"/>
          <path d="M80 117h32l-2 4H82z" fill="#9AA0B3"/></g>`;
      case "tumbler":
        return `<g class="char-prop"><rect x="88" y="101" width="11" height="22" rx="3.4" fill="#3FB7A4"/>
          <rect x="87" y="98" width="13" height="5" rx="2" fill="#2C8577"/>
          <path d="M90.5 108h6M90.5 112h6" stroke="#FFFFFF" stroke-width="1.2" opacity=".6"/></g>`;
      case "trophy":
        return `<g class="char-prop"><path d="M87 100h18v6c0 6-4 10-9 10s-9-4-9-10z" fill="#F2C230" stroke="#B8860B" stroke-width="1.3"/>
          <path d="M87 102h-4c0 4 2 6 5 6M105 102h4c0 4-2 6-5 6" stroke="#B8860B" stroke-width="1.6" fill="none"/>
          <rect x="94" y="116" width="4" height="5" fill="#D9A81F"/><rect x="89" y="121" width="14" height="4.5" rx="1.2" fill="#6B4A1A"/>
          <path d="M96 103l1 2.2 2.4.3-1.8 1.6.5 2.4-2.1-1.2-2.1 1.2.5-2.4-1.8-1.6 2.4-.3z" fill="#FFF3B0"/></g>`;
      case "mic":
        return `<g class="char-prop"><rect x="92" y="106" width="5" height="17" rx="2.2" fill="#2A2738"/>
          <circle cx="94.5" cy="103" r="6" fill="#B6BBCB" stroke="#6E768D" stroke-width="1.2"/>
          <path d="M90.5 101h8M90 104h9" stroke="#6E768D" stroke-width=".9"/>
          <rect x="91.5" y="110" width="7" height="2.4" rx="1" fill="#6538E8"/></g>`;
      default:
        return "";
    }
  }

  function renderArms(c, skin) {
    const sl = OUTFIT_SLEEVES[c.outfit] || OUTFIT_SLEEVES.osis;
    const isLong = sl.long || isHijabStyle(c.hair);
    const sleeveEndY = isLong ? 112 : 98;
    const handL = isLong
      ? `<circle cx="30" cy="114" r="5" fill="${skin.fill}"/>`
      : `<rect x="26" y="96" width="8.5" height="17" rx="4.2" fill="${skin.fill}"/>`;
    const handR = isLong
      ? `<circle cx="90" cy="114" r="5" fill="${skin.fill}"/>`
      : `<rect x="85.5" y="96" width="8.5" height="17" rx="4.2" fill="${skin.fill}"/>`;
    const cuff = sl.cuff && isLong
      ? `<path d="M25 ${sleeveEndY - 3}h12M83 ${sleeveEndY - 3}h12" stroke="${sl.cuff}" stroke-width="2.4"/>`
      : "";
    const batikDots = c.outfit === "batik"
      ? `<g fill="#E2B86B" opacity=".9"><circle cx="31" cy="90" r="1.6"/><circle cx="89" cy="90" r="1.6"/></g>`
      : "";
    return `
      <g class="char-arm-left">
        ${handL}
        <path d="M37 82c-8 2-12 9-12 18v${sleeveEndY - 94}h12V82z" fill="${sl.fill}" stroke="${sl.stroke}" stroke-width="1.6" stroke-linejoin="round"/>
      </g>
      <g class="char-arm-right">
        ${handR}
        <path d="M83 82c8 2 12 9 12 18v${sleeveEndY - 94}H83V82z" fill="${sl.fill}" stroke="${sl.stroke}" stroke-width="1.6" stroke-linejoin="round"/>
        ${renderProp(c)}
      </g>
      ${cuff}${batikDots}
    `;
  }

  const SHIRT_TORSO = `<path d="M38 82c0-4 4-7 10-7h24c6 0 10 3 10 7v31H38V82z" fill="#FFFFFF" stroke="#D3D6E6" stroke-width="1.8" stroke-linejoin="round"/>`;
  const GREY_TIE = `<polygon points="56.5,82 63.5,82 62,88 58,88" fill="#68728B"/>` +
    `<polygon points="58,88 62,88 63.8,108 60,112 56.2,108" fill="#7D869C" stroke="#5E677E" stroke-width="1.1"/>`;
  const WHITE_COLLAR = `<polygon points="48,76 60,84 52,88 45,80" fill="#FFFFFF" stroke="#CBD0E2" stroke-width="1.3" stroke-linejoin="round"/>` +
    `<polygon points="72,76 60,84 68,88 75,80" fill="#FFFFFF" stroke="#CBD0E2" stroke-width="1.3" stroke-linejoin="round"/>`;
  const SCHOOL_BELT = `<rect x="38.5" y="111" width="43" height="5.5" rx="1.5" fill="#232036"/>` +
    `<rect x="56.5" y="111.5" width="7" height="4.5" rx="1" fill="#CBD5E1"/>`;
  const OSIS_BADGE = `<rect x="66" y="90" width="10" height="10.5" rx="2" fill="#F4F6FC" stroke="#D3D6E6" stroke-width="1.2"/>` +
    `<path d="M69 93h4v4.5l-2 1.4-2-1.4V93z" fill="#E5B73B" stroke="#8C6712" stroke-width=".8"/>`;

  function renderTorso(c) {
    switch (c.outfit) {
      case "vest":
        return SHIRT_TORSO + GREY_TIE +
          `<path d="M39 86c0-4 2-7 6-8l15 19 15-19c4 1 6 4 6 8v27H39z" fill="#3D3B7A" stroke="#2C2A5E" stroke-width="1.4" stroke-linejoin="round"/>` +
          `<path d="M45 78.5l15 19 15-19" stroke="#ECC94B" stroke-width="2" fill="none"/>` +
          `<path d="M39 108h42" stroke="#ECC94B" stroke-width="1.6"/><path d="M45 100v8M52 100v8M68 100v8M75 100v8" stroke="#4E4B92" stroke-width="1.2"/>` +
          WHITE_COLLAR + SCHOOL_BELT;
      case "varsity":
        return `<path d="M38 82c0-4 4-7 10-7h24c6 0 10 3 10 7v33H38V82z" fill="#6538E8" stroke="#4A26C2" stroke-width="1.8" stroke-linejoin="round"/>` +
          `<path d="M52 77l8 9 8-9z" fill="#FFFFFF"/>` +
          `<path d="M47 76c4 6 9 9 13 9s9-3 13-9" stroke="#F4EBD9" stroke-width="3.4" fill="none" stroke-linecap="round"/>` +
          `<path d="M60 86v29" stroke="#4A26C2" stroke-width="1.6"/>` +
          `<g fill="#F4EBD9"><circle cx="57.5" cy="92" r="1.2"/><circle cx="57.5" cy="99" r="1.2"/><circle cx="57.5" cy="106" r="1.2"/></g>` +
          `<rect x="43" y="89" width="10" height="11" rx="2.4" fill="#F4EBD9"/>` +
          `<path d="M48 91.5l1.2 2.5 2.7.4-2 1.9.5 2.7-2.4-1.3-2.4 1.3.5-2.7-2-1.9 2.7-.4z" fill="#6538E8"/>` +
          `<rect x="38" y="109" width="44" height="6" fill="#4A26C2"/><path d="M38 111h44" stroke="#F4EBD9" stroke-width="1.4"/>`;
      case "cardigan":
        return SHIRT_TORSO + GREY_TIE + WHITE_COLLAR + SCHOOL_BELT +
          `<path d="M38 82c0-4 4-7 10-7h1.5l6.5 39H38z" fill="#C9A9E9" stroke="#A784CF" stroke-width="1.4" stroke-linejoin="round"/>` +
          `<path d="M82 82c0-4-4-7-10-7h-1.5L64 114h18z" fill="#C9A9E9" stroke="#A784CF" stroke-width="1.4" stroke-linejoin="round"/>` +
          `<g fill="#FFFFFF" stroke="#A784CF" stroke-width=".7"><circle cx="53" cy="94" r="1.4"/><circle cx="54.5" cy="103" r="1.4"/><circle cx="67" cy="94" r="1.4"/><circle cx="65.5" cy="103" r="1.4"/></g>`;
      case "batik":
        return `<path d="M38 82c0-4 4-7 10-7h24c6 0 10 3 10 7v31H38V82z" fill="#7B4A2D" stroke="#5E3720" stroke-width="1.8" stroke-linejoin="round"/>` +
          `<g fill="none" stroke="#E2B86B" stroke-width="1.1" opacity=".95">` +
          `<ellipse cx="46" cy="91" rx="3.6" ry="2"/><ellipse cx="46" cy="91" rx="2" ry="3.6"/>` +
          `<ellipse cx="74" cy="91" rx="3.6" ry="2"/><ellipse cx="74" cy="91" rx="2" ry="3.6"/>` +
          `<ellipse cx="46" cy="104" rx="3.6" ry="2"/><ellipse cx="46" cy="104" rx="2" ry="3.6"/>` +
          `<ellipse cx="74" cy="104" rx="3.6" ry="2"/><ellipse cx="74" cy="104" rx="2" ry="3.6"/></g>` +
          `<g fill="#E2B86B"><circle cx="53" cy="97.5" r="1.2"/><circle cx="67" cy="97.5" r="1.2"/><circle cx="53" cy="110" r="1.2"/><circle cx="67" cy="110" r="1.2"/></g>` +
          `<path d="M60 84v29" stroke="#5E3720" stroke-width="1.4"/>` +
          `<polygon points="48,76 60,84 52,88 45,80" fill="#8C5A39" stroke="#5E3720" stroke-width="1.2" stroke-linejoin="round"/>` +
          `<polygon points="72,76 60,84 68,88 75,80" fill="#8C5A39" stroke="#5E3720" stroke-width="1.2" stroke-linejoin="round"/>` +
          SCHOOL_BELT;
      case "pramuka":
        return `<path d="M38 82c0-4 4-7 10-7h24c6 0 10 3 10 7v31H38V82z" fill="#B99662" stroke="#957543" stroke-width="1.8" stroke-linejoin="round"/>` +
          `<rect x="42" y="90" width="11" height="10" rx="1.5" fill="#AD8A55" stroke="#957543" stroke-width="1"/>` +
          `<rect x="67" y="90" width="11" height="10" rx="1.5" fill="#AD8A55" stroke="#957543" stroke-width="1"/>` +
          `<path d="M42 93h11M67 93h11" stroke="#957543" stroke-width="1"/>` +
          `<path d="M60 84v29" stroke="#957543" stroke-width="1.2"/>` +
          `<path d="M46 76l14 17 14-17z" fill="#D83A3A" stroke="#A82626" stroke-width="1" stroke-linejoin="round"/>` +
          `<path d="M49 78l11 12 11-12" stroke="#FFFFFF" stroke-width="1.6" fill="none"/>` +
          `<circle cx="60" cy="86" r="2.6" fill="#E5B73B" stroke="#8C6712" stroke-width=".8"/>` +
          `<path d="M38 80h7M75 80h7" stroke="#957543" stroke-width="2.2"/>` +
          `<rect x="38.5" y="111" width="43" height="5.5" rx="1.5" fill="#3E2F1F"/><rect x="56.5" y="111.5" width="7" height="4.5" rx="1" fill="#E5B73B"/>`;
      case "almamater":
        return SHIRT_TORSO + GREY_TIE + WHITE_COLLAR +
          `<path d="M38 82c0-4 4-7 10-7h3l9 22-3 21H38z" fill="#3B2B8E" stroke="#2A1E6B" stroke-width="1.5" stroke-linejoin="round"/>` +
          `<path d="M82 82c0-4-4-7-10-7h-3l-9 22 3 21h19z" fill="#3B2B8E" stroke="#2A1E6B" stroke-width="1.5" stroke-linejoin="round"/>` +
          `<path d="M51 75l5 12-5 3M69 75l-5 12 5 3" stroke="#5E4CC0" stroke-width="2.2" fill="none" stroke-linejoin="round"/>` +
          `<path d="M69 95h7v4.8l-3.5 2.4-3.5-2.4z" fill="#E5B73B" stroke="#8C6712" stroke-width=".8"/>` +
          `<g fill="#E5B73B"><circle cx="58.5" cy="106" r="1.3"/><circle cx="58.5" cy="112" r="1.3"/></g>`;
      case "hoodie":
        return `<path d="M42 78c2-6 9-9 18-9s16 3 18 9c-5 4-11 6-18 6s-13-2-18-6z" fill="#263049"/>` +
          `<path d="M38 82c0-4 4-7 10-7h24c6 0 10 3 10 7v34H38V82z" fill="#2F3A56" stroke="#222B42" stroke-width="1.8" stroke-linejoin="round"/>` +
          `<path d="M55 83l-1 13M65 83l1 13" stroke="#E9ECF5" stroke-width="1.5" stroke-linecap="round"/>` +
          `<circle cx="54" cy="97" r="1.3" fill="#E9ECF5"/><circle cx="66" cy="97" r="1.3" fill="#E9ECF5"/>` +
          `<path d="M46 101h28l-3 11H49z" fill="#384566" stroke="#222B42" stroke-width="1.2" stroke-linejoin="round"/>` +
          `<rect x="38" y="112" width="44" height="4" fill="#222B42"/>`;
      default:
        return SHIRT_TORSO +
          `<line x1="60" y1="84" x2="60" y2="112" stroke="#E4E7F2" stroke-width="1.5"/>` +
          OSIS_BADGE + GREY_TIE + WHITE_COLLAR + SCHOOL_BELT;
    }
  }

  function renderAura(c) {
    switch (c.aura) {
      case "sparkle": {
        const star = (x, y, s, col) =>
          `<path d="M${x} ${y - s}c.6 ${s * 0.7} ${s * 0.3} ${s} ${s} ${s}-${s * 0.7}.6-${s} ${s * 0.3}-${s} ${s}c-.6-${s * 0.7}-${s * 0.3}-${s}-${s}-${s} ${s * 0.7}-.6 ${s}-${s * 0.3} ${s}-${s}z" fill="${col}"/>`;
        return {
          back: "",
          front: `<g class="char-aura" opacity=".95">${star(14, 40, 5, "#FFC83D")}${star(106, 30, 4, "#FFE680")}${star(108, 92, 5, "#FFC83D")}${star(10, 104, 3.5, "#FFE680")}${star(100, 134, 3, "#FFC83D")}</g>`
        };
      }
      case "glow":
        return {
          back: `<g class="char-aura"><ellipse cx="60" cy="88" rx="56" ry="74" fill="#9B7BFF" opacity=".12"/>` +
            `<ellipse cx="60" cy="88" rx="44" ry="62" fill="#9B7BFF" opacity=".14"/><ellipse cx="60" cy="88" rx="32" ry="50" fill="#C9B6FF" opacity=".16"/></g>`,
          front: ""
        };
      case "hearts": {
        const heart = (x, y, s, col) =>
          `<path d="M${x} ${y + s}l-${s * 1.1}-${s * 1.05}a${s * 0.6} ${s * 0.6} 0 0 1 ${s * 1.1}-${s * 0.75} ${s * 0.6} ${s * 0.6} 0 0 1 ${s * 1.1} ${s * 0.75}z" fill="${col}"/>`;
        return {
          back: "",
          front: `<g class="char-aura" opacity=".9">${heart(13, 34, 4.4, "#FF6F91")}${heart(107, 50, 3.6, "#FF9EB5")}${heart(110, 100, 4.6, "#FF6F91")}${heart(11, 96, 3.4, "#FF9EB5")}</g>`
        };
      }
      case "notes":
        return {
          back: "",
          front: `<g class="char-aura" fill="#6538E8" opacity=".85">` +
            `<path d="M12 30v12.5a3.2 3.2 0 1 1-1.6-2.8V33l8-2v9.5a3.2 3.2 0 1 1-1.6-2.8V28z"/>` +
            `<path d="M104 86v10a3 3 0 1 1-1.6-2.6V86z"/><path d="M104 86l6 2v3l-6-2z"/>` +
            `<path d="M108 34v9a2.8 2.8 0 1 1-1.5-2.4V34z"/></g>`
        };
      case "fire":
        return {
          back: `<g class="char-aura" opacity=".9">` +
            `<path d="M14 160c-6-10-2-20 5-26-1 8 4 10 6 5 5 7 6 15 1 21z" fill="#FF8A3D"/>` +
            `<path d="M106 160c6-10 2-20-5-26 1 8-4 10-6 5-5 7-6 15-1 21z" fill="#FF8A3D"/>` +
            `<path d="M17 160c-3-6-1-11 3-14 0 4 3 5 4 2 2 4 3 8 0 12z" fill="#FFD23F"/>` +
            `<path d="M103 160c3-6 1-11-3-14 0 4-3 5-4 2-2 4-3 8 0 12z" fill="#FFD23F"/></g>`,
          front: ""
        };
      case "confetti":
        return {
          back: "",
          front: `<g class="char-aura">` +
            `<rect x="10" y="30" width="5" height="3" rx="1" fill="#FF6F91" transform="rotate(25 12 31)"/>` +
            `<rect x="104" y="24" width="5" height="3" rx="1" fill="#3EE0C0" transform="rotate(-30 106 25)"/>` +
            `<rect x="108" y="74" width="5" height="3" rx="1" fill="#FFC83D" transform="rotate(40 110 75)"/>` +
            `<rect x="8" y="80" width="5" height="3" rx="1" fill="#6538E8" transform="rotate(-20 10 81)"/>` +
            `<circle cx="18" cy="120" r="2" fill="#3EE0C0"/><circle cx="102" cy="122" r="2" fill="#FF6F91"/>` +
            `<rect x="98" y="46" width="4" height="2.6" rx="1" fill="#6538E8" transform="rotate(15 100 47)"/></g>`
        };
      default:
        return { back: "", front: "" };
    }
  }

  // ==========================================================================
  // SVG COMPOSER + LRU CACHE (MAX_SVG_CACHE = 1200 entries)
  // ==========================================================================
  const MAX_SVG_CACHE = 1200;
  const svgCache = new Map();

  function cacheGet(key) {
    const hit = svgCache.get(key);
    if (hit !== undefined) {
      svgCache.delete(key);
      svgCache.set(key, hit); // refresh recency
    }
    return hit;
  }

  function cacheSet(key, val) {
    svgCache.set(key, val);
    if (svgCache.size > MAX_SVG_CACHE) {
      svgCache.delete(svgCache.keys().next().value); // evict least-recently used
    }
  }

  function escapeAttr(s) {
    return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }

  // Zoomed crops of the full figure for wardrobe swatches (shoes & hand props are tiny at card size)
  const CROP_VIEWBOX = { feet: "34 132 52 30", hand: "72 90 44 40" };

  function composeAvatarSVG(c, mode, size, decorative, crop) {
    const skin = getSkin(c.skin);
    const hc = getHairColor(c.hairColor);
    const a11y = decorative ? `aria-hidden="true"` : `role="img" aria-label="${escapeAttr(describeConfig(c))}"`;
    const ears = isHijabStyle(c.hair)
      ? ""
      : `<circle cx="34.5" cy="52" r="5" fill="${skin.shade}"/><circle cx="85.5" cy="52" r="5" fill="${skin.shade}"/>`;

    const headGroup =
      `<g class="char-head">` +
      renderBackHair(c, hc) +
      `<rect x="53.5" y="67" width="13" height="12" rx="5" fill="${skin.shade}"/>` +
      ears +
      `<ellipse cx="60" cy="50" rx="25" ry="26" fill="${skin.fill}"/>` +
      renderExpression(c) +
      renderFrontHair(c, hc) +
      renderGlasses(c) +
      renderHeadwear(c) +
      `</g>`;

    const body =
      `<ellipse cx="60" cy="159" rx="25" ry="4.8" fill="#2B1C63" opacity=".16"/>` +
      renderLegs(c, skin) +
      renderArms(c, skin) +
      renderTorso(c);

    if (crop && CROP_VIEWBOX[crop]) {
      const vb = CROP_VIEWBOX[crop].split(" ").map(Number);
      const h = Math.round(size * (vb[3] / vb[2]));
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${CROP_VIEWBOX[crop]}" width="${size}" height="${h}" class="student-char-svg is-crop" ${a11y}>` +
        body + `</svg>`
      );
    }

    if (mode === "full") {
      const aura = renderAura(c);
      const h = Math.round(size * 1.375);
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 165" width="${size}" height="${h}" class="student-char-svg is-full" ${a11y}>` +
        aura.back + body + headGroup + aura.front +
        `</svg>`
      );
    }

    // Portrait crop (head + collar) inside soft lavender frame
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="16 8 88 88" width="${size}" height="${size}" class="student-char-svg is-portrait" ${a11y}>` +
      `<rect x="16" y="8" width="88" height="88" rx="22" fill="#F0EBFF"/>` +
      `<g>` + body + headGroup + `</g>` +
      `</svg>`
    );
  }

  function renderAvatarSVG(specOrConfig, opts) {
    const options = typeof opts === "number" ? { size: opts } : (opts || {});
    const mode = options.mode === "full" ? "full" : "portrait";
    const size = Number(options.size) || (mode === "full" ? 112 : 48);
    const decorative = Boolean(options.decorative);
    const crop = options.crop && CROP_VIEWBOX[options.crop] ? options.crop : "";
    const specKey = typeof specOrConfig === "string" ? specOrConfig : serializeConfig(specOrConfig);
    const key = `${specKey}#${mode}#${size}#${decorative ? 1 : 0}#${crop}`;
    const cached = cacheGet(key);
    if (cached !== undefined) return cached;
    const svg = composeAvatarSVG(normalizeConfig(specOrConfig), mode, size, decorative, crop);
    cacheSet(key, svg);
    return svg;
  }

  // Backward-compatible wrapper signature renderSVG(id, sizePx, decorative)
  function renderSVG(id, sizePx, decorative) {
    return renderAvatarSVG(id, { mode: "portrait", size: sizePx || 48, decorative: Boolean(decorative) });
  }

  // Thumbnail for a wardrobe swatch card: the current outfit with one field swapped
  const PORTRAIT_FIELDS = new Set(["hair", "expr", "cheek", "glasses", "headwear"]);
  function renderOptionPreview(baseConfig, field, value, size) {
    const next = normalizeConfig({ ...normalizeConfig(baseConfig), [field]: value });
    if (field === "gender") {
      next.hair = HAIR_STYLES[next.gender][0].id;
    }
    if (field === "shoes") return renderAvatarSVG(next, { mode: "full", crop: "feet", size: size || 64, decorative: true });
    if (field === "prop") return renderAvatarSVG(next, { mode: "full", crop: "hand", size: size || 56, decorative: true });
    const mode = PORTRAIT_FIELDS.has(field) ? "portrait" : "full";
    return renderAvatarSVG(next, { mode, size: size || (mode === "full" ? 46 : 54), decorative: true });
  }

  // ==========================================================================
  // INTERACTIVE WAITING ROOM STAGE (GPU translate3d, 45-actor cap, auto-pause)
  // ==========================================================================
  const MAX_STAGE_ACTORS = 45;

  function createWaitingRoomStage(containerEl, options) {
    const opts = options || {};
    const actors = new Map();
    let paused = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let rafId = null;
    let watchdogId = null;
    let lastTick = 0;
    let lastProxCheck = 0;
    let destroyed = false;
    let floorW = 0;
    let floorH = 0;
    let resizeObs = null;
    let overflowEl = null;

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
          `<div class="lobby-floor-layer"></div>` +
          `<div class="lobby-overflow-badge" hidden></div>`;
      }
      overflowEl = containerEl.querySelector(".lobby-overflow-badge");
    }

    function measureFloor() {
      const floor = containerEl ? containerEl.querySelector(".lobby-floor-layer") : null;
      if (!floor) return;
      const w = floor.clientWidth;
      const h = floor.clientHeight;
      if (w !== floorW || h !== floorH) {
        floorW = w;
        floorH = h;
        actors.forEach(a => positionActorEl(a, true));
      }
    }

    function showBubble(actor, text, animClass, durationMs) {
      if (!actor || !actor.el) return;
      if (actor.bubbleTimer) clearTimeout(actor.bubbleTimer);
      actor.el.classList.remove("is-waving", "is-jumping", "is-cheering");
      if (animClass) {
        void actor.el.offsetWidth; // replay CSS animation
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

    function removeActor(pid) {
      const actor = actors.get(pid);
      if (!actor) return;
      if (actor.bubbleTimer) clearTimeout(actor.bubbleTimer);
      if (actor.el && actor.el.parentNode) actor.el.parentNode.removeChild(actor.el);
      actors.delete(pid);
    }

    // peers: lobby peers (any length); myPlayerId: always kept on stage; totalCount: real room size
    function syncPeers(peers, myPlayerId, totalCount) {
      ensureSceneMarkup();
      const floor = containerEl ? containerEl.querySelector(".lobby-floor-layer") : null;
      if (!floor) return;
      if (!floorW) measureFloor();

      const all = Array.isArray(peers) ? peers : [];
      const mine = myPlayerId ? all.filter(p => p.playerId === myPlayerId) : [];
      const others = all.filter(p => !myPlayerId || p.playerId !== myPlayerId);
      const list = mine.concat(others).slice(0, MAX_STAGE_ACTORS);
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

          const rawX = serverX !== null ? serverX : 20 + ((idx * 19) % 60);
          const rawY = serverY !== null ? serverY : 66 + ((idx * 11) % 24);
          const startX = Math.max(18, Math.min(82, rawX));
          const startY = Math.max(64, Math.min(92, rawY));

          el.innerHTML =
            `<span class="lobby-bubble" hidden></span>` +
            `<span class="lobby-actor-figure">${renderAvatarSVG(peer.characterId, { mode: "full", size: 70, decorative: true })}</span>` +
            `<span class="lobby-nametag">` +
            `<span class="lobby-absen">${peer.absentNumber ? "No." + escapeAttr(peer.absentNumber) : ""}</span>` +
            `<span class="lobby-name">${escapeAttr(peer.name || "Siswa")}</span>` +
            `<span class="lobby-cls">${escapeAttr(peer.classCode || "")}</span>` +
            `</span>`;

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
            renderedFacing: 0,
            renderedZ: -1,
            walking: false,
            speed: 9 + Math.random() * 5,
            pauseUntil: Date.now() + 800 + Math.random() * 2400,
            lastEmoteAt: 0,
            lastCharId: peer.characterId,
            data: peer
          };
          const self = actor;
          el.addEventListener("click", ev => {
            ev.stopPropagation();
            if (typeof opts.onPeerClick === "function") {
              opts.onPeerClick(self.data, self);
            } else {
              showBubble(self, isMe ? "Halo semua!" : `Halo ${String(self.data.name || "").split(" ")[0]}!`, "is-waving", 2200);
            }
          });
          actors.set(peer.playerId, actor);
          positionActorEl(actor, true);
        } else {
          actor.el.classList.toggle("is-me", isMe);
          if (actor.lastCharId !== peer.characterId) {
            actor.lastCharId = peer.characterId;
            actor.figureEl.innerHTML = renderAvatarSVG(peer.characterId, { mode: "full", size: 70, decorative: true });
            actor.renderedFacing = 0;
          }
          const nameEl = actor.el.querySelector(".lobby-name");
          const clsEl = actor.el.querySelector(".lobby-cls");
          const absEl = actor.el.querySelector(".lobby-absen");
          if (nameEl) nameEl.textContent = peer.name || "Siswa";
          if (clsEl) clsEl.textContent = peer.classCode || "";
          if (absEl) absEl.textContent = peer.absentNumber ? "No." + peer.absentNumber : "";
          actor.data = peer;
        }

        if (peer.lobbyState && peer.lobbyState.emoteAt && peer.lobbyState.emoteAt > actor.lastEmoteAt) {
          actor.lastEmoteAt = peer.lobbyState.emoteAt;
          if (typeof peer.lobbyState.x === "number" && typeof peer.lobbyState.y === "number") {
            actor.tx = Math.max(18, Math.min(82, peer.lobbyState.x));
            actor.ty = Math.max(64, Math.min(92, peer.lobbyState.y));
            actor.pauseUntil = 0;
          }
          const reaction = LOBBY_REACTIONS.find(r => r.id === peer.lobbyState.emote);
          const msg = peer.lobbyState.message || (reaction ? reaction.bubble : "Halo!");
          showBubble(actor, msg, emoteToAnim(peer.lobbyState.emote), 2800);
        }
      });

      Array.from(actors.keys()).forEach(pid => {
        if (!seen.has(pid)) removeActor(pid);
      });

      const total = Math.max(Number(totalCount) || 0, all.length);
      const hiddenCount = Math.max(0, total - list.length);
      if (overflowEl) {
        overflowEl.hidden = hiddenCount <= 0;
        overflowEl.textContent = hiddenCount > 0 ? `+${hiddenCount} peserta lainnya` : "";
      }
      wake();
    }

    function positionActorEl(actor, force) {
      const px = (actor.x / 100) * floorW;
      const py = (actor.y / 100) * floorH;
      actor.el.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -82%)`;
      const z = Math.round(actor.y) + 10;
      if (force || z !== actor.renderedZ) {
        actor.renderedZ = z;
        actor.el.style.zIndex = String(z);
      }
      if (actor.figureEl && actor.renderedFacing !== actor.facing) {
        actor.renderedFacing = actor.facing;
        actor.figureEl.style.transform = actor.facing < 0 ? "scaleX(-1)" : "scaleX(1)";
      }
    }

    function moveActorTo(playerId, targetX, targetY, bubbleText, emote) {
      const actor = actors.get(playerId);
      if (!actor) return;
      actor.tx = Math.max(18, Math.min(82, targetX));
      actor.ty = Math.max(64, Math.min(92, targetY));
      actor.pauseUntil = 0;
      if (bubbleText || emote) showBubble(actor, bubbleText, emoteToAnim(emote || "wave"), 2600);
      wake();
    }

    function triggerReaction(playerId, emote, bubbleText) {
      const actor = actors.get(playerId);
      if (!actor) return;
      showBubble(actor, bubbleText, emoteToAnim(emote), 2800);
    }

    function setWalking(actor, flag) {
      if (actor.walking !== flag) {
        actor.walking = flag;
        actor.el.classList.toggle("is-walking", flag);
      }
    }

    // Pause the rAF loop while the tab is hidden, the quiz screen ("play") is shown,
    // or the stage itself is not on screen: zero CPU/GPU during the exam.
    function shouldAnimate() {
      if (destroyed || !containerEl) return false;
      if (typeof document !== "undefined") {
        if (document.hidden) return false;
        const screen = document.body && document.body.getAttribute("data-screen");
        if (screen === "quiz" || screen === "play") return false;
      }
      return containerEl.isConnected && containerEl.offsetParent !== null;
    }

    function step(ts) {
      rafId = null;
      if (!shouldAnimate()) {
        lastTick = 0;
        armWatchdog();
        return;
      }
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
            setWalking(actor, true);
            positionActorEl(actor, false);
          } else {
            setWalking(actor, false);
            if (!actor.pauseUntil) {
              actor.pauseUntil = now + 2200 + Math.random() * 3600;
            } else if (now >= actor.pauseUntil) {
              pickRandomTarget(actor);
            }
          }
        });

        if (now - lastProxCheck > 3200 && actors.size >= 2) {
          lastProxCheck = now;
          const list = Array.from(actors.values());
          outer: for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
              const a = list[i];
              const b = list[j];
              if (Math.abs(a.x - b.x) < 13 && Math.abs(a.y - b.y) < 13 && Math.random() < 0.38) {
                a.facing = b.x >= a.x ? 1 : -1;
                b.facing = a.x >= b.x ? 1 : -1;
                positionActorEl(a, false);
                positionActorEl(b, false);
                if (a.bubbleEl && a.bubbleEl.hidden) showBubble(a, "Halo!", "is-waving", 1800);
                if (b.bubbleEl && b.bubbleEl.hidden) showBubble(b, "Siap!", "is-waving", 1800);
                break outer;
              }
            }
          }
        }
      } else {
        actors.forEach(a => setWalking(a, false));
      }

      rafId = global.requestAnimationFrame(step);
    }

    function armWatchdog() {
      if (watchdogId || destroyed) return;
      watchdogId = setTimeout(() => {
        watchdogId = null;
        wake();
      }, 900);
    }

    function wake() {
      if (destroyed || rafId) return;
      if (!shouldAnimate()) {
        armWatchdog();
        return;
      }
      measureFloor();
      rafId = global.requestAnimationFrame(step);
    }

    function onVisibility() {
      if (!document.hidden) wake();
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
      if (typeof ResizeObserver !== "undefined") {
        resizeObs = new ResizeObserver(() => measureFloor());
        const floor = containerEl.querySelector(".lobby-floor-layer");
        if (floor) resizeObs.observe(floor);
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    wake();

    return {
      syncPeers,
      moveActorTo,
      triggerReaction,
      wake,
      setPaused(flag) {
        paused = Boolean(flag);
        if (containerEl) containerEl.classList.toggle("is-paused", paused);
        wake();
      },
      isPaused: () => paused,
      isAnimating: () => Boolean(rafId),
      actorCount: () => actors.size,
      destroy() {
        destroyed = true;
        if (rafId) global.cancelAnimationFrame(rafId);
        if (watchdogId) clearTimeout(watchdogId);
        rafId = null;
        watchdogId = null;
        if (resizeObs) resizeObs.disconnect();
        document.removeEventListener("visibilitychange", onVisibility);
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
    HIJAB_COLORS,
    GLASSES_STYLES,
    EXPRESSIONS,
    CHEEKS,
    OUTFITS,
    BOTTOMS,
    HEADWEAR,
    PROPS,
    SHOES,
    AURAS,
    PRESETS,
    LOBBY_REACTIONS,
    DEFAULT_CONFIG,
    MAX_SVG_CACHE,
    MAX_STAGE_ACTORS,
    isHijabStyle,
    usesHairColorSlot,
    normalizeConfig,
    serializeConfig,
    randomConfig,
    describeConfig,
    renderAvatarSVG,
    renderSVG,
    renderOptionPreview,
    svgCacheSize: () => svgCache.size,
    get: id => ({ id: serializeConfig(id), name: describeConfig(id), role: "Siswa SMK" }),
    createWaitingRoomStage
  };
})(typeof window !== "undefined" ? window : globalThis);
