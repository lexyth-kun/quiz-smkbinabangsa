/**
 * RuangKuis SMK Bina Bangsa (quiz.smkbinabangsa.biz.id)
 * Main Frontend Controller:
 * - Instant Student Join (Kode Ruang + Nama + Kelas + No. Absen)
 * - "Lemari Dandan" 6-tab Avatar Wardrobe & GPU-animated Interactive Waiting Room
 * - Focused Arena with instant Benar/Salah feedback (answer key never sent to the client)
 * - Official "Bukti Nilai" code [TINGKAT]-[JURUSAN]-[INISIAL]-[MAPEL]-[ABSEN] + PNG card download
 * - ProctorGuard Anti-Cheat Monitor & Lock/Unlock Flow
 * - Multi-Teacher Auth (personal Login / Register), Manual 1-by-1 Builder,
 *   Word (.docx) Importer & Exporter, and a paginated, filterable Results Table.
 */
(function () {
  "use strict";

  const API_URL = "/api/quiz";

  const LS_THEME = "RK_THEME_V2";
  const LS_SOUND = "RK_SOUND_V2";
  const LS_STUDENT = "RK_STUDENT_V2";
  const LS_TEACHER = "RK_TEACHER_V2";
  const LS_CLIENT_KEY = "RK_CLIENT_KEY_V2";
  const LS_RECEIPT_PREFIX = "RK_RECEIPT_";

  const SUBJECT_META = {
    editing_audio_video: { code: "EAV", label: "Editing Audio & Video (XI DKV)" },
    perangkat_lunak: { code: "PL", label: "Perangkat Lunak Desain (XI DKV)" },
    dkv_x: { code: "DKVX", label: "Dasar-Dasar DKV (X DKV)" }
  };

  // ==========================================================================
  // OFFICIAL SMK BINA BANGSA "BUKTI NILAI" CODE (mirrors functions/api/quiz.js)
  // [TINGKAT]-[JURUSAN]-[INISIAL_NAMA]-[SINGKATAN_MAPEL]-[NO_ABSEN]  e.g. XI-DKV-AAM-EAV-14
  // ==========================================================================
  const RuangKuisReceipt = (function () {
    const LEVEL_MAP = { X: "X", XI: "XI", XII: "XII", "10": "X", "11": "XI", "12": "XII" };
    const MAJOR_ALIASES = { DKV: "DKV", MPLB: "MPLB", OTKP: "MPLB", PM: "PM", BDP: "PM", AKL: "AKL" };
    const CLASS_MARKER_TOKENS = new Set(["DKV", "MPLB", "OTKP", "PM", "BDP", "AKL", "TKJ", "RPL", "IPA", "IPS", "X", "XI", "XII"]);
    const SUBJECT_STOPWORDS = new Set(["DAN", "AND", "DI", "KE", "DARI", "UNTUK", "YANG", "ATAU", "THE", "OF", "PADA", "DENGAN"]);
    const SUBJECT_EXACT = { "BAHASA INDONESIA": "BIND", "BAHASA INGGRIS": "BING" };
    const SUBJECT_SINGLE_WORD = {
      MATEMATIKA: "MTK", INFORMATIKA: "INF", SEJARAH: "SEJ", FISIKA: "FIS", KIMIA: "KIM",
      BIOLOGI: "BIO", EKONOMI: "EKO", SOSIOLOGI: "SOS", GEOGRAFI: "GEO", AKUNTANSI: "AKT",
      KEWIRAUSAHAAN: "KWU", PERPAJAKAN: "PJK", PEMASARAN: "PMS", ANIMASI: "ANM", FOTOGRAFI: "FTG"
    };
    const stripDiacritics = v => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");

    function parseClassLabel(raw) {
      let str = stripDiacritics(raw).toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
      str = str.replace(/\b(XII|XI|X)(DKV|MPLB|OTKP|PM|BDP|AKL)/g, "$1 $2");
      str = str.replace(/([A-Z])(\d)/g, "$1 $2").replace(/(\d)([A-Z])/g, "$1 $2");
      let level = "";
      let major = "";
      let rombel = "";
      let otherMajor = "";
      str.split(/\s+/).filter(Boolean).forEach(tk => {
        if (!level && LEVEL_MAP[tk]) { level = LEVEL_MAP[tk]; return; }
        if (!major && MAJOR_ALIASES[tk]) { major = MAJOR_ALIASES[tk]; return; }
        if (!rombel && (level || major) && /^\d{1,2}$/.test(tk)) { rombel = String(parseInt(tk, 10)); return; }
        if (!otherMajor && /^[A-Z]{2,6}$/.test(tk)) otherMajor = tk;
      });
      return { level, major, rombel, otherMajor };
    }

    function normalizeClassLabel(raw) {
      const clean = String(raw || "").trim().replace(/\s+/g, " ").toUpperCase().slice(0, 32);
      if (!clean) return "";
      const p = parseClassLabel(clean);
      if (p.level && p.major) return `${p.level} ${p.major}${p.rombel ? " " + p.rombel : ""}`;
      return clean.replace(/^(10|11|12)\b/, m => LEVEL_MAP[m]);
    }

    function nameInitials(name) {
      const words = stripDiacritics(name).split(/[\s\-.]+/).map(w => w.replace(/[^A-Za-z]/g, "")).filter(Boolean);
      return words.map(w => w[0].toUpperCase()).join("").slice(0, 6) || "NN";
    }

    function subjectAbbrev(label) {
      const raw = stripDiacritics(label);
      const parenTokens = [];
      const base = raw.replace(/\(([^)]*)\)/g, (_, inner) => {
        parenTokens.push(String(inner || "").trim());
        return " ";
      });
      const upBase = base.toUpperCase().replace(/[^A-Z0-9& ]+/g, " ").replace(/\s+/g, " ").trim();
      if (SUBJECT_EXACT[upBase]) return SUBJECT_EXACT[upBase];
      const parenAcr = parenTokens.find(t =>
        /^[A-Za-z]{2,6}$/.test(t) && (t.match(/[A-Z]/g) || []).length >= 2 && !CLASS_MARKER_TOKENS.has(t.toUpperCase())
      );
      if (parenAcr) return parenAcr.toUpperCase();
      const words = [];
      base.split(/\s+/).forEach(w => {
        const cleanW = w.replace(/[^A-Za-z0-9-]/g, "");
        if (!cleanW) return;
        const parts = cleanW.split("-").filter(Boolean);
        if (parts.length === 2 && parts[0].toLowerCase() === parts[1].toLowerCase()) words.push(parts[0]);
        else parts.forEach(pt => words.push(pt));
      });
      const meaningful = words.filter(w => /^[A-Za-z]/.test(w) && !SUBJECT_STOPWORDS.has(w.toUpperCase()));
      if (meaningful.length === 0) return "UMUM";
      const isAcronym = w => /^[A-Z]{2,6}$/.test(w);
      if (meaningful.length === 1) {
        const w = meaningful[0];
        const up = w.toUpperCase();
        if (SUBJECT_SINGLE_WORD[up]) return SUBJECT_SINGLE_WORD[up];
        if (isAcronym(w)) return w;
        return up.replace(/[^A-Z]/g, "").slice(0, 3) || "UMUM";
      }
      return meaningful.map(w => (isAcronym(w) ? w : w[0].toUpperCase())).join("").slice(0, 8);
    }

    function receiptAbsent(raw) {
      const v = String(raw ?? "").trim();
      if (/^\d+$/.test(v) && parseInt(v, 10) > 0) return String(parseInt(v, 10)).padStart(2, "0");
      return v.toUpperCase().replace(/[^A-Z0-9]/g, "") || "00";
    }

    function buildReceiptCode(info) {
      const d = info || {};
      const p = parseClassLabel(d.classCode);
      return [
        p.level || "UMUM",
        p.major || p.otherMajor || "UMUM",
        nameInitials(d.name),
        subjectAbbrev(d.subjectLabel),
        receiptAbsent(d.absentNumber)
      ].join("-");
    }

    return { parseClassLabel, normalizeClassLabel, nameInitials, subjectAbbrev, receiptAbsent, buildReceiptCode };
  })();
  window.RuangKuisReceipt = RuangKuisReceipt;

  function getOrCreateClientKey() {
    try {
      let k = localStorage.getItem(LS_CLIENT_KEY);
      if (!k) {
        k = "dev_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
        localStorage.setItem(LS_CLIENT_KEY, k);
      }
      return k;
    } catch (e) {
      return "dev_" + Math.random().toString(36).slice(2, 10);
    }
  }

  const state = {
    mode: "student",
    theme: "light",
    soundOn: true,
    musicOn: true,
    clientKey: getOrCreateClientKey(),

    // Student state
    student: {
      playerId: "",
      sessionToken: "",
      name: "",
      classCode: "",
      absentNumber: "",
      avatar: null // normalized QuizCharacters config
    },
    pendingPin: "",
    activePin: "",
    room: null,
    player: null,
    questions: [],
    currentQuestion: null,
    multiSelection: new Set(),
    questionStartedAt: 0,
    questionDeadlineAt: 0,
    questionTimerId: null,
    intermissionTimerId: null,
    submittingAnswer: false,
    studentPollTimer: null,
    studentPollInFlight: false,
    studentPollFailures: 0,
    countdownShownForPin: "",
    finishedFanfareForPin: "",
    inCountdown: false,
    studentLobbyStage: null,
    wardrobeTab: "body",
    resultsPage: 1,

    // QR scanner state
    qrStream: null,
    qrScanLoopId: null,

    // Teacher state
    teacher: {
      token: "",
      teacherId: "",
      username: "",
      name: "",
      subject: "",
      isAdmin: false
    },
    teacherTab: "bank", // "bank" | "live" | "history"
    liveSubTab: "arena", // "arena" | "proctor" | "results" | "analysis"
    quizzes: [],
    templates: [],
    roomsSummary: [],
    activeTeacherPin: "",
    activeRoomDetail: null,
    teacherPollTimer: null,
    teacherPollInFlight: false,
    teacherLobbyStage: null,
    builderQuestions: [],
    docxDraft: null, // parsed Word result awaiting confirmation

    // Results table filter/sort state
    resultsFilter: {
      search: "",
      classCode: "ALL",
      honesty: "ALL",
      sortBy: "rank"
    }
  };

  // ==========================================================================
  // UTILITIES, THEME & WEBAUDIO SOUND EFFECTS
  // ==========================================================================
  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatPinDisplay(pin) {
    const clean = String(pin || "").replace(/\D/g, "");
    if (clean.length === 6) return clean.slice(0, 3) + " " + clean.slice(3);
    return clean || "000 000";
  }

  function extractPinFromInput(raw) {
    const s = String(raw || "").trim();
    const urlMatch = s.match(/[?&](?:pin|code|room)=(\d{6})/i);
    if (urlMatch) return urlMatch[1];
    const digits = s.replace(/\D/g, "");
    if (digits.length === 6) return digits;
    return "";
  }

  function getShareBaseOrigin() {
    const host = (window.location.hostname || "").toLowerCase();
    const path = window.location.pathname || "/";
    if (path.startsWith("/quiz")) {
      return window.location.origin + "/quiz";
    }
    if (host === "quiz.smkbinabangsa.biz.id" || host.startsWith("quiz.")) {
      return window.location.origin;
    }
    return window.location.origin;
  }

  function buildJoinLink(pin) {
    const base = getShareBaseOrigin().replace(/\/+$/, "");
    return `${base}/?pin=${encodeURIComponent(pin)}`;
  }

  function formatPoints(n) {
    return Math.max(0, Math.round(Number(n) || 0)).toLocaleString("id-ID");
  }

  function formatDurationSec(sec) {
    if (sec === null || sec === undefined || Number.isNaN(Number(sec))) return "-";
    const s = Math.max(0, Math.round(Number(sec)));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return m > 0 ? `${m}m ${String(rem).padStart(2, "0")}d` : `${rem}d`;
  }

  function showToast(msg) {
    const reg = $("toastRegion");
    if (!reg) return;
    while (reg.children.length >= 2) {
      reg.removeChild(reg.firstElementChild);
    }
    const item = document.createElement("div");
    item.className = "toast-item";
    item.textContent = String(msg || "");
    reg.appendChild(item);
    setTimeout(() => {
      if (item.parentNode) item.parentNode.removeChild(item);
    }, 2800);
  }

  function setGlobalBanner(message, isError, retryFn) {
    const el = $("globalStatusBanner");
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.innerHTML = "";
      return;
    }
    el.className = isError ? "state-banner state-banner-error" : "state-banner";
    el.innerHTML = `<span>${escapeHtml(message)}</span>`;
    if (typeof retryFn === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn plain compact";
      btn.textContent = "Coba Lagi";
      btn.addEventListener("click", retryFn);
      el.appendChild(btn);
    }
    el.hidden = false;
  }

  function playTone(kind, meta) {
    if (!state.soundOn) return;
    if (window.RuangKuisAudio && typeof window.RuangKuisAudio.playSfx === "function") {
      window.RuangKuisAudio.playSfx(kind, meta);
    }
  }

  function applyTheme(theme) {
    state.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    try {
      localStorage.setItem(LS_THEME, state.theme);
    } catch (e) {}
    const btn = $("btnToggleTheme");
    if (btn) btn.setAttribute("aria-pressed", state.theme === "dark" ? "true" : "false");
    const svg = $("iconThemeSvg");
    if (svg) {
      svg.innerHTML = state.theme === "dark"
        ? `<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line>`
        : `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>`;
    }
  }

  function applyMusicUI() {
    const btn = $("btnToggleMusic");
    if (!btn) return;
    const isOn = Boolean(state.musicOn);
    const isPlaying = Boolean(window.RuangKuisAudio && window.RuangKuisAudio.isMusicPlaying());
    btn.setAttribute("aria-pressed", isOn ? "true" : "false");
    btn.classList.toggle("is-playing", isOn && isPlaying);
    btn.classList.toggle("is-muted", !isOn);
    btn.title = isOn
      ? (isPlaying ? "Musik Lo-Fi Jazz aktif (klik untuk matikan)" : "Musik Lo-Fi Jazz siap diputar")
      : "Musik Lo-Fi Jazz mati (klik untuk nyalakan)";
    const svg = $("iconMusicSvg");
    if (svg) {
      svg.innerHTML = isOn
        ? `<path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle>`
        : `<path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle><line x1="3" y1="3" x2="21" y2="21"></line>`;
    }
  }

  function applySoundUI() {
    const btn = $("btnToggleSound");
    if (btn) btn.setAttribute("aria-pressed", state.soundOn ? "true" : "false");
    const svg = $("iconSoundSvg");
    if (!svg) return;
    svg.innerHTML = state.soundOn
      ? `<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>`
      : `<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line>`;
  }

  // ==========================================================================
  // RESILIENT API CLIENT (Timeout + Exponential Jittered Retry for 1,000++ Users)
  // ==========================================================================
  function isRetryableNetworkError(err) {
    if (!err) return false;
    if (err.name === "AbortError") return true;
    const status = Number(err.httpStatus || 0);
    if (status === 429 || status === 502 || status === 503 || status === 504) return true;
    const msg = String(err.message || "").toLowerCase();
    return (
      !status &&
      (msg.includes("load failed") ||
        msg.includes("failed to fetch") ||
        msg.includes("networkerror") ||
        msg.includes("network request failed") ||
        msg.includes("abort") ||
        msg.includes("timeout"))
    );
  }

  function formatFriendlyNetworkError(err) {
    if (err && err.httpStatus && err.message) return err.message;
    return "Koneksi ke server sedang sibuk atau terputus sementara. Silakan coba lagi sebentar.";
  }

  async function fetchJsonWithRetry(url, fetchOpts, opts) {
    const maxRetries = typeof (opts && opts.maxRetries) === "number" ? opts.maxRetries : 2;
    const timeoutMs = (opts && opts.timeoutMs) || 10000;
    let lastErr = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        const res = await fetch(url, {
          ...fetchOpts,
          signal: controller ? controller.signal : undefined
        });
        if (timer) clearTimeout(timer);
        const data = await res.json().catch(() => ({
          status: "error",
          message: "Server sedang sibuk. Coba ulangi sebentar."
        }));
        if (!res.ok && data.status !== "locked") {
          const err = new Error(data.message || `Permintaan gagal (${res.status})`);
          err.httpStatus = res.status;
          err.payload = data;
          throw err;
        }
        return data;
      } catch (err) {
        if (timer) clearTimeout(timer);
        lastErr = err;
        if (attempt < maxRetries && isRetryableNetworkError(err)) {
          const jitter = Math.round(Math.random() * 260);
          const delay = 320 * Math.pow(2, attempt) + jitter;
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        }
        const wrapped = new Error(formatFriendlyNetworkError(err));
        wrapped.httpStatus = err && err.httpStatus ? err.httpStatus : 0;
        wrapped.payload = err && err.payload ? err.payload : null;
        throw wrapped;
      }
    }

    throw new Error(formatFriendlyNetworkError(lastErr));
  }

  async function apiGet(url, opts) {
    return fetchJsonWithRetry(url, { method: "GET" }, opts);
  }

  async function apiPost(payload, opts) {
    const headers = { "Content-Type": "application/json" };
    if (state.teacher.token) {
      headers["X-Teacher-Token"] = state.teacher.token;
    }
    return fetchJsonWithRetry(
      API_URL,
      {
        method: "POST",
        headers,
        body: JSON.stringify(payload)
      },
      opts
    );
  }

  function saveReceipt(pin, tok) {
    if (!pin || !tok) return;
    try {
      localStorage.setItem(LS_RECEIPT_PREFIX + pin, tok);
    } catch (e) {}
  }

  function loadReceipt(pin) {
    if (!pin) return "";
    try {
      return localStorage.getItem(LS_RECEIPT_PREFIX + pin) || "";
    } catch (e) {
      return "";
    }
  }

  function saveStudentLocal() {
    try {
      localStorage.setItem(LS_STUDENT, JSON.stringify(state.student));
    } catch (e) {}
  }

  function saveTeacherLocal() {
    try {
      localStorage.setItem(LS_TEACHER, JSON.stringify(state.teacher));
    } catch (e) {}
  }

  // ==========================================================================
  // UNIFIED RUANGKUIS UI DROPDOWNS (Matching kuis-sas-pav.html on all devices)
  // ==========================================================================
  const rkDropdown = {
    menuEl: null,
    activeAnchor: null,
    activeCloseCb: null,
    activeItems: [],
    activeIndex: -1
  };

  function ensureDropdownPortal() {
    if (rkDropdown.menuEl) return rkDropdown.menuEl;
    const menu = document.createElement("div");
    menu.className = "rk-dropdown-menu";
    menu.setAttribute("role", "listbox");
    menu.hidden = true;
    document.body.appendChild(menu);
    rkDropdown.menuEl = menu;

    document.addEventListener("pointerdown", e => {
      if (!rkDropdown.menuEl || rkDropdown.menuEl.hidden) return;
      if (rkDropdown.menuEl.contains(e.target)) return;
      if (rkDropdown.activeAnchor && rkDropdown.activeAnchor.contains(e.target)) return;
      closeActiveDropdown();
    });

    window.addEventListener("resize", () => closeActiveDropdown());
    window.addEventListener("scroll", e => {
      if (!rkDropdown.menuEl || rkDropdown.menuEl.hidden) return;
      if (e.target === rkDropdown.menuEl || (e.target && rkDropdown.menuEl.contains(e.target))) return;
      closeActiveDropdown();
    }, true);

    return menu;
  }

  function closeActiveDropdown() {
    if (!rkDropdown.menuEl || rkDropdown.menuEl.hidden) return;
    rkDropdown.menuEl.hidden = true;
    rkDropdown.menuEl.innerHTML = "";
    if (typeof rkDropdown.activeCloseCb === "function") {
      try {
        rkDropdown.activeCloseCb();
      } catch (e) {}
    }
    rkDropdown.activeAnchor = null;
    rkDropdown.activeCloseCb = null;
    rkDropdown.activeItems = [];
    rkDropdown.activeIndex = -1;
  }

  function positionDropdownMenu(anchorEl) {
    const menu = rkDropdown.menuEl;
    if (!menu || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth || 360;
    const vh = window.innerHeight || document.documentElement.clientHeight || 640;
    const pad = 10;
    const menuWidth = Math.min(Math.max(rect.width, 180), vw - pad * 2);
    const left = Math.max(pad, Math.min(rect.left, vw - menuWidth - pad));

    menu.style.width = `${Math.round(menuWidth)}px`;
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = "0px";
    menu.hidden = false;

    const menuHeight = Math.min(menu.scrollHeight || 220, Math.min(276, Math.floor(vh * 0.44)));
    const spaceBelow = vh - rect.bottom - pad;
    const spaceAbove = rect.top - pad;

    let top = rect.bottom + 6;
    if (spaceBelow < Math.min(menuHeight, 150) && spaceAbove > spaceBelow) {
      top = Math.max(pad, rect.top - menuHeight - 6);
    }
    menu.style.top = `${Math.round(top)}px`;
  }

  function openDropdownMenu({ anchorEl, items, selectedValue, onSelect, onClose, emptyText }) {
    const menu = ensureDropdownPortal();
    closeActiveDropdown();

    rkDropdown.activeAnchor = anchorEl;
    rkDropdown.activeCloseCb = onClose || null;
    rkDropdown.activeItems = items;
    rkDropdown.activeIndex = items.findIndex(it => it.value === selectedValue);

    if (!items.length) {
      if (!emptyText) return;
      menu.innerHTML = `<div class="rk-dropdown-empty">${escapeHtml(emptyText)}</div>`;
      positionDropdownMenu(anchorEl);
      return;
    }

    const frag = document.createDocumentFragment();
    items.forEach((it, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rk-dropdown-option";
      btn.setAttribute("role", "option");
      const isSelected = it.value === selectedValue;
      btn.setAttribute("aria-selected", isSelected ? "true" : "false");
      if (idx === rkDropdown.activeIndex) btn.classList.add("is-active");
      btn.innerHTML =
        `<span style="min-width:0; overflow-wrap:anywhere;">${escapeHtml(it.label)}</span>` +
        (isSelected
          ? `<span class="rk-dropdown-check" aria-hidden="true"><svg class="ico"><use href="#i-Check"></use></svg></span>`
          : "");
      btn.addEventListener("pointerdown", e => e.preventDefault());
      btn.addEventListener("click", () => {
        onSelect(it.value, it.label);
        closeActiveDropdown();
      });
      frag.appendChild(btn);
    });

    menu.innerHTML = "";
    menu.appendChild(frag);
    positionDropdownMenu(anchorEl);

    const activeBtn = menu.querySelector(".rk-dropdown-option[aria-selected='true']");
    if (activeBtn && typeof activeBtn.scrollIntoView === "function") {
      activeBtn.scrollIntoView({ block: "nearest" });
    }
  }

  function moveDropdownHighlight(delta) {
    const menu = rkDropdown.menuEl;
    if (!menu || menu.hidden || !rkDropdown.activeItems.length) return;
    const opts = menu.querySelectorAll(".rk-dropdown-option");
    if (!opts.length) return;
    if (rkDropdown.activeIndex < 0) {
      rkDropdown.activeIndex = delta > 0 ? 0 : opts.length - 1;
    } else {
      rkDropdown.activeIndex = (rkDropdown.activeIndex + delta + opts.length) % opts.length;
    }
    opts.forEach((el, i) => el.classList.toggle("is-active", i === rkDropdown.activeIndex));
    const cur = opts[rkDropdown.activeIndex];
    if (cur && typeof cur.scrollIntoView === "function") cur.scrollIntoView({ block: "nearest" });
  }

  function syncRkSelect(selectEl) {
    if (!selectEl || !selectEl._rkTriggerLabel) return;
    const selectedOpt = selectEl.options[selectEl.selectedIndex] || selectEl.options[0];
    selectEl._rkTriggerLabel.textContent = selectedOpt ? selectedOpt.textContent : "Pilih...";
    if (selectEl._rkTriggerBtn) {
      selectEl._rkTriggerBtn.disabled = Boolean(selectEl.disabled);
    }
  }

  function enhanceSelectElement(selectEl) {
    if (!selectEl || selectEl.dataset.rkEnhanced === "1") {
      syncRkSelect(selectEl);
      return;
    }
    selectEl.dataset.rkEnhanced = "1";

    const wrap = document.createElement("div");
    wrap.className = "rk-select";
    if (selectEl.closest(".table-toolbar-filters") || selectEl.classList.contains("live-room-select")) {
      wrap.classList.add("is-compact", "is-inline");
    }
    if (selectEl.closest(".builder-q-card")) {
      wrap.classList.add("is-builder", "is-inline");
    }

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "rk-select-trigger";
    trigger.setAttribute("role", "combobox");
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");

    const assocLabel = selectEl.id ? document.querySelector(`label[for="${CSS.escape(selectEl.id)}"]`) : null;
    if (assocLabel) {
      trigger.setAttribute("aria-label", assocLabel.textContent.replace(/\*/g, "").trim());
    } else if (selectEl.getAttribute("aria-label")) {
      trigger.setAttribute("aria-label", selectEl.getAttribute("aria-label"));
    }

    const labelSpan = document.createElement("span");
    labelSpan.className = "rk-select-label";
    trigger.appendChild(labelSpan);

    const chev = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    chev.setAttribute("class", "ico rk-select-chev");
    chev.setAttribute("aria-hidden", "true");
    const useEl = document.createElementNS("http://www.w3.org/2000/svg", "use");
    useEl.setAttribute("href", "#i-ChevronDown");
    chev.appendChild(useEl);
    trigger.appendChild(chev);

    selectEl.parentNode.insertBefore(wrap, selectEl);
    wrap.appendChild(selectEl);
    wrap.appendChild(trigger);

    selectEl.classList.add("rk-select-native");
    selectEl.tabIndex = -1;
    selectEl.setAttribute("aria-hidden", "true");
    selectEl._rkTriggerBtn = trigger;
    selectEl._rkTriggerLabel = labelSpan;

    syncRkSelect(selectEl);

    if (assocLabel) {
      assocLabel.addEventListener("click", e => {
        e.preventDefault();
        trigger.focus();
        trigger.click();
      });
    }

    const openMenu = () => {
      if (trigger.getAttribute("aria-expanded") === "true") {
        closeActiveDropdown();
        return;
      }
      const items = Array.from(selectEl.options).map(opt => ({
        value: opt.value,
        label: opt.textContent
      }));
      trigger.setAttribute("aria-expanded", "true");
      openDropdownMenu({
        anchorEl: wrap,
        items,
        selectedValue: selectEl.value,
        onSelect: val => {
          const changed = selectEl.value !== val;
          selectEl.value = val;
          syncRkSelect(selectEl);
          if (changed) {
            selectEl.dispatchEvent(new Event("change", { bubbles: true }));
          }
          trigger.focus();
        },
        onClose: () => {
          trigger.setAttribute("aria-expanded", "false");
        }
      });
    };

    trigger.addEventListener("click", openMenu);
    trigger.addEventListener("keydown", e => {
      const isOpen = trigger.getAttribute("aria-expanded") === "true";
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!isOpen) openMenu();
        else moveDropdownHighlight(e.key === "ArrowDown" ? 1 : -1);
      } else if (e.key === "Enter" || e.key === " ") {
        if (isOpen && rkDropdown.activeIndex >= 0 && rkDropdown.activeItems[rkDropdown.activeIndex]) {
          e.preventDefault();
          const chosen = rkDropdown.activeItems[rkDropdown.activeIndex];
          const changed = selectEl.value !== chosen.value;
          selectEl.value = chosen.value;
          syncRkSelect(selectEl);
          closeActiveDropdown();
          if (changed) selectEl.dispatchEvent(new Event("change", { bubbles: true }));
        } else if (!isOpen && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          openMenu();
        }
      } else if (e.key === "Escape" && isOpen) {
        e.preventDefault();
        closeActiveDropdown();
      }
    });

    selectEl.addEventListener("change", () => syncRkSelect(selectEl));

    if (typeof MutationObserver !== "undefined") {
      const mo = new MutationObserver(() => syncRkSelect(selectEl));
      mo.observe(selectEl, { childList: true, subtree: true, attributes: true });
    }
  }

  function enhanceSuggestInput(inputEl) {
    if (!inputEl || inputEl.dataset.rkSuggestEnhanced === "1") return;
    const listId = inputEl.getAttribute("data-rk-suggest");
    if (!listId) return;
    inputEl.dataset.rkSuggestEnhanced = "1";

    let hostWrap = inputEl.closest(".control");
    if (hostWrap) {
      hostWrap.classList.add("rk-suggest-wrap");
    } else {
      hostWrap = document.createElement("div");
      hostWrap.className = "rk-suggest-wrap";
      inputEl.parentNode.insertBefore(hostWrap, inputEl);
      hostWrap.appendChild(inputEl);
    }

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "rk-suggest-toggle";
    toggleBtn.setAttribute("aria-label", "Tampilkan pilihan daftar");
    toggleBtn.setAttribute("aria-expanded", "false");
    toggleBtn.tabIndex = -1;
    toggleBtn.innerHTML = `<svg class="ico" aria-hidden="true"><use href="#i-ChevronDown"></use></svg>`;
    hostWrap.appendChild(toggleBtn);

    const getOptions = filterText => {
      const dl = $(listId);
      if (!dl) return [];
      const q = String(filterText || "").trim().toLowerCase();
      const all = Array.from(dl.querySelectorAll("option"))
        .map(o => (o.value || o.textContent || "").trim())
        .filter(Boolean);
      const unique = Array.from(new Set(all));
      const matched = q ? unique.filter(v => v.toLowerCase().includes(q)) : unique;
      return matched.slice(0, 40).map(v => ({ value: v, label: v }));
    };

    const showSuggestions = showAll => {
      const items = getOptions(showAll ? "" : inputEl.value);
      if (!items.length) {
        closeActiveDropdown();
        return;
      }
      toggleBtn.setAttribute("aria-expanded", "true");
      openDropdownMenu({
        anchorEl: hostWrap,
        items,
        selectedValue: inputEl.value.trim(),
        onSelect: val => {
          inputEl.value = val;
          inputEl.dispatchEvent(new Event("input", { bubbles: true }));
          inputEl.dispatchEvent(new Event("change", { bubbles: true }));
          inputEl.focus();
        },
        onClose: () => {
          toggleBtn.setAttribute("aria-expanded", "false");
        }
      });
    };

    toggleBtn.addEventListener("pointerdown", e => e.preventDefault());
    toggleBtn.addEventListener("click", () => {
      if (toggleBtn.getAttribute("aria-expanded") === "true") {
        closeActiveDropdown();
      } else {
        inputEl.focus();
        showSuggestions(true);
      }
    });

    inputEl.addEventListener("focus", () => {
      const items = getOptions(inputEl.value);
      if (items.length > 0) showSuggestions(false);
    });
    inputEl.addEventListener("input", () => showSuggestions(false));
    inputEl.addEventListener("keydown", e => {
      const isOpen = toggleBtn.getAttribute("aria-expanded") === "true";
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!isOpen) showSuggestions(true);
        else moveDropdownHighlight(1);
      } else if (e.key === "ArrowUp" && isOpen) {
        e.preventDefault();
        moveDropdownHighlight(-1);
      } else if (e.key === "Enter" && isOpen && rkDropdown.activeIndex >= 0 && rkDropdown.activeItems[rkDropdown.activeIndex]) {
        e.preventDefault();
        const chosen = rkDropdown.activeItems[rkDropdown.activeIndex];
        inputEl.value = chosen.value;
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        inputEl.dispatchEvent(new Event("change", { bubbles: true }));
        closeActiveDropdown();
      } else if (e.key === "Escape" && isOpen) {
        e.preventDefault();
        closeActiveDropdown();
      }
    });
  }

  function enhanceAllDropdowns(root) {
    const scope = root || document;
    scope.querySelectorAll("select").forEach(sel => enhanceSelectElement(sel));
    scope.querySelectorAll("input[data-rk-suggest]").forEach(inp => enhanceSuggestInput(inp));
  }

  // ==========================================================================
  // MODAL HELPERS (FOCUS & ESCAPE ACCESSIBILITY R-32)
  // ==========================================================================
  let lastFocusedBeforeModal = null;

  function openModal(id) {
    closeActiveDropdown();
    const el = $(id);
    if (!el) return;
    lastFocusedBeforeModal = document.activeElement;
    el.hidden = false;
    enhanceAllDropdowns(el);
    const focusable = el.querySelector("input:not([type='hidden']), button:not(.rk-suggest-toggle), textarea, select:not(.rk-select-native)");
    if (focusable) setTimeout(() => focusable.focus(), 20);
  }

  function closeModal(id) {
    closeActiveDropdown();
    const el = $(id);
    if (!el) return;
    el.hidden = true;
    if (id === "modalQrScanner") stopCameraScanner();
    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === "function") {
      try {
        lastFocusedBeforeModal.focus();
      } catch (e) {}
    }
  }

  // ==========================================================================
  // VIEW ROUTER (/ = Student Automatic, /guru = Teacher Studio)
  // ==========================================================================
  const ALL_VIEWS = [
    "viewStudentEntry",
    "viewStudentProfile",
    "viewStudentLobby",
    "viewStudentArena",
    "viewStudentLocked",
    "viewStudentFinished",
    "viewTeacherStudio"
  ];

  function isTeacherRoute() {
    if (document.body && document.body.dataset && document.body.dataset.entry === "guru") return true;
    const path = (window.location.pathname || "/").toLowerCase();
    if (/(?:^|\/)(?:guru|host|studio)(?:\.html)?\/?$/i.test(path)) return true;
    const params = new URLSearchParams(window.location.search);
    const modeParam = (params.get("mode") || "").toLowerCase();
    return modeParam === "guru" || modeParam === "host" || modeParam === "teacher";
  }

  function showView(viewId) {
    closeActiveDropdown();
    ALL_VIEWS.forEach(v => {
      const el = $(v);
      if (el) el.hidden = v !== viewId;
    });

    const isArena = viewId === "viewStudentArena";
    document.body.setAttribute("data-screen", isArena ? "quiz" : "start");
    const topbar = $("appTopbar");
    if (topbar) topbar.hidden = isArena;

    if (!isArena && window.ProctorGuard && window.ProctorGuard.isArmed()) {
      window.ProctorGuard.disarm();
    }
    if (!isArena) {
      stopQuestionTimer();
      stopIntermissionTimer();
    }

    state.mode = viewId === "viewTeacherStudio" ? "teacher" : "student";
  }

  // ==========================================================================
  // HERO CHARACTERS SHOWCASE (VIEW 1)
  // ==========================================================================
  function renderHeroShowcase() {
    if (!window.QuizCharacters) return;
    const maleBox = $("heroStudentMale");
    const femaleBox = $("heroStudentFemale");
    if (maleBox) {
      maleBox.innerHTML = window.QuizCharacters.renderAvatarSVG(
        { gender: "male", hair: "undercut", skin: "t2", hairColor: "h1", glasses: "square", expr: "excited", bottom: "pants" },
        { mode: "full", size: 120, decorative: true }
      );
    }
    if (femaleBox) {
      femaleBox.innerHTML = window.QuizCharacters.renderAvatarSVG(
        { gender: "female", hair: "hijab_white", skin: "t1", hairColor: "h1", glasses: "round", expr: "smile", bottom: "pants" },
        { mode: "full", size: 120, decorative: true }
      );
    }
  }

  // ==========================================================================
  // STUDENT PIN JOIN & SMA/SMK CHARACTER CUSTOMIZATION (NO GMAIL REQUIRED)
  // ==========================================================================
  async function handlePinJoinAttempt(rawVal) {
    const pin = extractPinFromInput(rawVal);
    if (!pin) {
      showToast("Masukkan 6 digit kode ruang yang valid dari Guru.");
      $("inputJoinPin").focus();
      return;
    }

    setGlobalBanner("Memeriksa kode ruang kuis " + formatPinDisplay(pin) + "...", false);
    try {
      const data = await apiGet(`${API_URL}?action=room_lookup&pin=${encodeURIComponent(pin)}`, {
        maxRetries: 2,
        timeoutMs: 9000
      });
      setGlobalBanner("");
      if (!data || data.status !== "ok") {
        showToast((data && data.message) || "Kode ruang tidak ditemukan.");
        return;
      }
      state.pendingPin = pin;
      state.room = data.room;
      openProfileCustomizationView(pin);
    } catch (err) {
      if (err && err.httpStatus && err.httpStatus < 500) {
        setGlobalBanner("");
        showToast(err.message || "Kode ruang tidak ditemukan.");
        return;
      }
      setGlobalBanner(
        (err && err.message) || "Koneksi ke server kuis sedang sibuk sementara. Ketuk Coba Lagi.",
        true,
        () => handlePinJoinAttempt(pin)
      );
    }
  }

  function populateRosterDatalist(classCode) {
    const dl = $("rosterStudentNamesList");
    if (!dl || !window.BinaBangsaDB || typeof window.BinaBangsaDB.bootstrapDb !== "function") return;
    try {
      const db = window.BinaBangsaDB.bootstrapDb(window.RAW_STUDENTS || {});
      const normCls = String(classCode || "").trim().toUpperCase();
      const names = (db.students || [])
        .filter(s => s.status !== "keluar" && (!normCls || String(s.classCode || "").toUpperCase() === normCls))
        .slice(0, 120)
        .map(s => `<option value="${escapeHtml(s.name)}"></option>`)
        .join("");
      dl.innerHTML = names;
    } catch (e) {}
  }

  function openProfileCustomizationView(pin) {
    state.pendingPin = pin;
    $("profileRoomBadge").textContent = "RUANG " + formatPinDisplay(pin);
    if (state.room) {
      $("profileSubjectTag").textContent = state.room.subjectLabel || "Lintas Kompetensi";
      $("profileRoomSub").textContent = `${state.room.quizTitle || "Kuis Live"} · Guru: ${state.room.hostName || "Guru Pengampu"}`;
    }

    $("inputStudentName").value = state.student.name || "";
    $("inputStudentClass").value = state.student.classCode || "";
    $("inputStudentAbsent").value = state.student.absentNumber || "";
    $("profileFormError").hidden = true;

    if (!state.student.avatar && window.QuizCharacters) {
      state.student.avatar = window.QuizCharacters.normalizeConfig(null);
    }
    populateRosterDatalist($("inputStudentClass").value);
    renderAvatarCustomizerControls();
    updateProfileLivePreview();
    showView("viewStudentProfile");
    $("inputStudentName").focus();
  }

  // --------------------------------------------------------------------------
  // "LEMARI DANDAN" 6-TAB DRESS-UP WARDROBE (visual SVG swatch cards)
  // --------------------------------------------------------------------------
  const WARDROBE_TABS = [
    { id: "body", label: "Tubuh & Wajah", groups: ["gender", "skin", "expr", "cheek"] },
    { id: "hair", label: "Rambut / Hijab", groups: ["hair", "hairColor"] },
    { id: "outfit", label: "Outfit", groups: ["outfit", "bottom"] },
    { id: "head", label: "Topi & Kacamata", groups: ["headwear", "glasses"] },
    { id: "gear", label: "Prop & Sepatu", groups: ["prop", "shoes"] },
    { id: "aura", label: "Aura Panggung", groups: ["aura"] }
  ];

  function wardrobeGroupMeta(field, cfg) {
    const QC = window.QuizCharacters;
    const isHijab = QC.isHijabStyle(cfg.hair);
    switch (field) {
      case "gender": return { title: "Jenis Kelamin", options: QC.GENDERS, kind: "card" };
      case "skin": return { title: "Warna Kulit", options: QC.SKIN_TONES, kind: "color" };
      case "expr": return { title: "Ekspresi Wajah", options: QC.EXPRESSIONS, kind: "card" };
      case "cheek": return { title: "Detail Pipi", options: QC.CHEEKS, kind: "card" };
      case "hair": return { title: cfg.gender === "female" ? "Gaya Rambut / Hijab" : "Gaya Rambut", options: QC.HAIR_STYLES[cfg.gender], kind: "card" };
      case "hairColor":
        if (!QC.usesHairColorSlot(cfg.hair)) {
          return { title: "Warna Hijab", options: [], kind: "note", note: "Warna hijab putih / abu-abu sudah tetap. Pilih Hijab Pashmina atau Hijab Sport untuk 8 warna hijab." };
        }
        return { title: isHijab ? "Warna Hijab" : "Warna Rambut", options: isHijab ? QC.HIJAB_COLORS : QC.HAIR_COLORS, kind: "color" };
      case "outfit": return { title: "Outfit / Outerwear SMK", options: QC.OUTFITS, kind: "card" };
      case "bottom":
        if (cfg.gender !== "female") {
          return { title: "Bawahan", options: [], kind: "note", note: "Celana otomatis menyesuaikan warna outfit (abu-abu, atau cokelat untuk Pramuka)." };
        }
        return { title: "Bawahan Selaras", options: QC.BOTTOMS, kind: "card" };
      case "headwear": return { title: "Topi & Headwear", options: QC.HEADWEAR, kind: "card" };
      case "glasses": return { title: "Kacamata", options: QC.GLASSES_STYLES, kind: "card" };
      case "prop": return { title: "Prop Tangan", options: QC.PROPS, kind: "card" };
      case "shoes": return { title: "Sepatu", options: QC.SHOES, kind: "card" };
      case "aura": return { title: "Aura Panggung", options: QC.AURAS, kind: "card" };
      default: return { title: field, options: [], kind: "note", note: "" };
    }
  }

  function renderAvatarCustomizerControls() {
    if (!window.QuizCharacters) return;
    const QC = window.QuizCharacters;
    const cfg = QC.normalizeConfig(state.student.avatar);
    state.student.avatar = cfg;
    if (!WARDROBE_TABS.some(t => t.id === state.wardrobeTab)) state.wardrobeTab = "body";

    const presetRow = $("avatarPresetRow");
    if (presetRow) {
      presetRow.innerHTML = QC.PRESETS.map(pr =>
        `<button type="button" class="ward-preset" data-av-preset="${escapeHtml(pr.id)}" title="Preset ${escapeHtml(pr.label)}">` +
        `<span class="ward-preset-thumb">${QC.renderAvatarSVG(pr.config, { mode: "portrait", size: 40, decorative: true })}</span>` +
        `<span>${escapeHtml(pr.label)}</span></button>`
      ).join("");
    }

    const tabsEl = $("avatarWardrobeTabs");
    if (tabsEl) {
      tabsEl.innerHTML = WARDROBE_TABS.map(t =>
        `<button type="button" class="ward-tab" role="tab" id="wardTab_${t.id}" data-ward-tab="${t.id}" aria-selected="${t.id === state.wardrobeTab ? "true" : "false"}" aria-controls="avatarWardrobePanel">${escapeHtml(t.label)}</button>`
      ).join("");
    }

    const panel = $("avatarWardrobePanel");
    if (!panel) return;
    const tab = WARDROBE_TABS.find(t => t.id === state.wardrobeTab);
    panel.setAttribute("aria-labelledby", "wardTab_" + tab.id);
    panel.innerHTML = tab.groups.map(field => {
      const meta = wardrobeGroupMeta(field, cfg);
      let body = "";
      if (meta.kind === "note") {
        body = `<p class="ward-note">${escapeHtml(meta.note)}</p>`;
      } else if (meta.kind === "color") {
        body = `<div class="ward-swatch-row" role="group" aria-label="${escapeHtml(meta.title)}">` +
          meta.options.map(o =>
            `<button type="button" class="ward-swatch" data-av-field="${field}" data-av-val="${escapeHtml(o.id)}" aria-pressed="${cfg[field] === o.id ? "true" : "false"}" title="${escapeHtml(o.label)}" aria-label="${escapeHtml(meta.title)} ${escapeHtml(o.label)}">` +
            `<span class="ward-swatch-dot" style="background:${o.fill};"></span><span class="ward-swatch-label">${escapeHtml(o.label)}</span></button>`
          ).join("") + `</div>`;
      } else {
        body = `<div class="ward-card-grid" role="group" aria-label="${escapeHtml(meta.title)}">` +
          meta.options.map(o =>
            `<button type="button" class="ward-card" data-av-field="${field}" data-av-val="${escapeHtml(o.id)}" aria-pressed="${cfg[field] === o.id ? "true" : "false"}">` +
            `<span class="ward-thumb">${QC.renderOptionPreview(cfg, field, o.id)}</span>` +
            `<span class="ward-label">${escapeHtml(o.label)}</span></button>`
          ).join("") + `</div>`;
      }
      return `<section class="ward-group"><div class="customizer-title"><span>${escapeHtml(meta.title)}</span>${meta.options.length ? `<span class="ward-count mono">${meta.options.length}</span>` : ""}</div>${body}</section>`;
    }).join("");
  }

  function applyAvatarChange(next, rerenderControls) {
    const QC = window.QuizCharacters;
    state.student.avatar = QC.normalizeConfig(next);
    saveStudentLocal();
    if (rerenderControls !== false) renderAvatarCustomizerControls();
    updateProfileLivePreview();
  }

  function handleWardrobeClick(e) {
    const QC = window.QuizCharacters;
    if (!QC) return;
    const tabBtn = e.target.closest("[data-ward-tab]");
    if (tabBtn) {
      state.wardrobeTab = tabBtn.getAttribute("data-ward-tab");
      renderAvatarCustomizerControls();
      const focusTab = $("wardTab_" + state.wardrobeTab);
      if (focusTab) focusTab.focus();
      return;
    }
    const presetBtn = e.target.closest("[data-av-preset]");
    if (presetBtn) {
      const pr = QC.PRESETS.find(x => x.id === presetBtn.getAttribute("data-av-preset"));
      if (pr) {
        applyAvatarChange(pr.config);
        showToast("Preset " + pr.label + " dipakai!");
      }
      return;
    }
    const optBtn = e.target.closest("[data-av-field]");
    if (!optBtn) return;
    const field = optBtn.getAttribute("data-av-field");
    const val = optBtn.getAttribute("data-av-val");
    const next = { ...state.student.avatar, [field]: val };
    if (field === "gender" && val !== state.student.avatar.gender) {
      next.hair = (QC.HAIR_STYLES[val] || QC.HAIR_STYLES.male)[0].id;
      if (val === "male") next.bottom = "pants";
    }
    applyAvatarChange(next);
  }

  function resetAvatarToDefault() {
    const QC = window.QuizCharacters;
    const gender = (state.student.avatar && state.student.avatar.gender) || "male";
    applyAvatarChange({ ...QC.DEFAULT_CONFIG, gender, hair: QC.HAIR_STYLES[gender][0].id });
    showToast("Gaya karakter dikembalikan ke seragam standar.");
  }

  function updateProfileLivePreview() {
    if (!window.QuizCharacters) return;
    const QC = window.QuizCharacters;
    const cfg = QC.normalizeConfig(state.student.avatar);
    $("profileBigAvatarBox").innerHTML = QC.renderAvatarSVG(cfg, { mode: "full", size: 156, decorative: false });
    const nm = $("inputStudentName").value.trim() || "Nama Siswa";
    const cl = $("inputStudentClass").value.trim().toUpperCase() || "Kelas";
    const ab = $("inputStudentAbsent").value.trim() || "-";
    $("profilePreviewName").textContent = nm;
    $("profilePreviewMeta").textContent = `${cl} · No. Absen ${ab}`;
    $("profileCharSummary").textContent = QC.describeConfig(cfg);
  }

  async function submitProfileAndEnterRoom(e) {
    if (e) e.preventDefault();
    const errEl = $("profileFormError");
    errEl.hidden = true;

    const cleanName = $("inputStudentName").value.trim().replace(/\s+/g, " ");
    const cleanClass = RuangKuisReceipt.normalizeClassLabel($("inputStudentClass").value);
    const cleanAbsent = $("inputStudentAbsent").value.trim();

    if (cleanName.length < 2) {
      errEl.textContent = "Ketik nama lengkap Anda minimal 2 huruf.";
      errEl.hidden = false;
      $("inputStudentName").focus();
      return;
    }
    if (!cleanClass) {
      errEl.textContent = "Isi kelas Anda (contoh: XI DKV 1, X MPLB 2, XII AKL 1, XI PM 2).";
      errEl.hidden = false;
      $("inputStudentClass").focus();
      return;
    }
    if (!cleanAbsent) {
      errEl.textContent = "Isi nomor absen Anda (contoh: 14).";
      errEl.hidden = false;
      $("inputStudentAbsent").focus();
      return;
    }

    state.student.name = cleanName;
    state.student.classCode = cleanClass;
    $("inputStudentClass").value = cleanClass;
    state.student.absentNumber = cleanAbsent;
    const serializedAvatar = window.QuizCharacters.serializeConfig(state.student.avatar);
    saveStudentLocal();

    const pin = state.pendingPin || state.activePin;
    const btn = $("btnSaveProfileAndJoin");
    btn.disabled = true;
    try {
      const res = await apiPost({
        action: "student_quick_join",
        pin,
        sessionToken: state.student.sessionToken || undefined,
        clientKey: state.clientKey,
        name: cleanName,
        classCode: cleanClass,
        absentNumber: cleanAbsent,
        characterId: serializedAvatar,
        allowProfileUpdate: true
      });
      state.activePin = pin;
      state.student.sessionToken = res.sessionToken;
      state.student.playerId = res.player.playerId;
      saveStudentLocal();
      saveReceipt(pin, res.receiptToken);
      applyIncomingStudentSync(res, true);
    } catch (err) {
      errEl.textContent = err.message || "Gagal masuk ke ruang tunggu.";
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
    }
  }

  // ==========================================================================
  // QR SCANNER CAMERA & IMAGE DECODER
  // ==========================================================================
  async function startCameraScanner() {
    const video = $("qrVideoPreview");
    const msg = $("qrScanStatusMsg");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      msg.textContent = "Kamera tidak didukung di browser ini. Pilih gambar QR atau tempel link di bawah.";
      return;
    }
    try {
      stopCameraScanner();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false
      });
      state.qrStream = stream;
      video.srcObject = stream;
      video.hidden = false;
      await video.play();

      if (typeof window.BarcodeDetector === "function") {
        const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
        msg.textContent = "Arahkan kamera ke Kode QR ruang kuis...";
        const scanTick = async () => {
          if (!state.qrStream) return;
          try {
            const codes = await detector.detect(video);
            if (codes && codes.length > 0 && codes[0].rawValue) {
              const pin = extractPinFromInput(codes[0].rawValue);
              if (pin) {
                closeModal("modalQrScanner");
                $("inputJoinPin").value = pin;
                handlePinJoinAttempt(pin);
                return;
              }
            }
          } catch (e) {}
          state.qrScanLoopId = setTimeout(scanTick, 350);
        };
        scanTick();
      } else {
        msg.textContent = "Browser ini belum mendukung pemindai QR otomatis. Gunakan kamera HP / Google Lens atau tempel tautan.";
      }
    } catch (err) {
      msg.textContent = "Izin kamera ditolak atau tidak tersedia. Silakan tempel tautan ruang kuis di bawah.";
    }
  }

  function stopCameraScanner() {
    if (state.qrScanLoopId) {
      clearTimeout(state.qrScanLoopId);
      state.qrScanLoopId = null;
    }
    if (state.qrStream) {
      state.qrStream.getTracks().forEach(t => t.stop());
      state.qrStream = null;
    }
    const video = $("qrVideoPreview");
    if (video) {
      video.pause();
      video.srcObject = null;
      video.hidden = true;
    }
  }

  async function decodeQrImageFile(file) {
    if (!file) return;
    if (typeof window.BarcodeDetector !== "function") {
      showToast("Pemindai gambar QR belum didukung browser ini. Ketik 6 digit kode ruang.");
      return;
    }
    try {
      const bmp = await createImageBitmap(file);
      const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
      const codes = await detector.detect(bmp);
      if (codes && codes.length > 0 && codes[0].rawValue) {
        const pin = extractPinFromInput(codes[0].rawValue);
        if (pin) {
          closeModal("modalQrScanner");
          $("inputJoinPin").value = pin;
          handlePinJoinAttempt(pin);
          return;
        }
      }
      showToast("Kode QR tidak terbaca pada gambar tersebut.");
    } catch (e) {
      showToast("Gagal memindai gambar QR.");
    }
  }

  // ==========================================================================
  // STUDENT INTERACTIVE WAITING ROOM, LIVE SYNC & FOCUSED ARENA
  // ==========================================================================
  // Adaptive jittered polling: +-550 ms jitter spreads 800-1,000+ devices from 25+ classes so they never
  // hit the edge in lock-step; bigger rooms, background tabs and errors poll slower automatically.
  const POLL_JITTER_MS = 550;
  function jitter(baseMs) {
    return Math.max(900, Math.round(baseMs + (Math.random() * 2 - 1) * POLL_JITTER_MS));
  }

  function computeStudentPollDelayMs() {
    const backoff = Math.min(6000, Number(state.studentPollFailures || 0) * 1400);
    const peers = Number((state.room && state.room.peerCount) || 0);
    const crowdFactor = peers > 120 ? 1.5 : (peers > 60 ? 1.2 : 1);
    const hiddenFactor = document.hidden ? 2 : 1;
    let base;
    if (state.player && state.player.status === "locked") {
      base = 3000;
    } else if (state.room && state.room.status === "live" && state.player && state.player.status === "playing") {
      base = 7500; // answers are pushed by submit_answer; sync only watches teacher commands
    } else {
      base = 2800 * crowdFactor;
    }
    return jitter(base * hiddenFactor) + backoff;
  }

  function scheduleNextStudentPoll() {
    if (state.studentPollTimer) {
      clearTimeout(state.studentPollTimer);
      state.studentPollTimer = null;
    }
    if (state.mode !== "student" || !state.activePin || !state.student.sessionToken) return;
    if (
      (state.player && (state.player.status === "finished" || state.player.status === "kicked")) ||
      (state.room && state.room.status === "ended")
    ) {
      return;
    }

    state.studentPollTimer = setTimeout(async () => {
      state.studentPollTimer = null;
      if (state.mode !== "student" || !state.activePin || !state.student.sessionToken) return;
      if (state.studentPollInFlight) {
        scheduleNextStudentPoll();
        return;
      }
      state.studentPollInFlight = true;
      try {
        const res = await apiPost(
          {
            action: "player_sync",
            pin: state.activePin,
            sessionToken: state.student.sessionToken,
            receiptToken: loadReceipt(state.activePin),
            hasQuestions: Array.isArray(state.questions) && state.questions.length > 0
          },
          { maxRetries: 1, timeoutMs: 9000 }
        );
        state.studentPollFailures = 0;
        saveReceipt(state.activePin, res.receiptToken);
        applyIncomingStudentSync(res, false);
      } catch (e) {
        state.studentPollFailures = Math.min(5, Number(state.studentPollFailures || 0) + 1);
      } finally {
        state.studentPollInFlight = false;
        scheduleNextStudentPoll();
      }
    }, computeStudentPollDelayMs());
  }

  function startStudentPolling() {
    if (!state.studentPollTimer && !state.studentPollInFlight) {
      scheduleNextStudentPoll();
    }
  }

  function stopStudentPolling() {
    if (state.studentPollTimer) {
      clearTimeout(state.studentPollTimer);
      state.studentPollTimer = null;
    }
    state.studentPollInFlight = false;
    state.studentPollFailures = 0;
  }

  function applyIncomingStudentSync(res, isInitialJoin) {
    const prevStatus = state.player ? state.player.status : "";
    state.room = res.room;
    state.player = res.player;
    if (Array.isArray(res.questions) && res.questions.length > 0) {
      state.questions = res.questions;
    }

    if (state.player.status === "kicked") {
      stopStudentPolling();
      state.activePin = "";
      showView("viewStudentEntry");
      showToast("Anda dikeluarkan dari ruang kuis oleh Guru.");
      return;
    }

    if (state.player.status === "locked") {
      startStudentPolling();
      closeModal("modalProctorWarning");
      renderStudentLockedView();
      showView("viewStudentLocked");
      return;
    }

    if (prevStatus === "locked" && state.player.status === "playing") {
      showToast("Guru telah membuka kunci layar Anda. Silakan lanjutkan dengan tertib.");
    }

    if (state.player.status === "finished" || state.room.status === "ended") {
      stopStudentPolling();
      state.questions = [];
      renderStudentFinishedView();
      showView("viewStudentFinished");
      return;
    }

    startStudentPolling();

    if (state.room.status === "lobby") {
      renderStudentLobbyView();
      showView("viewStudentLobby");
      return;
    }

    if (state.room.status === "live") {
      if (state.inCountdown) return;
      const alreadyInArena = !$("viewStudentArena").hidden;
      if (!alreadyInArena) {
        if (state.countdownShownForPin !== state.room.pin && !isInitialJoin) {
          state.countdownShownForPin = state.room.pin;
          runArenaCountdownThenStart();
        } else {
          state.countdownShownForPin = state.room.pin;
          enterActiveQuestionArena();
        }
      } else {
        updateArenaHud();
      }
    }
  }

  function ensureStudentLobbyStage() {
    if (state.studentLobbyStage || !window.QuizCharacters) return;
    const stageEl = $("studentLobbyStage");
    if (!stageEl) return;

    state.studentLobbyStage = window.QuizCharacters.createWaitingRoomStage(stageEl, {
      onFloorClick: (x, y) => {
        if (!state.player) return;
        state.studentLobbyStage.moveActorTo(state.player.playerId, x, y, "", "");
        sendLobbyAction({ x, y, emote: "wave", message: "" });
      },
      onPeerClick: (peer, actor) => {
        if (!state.player) return;
        const first = String(peer.name || "Teman").split(" ")[0];
        const msg = peer.playerId === state.player.playerId ? "Siap kuis!" : `Halo ${first}!`;
        const targetX = Math.max(10, Math.min(90, actor.x + (actor.x > 50 ? -10 : 10)));
        const targetY = actor.y;
        state.studentLobbyStage.moveActorTo(state.player.playerId, targetX, targetY, msg, "wave");
        sendLobbyAction({ x: targetX, y: targetY, emote: "wave", message: msg });
      }
    });

    // Render reaction buttons once
    const reactBar = $("lobbyReactionButtons");
    if (reactBar && !reactBar.children.length) {
      reactBar.innerHTML = window.QuizCharacters.LOBBY_REACTIONS.map(r =>
        `<button type="button" class="chip" data-lobby-emote="${r.id}" data-lobby-msg="${escapeHtml(r.bubble)}">${escapeHtml(r.label)}</button>`
      ).join("");
      reactBar.querySelectorAll("[data-lobby-emote]").forEach(btn => {
        btn.addEventListener("click", () => {
          if (!state.player || !state.studentLobbyStage) return;
          const emote = btn.getAttribute("data-lobby-emote");
          const msg = btn.getAttribute("data-lobby-msg");
          state.studentLobbyStage.triggerReaction(state.player.playerId, emote, msg);
          sendLobbyAction({ emote, message: msg });
        });
      });
    }
  }

  async function sendLobbyAction(payload) {
    if (!state.activePin || !state.student.sessionToken) return;
    try {
      await apiPost(
        {
          action: "player_lobby_action",
          pin: state.activePin,
          sessionToken: state.student.sessionToken,
          ...payload
        },
        { maxRetries: 0, timeoutMs: 5000 }
      );
    } catch (e) {}
  }

  function renderStudentLobbyView() {
    const r = state.room;
    const p = state.player;
    $("lobbyPinTag").textContent = "KODE: " + formatPinDisplay(r.pin);
    $("lobbyQuizHeading").textContent = r.quizTitle || "Ruang Kuis";
    $("lobbySubjectMeta").textContent = `${r.subjectLabel || "Lintas Kompetensi"} · Guru: ${r.hostName || "Guru Pengampu"}`;
    $("lobbyMyAvatar").innerHTML = window.QuizCharacters.renderSVG(p.characterId, 46, true);
    $("lobbyMyName").textContent = p.name;
    $("lobbyMyClassAndAbsent").textContent = `${p.classCode} · No. Absen ${p.absentNumber || "-"}`;

    const peers = Array.isArray(r.peers) ? r.peers : [];
    const totalPeerCount = Math.max(Number(r.peerCount || 0), peers.length);
    $("lobbyPeerCount").textContent = String(totalPeerCount);

    // Stage caps itself at QuizCharacters.MAX_STAGE_ACTORS (45) and shows "+N peserta lainnya"
    ensureStudentLobbyStage();
    if (state.studentLobbyStage) {
      state.studentLobbyStage.syncPeers(peers, p.playerId, totalPeerCount);
    }

    const grid = $("studentLobbyPeersGrid");
    if (peers.length === 0) {
      grid.innerHTML = `<div class="empty-box" style="grid-column:1/-1;"><p>Menunggu peserta bergabung...</p></div>`;
      return;
    }

    const extraCount = Math.max(0, totalPeerCount - peers.length);
    grid.innerHTML =
      peers
        .map(peer => {
          const isMe = peer.playerId === p.playerId;
          return (
            `<div class="peer-card ${isMe ? "is-me" : ""}">` +
            window.QuizCharacters.renderSVG(peer.characterId, 42, true) +
            `<div class="peer-meta">` +
            `<div class="peer-name">${escapeHtml(peer.name)}${isMe ? " (Kamu)" : ""}</div>` +
            `<div class="peer-class">${escapeHtml(peer.classCode)} · Absen ${escapeHtml(peer.absentNumber || "-")}</div>` +
            `</div>` +
            `</div>`
          );
        })
        .join("") +
      (extraCount > 0
        ? `<div class="peer-card" style="justify-content:center; text-align:center; background:var(--light); border-style:dashed;"><div class="peer-meta"><div class="peer-name">+${extraCount} siswa lainnya</div><div class="peer-class">Sudah berada di ruang tunggu</div></div></div>`
        : "");
  }

  function runArenaCountdownThenStart() {
    state.inCountdown = true;
    const overlay = $("countdownOverlay");
    const numEl = $("countdownNumber");
    const lblEl = $("countdownQuizLabel");
    lblEl.textContent = state.room ? state.room.quizTitle : "";
    overlay.hidden = false;

    let step = 3;
    numEl.textContent = "3";
    playTone("tick");

    const iv = setInterval(() => {
      step--;
      if (step > 0) {
        numEl.textContent = String(step);
        playTone("tick");
      } else if (step === 0) {
        numEl.textContent = "MULAI!";
        playTone("go");
      } else {
        clearInterval(iv);
        state.inCountdown = false;
        overlay.hidden = true;
        enterActiveQuestionArena();
      }
    }, 820);
  }

  async function enterActiveQuestionArena() {
    showView("viewStudentArena");
    if (state.room && state.room.settings && state.room.settings.requireFullscreen !== false) {
      await window.ProctorGuard.requestFullscreenSafe();
    }

    window.ProctorGuard.arm({
      pin: state.activePin,
      playerId: state.player.playerId,
      requireFullscreen: !(state.room && state.room.settings && state.room.settings.requireFullscreen === false),
      onCurtainChange: (concealed, headline) => {
        const veil = $("proctorPrivacyVeil");
        if (veil) veil.hidden = !concealed;
        if (headline) $("proctorVeilReason").textContent = headline;
      },
      onStrike: async incident => {
        await reportProctorIncident(incident);
      }
    });

    renderNextUnansweredQuestion();
  }

  async function reportProctorIncident(incident) {
    if (!state.activePin || !state.student.sessionToken) return;
    try {
      const res = await apiPost({
        action: "report_violation",
        pin: state.activePin,
        sessionToken: state.student.sessionToken,
        receiptToken: loadReceipt(state.activePin),
        violationType: incident.type,
        violationLabel: incident.label,
        awayMs: incident.awayMs,
        countAsStrike: incident.countAsStrike
      });
      saveReceipt(state.activePin, res.receiptToken);
      state.player = res.player;
      updateArenaHud();

      if (res.locked || state.player.status === "locked") {
        playTone("alarm");
        closeModal("modalProctorWarning");
        renderStudentLockedView();
        showView("viewStudentLocked");
        return;
      }

      if (incident.countAsStrike) {
        playTone("warn");
        const w = state.player.warningCount;
        const maxW = state.player.maxWarnings;
        const autoLock = !(state.room && state.room.settings && state.room.settings.autoLockOnCheat === false);
        const rem = Math.max(0, maxW - w);
        $("proctorWarnCounterTag").textContent = autoLock
          ? `PERINGATAN PENGAWAS ${w} / ${maxW}`
          : `TERCATAT KE GURU (${w}x)`;
        $("proctorWarnReasonText").textContent = `Terdeteksi: ${incident.label}`;
        $("proctorWarnRemainingText").textContent = !autoLock
          ? "Kejadian ini langsung dikirim ke tabel pantauan Guru."
          : (rem > 0
              ? `Tersisa ${rem} peringatan lagi sebelum layar ujian terkunci otomatis.`
              : "Ini peringatan terakhir. Pelanggaran berikutnya otomatis mengunci layar ujian Anda.");
        openModal("modalProctorWarning");
      }
    } catch (e) {}
  }

  function updateArenaHud() {
    if (!state.player || !state.room) return;
    $("arenaAvatarMini").innerHTML = window.QuizCharacters.renderSVG(state.player.characterId, 36, true);
    $("arenaPlayerName").textContent = state.player.name;
    $("arenaPlayerMeta").textContent = `${state.player.classCode} · Absen ${state.player.absentNumber || "-"}`;

    const scoreTag = $("arenaScoreTag");
    if (scoreTag) {
      const pts = state.player.totalPoints;
      scoreTag.hidden = typeof pts !== "number";
      if (typeof pts === "number") scoreTag.textContent = `Skor ${formatPoints(pts)}`;
    }

    const w = Number(state.player.warningCount || 0);
    const maxW = Number(state.player.maxWarnings ?? 2);
    const pTag = $("arenaProctorTag");
    pTag.textContent = w === 0 ? `Aman 0/${maxW}` : `Peringatan ${w}/${maxW}`;
    pTag.className = w === 0 ? "tag tag-success" : (w >= maxW ? "tag tag-danger" : "tag tag-warning");
  }

  function stopQuestionTimer() {
    if (state.questionTimerId) {
      clearInterval(state.questionTimerId);
      state.questionTimerId = null;
    }
  }

  function stopIntermissionTimer() {
    if (state.intermissionTimerId) {
      clearInterval(state.intermissionTimerId);
      state.intermissionTimerId = null;
    }
  }

  function renderNextUnansweredQuestion() {
    stopQuestionTimer();
    stopIntermissionTimer();
    updateArenaHud();

    $("arenaIntermissionCard").hidden = true;
    $("arenaStageContent").hidden = false;

    const answeredSet = new Set((state.player && state.player.answeredIds) || []);
    const nextQ = (state.questions || []).find(q => !answeredSet.has(q.id));

    if (!nextQ) {
      finalizeStudentAttempt();
      return;
    }

    state.currentQuestion = nextQ;
    state.multiSelection = new Set();
    state.submittingAnswer = false;

    const qNum = answeredSet.size + 1;
    const totalQ = state.questions.length || 1;
    $("arenaProgressTag").textContent = `Soal ${qNum} / ${totalQ}`;
    $("arenaQuestionNumPill").textContent = `Soal ${qNum}`;
    $("arenaProgressFill").style.width = Math.round(((qNum - 1) / totalQ) * 100) + "%";

    const typeLabels = {
      mcq: "Pilihan Ganda",
      multi: "Pilihan Kompleks (Pilih Lebih dari Satu)",
      tf: "Benar / Salah",
      short: "Isian Singkat"
    };
    $("arenaQuestionTypeTag").textContent = typeLabels[nextQ.type] || "Pilihan Ganda";
    $("arenaQuestionPointsTag").textContent = `${nextQ.points || 1000} Poin`;
    $("arenaQuestionHeading").textContent = nextQ.prompt;

    const codeEl = $("arenaCodeBlock");
    if (nextQ.codeSnippet) {
      codeEl.textContent = nextQ.codeSnippet;
      codeEl.hidden = false;
    } else {
      codeEl.hidden = true;
    }

    const mediaEl = $("arenaMediaImg");
    if (nextQ.mediaUrl) {
      mediaEl.src = nextQ.mediaUrl;
      mediaEl.hidden = false;
    } else {
      mediaEl.hidden = true;
    }

    const optGrid = $("arenaOptionsGrid");
    const multiBar = $("arenaMultiSubmitBar");
    const shortForm = $("formShortAnswer");

    if (nextQ.type === "short") {
      optGrid.hidden = true;
      optGrid.innerHTML = "";
      multiBar.hidden = true;
      shortForm.hidden = false;
      $("inputShortAnswer").value = "";
      setTimeout(() => $("inputShortAnswer").focus(), 40);
    } else {
      shortForm.hidden = true;
      optGrid.hidden = false;
      multiBar.hidden = nextQ.type !== "multi";

      const letters = ["A", "B", "C", "D", "E"];
      optGrid.innerHTML = (nextQ.options || [])
        .map((optText, idx) => {
          const roleAttr = nextQ.type === "multi" ? `role="checkbox"` : `role="radio"`;
          return (
            `<button type="button" class="option" data-opt-idx="${idx}" ${roleAttr} aria-checked="false">` +
            `<span class="letter">${letters[idx] || idx + 1}</span>` +
            `<span>${escapeHtml(optText)}</span>` +
            `<span class="pick" aria-hidden="true"><svg class="ico"><use href="#i-Check"></use></svg></span>` +
            `</button>`
          );
        })
        .join("");

      optGrid.querySelectorAll(".option").forEach(btn => {
        btn.addEventListener("click", () => {
          if (state.submittingAnswer) return;
          const idx = Number(btn.getAttribute("data-opt-idx"));
          if (nextQ.type === "multi") {
            if (state.multiSelection.has(idx)) {
              state.multiSelection.delete(idx);
              btn.setAttribute("aria-checked", "false");
            } else {
              state.multiSelection.add(idx);
              btn.setAttribute("aria-checked", "true");
            }
          } else {
            btn.setAttribute("aria-checked", "true");
            btn.classList.add("is-selected");
            submitCurrentAnswer(idx, false);
          }
        });
      });
    }

    const sec = Math.max(5, Number(nextQ.timeLimitSec) || 30);
    state.questionStartedAt = Date.now();
    state.questionDeadlineAt = state.questionStartedAt + sec * 1000;
    $("arenaTimerBadge").textContent = sec + "d";
    $("arenaTimerBox").classList.remove("urgent");

    state.questionTimerId = setInterval(() => {
      const remMs = Math.max(0, state.questionDeadlineAt - Date.now());
      const remSec = Math.ceil(remMs / 1000);
      $("arenaTimerBadge").textContent = remSec + "d";
      $("arenaTimerBox").classList.toggle("urgent", remSec <= 5);
      if (remMs <= 0) {
        stopQuestionTimer();
        submitCurrentAnswer(nextQ.type === "multi" ? Array.from(state.multiSelection) : "", true);
      }
    }, 150);
  }

  function showInterQuestionPause(info, onDone) {
    stopIntermissionTimer();
    const delaySec = Math.max(1, Math.min(6, Number(state.room?.settings?.interQuestionDelaySec ?? 3) || 3));
    const totalMs = delaySec * 1000;
    const startAt = Date.now();

    $("arenaStageContent").hidden = true;
    $("arenaIntermissionCard").hidden = false;

    const iconEl = $("intermissionIcon");
    iconEl.className = "intermission-icon";
    if (info.mode === "correct") {
      iconEl.classList.add("is-correct");
      iconEl.innerHTML = `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
    } else if (info.mode === "wrong") {
      iconEl.classList.add("is-wrong");
      iconEl.innerHTML = `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;
    } else {
      iconEl.innerHTML = `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
    }

    const card = $("arenaIntermissionCard");
    card.classList.toggle("is-correct", info.mode === "correct");
    card.classList.toggle("is-wrong", info.mode === "wrong");
    $("intermissionTitle").textContent = info.title;
    $("intermissionSub").textContent = info.subtitle;
    $("intermissionFill").style.width = "100%";

    const answered = Number(state.player?.answeredCount || 0);
    const totalQ = state.questions.length || 1;
    $("arenaProgressFill").style.width = Math.round((answered / totalQ) * 100) + "%";

    const updateTick = () => {
      const elapsed = Date.now() - startAt;
      const remMs = Math.max(0, totalMs - elapsed);
      const remSec = Math.ceil(remMs / 1000);
      $("intermissionFill").style.width = ((remMs / totalMs) * 100).toFixed(1) + "%";
      $("intermissionCountdownText").textContent = info.isLast
        ? `Menyimpan hasil akhir dalam ${remSec} detik...`
        : `Soal berikutnya dalam ${remSec} detik...`;

      if (remMs <= 0) {
        stopIntermissionTimer();
        if (typeof onDone === "function") onDone();
      }
    };

    updateTick();
    state.intermissionTimerId = setInterval(updateTick, 80);
  }

  async function submitCurrentAnswer(answerPayload, timedOut) {
    if (state.submittingAnswer || !state.currentQuestion) return;
    if (!timedOut && state.currentQuestion.type === "multi" && (!Array.isArray(answerPayload) || answerPayload.length === 0)) {
      showToast("Pilih minimal satu jawaban terlebih dahulu.");
      return;
    }
    if (!timedOut && state.currentQuestion.type === "short" && !String(answerPayload || "").trim()) {
      showToast("Ketik jawaban singkat Anda terlebih dahulu.");
      return;
    }

    state.submittingAnswer = true;
    stopQuestionTimer();
    const q = state.currentQuestion;
    const responseMs = Math.max(250, Date.now() - state.questionStartedAt);

    $("arenaOptionsGrid").querySelectorAll("button").forEach(b => (b.disabled = true));
    $("btnSubmitMultiChoice").disabled = true;
    $("btnSubmitShortAnswer").disabled = true;

    try {
      const res = await apiPost({
        action: "submit_answer",
        pin: state.activePin,
        sessionToken: state.student.sessionToken,
        receiptToken: loadReceipt(state.activePin),
        questionId: q.id,
        answer: answerPayload,
        timedOut: Boolean(timedOut),
        responseMs
      });

      if (res.status === "locked") {
        renderStudentLockedView();
        showView("viewStudentLocked");
        return;
      }

      saveReceipt(state.activePin, res.receiptToken);
      state.player = res.player;

      $("btnSubmitMultiChoice").disabled = false;
      $("btnSubmitShortAnswer").disabled = false;

      const isLast = state.player.status === "finished";
      let pauseInfo = {
        mode: "locked",
        title: timedOut ? "Waktu Soal Habis" : "Jawaban Tersimpan",
        subtitle: `${state.player.answeredCount} dari ${state.player.totalQuestions} soal telah dikerjakan.`,
        isLast
      };

      if (res.feedback && res.feedback.mode === "arena_points") {
        // Only correctness + points come back from the server: the correct option is never revealed.
        const fb = res.feedback;
        const totalNow = typeof fb.totalPoints === "number" ? fb.totalPoints : Number(state.player.totalPoints || 0);
        if (fb.isCorrect) {
          playTone("correct");
          pauseInfo = {
            mode: "correct",
            title: `Jawaban Benar! +${formatPoints(fb.pointsEarned)}`,
            subtitle: fb.streak > 1
              ? `Streak ${fb.streak}x beruntun! Skor kamu sekarang ${formatPoints(totalNow)} poin.`
              : `Streak 1 · Skor kamu sekarang ${formatPoints(totalNow)} poin.`,
            isLast
          };
        } else {
          playTone("wrong");
          pauseInfo = {
            mode: "wrong",
            title: "Jawaban Salah / Belum Tepat",
            subtitle: `${timedOut ? "Waktu habis. " : ""}Streak kembali ke 0 · Skor kamu saat ini ${formatPoints(totalNow)} poin.`,
            isLast
          };
        }
        updateArenaHud();
      } else {
        playTone("lock");
      }

      showInterQuestionPause(pauseInfo, () => {
        if (isLast) {
          state.questions = [];
          renderStudentFinishedView();
          showView("viewStudentFinished");
        } else {
          renderNextUnansweredQuestion();
        }
      });
    } catch (err) {
      state.submittingAnswer = false;
      $("arenaOptionsGrid").querySelectorAll("button").forEach(b => (b.disabled = false));
      $("btnSubmitMultiChoice").disabled = false;
      $("btnSubmitShortAnswer").disabled = false;
      showToast(err.message || "Gagal mengirim jawaban. Coba klik kembali.");
    }
  }

  async function finalizeStudentAttempt() {
    try {
      const res = await apiPost({
        action: "finish_quiz",
        pin: state.activePin,
        sessionToken: state.student.sessionToken,
        receiptToken: loadReceipt(state.activePin)
      });
      saveReceipt(state.activePin, res.receiptToken);
      state.player = res.player;
      state.questions = [];
      renderStudentFinishedView();
      showView("viewStudentFinished");
    } catch (e) {}
  }

  function renderStudentLockedView() {
    const p = state.player || {};
    $("lockedReasonText").textContent =
      p.lockReason || "Sistem mendeteksi pelanggaran keluar layar melebihi batas peringatan.";
    $("lockedStudentMeta").textContent = `${p.name || state.student.name} · ${p.classCode || state.student.classCode} · No. Absen ${p.absentNumber || state.student.absentNumber} · Pelanggaran: ${p.warningCount || 1}x`;
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }

  function getStudentReceiptCode(p) {
    if (p && p.receiptCode && !/^RK-/.test(p.receiptCode)) return p.receiptCode;
    return RuangKuisReceipt.buildReceiptCode({
      name: (p && p.name) || state.student.name,
      classCode: (p && p.classCode) || state.student.classCode,
      subjectLabel: state.room && state.room.subjectLabel,
      absentNumber: (p && p.absentNumber) || state.student.absentNumber
    });
  }

  function renderStudentFinishedView() {
    const p = state.player || {};
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    if (state.activePin && state.finishedFanfareForPin !== state.activePin) {
      state.finishedFanfareForPin = state.activePin;
      playTone("finish");
    }
    const code = getStudentReceiptCode(p);
    $("finishedAvatarBox").innerHTML = window.QuizCharacters.renderSVG(p.characterId || state.student.avatar, 54, true);
    $("finishedReceiptBadge").textContent = "BUKTI NILAI: " + code;
    $("finishedReceiptCode").textContent = code;
    $("finishedStudentInfo").textContent = `${p.name || state.student.name} · ${p.classCode || state.student.classCode} · No. Absen ${p.absentNumber || state.student.absentNumber}`;
    $("finishedAnsweredStat").textContent = `${p.answeredCount || 0} / ${p.totalQuestions || 0}`;
    $("finishedWarningStat").textContent = `${p.warningCount || 0} Pelanggaran`;

    const hasScore = typeof p.academicScore === "number";
    const statsBox = $("finishedScoreStats");
    if (hasScore) {
      $("finishedScoreRing").style.setProperty("--pct", Math.max(5, Math.min(100, p.academicScore)) + "%");
      $("finishedRingMain").textContent = String(p.academicScore);
      $("finishedRingSub").textContent = "Nilai Akhir";
      $("finishedPointsStat").textContent = formatPoints(p.totalPoints);
      $("finishedCorrectStat").textContent = String(p.correctCount ?? 0);
      $("finishedWrongStat").textContent = String(p.wrongCount ?? Math.max(0, (p.answeredCount || 0) - (p.correctCount || 0)));
      const unanswered = Number(p.unansweredCount || 0);
      $("finishedUnansweredWrap").hidden = unanswered <= 0;
      $("finishedUnansweredStat").textContent = String(unanswered);
      statsBox.hidden = false;
      $("finishedSecrecyNote").textContent = "Nilai sudah tercatat di Tabel Nilai Guru. Kunci jawaban tetap dirahasiakan hingga sesi ditutup.";
    } else {
      $("finishedScoreRing").style.setProperty("--pct", "100%");
      $("finishedRingMain").textContent = "OK";
      $("finishedRingSub").textContent = "tersimpan";
      statsBox.hidden = true;
      $("finishedSecrecyNote").textContent = "Mode ujian tertutup: nilai diumumkan Guru setelah sesi ditutup.";
    }
  }

  // --------------------------------------------------------------------------
  // "BUKTI NILAI" PNG CARD (HTML5 Canvas) -> [KODE_BUKTI_NILAI].png
  // --------------------------------------------------------------------------
  function svgToImage(svgStr) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgStr);
    });
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function fitText(ctx, text, maxWidth) {
    let t = String(text || "");
    if (ctx.measureText(t).width <= maxWidth) return t;
    while (t.length > 1 && ctx.measureText(t + "…").width > maxWidth) t = t.slice(0, -1);
    return t + "…";
  }

  async function buildReceiptCanvas() {
    const p = state.player || {};
    const r = state.room || {};
    const code = getStudentReceiptCode(p);
    const W = 1080;
    const H = 1350;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    const font = (weight, size) => `${weight} ${size}px "Plus Jakarta Sans", "Outfit", system-ui, sans-serif`;
    const mono = (weight, size) => `${weight} ${size}px "JetBrains Mono", ui-monospace, monospace`;

    // Background
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#4920c3");
    bg.addColorStop(0.6, "#6941eb");
    bg.addColorStop(1, "#8954fa");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.beginPath();
    ctx.arc(W - 120, 140, 260, 0, Math.PI * 2);
    ctx.fill();

    // Header
    ctx.fillStyle = "#ffffff";
    ctx.font = font(800, 40);
    ctx.fillText("RuangKuis · SMK Bina Bangsa", 72, 110);
    ctx.font = font(650, 26);
    ctx.fillStyle = "#e6ddff";
    ctx.fillText("BUKTI NILAI RESMI", 72, 152);

    // Card
    roundRectPath(ctx, 56, 196, W - 112, H - 270, 40);
    ctx.fillStyle = "#ffffff";
    ctx.fill();

    // Avatar
    try {
      const QC = window.QuizCharacters;
      const svg = QC.renderAvatarSVG(p.characterId || state.student.avatar, { mode: "full", size: 300, decorative: true });
      const img = await svgToImage(svg);
      ctx.fillStyle = "#f0ebff";
      roundRectPath(ctx, 96, 236, 320, 430, 30);
      ctx.fill();
      ctx.drawImage(img, 106, 248, 300, 412);
    } catch (e) {}

    // Score block
    const hasScore = typeof p.academicScore === "number";
    ctx.fillStyle = "#6538e8";
    ctx.font = font(700, 30);
    ctx.fillText("NILAI AKHIR", 470, 300);
    ctx.font = font(800, 190);
    ctx.fillText(hasScore ? String(p.academicScore) : "—", 462, 470);
    ctx.font = font(650, 28);
    ctx.fillStyle = "#5c5677";
    ctx.fillText(hasScore ? "dari 100" : "diumumkan Guru", 476, 515);

    const stat = (label, value, x, y, color) => {
      ctx.fillStyle = "#f6f3ff";
      roundRectPath(ctx, x, y, 170, 112, 20);
      ctx.fill();
      ctx.fillStyle = "#5c5677";
      ctx.font = font(650, 22);
      ctx.fillText(label, x + 20, y + 38);
      ctx.fillStyle = color;
      ctx.font = font(800, 42);
      ctx.fillText(fitText(ctx, value, 140), x + 20, y + 90);
    };
    stat("Skor Poin", hasScore ? formatPoints(p.totalPoints) : "-", 470, 548, "#2b2350");
    stat("Benar", hasScore ? String(p.correctCount ?? 0) : "-", 654, 548, "#06715f");
    stat("Salah", hasScore ? String(p.wrongCount ?? 0) : "-", 838, 548, "#b32646");

    // Identity rows
    const rows = [
      ["Nama", p.name || state.student.name],
      ["Kelas", `${p.classCode || state.student.classCode} · No. Absen ${p.absentNumber || state.student.absentNumber}`],
      ["Mapel", r.subjectLabel || "-"],
      ["Kuis", r.quizTitle || "-"],
      ["Waktu", new Date(p.finishedAt || Date.now()).toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta" }) + " WIB"]
    ];
    let y = 760;
    rows.forEach(([k, v]) => {
      ctx.fillStyle = "#8a83a8";
      ctx.font = font(650, 26);
      ctx.fillText(k, 96, y);
      ctx.fillStyle = "#1d1838";
      ctx.font = font(750, 32);
      ctx.fillText(fitText(ctx, v, 700), 270, y);
      y += 62;
    });

    // Code
    ctx.fillStyle = "#1d1838";
    roundRectPath(ctx, 96, 1090, W - 192, 120, 24);
    ctx.fill();
    ctx.fillStyle = "#b9a7ff";
    ctx.font = font(650, 22);
    ctx.fillText("KODE BUKTI NILAI", 130, 1132);
    ctx.fillStyle = "#ffe661";
    ctx.font = mono(800, 50);
    ctx.fillText(fitText(ctx, code, W - 260), 130, 1186);

    ctx.fillStyle = "#e6ddff";
    ctx.font = font(600, 22);
    ctx.fillText(`PIN ${formatPinDisplay(r.pin || state.activePin)} · Tunjukkan kartu ini ke Guru bila diminta.`, 72, H - 34);
    return { canvas, code };
  }

  async function downloadReceiptPng() {
    const btn = $("btnDownloadReceiptPng");
    if (btn) btn.disabled = true;
    try {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      const { canvas, code } = await buildReceiptCanvas();
      const filename = `${code}.png`;
      const blob = await new Promise(res => canvas.toBlob(res, "image/png"));
      if (!blob) throw new Error("Canvas kosong");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(url);
        if (a.parentNode) a.parentNode.removeChild(a);
      }, 1200);
      showToast("Bukti Nilai diunduh: " + filename);
    } catch (err) {
      showToast("Gagal membuat gambar Bukti Nilai. Coba lagi.");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ==========================================================================
  // MULTI-TEACHER AUTH, BANK SOAL, MANUAL BUILDER & WORD (.DOCX) IMPORT/EXPORT
  // ==========================================================================
  function switchAuthTab(mode) {
    const map = {
      login: ["authTabLogin", "formTeacherLogin"],
      register: ["authTabRegister", "formTeacherRegister"]
    };
    Object.keys(map).forEach(k => {
      const [btnId, formId] = map[k];
      $(btnId).setAttribute("aria-selected", k === mode ? "true" : "false");
      $(formId).hidden = k !== mode;
    });
  }

  function loadSavedTeacherSession() {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_TEACHER) || "null");
      if (saved && saved.token) {
        state.teacher = { ...state.teacher, ...saved };
        return true;
      }
    } catch (e) {}
    return false;
  }

  async function openTeacherStudioView() {
    showView("viewTeacherStudio");
    loadSavedTeacherSession();

    if (!state.teacher.token) {
      $("teacherAuthGate").hidden = false;
      $("teacherWorkspace").hidden = true;
      return;
    }

    $("teacherAuthGate").hidden = true;
    $("teacherWorkspace").hidden = false;
    $("teacherWelcomeSub").textContent = `Pengajar: ${state.teacher.name} (${state.teacher.subject || "Lintas Kompetensi"})`;
    await loadTeacherOverview();
  }

  async function handleTeacherLoginSubmit(e) {
    e.preventDefault();
    const username = $("loginTeacherUser").value.trim();
    const password = $("loginTeacherPass").value.trim();
    if (!username || !password) {
      showToast("Isi username dan password guru Anda.");
      return;
    }
    try {
      const res = await apiPost({ action: "teacher_login", username, password });
      applyTeacherAuthResult(res);
      $("loginTeacherPass").value = "";
      showToast("Selamat datang, " + res.teacherName);
      await loadTeacherOverview();
    } catch (err) {
      showToast(err.message || "Gagal masuk akun guru.");
    }
  }

  async function handleTeacherRegisterSubmit(e) {
    e.preventDefault();
    const teacherName = $("regTeacherName").value.trim();
    const username = $("regTeacherUser").value.trim();
    const subject = $("regTeacherSubject").value.trim();
    const password = $("regTeacherPass").value.trim();
    if (!teacherName || !username || !subject || password.length < 4) {
      showToast("Lengkapi nama guru, username, mata pelajaran, dan password minimal 4 karakter.");
      return;
    }
    try {
      const res = await apiPost({
        action: "teacher_register",
        teacherName,
        username,
        subject,
        password
      });
      applyTeacherAuthResult(res);
      $("regTeacherPass").value = "";
      showToast("Akun guru berhasil dibuat! Selamat datang, " + res.teacherName);
      await loadTeacherOverview();
    } catch (err) {
      showToast(err.message || "Gagal mendaftar akun guru.");
    }
  }

  function applyTeacherAuthResult(res) {
    state.teacher = {
      token: res.teacherToken,
      teacherId: res.teacherId || "admin_school",
      username: res.username || "admin",
      name: res.teacherName || "Guru",
      subject: res.subject || "Lintas Kompetensi",
      isAdmin: Boolean(res.isAdmin)
    };
    saveTeacherLocal();
    $("teacherAuthGate").hidden = true;
    $("teacherWorkspace").hidden = false;
    $("teacherWelcomeSub").textContent = `Pengajar: ${state.teacher.name} (${state.teacher.subject})`;
  }

  function logoutTeacher() {
    stopTeacherLivePolling();
    state.teacher = { token: "", teacherId: "", username: "", name: "", subject: "", isAdmin: false };
    try {
      localStorage.removeItem(LS_TEACHER);
    } catch (e) {}
    $("teacherAuthGate").hidden = false;
    $("teacherWorkspace").hidden = true;
    showToast("Anda telah keluar dari akun guru.");
  }

  function switchTeacherTab(tabName) {
    state.teacherTab = tabName;
    const map = {
      bank: ["tabBtnBank", "panelTeacherBank"],
      live: ["tabBtnLive", "panelTeacherLive"],
      history: ["tabBtnHistory", "panelTeacherHistory"]
    };
    Object.keys(map).forEach(k => {
      const [btnId, panelId] = map[k];
      const active = k === tabName;
      $(btnId).setAttribute("aria-selected", active ? "true" : "false");
      $(panelId).hidden = !active;
    });

    if (tabName === "live") {
      renderTeacherLiveTabShell();
      startTeacherLivePolling();
    } else {
      stopTeacherLivePolling();
      if (tabName === "history") renderTeacherHistoryTable();
    }
  }

  async function loadTeacherOverview() {
    setGlobalBanner("Memuat bank soal dan data sesi kuis Guru...", false);
    try {
      const res = await apiPost({ action: "teacher_overview" });
      setGlobalBanner("");
      state.quizzes = Array.isArray(res.quizzes) ? res.quizzes : [];
      state.templates = Array.isArray(res.templates) ? res.templates : [];
      state.roomsSummary = Array.isArray(res.rooms) ? res.rooms : [];

      if (!state.activeTeacherPin && state.roomsSummary.length > 0) {
        state.activeTeacherPin = state.roomsSummary[0].pin;
      }

      renderQuizBankCards();
      renderTeacherHistoryTable();
      if (state.teacherTab === "live") {
        renderTeacherLiveTabShell();
      }
    } catch (err) {
      if (err.httpStatus === 401) {
        logoutTeacher();
        setGlobalBanner("");
        return;
      }
      setGlobalBanner("Gagal memuat data Studio Guru: " + err.message, true, loadTeacherOverview);
    }
  }

  function renderQuizBankCards() {
    const box = $("quizBankContainer");
    const tplWrap = $("schoolTemplatesWrap");
    const tplBox = $("quizTemplatesContainer");
    const qFilter = String($("inputBankSearch")?.value || "").trim().toLowerCase();

    const filtered = state.quizzes.filter(q => {
      if (!qFilter) return true;
      return (
        String(q.title || "").toLowerCase().includes(qFilter) ||
        String(q.subjectLabel || "").toLowerCase().includes(qFilter) ||
        String(q.gradeLevel || "").toLowerCase().includes(qFilter)
      );
    });

    $("bankCountBadge").textContent = `${filtered.length} kuis`;

    if (filtered.length === 0) {
      box.innerHTML =
        `<div class="empty-box" style="grid-column:1/-1;">` +
        `<h3>${state.quizzes.length === 0 ? "Bank Soal Anda Masih Kosong" : "Tidak Ada Kuis yang Cocok"}</h3>` +
        `<p>${state.quizzes.length === 0 ? "Mulai dengan klik <strong>+ Buat Soal Manual</strong> atau <strong>Impor Naskah Word (.docx)</strong> di kanan atas." : "Coba kata kunci pencarian yang berbeda."}</p>` +
        `</div>`;
    } else {
      box.innerHTML = filtered
        .map(q => {
          const qCount = (q.questions || []).length;
          return (
            `<article class="quiz-bank-card">` +
            `<div>` +
            `<div style="display:flex; justify-content:space-between; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:8px;">` +
            `<span class="tag">${escapeHtml(q.subjectLabel || "Umum")}</span>` +
            `<span class="tag mono">${qCount} Soal · KKM ${Number(q.kkm ?? 75)}</span>` +
            `</div>` +
            `<h3 style="font-size:18px; margin-bottom:5px;">${escapeHtml(q.title)}</h3>` +
            `<p style="font-size:13px; color:var(--soft);">${escapeHtml(q.gradeLevel || "Semua Kelas")}${q.description ? " · " + escapeHtml(q.description) : ""}</p>` +
            `</div>` +
            `<div style="display:flex; gap:7px; flex-wrap:wrap; padding-top:10px; border-top:1px solid var(--line);">` +
            `<button type="button" class="btn primary compact" data-host-quiz="${escapeHtml(q.id)}" style="flex:1;">Buka Ruang Live</button>` +
            `<button type="button" class="btn plain compact" data-edit-quiz="${escapeHtml(q.id)}">Edit</button>` +
            `<button type="button" class="btn plain compact" data-docx-quiz="${escapeHtml(q.id)}">Word</button>` +
            `<button type="button" class="btn plain compact" data-dup-quiz="${escapeHtml(q.id)}">Salin</button>` +
            `<button type="button" class="btn plain compact" data-del-quiz="${escapeHtml(q.id)}">Hapus</button>` +
            `</div>` +
            `</article>`
          );
        })
        .join("");

      box.querySelectorAll("[data-host-quiz]").forEach(b => b.addEventListener("click", () => openCreateRoomModal(b.getAttribute("data-host-quiz"))));
      box.querySelectorAll("[data-edit-quiz]").forEach(b => b.addEventListener("click", () => openQuizBuilderModal(b.getAttribute("data-edit-quiz"))));
      box.querySelectorAll("[data-docx-quiz]").forEach(b => b.addEventListener("click", () => exportQuizFromBankToDocx(b.getAttribute("data-docx-quiz"))));
      box.querySelectorAll("[data-dup-quiz]").forEach(b => b.addEventListener("click", () => duplicateQuiz(b.getAttribute("data-dup-quiz"), false)));
      box.querySelectorAll("[data-del-quiz]").forEach(b => b.addEventListener("click", () => deleteQuiz(b.getAttribute("data-del-quiz"))));
    }

    // Shared school templates (can be copied to own bank or hosted directly)
    if (state.templates.length > 0) {
      tplWrap.hidden = false;
      tplBox.innerHTML = state.templates
        .map(q =>
          `<article class="quiz-bank-card">` +
          `<div>` +
          `<div style="display:flex; justify-content:space-between; gap:8px; margin-bottom:8px;">` +
          `<span class="tag">${escapeHtml(q.subjectLabel)}</span>` +
          `<span class="tag mono">${(q.questions || []).length} Soal</span>` +
          `</div>` +
          `<h3 style="font-size:17px; margin-bottom:5px;">${escapeHtml(q.title)}</h3>` +
          `<p style="font-size:13px; color:var(--soft);">${escapeHtml(q.description || "Template siap disalin dan disesuaikan.")}</p>` +
          `</div>` +
          `<div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:10px; border-top:1px solid var(--line);">` +
          `<button type="button" class="btn primary compact" data-host-tpl="${escapeHtml(q.id)}" style="flex:1;">Buka Ruang Live</button>` +
          `<button type="button" class="btn plain compact" data-copy-tpl="${escapeHtml(q.id)}">Salin ke Bank Saya</button>` +
          `</div>` +
          `</article>`
        )
        .join("");
      tplBox.querySelectorAll("[data-host-tpl]").forEach(b => b.addEventListener("click", () => openCreateRoomModal(b.getAttribute("data-host-tpl"))));
      tplBox.querySelectorAll("[data-copy-tpl]").forEach(b => b.addEventListener("click", () => duplicateQuiz(b.getAttribute("data-copy-tpl"), true)));
    } else {
      tplWrap.hidden = true;
    }
  }

  function findQuizById(id) {
    return state.quizzes.find(x => x.id === id) || state.templates.find(x => x.id === id) || null;
  }

  // --------------------------------------------------------------------------
  // MANUAL 1-BY-1 QUESTION BUILDER (Supports 4 or 5 Options A-E!)
  // --------------------------------------------------------------------------
  function makeBlankQuestion() {
    return {
      id: "q_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      type: "mcq",
      prompt: "",
      codeSnippet: "",
      mediaUrl: "",
      options: ["", "", "", ""],
      correctIndex: 0,
      correctIndices: [0],
      acceptedAnswers: [""],
      timeLimitSec: 30,
      points: 1000,
      explanation: ""
    };
  }

  function openQuizBuilderModal(quizId, prefilledData) {
    const existing = quizId ? state.quizzes.find(x => x.id === quizId) : null;
    const src = prefilledData || existing;

    $("builderQuizId").value = existing ? existing.id : "";
    $("builderQuizTitle").value = src ? src.title || "" : "";
    $("builderQuizSubject").value = src ? src.subjectLabel || "" : (state.teacher.subject !== "Lintas Kompetensi" ? state.teacher.subject : "");
    $("builderQuizGrade").value = src ? src.gradeLevel || "" : "";
    $("builderQuizDesc").value = src ? src.description || "" : "";
    $("builderQuizKkm").value = src ? Number(src.kkm ?? 75) : 75;

    state.builderQuestions = src && Array.isArray(src.questions) && src.questions.length
      ? JSON.parse(JSON.stringify(src.questions))
      : [makeBlankQuestion()];

    renderBuilderQuestions();
    openModal("modalQuizBuilder");
  }

  function syncBuilderDomToState() {
    const cards = $("builderQuestionsList").querySelectorAll(".builder-q-card");
    cards.forEach((card, idx) => {
      const q = state.builderQuestions[idx];
      if (!q) return;
      q.type = card.querySelector("[data-bq-type]").value;
      q.prompt = card.querySelector("[data-bq-prompt]").value;
      q.timeLimitSec = Number(card.querySelector("[data-bq-time]").value) || 30;
      q.points = Number(card.querySelector("[data-bq-pts]").value) || 1000;
      q.explanation = card.querySelector("[data-bq-exp]").value;

      if (q.type === "short") {
        const rawAcc = card.querySelector("[data-bq-short]")?.value || "";
        q.acceptedAnswers = rawAcc.split(",").map(s => s.trim()).filter(Boolean);
      } else if (q.type === "tf") {
        q.options = ["Benar", "Salah"];
        const sel = card.querySelector(`input[name="bq_correct_${idx}"]:checked`);
        q.correctIndex = sel ? Number(sel.value) : 0;
      } else {
        const optInputs = card.querySelectorAll("[data-bq-opt]");
        q.options = Array.from(optInputs).map(inp => inp.value);
        if (q.type === "multi") {
          const chks = card.querySelectorAll(`input[name="bq_multi_${idx}"]:checked`);
          const inds = Array.from(chks).map(c => Number(c.value));
          q.correctIndices = inds.length ? inds : [0];
        } else {
          const sel = card.querySelector(`input[name="bq_correct_${idx}"]:checked`);
          q.correctIndex = sel ? Number(sel.value) : 0;
        }
      }
    });
  }

  function renderBuilderQuestions() {
    const wrap = $("builderQuestionsList");
    $("builderQuestionCount").textContent = String(state.builderQuestions.length);
    const letters = ["A", "B", "C", "D", "E"];

    wrap.innerHTML = state.builderQuestions
      .map((q, idx) => {
        let answerControlsHtml = "";

        if (q.type === "short") {
          answerControlsHtml =
            `<div class="field">` +
            `<label for="bq_short_${idx}">Kunci Jawaban Teks (pisahkan koma jika lebih dari 1 variasi)</label>` +
            `<input type="text" id="bq_short_${idx}" data-bq-short value="${escapeHtml((q.acceptedAnswers || []).join(", "))}" placeholder="Contoh: Jakarta, DKI Jakarta" />` +
            `</div>`;
        } else if (q.type === "tf") {
          const cIdx = Number(q.correctIndex || 0);
          answerControlsHtml =
            `<div style="display:flex; gap:18px; align-items:center;">` +
            `<label style="display:flex; align-items:center; gap:6px;"><input type="radio" name="bq_correct_${idx}" value="0" ${cIdx === 0 ? "checked" : ""}/> Kunci: Benar</label>` +
            `<label style="display:flex; align-items:center; gap:6px;"><input type="radio" name="bq_correct_${idx}" value="1" ${cIdx === 1 ? "checked" : ""}/> Kunci: Salah</label>` +
            `</div>`;
        } else {
          const opts = Array.isArray(q.options) && q.options.length >= 2 ? q.options.slice(0, 5) : ["", "", "", ""];
          while (opts.length < 4) opts.push("");
          q.options = opts;

          answerControlsHtml =
            opts
              .map((optVal, oIdx) => {
                const isMulti = q.type === "multi";
                const checked = isMulti
                  ? (q.correctIndices || []).includes(oIdx)
                  : Number(q.correctIndex || 0) === oIdx;
                const selectorInput = isMulti
                  ? `<input type="checkbox" name="bq_multi_${idx}" value="${oIdx}" ${checked ? "checked" : ""} aria-label="Tandai opsi ${letters[oIdx]} benar" style="width:19px; height:19px;"/>`
                  : `<input type="radio" name="bq_correct_${idx}" value="${oIdx}" ${checked ? "checked" : ""} aria-label="Tandai opsi ${letters[oIdx]} benar" style="width:19px; height:19px;"/>`;
                return (
                  `<div class="builder-opt-row">` +
                  `<span class="letter" style="width:36px; height:36px; font-size:15px;">${letters[oIdx]}</span>` +
                  `<input type="text" data-bq-opt="${oIdx}" value="${escapeHtml(optVal)}" placeholder="Teks pilihan ${letters[oIdx]}" aria-label="Pilihan ${letters[oIdx]} soal ${idx + 1}" style="height:44px;" />` +
                  `<label style="display:flex; align-items:center; gap:5px; font-size:12.5px;">${selectorInput} Kunci</label>` +
                  `</div>`
                );
              })
              .join("") +
            `<div style="display:flex; gap:8px; justify-content:flex-end;">` +
            (opts.length < 5
              ? `<button type="button" class="text-link" data-bq-add-opt="${idx}">+ Tambah Opsi E</button>`
              : `<button type="button" class="text-link" data-bq-del-opt="${idx}">- Hapus Opsi E</button>`) +
            `</div>`;
        }

        return (
          `<div class="builder-q-card" data-q-idx="${idx}">` +
          `<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">` +
          `<strong class="mono" style="font-size:14.5px; color:var(--purple);">Soal #${idx + 1}</strong>` +
          `<div style="display:flex; gap:7px; align-items:center; flex-wrap:wrap;">` +
          `<label class="sr-only" for="bq_type_${idx}">Tipe Soal ${idx + 1}</label>` +
          `<select id="bq_type_${idx}" data-bq-type style="width:auto; height:38px; padding:0 28px 0 10px; font-size:13px;">` +
          `<option value="mcq" ${q.type === "mcq" ? "selected" : ""}>Pilihan Ganda</option>` +
          `<option value="multi" ${q.type === "multi" ? "selected" : ""}>Pilihan Kompleks</option>` +
          `<option value="tf" ${q.type === "tf" ? "selected" : ""}>Benar / Salah</option>` +
          `<option value="short" ${q.type === "short" ? "selected" : ""}>Isian Singkat</option>` +
          `</select>` +
          `<label class="sr-only" for="bq_time_${idx}">Durasi Soal ${idx + 1}</label>` +
          `<select id="bq_time_${idx}" data-bq-time style="width:auto; height:38px; padding:0 28px 0 10px; font-size:13px;">` +
          [15, 20, 25, 30, 45, 60, 90, 120]
            .map(s => `<option value="${s}" ${Number(q.timeLimitSec || 30) === s ? "selected" : ""}>${s} detik</option>`)
            .join("") +
          `</select>` +
          `<input type="number" class="mono" data-bq-pts value="${Number(q.points || 1000)}" min="100" max="5000" step="100" style="width:88px; height:38px; padding:0 8px; font-size:13px;" aria-label="Poin soal ${idx + 1}" />` +
          (state.builderQuestions.length > 1
            ? `<button type="button" class="btn plain compact" style="min-height:38px; padding-inline:11px;" data-bq-remove="${idx}">Hapus</button>`
            : "") +
          `</div>` +
          `</div>` +
          `<label class="sr-only" for="bq_prompt_${idx}">Teks pertanyaan soal ${idx + 1}</label>` +
          `<textarea id="bq_prompt_${idx}" data-bq-prompt placeholder="Tuliskan pertanyaan soal nomor ${idx + 1}..." style="min-height:68px;">${escapeHtml(q.prompt)}</textarea>` +
          answerControlsHtml +
          `<label class="sr-only" for="bq_exp_${idx}">Pembahasan guru soal ${idx + 1}</label>` +
          `<input type="text" id="bq_exp_${idx}" data-bq-exp value="${escapeHtml(q.explanation || "")}" placeholder="Catatan pembahasan khusus Guru (opsional)" style="height:40px; font-size:13px;" />` +
          `</div>`
        );
      })
      .join("");

    wrap.querySelectorAll("[data-bq-type]").forEach((sel, idx) => {
      sel.addEventListener("change", () => {
        syncBuilderDomToState();
        state.builderQuestions[idx].type = sel.value;
        renderBuilderQuestions();
      });
    });

    wrap.querySelectorAll("[data-bq-add-opt]").forEach(btn => {
      btn.addEventListener("click", () => {
        syncBuilderDomToState();
        const i = Number(btn.getAttribute("data-bq-add-opt"));
        if (state.builderQuestions[i].options.length < 5) {
          state.builderQuestions[i].options.push("");
          renderBuilderQuestions();
        }
      });
    });

    wrap.querySelectorAll("[data-bq-del-opt]").forEach(btn => {
      btn.addEventListener("click", () => {
        syncBuilderDomToState();
        const i = Number(btn.getAttribute("data-bq-del-opt"));
        if (state.builderQuestions[i].options.length > 4) {
          state.builderQuestions[i].options.pop();
          if (state.builderQuestions[i].correctIndex >= state.builderQuestions[i].options.length) {
            state.builderQuestions[i].correctIndex = 0;
          }
          renderBuilderQuestions();
        }
      });
    });

    wrap.querySelectorAll("[data-bq-remove]").forEach(btn => {
      btn.addEventListener("click", () => {
        syncBuilderDomToState();
        state.builderQuestions.splice(Number(btn.getAttribute("data-bq-remove")), 1);
        renderBuilderQuestions();
      });
    });

    enhanceAllDropdowns(wrap);
  }

  async function handleSaveBuilderQuiz(e) {
    e.preventDefault();
    syncBuilderDomToState();
    const title = $("builderQuizTitle").value.trim();
    const subjectLabel = $("builderQuizSubject").value.trim();
    const gradeLevel = $("builderQuizGrade").value.trim();
    const desc = $("builderQuizDesc").value.trim();
    const kkm = Math.max(0, Math.min(100, Number($("builderQuizKkm").value) || 75));

    if (!title) {
      showToast("Judul kuis wajib diisi.");
      $("builderQuizTitle").focus();
      return;
    }
    if (!subjectLabel) {
      showToast("Mata pelajaran wajib diisi.");
      $("builderQuizSubject").focus();
      return;
    }

    for (let i = 0; i < state.builderQuestions.length; i++) {
      const q = state.builderQuestions[i];
      if (!String(q.prompt || "").trim()) {
        showToast(`Pertanyaan soal nomor ${i + 1} belum diisi.`);
        return;
      }
      if ((q.type === "mcq" || q.type === "multi") && q.options.filter(o => String(o || "").trim()).length < 2) {
        showToast(`Isi minimal 2 pilihan jawaban pada soal nomor ${i + 1}.`);
        return;
      }
      if (q.type === "short" && (!q.acceptedAnswers || q.acceptedAnswers.length === 0)) {
        showToast(`Isi kunci jawaban teks pada soal nomor ${i + 1}.`);
        return;
      }
    }

    const btn = $("btnSaveBuilderQuiz");
    btn.disabled = true;
    try {
      await apiPost({
        action: "teacher_save_quiz",
        quiz: {
          id: $("builderQuizId").value || undefined,
          title,
          subjectLabel,
          gradeLevel: gradeLevel || "Semua Kelas",
          kkm,
          description: desc,
          questions: state.builderQuestions
        }
      });
      closeModal("modalQuizBuilder");
      showToast("Kuis berhasil disimpan ke Bank Soal Anda.");
      await loadTeacherOverview();
    } catch (err) {
      showToast(err.message || "Gagal menyimpan kuis.");
    } finally {
      btn.disabled = false;
    }
  }

  // --------------------------------------------------------------------------
  // WORD (.DOCX) IMPORTER & EXPORTER
  // --------------------------------------------------------------------------
  function openDocxImportModal() {
    state.docxDraft = null;
    $("docxParseResultArea").hidden = true;
    $("inputDocxFile").value = "";
    $("inputDocxBulkKeys").value = "";
    openModal("modalDocxImport");
  }

  async function handleDocxFileSelected(file) {
    if (!file || !window.QuizDocx) return;
    try {
      const parsed = await window.QuizDocx.parseDocxFile(file);
      if (!parsed.questions || parsed.questions.length === 0) {
        showToast("Tidak ditemukan soal pilihan ganda di dalam file Word tersebut.");
        return;
      }
      state.docxDraft = parsed;
      renderDocxDraftPreview();
      $("docxParseResultArea").hidden = false;
      showToast(`${parsed.questions.length} soal berhasil dibaca dari Word!`);
    } catch (err) {
      showToast(err.message || "Gagal membaca file Word (.docx).");
    }
  }

  function renderDocxDraftPreview() {
    const d = state.docxDraft;
    if (!d) return;
    const letters = ["A", "B", "C", "D", "E"];
    const keysFound = d.questions.filter(q => q.keyDetected).length;
    const essayNote = d.essayCount > 0 ? ` (${d.essayCount} soal esai dipisahkan)` : "";
    $("docxSummaryBanner").innerHTML =
      `<span><strong>${d.questions.length} soal pilihan ganda terdeteksi${essayNote}.</strong> ` +
      `Kunci otomatis: <strong>${keysFound}/${d.questions.length}</strong>.` +
      `${keysFound < d.questions.length ? " Anda dapat memasangkan kunci massal di bawah atau atur langsung di editor 1 per 1." : ""}</span>`;

    $("docxPreviewList").innerHTML = d.questions
      .map((q, idx) => {
        const keyL = letters[q.correctIndex] || "A";
        const keyTag = q.keyDetected
          ? `<span class="tag tag-success mono">Kunci: ${keyL}</span>`
          : `<span class="tag tag-warning mono">Default: ${keyL} (cek di editor)</span>`;
        return (
          `<div class="docx-preview-item">` +
          `<div style="display:flex; justify-content:space-between; gap:8px; align-items:center; margin-bottom:4px;">` +
          `<strong class="mono" style="color:var(--purple);">Soal #${idx + 1} (${q.options.length} opsi)</strong>` +
          keyTag +
          `</div>` +
          `<div style="font-weight:650; margin-bottom:4px;">${escapeHtml(q.prompt)}</div>` +
          `<div style="font-size:12px; color:var(--soft);">${q.options.map((o, oi) => `<strong>${letters[oi]}.</strong> ${escapeHtml(o)}`).join(" &nbsp;|&nbsp; ")}</div>` +
          `</div>`
        );
      })
      .join("");
  }

  function applyKeyMapToList(questions, keyMap) {
    let applied = 0;
    questions.forEach((q, idx) => {
      const k = keyMap[idx + 1];
      if (typeof k === "number" && k >= 0 && k < (q.options || []).length) {
        q.correctIndex = k;
        q.correctIndices = [k];
        q.keyDetected = true;
        applied++;
      }
    });
    return applied;
  }

  function confirmDocxImportToBuilder() {
    const d = state.docxDraft;
    if (!d || !d.questions || !d.questions.length) return;

    const builderIsOpen = !$("modalQuizBuilder").hidden;
    closeModal("modalDocxImport");

    if (builderIsOpen) {
      syncBuilderDomToState();
      const replaceBlank = state.builderQuestions.length === 1 && !state.builderQuestions[0].prompt.trim();
      state.builderQuestions = replaceBlank ? d.questions : state.builderQuestions.concat(d.questions);
      if (!$("builderQuizTitle").value.trim() && d.meta.title) $("builderQuizTitle").value = d.meta.title;
      if (!$("builderQuizSubject").value.trim() && d.meta.subjectLabel) $("builderQuizSubject").value = d.meta.subjectLabel;
      if (!$("builderQuizGrade").value.trim() && d.meta.gradeLevel) $("builderQuizGrade").value = d.meta.gradeLevel;
      renderBuilderQuestions();
      showToast(`${d.questions.length} soal Word dimasukkan 1 per 1 ke Editor!`);
    } else {
      openQuizBuilderModal("", {
        title: d.meta.title || "Kuis dari Naskah Word",
        subjectLabel: d.meta.subjectLabel || (state.teacher.subject !== "Lintas Kompetensi" ? state.teacher.subject : ""),
        gradeLevel: d.meta.gradeLevel || "",
        kkm: 75,
        description: `Diimpor dari naskah Word (${d.questions.length} soal).`,
        questions: d.questions
      });
      showToast(`${d.questions.length} soal Word siap diperiksa 1 per 1 lalu simpan.`);
    }
  }

  function exportQuizFromBankToDocx(quizId) {
    const q = findQuizById(quizId);
    if (!q || !window.QuizDocx) return;
    window.QuizDocx.downloadQuizDocx(q, true);
    showToast("Naskah soal Word (.docx) berhasil diunduh.");
  }

  function applyQuickTextImport() {
    const raw = $("textareaBulkQuestions").value.trim();
    if (!raw || !window.QuizDocx) {
      showToast("Tempel teks soal terlebih dahulu.");
      return;
    }
    syncBuilderDomToState();
    const res = window.QuizDocx.parsePlainTextQuestions(raw);
    if (!res.questions || res.questions.length === 0) {
      showToast("Format soal belum dikenali. Gunakan baris soal, opsi A. B. C. D., dan KUNCI: A.");
      return;
    }
    const replaceBlank = state.builderQuestions.length === 1 && !state.builderQuestions[0].prompt.trim();
    state.builderQuestions = replaceBlank ? res.questions : state.builderQuestions.concat(res.questions);
    $("textareaBulkQuestions").value = "";
    closeModal("modalQuickImport");
    renderBuilderQuestions();
    showToast(`${res.questions.length} soal berhasil ditambahkan 1 per 1.`);
  }

  async function duplicateQuiz(quizId, fromTemplate) {
    const src = findQuizById(quizId);
    if (!src) return;
    try {
      await apiPost({
        action: "teacher_save_quiz",
        quiz: {
          title: fromTemplate ? src.title.replace(/^Template Kuis Umum:\s*/i, "") : (src.title + " (Salinan)"),
          subjectLabel: src.subjectLabel,
          gradeLevel: src.gradeLevel,
          kkm: src.kkm ?? 75,
          description: src.description,
          questions: src.questions
        }
      });
      showToast(fromTemplate ? "Template disalin ke Bank Soal Anda." : "Kuis berhasil disalin.");
      await loadTeacherOverview();
    } catch (err) {
      showToast(err.message);
    }
  }

  async function deleteQuiz(quizId) {
    const src = state.quizzes.find(x => x.id === quizId);
    if (!src) return;
    if (!window.confirm(`Hapus kuis "${src.title}" dari Bank Soal Anda?`)) return;
    try {
      await apiPost({ action: "teacher_delete_quiz", quizId });
      showToast("Kuis dihapus.");
      await loadTeacherOverview();
    } catch (err) {
      showToast(err.message);
    }
  }

  // --------------------------------------------------------------------------
  // TEACHER LIVE ROOM, PROJECTOR LOBBY, ANTI-CHEAT MONITOR & RESULTS TABLE
  // --------------------------------------------------------------------------
  function openCreateRoomModal(quizId) {
    const q = findQuizById(quizId);
    if (!q) return;
    $("createRoomQuizId").value = q.id;
    $("createRoomQuizSubtitle").textContent = `${q.title} · ${q.subjectLabel} (${(q.questions || []).length} soal)`;
    openModal("modalCreateRoom");
  }

  async function handleCreateRoomSubmit(e) {
    e.preventDefault();
    const quizId = $("createRoomQuizId").value;
    const warnVal = $("selectMaxWarnings").value;
    const isMonitorOnly = warnVal === "monitor";

    try {
      const res = await apiPost({
        action: "teacher_create_room",
        quizId,
        hostName: state.teacher.name,
        settings: {
          strictNoReveal: $("chkStrictNoReveal").checked,
          shuffleQuestions: $("chkShuffleQuestions").checked,
          shuffleOptions: $("chkShuffleOptions").checked,
          requireFullscreen: $("chkRequireFullscreen").checked,
          showFinalScore: $("chkShowFinalScore").checked,
          autoLockOnCheat: !isMonitorOnly,
          maxWarnings: isMonitorOnly ? 99 : Number(warnVal),
          interQuestionDelaySec: Number($("selectInterDelay").value) || 3,
          startImmediately: $("selectRoomStartMode").value === "immediate"
        }
      });
      closeModal("modalCreateRoom");
      state.activeTeacherPin = res.room.pin;
      state.liveSubTab = "arena";
      await loadTeacherOverview();
      switchTeacherTab("live");
      showToast("Ruang Kuis " + formatPinDisplay(res.room.pin) + " siap digunakan!");
    } catch (err) {
      showToast(err.message || "Gagal membuat ruang kuis.");
    }
  }

  function startTeacherLivePolling() {
    stopTeacherLivePolling();
    if (state.activeTeacherPin) fetchActiveTeacherRoomDetail();
    const tick = async () => {
      if (state.mode !== "teacher" || state.teacherTab !== "live" || !state.activeTeacherPin) {
        state.teacherPollTimer = null;
        return;
      }
      if (!document.hidden) {
        await fetchActiveTeacherRoomDetail();
      }
      if (state.mode === "teacher" && state.teacherTab === "live" && state.activeTeacherPin) {
        state.teacherPollTimer = setTimeout(tick, computeTeacherPollDelayMs());
      }
    };
    state.teacherPollTimer = setTimeout(tick, computeTeacherPollDelayMs());
  }

  // Teacher dashboards also poll with jitter; very large rooms (>300 students) poll a bit slower.
  function computeTeacherPollDelayMs() {
    const d = state.activeRoomDetail;
    const n = d && Array.isArray(d.players) ? d.players.length : 0;
    const base = n > 300 ? 4800 : (n > 120 ? 4000 : 3200);
    return jitter(document.hidden ? base * 2 : base);
  }

  function stopTeacherLivePolling() {
    if (state.teacherPollTimer) {
      clearTimeout(state.teacherPollTimer);
      state.teacherPollTimer = null;
    }
  }

  function renderTeacherLiveTabShell() {
    if (state.roomsSummary.length === 0) {
      $("teacherNoLiveRoomBox").hidden = false;
      $("teacherLiveRoomContent").hidden = true;
      return;
    }
    $("teacherNoLiveRoomBox").hidden = true;
    $("teacherLiveRoomContent").hidden = false;

    if (!state.activeTeacherPin || !state.roomsSummary.some(r => r.pin === state.activeTeacherPin)) {
      state.activeTeacherPin = state.roomsSummary[0].pin;
    }

    const sel = $("selectActiveLiveRoom");
    sel.innerHTML = state.roomsSummary
      .map(r => {
        const st = r.status === "lobby" ? "Ruang Tunggu" : (r.status === "live" ? "Berlangsung" : "Selesai");
        return `<option value="${escapeHtml(r.pin)}" ${r.pin === state.activeTeacherPin ? "selected" : ""}>PIN ${formatPinDisplay(r.pin)} · ${escapeHtml(r.quizTitle)} (${st})</option>`;
      })
      .join("");
    enhanceSelectElement(sel);

    fetchActiveTeacherRoomDetail();
  }

  async function fetchActiveTeacherRoomDetail() {
    if (!state.activeTeacherPin || state.teacherPollInFlight) return;
    state.teacherPollInFlight = true;
    try {
      const res = await apiPost(
        {
          action: "teacher_room_detail",
          pin: state.activeTeacherPin,
          includeAnswers: false
        },
        { maxRetries: 1, timeoutMs: 9000 }
      );
      state.activeRoomDetail = res;
      renderActiveTeacherRoomDetail();
    } catch (e) {
    } finally {
      state.teacherPollInFlight = false;
    }
  }

  function renderActiveTeacherRoomDetail() {
    const detail = state.activeRoomDetail;
    if (!detail || !detail.room) return;
    const r = detail.room;
    const players = detail.players || [];

    const joinUrl = buildJoinLink(r.pin);
    $("hostJoinDomainLabel").textContent = joinUrl.replace(/^https?:\/\//, "").split("?")[0];
    $("hostBigPinDisplay").textContent = formatPinDisplay(r.pin);
    $("hostQuizTitleDisplay").textContent = `${r.quizTitle} · ${r.subjectLabel} (${r.questionCount} Soal)`;

    const stTag = $("hostRoomStatusTag");
    if (r.status === "lobby") {
      stTag.textContent = "RUANG TUNGGU TERBUKA";
    } else if (r.status === "live") {
      stTag.textContent = "KUIS SEDANG BERLANGSUNG";
    } else {
      stTag.textContent = "SESI KUIS SELESAI";
    }

    const delaySec = Number(r.settings?.interQuestionDelaySec ?? 3);
    $("hostRoomSecurityTag").textContent = `Soal Acak · Jeda ${delaySec}d · ${r.settings?.autoLockOnCheat === false ? "Pantau Kecurangan" : `Maks ${r.settings?.maxWarnings ?? 2}x Peringatan`}`;

    if (window.QuizQR) {
      $("hostQrSvgContainer").innerHTML = window.QuizQR.toSVG(joinUrl, {
        size: 136,
        margin: 2,
        label: "Kode QR Masuk Ruang " + r.pin
      });
    }

    const ctrlBox = $("teacherRoomPrimaryControls");
    if (r.status === "lobby") {
      ctrlBox.innerHTML = `<button type="button" class="btn btn-success big" id="btnHostStartQuiz">Mulai Kuis Sekarang (${players.length} Siswa)</button>`;
      $("btnHostStartQuiz").addEventListener("click", () => sendTeacherRoomControl("start_room"));
    } else if (r.status === "live") {
      ctrlBox.innerHTML = `<button type="button" class="btn btn-danger" id="btnHostEndQuiz">Akhiri Sesi Kuis</button>`;
      $("btnHostEndQuiz").addEventListener("click", () => {
        if (window.confirm("Akhiri sesi kuis untuk seluruh peserta dan kunci nilai akhir sekarang?")) {
          sendTeacherRoomControl("end_room");
        }
      });
    } else {
      ctrlBox.innerHTML = `<button type="button" class="btn plain" id="btnHostReopenQuiz">Buka Kembali Sesi</button>`;
      $("btnHostReopenQuiz").addEventListener("click", () => sendTeacherRoomControl("reopen_room"));
    }

    const violatorCount = players.filter(p => p.warningCount > 0 || p.status === "locked").length;
    $("liveCountTotal").textContent = String(players.length);
    $("liveCountViolators").textContent = String(violatorCount);

    $("btnLiveSubArena").className = state.liveSubTab === "arena" ? "btn primary compact" : "btn plain compact";
    $("btnLiveSubProctor").className = state.liveSubTab === "proctor"
      ? "btn primary compact"
      : (violatorCount > 0 ? "btn btn-danger compact" : "btn plain compact");
    $("btnLiveSubResults").className = state.liveSubTab === "results" ? "btn primary compact" : "btn plain compact";
    $("btnLiveSubAnalysis").className = state.liveSubTab === "analysis" ? "btn primary compact" : "btn plain compact";

    $("liveSubPanelArena").hidden = state.liveSubTab !== "arena";
    $("liveSubPanelProctor").hidden = state.liveSubTab !== "proctor";
    $("liveSubPanelResults").hidden = state.liveSubTab !== "results";
    $("liveSubPanelAnalysis").hidden = state.liveSubTab !== "analysis";

    if (state.liveSubTab === "arena") {
      renderLiveArenaProjectorPanel(r, players);
    } else if (state.liveSubTab === "proctor") {
      renderLiveProctorPanel(r, players);
    } else if (state.liveSubTab === "results") {
      renderLiveResultsTablePanel(r, players);
    } else {
      renderLiveItemAnalysisPanel(detail.itemAnalysis || []);
    }
  }

  function renderLiveArenaProjectorPanel(room, players) {
    const panel = $("liveSubPanelArena");

    if (room.status === "lobby") {
      // Preserve live animated stage across 2-second polls!
      if (!panel.querySelector("#teacherLobbyStage")) {
        if (state.teacherLobbyStage) {
          state.teacherLobbyStage.destroy();
          state.teacherLobbyStage = null;
        }
        panel.innerHTML =
          `<div class="head" style="justify-content:space-between; margin-bottom:12px;">` +
          `<h3 style="font-size:19px;">Panggung Ruang Tunggu Proyektor (<span id="teacherLobbyCount" class="mono">0</span> Siswa)</h3>` +
          `<button type="button" class="btn plain compact" id="btnToggleTeacherLobbyMotion">Jeda Gerakan</button>` +
          `</div>` +
          `<div id="teacherLobbyStage" class="lobby-playground" aria-label="Panggung ruang tunggu proyektor guru"></div>` +
          `<div id="teacherLobbyEmptyHint" style="text-align:center; padding:12px 0; color:var(--soft); font-size:13.5px;"></div>`;

        state.teacherLobbyStage = window.QuizCharacters.createWaitingRoomStage($("teacherLobbyStage"), {});
        $("btnToggleTeacherLobbyMotion").addEventListener("click", () => {
          if (!state.teacherLobbyStage) return;
          const next = !state.teacherLobbyStage.isPaused();
          state.teacherLobbyStage.setPaused(next);
          $("btnToggleTeacherLobbyMotion").textContent = next ? "Lanjutkan Gerakan" : "Jeda Gerakan";
        });
      }

      const stageCap = window.QuizCharacters.MAX_STAGE_ACTORS || 45;
      $("teacherLobbyCount").textContent = String(players.length);
      $("teacherLobbyEmptyHint").textContent = players.length === 0
        ? `Menunggu siswa masuk menggunakan kode ${formatPinDisplay(room.pin)} atau memindai QR di atas...`
        : (players.length > stageCap
            ? `Panggung menampilkan ${stageCap} karakter paling aktif dari total ${players.length} siswa agar tetap ringan. Tekan Mulai Kuis Sekarang jika seluruh siswa sudah hadir.`
            : "Karakter siswa bergerak dan saling menyapa. Tekan Mulai Kuis Sekarang di kanan atas jika seluruh siswa sudah hadir.");
      if (state.teacherLobbyStage) {
        // Most recently active students first; the stage itself caps at 45 and shows "+N peserta lainnya"
        const visiblePeers = players.length > stageCap
          ? players
              .slice()
              .sort((a, b) => Number(b.lobbyState?.emoteAt || 0) - Number(a.lobbyState?.emoteAt || 0))
          : players;
        state.teacherLobbyStage.syncPeers(visiblePeers, null, players.length);
      }
      return;
    }

    // Room is live or ended -> destroy lobby stage cleanly & show live standings
    if (state.teacherLobbyStage) {
      state.teacherLobbyStage.destroy();
      state.teacherLobbyStage = null;
    }

    if (players.length === 0) {
      panel.innerHTML = `<div class="empty-box"><h3>Belum Ada Peserta</h3><p>Peserta yang bergabung akan tampil di papan progres ini.</p></div>`;
      return;
    }

    panel.innerHTML =
      `<div class="head" style="justify-content:space-between; margin-bottom:14px;">` +
      `<h3 style="font-size:19px;">Papan Progres &amp; Peringkat Live</h3>` +
      `<button type="button" class="btn plain compact" id="btnJumpToResultsTable">Buka Tabel Hasil Lengkap</button>` +
      `</div>` +
      `<div class="table-scroll"><table class="data-table">` +
      `<thead><tr><th>Rank</th><th>No. Absen</th><th>Peserta</th><th>Kelas</th><th>Progres</th><th>Poin</th><th>Status</th></tr></thead>` +
      `<tbody>` +
      players
        .slice(0, 100) // projector board: top 100; the full list is in the paginated Tabel Hasil
        .map(p => {
          const pct = p.totalQuestions ? Math.round((p.answeredCount / p.totalQuestions) * 100) : 0;
          const medalCls = p.rank <= 3 ? ` r${p.rank}` : "";
          const stTag = p.status === "locked"
            ? `<span class="tag tag-danger">TERKUNCI</span>`
            : (p.status === "finished" ? `<span class="tag tag-success">Selesai</span>` : `<span class="tag">Mengerjakan</span>`);
          return (
            `<tr class="${p.status === "locked" ? "row-locked" : ""}">` +
            `<td><span class="rank-medal${medalCls}">#${p.rank}</span></td>` +
            `<td class="mono" style="font-weight:750;">${escapeHtml(p.absentNumber || "-")}</td>` +
            `<td><div style="display:flex; align-items:center; gap:9px;">${window.QuizCharacters.renderSVG(p.characterId, 34, true)}<strong>${escapeHtml(p.name)}</strong></div></td>` +
            `<td>${escapeHtml(p.classCode)}</td>` +
            `<td class="mono">${p.answeredCount}/${p.totalQuestions} (${pct}%)</td>` +
            `<td class="mono" style="font-weight:800;">${p.totalPoints}</td>` +
            `<td>${stTag}</td>` +
            `</tr>`
          );
        })
        .join("") +
      `</tbody></table></div>` +
      (players.length > 100
        ? `<p class="table-more-note">Menampilkan 100 peringkat teratas dari ${players.length} peserta. Buka Tabel Hasil Lengkap untuk semua baris.</p>`
        : "");

    $("btnJumpToResultsTable")?.addEventListener("click", () => {
      state.liveSubTab = "results";
      renderActiveTeacherRoomDetail();
    });
  }

  function formatViolationClock(iso) {
    if (!iso) return "-";
    try {
      const d = new Date(iso);
      if (!isNaN(d.getTime())) {
        return d.toLocaleTimeString("id-ID", { hour12: false });
      }
    } catch (e) {}
    return String(iso).slice(11, 19) || "-";
  }

  function renderLiveProctorPanel(room, players) {
    const panel = $("liveSubPanelProctor");
    if (players.length === 0) {
      panel.innerHTML = `<div class="empty-box"><h3>Belum Ada Peserta Terpantau</h3><p>Begitu siswa masuk dan mulai mengerjakan, setiap pelanggaran spesifik seperti pindah tab, layar belah, atau keluar browser akan tampil real-time di sini.</p></div>`;
      return;
    }

    const sorted = players.slice().sort((a, b) => {
      const aLock = a.status === "locked" ? 1 : 0;
      const bLock = b.status === "locked" ? 1 : 0;
      if (bLock !== aLock) return bLock - aLock;
      return b.warningCount - a.warningCount;
    });

    const lockedCount = players.filter(p => p.status === "locked").length;
    const warnedCount = players.filter(p => p.warningCount > 0).length;
    const cleanCount = players.length - warnedCount;

    // Recent live incident feed
    const recentIncidents = [];
    players.forEach(p => {
      (p.violations || []).forEach(v => {
        recentIncidents.push({ name: p.name, classCode: p.classCode, absentNumber: p.absentNumber, ...v });
      });
    });
    recentIncidents.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));

    const latestInc = recentIncidents[0] || null;
    const latestAway = latestInc && latestInc.awayMs >= 500
      ? ` (${(latestInc.awayMs / 1000).toFixed(1)} detik di luar layar)`
      : "";
    const feedHtml = latestInc
      ? `<div class="state-banner state-banner-error" style="margin-bottom:14px;">` +
        `<span><strong>Pelanggaran Terbaru:</strong> ${escapeHtml(latestInc.name)} (${escapeHtml(latestInc.classCode)}, Absen ${escapeHtml(latestInc.absentNumber)}) · <strong>${escapeHtml(latestInc.label)}</strong>${escapeHtml(latestAway)} pukul ${escapeHtml(formatViolationClock(latestInc.at))}</span>` +
        `</div>`
      : `<div class="state-banner" style="margin-bottom:14px;"><span>Seluruh peserta sedang dalam status jujur. Belum ada pelanggaran layar terdeteksi.</span></div>`;

    panel.innerHTML =
      `<div class="summary-metrics-grid">` +
      `<div class="metric-box"><div class="metric-label">Peserta Bersih</div><div class="metric-val" style="color:var(--green);">${cleanCount}</div></div>` +
      `<div class="metric-box"><div class="metric-label">Terdeteksi Curang</div><div class="metric-val" style="color:var(--orange);">${warnedCount}</div></div>` +
      `<div class="metric-box"><div class="metric-label">Layar Terkunci</div><div class="metric-val" style="color:var(--red);">${lockedCount}</div></div>` +
      `<div class="metric-box"><div class="metric-label">Total Kejadian Log</div><div class="metric-val">${recentIncidents.length}</div></div>` +
      `</div>` +
      feedHtml +
      `<div class="table-scroll"><table class="data-table">` +
      `<thead><tr><th>Absen</th><th>Peserta</th><th>Kelas</th><th>Progres</th><th>Status &amp; Jenis Kecurangan Spesifik</th><th>Tindakan Guru</th></tr></thead>` +
      `<tbody>` +
      sorted
        .map(p => {
          const violations = Array.isArray(p.violations) ? p.violations : [];
          const lastV = violations.length ? violations[violations.length - 1] : null;
          let badge = `<span class="tag tag-success">Aman (0 pelanggaran)</span>`;
          let rowCls = "";
          if (p.status === "locked") {
            badge = `<span class="tag tag-danger">TERKUNCI (${p.warningCount}x)</span>`;
            rowCls = "row-locked";
          } else if (p.warningCount > 0) {
            badge = `<span class="tag tag-warning">Pelanggaran ${p.warningCount}x</span>`;
            rowCls = "row-warned";
          }

          // Group distinct violation labels cleanly when more than 1 occurred
          let breakdownHtml = "";
          if (violations.length > 1) {
            const counts = new Map();
            violations.forEach(v => {
              const lbl = String(v.label || "Keluar dari layar kuis").trim();
              counts.set(lbl, (counts.get(lbl) || 0) + 1);
            });
            const parts = Array.from(counts.entries()).map(([lbl, cnt]) =>
              `<span class="proctor-cause-pill">${escapeHtml(lbl)}${cnt > 1 ? ` (${cnt}x)` : ""}</span>`
            );
            breakdownHtml = `<div style="display:flex; flex-wrap:wrap; gap:4px; margin-top:5px;">${parts.join("")}</div>`;
          }

          const lastAwayText = lastV && lastV.awayMs >= 500
            ? ` · ${(lastV.awayMs / 1000).toFixed(1)} dtk`
            : "";

          return (
            `<tr class="${rowCls}">` +
            `<td class="mono" style="font-weight:750;">${escapeHtml(p.absentNumber || "-")}</td>` +
            `<td><div style="display:flex; align-items:center; gap:9px;">${window.QuizCharacters.renderSVG(p.characterId, 34, true)}<strong>${escapeHtml(p.name)}</strong></div></td>` +
            `<td>${escapeHtml(p.classCode)}</td>` +
            `<td class="mono">${p.answeredCount}/${p.totalQuestions}</td>` +
            `<td>${badge}${lastV ? `<div style="font-size:12.5px; color:var(--ink); margin-top:5px; max-width:320px; line-height:1.4;"><strong>[${escapeHtml(formatViolationClock(lastV.at))}]</strong> ${escapeHtml(lastV.label)}<span style="color:var(--soft);">${escapeHtml(lastAwayText)}</span></div>` : ""}${breakdownHtml}</td>` +
            `<td><div style="display:flex; gap:6px; flex-wrap:wrap;">` +
            (p.status === "locked"
              ? `<button type="button" class="btn btn-success compact" style="min-height:36px; font-size:12.5px;" data-proctor-cmd="unlock_player" data-pid="${escapeHtml(p.playerId)}">Buka Kunci</button>`
              : (p.status !== "finished"
                  ? `<button type="button" class="btn plain compact" style="min-height:36px; font-size:12.5px;" data-proctor-cmd="lock_player" data-pid="${escapeHtml(p.playerId)}">Kunci</button>`
                  : "")) +
            `<button type="button" class="btn plain compact" style="min-height:36px; font-size:12.5px;" data-inspect-pid="${escapeHtml(p.playerId)}">Log (${violations.length})</button>` +
            (p.status !== "finished"
              ? `<button type="button" class="btn plain compact" style="min-height:36px; font-size:12.5px;" data-proctor-cmd="force_finish_player" data-pid="${escapeHtml(p.playerId)}">Selesaikan</button>`
              : "") +
            `<button type="button" class="btn plain compact" style="min-height:36px; font-size:12.5px;" data-proctor-cmd="kick_player" data-pid="${escapeHtml(p.playerId)}">Keluarkan</button>` +
            `</div></td>` +
            `</tr>`
          );
        })
        .join("") +
      `</tbody></table></div>`;

    panel.querySelectorAll("[data-proctor-cmd]").forEach(btn => {
      btn.addEventListener("click", () => {
        const cmd = btn.getAttribute("data-proctor-cmd");
        const pid = btn.getAttribute("data-pid");
        if (cmd === "kick_player" && !window.confirm("Keluarkan peserta ini dari ruang kuis?")) return;
        sendTeacherRoomControl(cmd, pid);
      });
    });
    panel.querySelectorAll("[data-inspect-pid]").forEach(btn => {
      btn.addEventListener("click", () => openPlayerDetailModal(btn.getAttribute("data-inspect-pid")));
    });
  }

  // PERFECT TEACHER RESULTS TABLE (Filterable, Sortable, Printable, Exportable)
  function renderLiveResultsTablePanel(room, players) {
    const panel = $("liveSubPanelResults");
    if (players.length === 0) {
      panel.innerHTML = `<div class="empty-box"><h3>Belum Ada Hasil Peserta</h3><p>Hasil akhir seluruh siswa akan otomatis terekam dalam tabel rapi di sini begitu siswa mengerjakan.</p></div>`;
      return;
    }

    const kkm = Number(room.kkm ?? 75);
    const uniqueClasses = Array.from(new Set(players.map(p => p.classCode).filter(Boolean))).sort();
    const f = state.resultsFilter;

    // Filter
    const filtered = players.filter(p => {
      if (f.classCode !== "ALL" && p.classCode !== f.classCode) return false;
      if (f.honesty === "clean" && (p.warningCount > 0 || p.status === "locked")) return false;
      if (f.honesty === "cheated" && p.warningCount === 0 && p.status !== "locked") return false;
      if (f.honesty === "locked" && p.status !== "locked") return false;
      if (f.search) {
        const q = f.search.toLowerCase();
        const hay = `${p.name} ${p.classCode} ${p.absentNumber} ${p.receiptCode || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Sort
    filtered.sort((a, b) => {
      if (f.sortBy === "absent") {
        const cCmp = String(a.classCode || "").localeCompare(String(b.classCode || ""), "id");
        if (cCmp !== 0) return cCmp;
        return String(a.absentNumber || "").localeCompare(String(b.absentNumber || ""), "id", { numeric: true });
      }
      if (f.sortBy === "name") return String(a.name || "").localeCompare(String(b.name || ""), "id");
      if (f.sortBy === "cheat") return b.warningCount - a.warningCount || b.academicScore - a.academicScore;
      // default rank (score desc, points desc)
      return a.rank - b.rank;
    });

    // Fast pagination: rooms above 100 students render 50 rows per page instead of one huge table.
    const RESULTS_PAGE_SIZE = 50;
    const paginate = filtered.length > 100;
    const pageCount = paginate ? Math.ceil(filtered.length / RESULTS_PAGE_SIZE) : 1;
    const page = Math.min(Math.max(1, Number(state.resultsPage) || 1), pageCount);
    state.resultsPage = page;
    const visibleRows = paginate ? filtered.slice((page - 1) * RESULTS_PAGE_SIZE, page * RESULTS_PAGE_SIZE) : filtered;
    const pagerHtml = paginate
      ? `<nav class="table-pager" aria-label="Halaman tabel hasil">` +
        `<button type="button" class="btn plain compact" data-res-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>‹ Sebelumnya</button>` +
        `<span class="mono">Hal. ${page} / ${pageCount} · baris ${(page - 1) * RESULTS_PAGE_SIZE + 1}–${Math.min(filtered.length, page * RESULTS_PAGE_SIZE)} dari ${filtered.length}</span>` +
        `<button type="button" class="btn plain compact" data-res-page="${page + 1}" ${page >= pageCount ? "disabled" : ""}>Berikutnya ›</button>` +
        `</nav>`
      : "";

    const scores = players.map(p => Number(p.academicScore || 0));
    const avgScore = scores.length ? Math.round((scores.reduce((s, n) => s + n, 0) / scores.length) * 10) / 10 : 0;
    const maxScore = scores.length ? Math.max(...scores) : 0;
    const passedCount = players.filter(p => Number(p.academicScore || 0) >= kkm).length;
    const totalViolations = players.reduce((s, p) => s + Number(p.warningCount || 0), 0);

    panel.innerHTML =
      `<div style="margin-bottom:14px;">` +
      `<h3 style="font-size:20px; margin-bottom:2px;">Tabel Hasil Akhir Kuis: ${escapeHtml(room.quizTitle)}</h3>` +
      `<p style="font-size:13px; color:var(--soft);">Mata Pelajaran: <strong>${escapeHtml(room.subjectLabel)}</strong> · Guru: <strong>${escapeHtml(room.hostName)}</strong> · KKM: <strong class="mono">${kkm}</strong> · PIN: <strong class="mono">${formatPinDisplay(room.pin)}</strong></p>` +
      `</div>` +
      `<div class="summary-metrics-grid">` +
      `<div class="metric-box"><div class="metric-label">Total Peserta</div><div class="metric-val">${players.length}</div></div>` +
      `<div class="metric-box"><div class="metric-label">Rata-Rata Nilai</div><div class="metric-val" style="color:var(--purple);">${avgScore}</div></div>` +
      `<div class="metric-box"><div class="metric-label">Nilai Tertinggi</div><div class="metric-val">${maxScore}</div></div>` +
      `<div class="metric-box"><div class="metric-label">Tuntas KKM (${kkm})</div><div class="metric-val" style="color:var(--green);">${passedCount} / ${players.length}</div></div>` +
      `<div class="metric-box"><div class="metric-label">Total Pelanggaran</div><div class="metric-val" style="color:${totalViolations > 0 ? "var(--red)" : "var(--green)"};">${totalViolations}</div></div>` +
      `</div>` +
      `<div class="table-toolbar">` +
      `<div class="table-toolbar-filters">` +
      `<label for="resFilterSearch" class="sr-only">Cari nama atau nomor absen</label>` +
      `<input type="search" id="resFilterSearch" value="${escapeHtml(f.search)}" placeholder="Cari nama, absen, kode bukti..." />` +
      `<label for="resFilterClass" class="sr-only">Filter kelas</label>` +
      `<select id="resFilterClass"><option value="ALL">Semua Kelas</option>${uniqueClasses.map(c => `<option value="${escapeHtml(c)}" ${f.classCode === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}</select>` +
      `<label for="resFilterHonesty" class="sr-only">Filter kejujuran</label>` +
      `<select id="resFilterHonesty">` +
      `<option value="ALL" ${f.honesty === "ALL" ? "selected" : ""}>Semua Kejujuran</option>` +
      `<option value="clean" ${f.honesty === "clean" ? "selected" : ""}>Bersih (0 Pelanggaran)</option>` +
      `<option value="cheated" ${f.honesty === "cheated" ? "selected" : ""}>Ada Pelanggaran</option>` +
      `<option value="locked" ${f.honesty === "locked" ? "selected" : ""}>Terkunci</option>` +
      `</select>` +
      `<label for="resSortBy" class="sr-only">Urutkan tabel</label>` +
      `<select id="resSortBy">` +
      `<option value="rank" ${f.sortBy === "rank" ? "selected" : ""}>Urut: Ranking &amp; Nilai</option>` +
      `<option value="absent" ${f.sortBy === "absent" ? "selected" : ""}>Urut: Kelas &amp; No. Absen</option>` +
      `<option value="name" ${f.sortBy === "name" ? "selected" : ""}>Urut: Nama A-Z</option>` +
      `<option value="cheat" ${f.sortBy === "cheat" ? "selected" : ""}>Urut: Pelanggaran Terbanyak</option>` +
      `</select>` +
      `</div>` +
      `<span class="count mono">${filtered.length} baris</span>` +
      `</div>` +
      `<div class="table-scroll"><table class="data-table">` +
      `<thead><tr>` +
      `<th>Rank</th><th>Absen</th><th>Nama Peserta</th><th>Kelas</th><th>Kode Bukti</th><th>Benar / Salah</th><th>Nilai (0-100)</th><th>Ketuntasan</th><th>Poin</th><th>Kejujuran</th><th>Durasi</th><th>Rincian</th>` +
      `</tr></thead><tbody>` +
      (filtered.length === 0
        ? `<tr><td colspan="12" style="text-align:center; padding:24px; color:var(--soft);">Tidak ada data siswa sesuai filter saat ini.</td></tr>`
        : visibleRows
            .map(p => {
              const medalCls = p.rank <= 3 ? ` r${p.rank}` : "";
              const passTag = p.academicScore >= kkm
                ? `<span class="tag tag-success">Tuntas</span>`
                : `<span class="tag tag-danger">Remedial</span>`;
              const cheatTag = p.status === "locked"
                ? `<span class="tag tag-danger">Terkunci (${p.warningCount}x)</span>`
                : (p.warningCount > 0
                    ? `<span class="tag tag-warning">${p.warningCount}x Curang</span>`
                    : `<span class="tag tag-success">Bersih (0)</span>`);
              return (
                `<tr class="${p.status === "locked" ? "row-locked" : ""}">` +
                `<td><span class="rank-medal${medalCls}">#${p.rank}</span></td>` +
                `<td class="mono" style="font-weight:750;">${escapeHtml(p.absentNumber || "-")}</td>` +
                `<td><div style="display:flex; align-items:center; gap:9px;">${window.QuizCharacters.renderSVG(p.characterId, 32, true)}<strong class="nowrap-cell">${escapeHtml(p.name)}</strong></div></td>` +
                `<td class="nowrap-cell">${escapeHtml(p.classCode)}</td>` +
                `<td class="mono receipt-cell">${escapeHtml(p.receiptCode || "-")}</td>` +
                `<td class="mono"><span style="color:var(--green); font-weight:750;">${p.correctCount}B</span> / <span style="color:var(--red); font-weight:750;">${p.wrongCount}S</span> <span style="color:var(--soft);">(${p.answeredCount}/${p.totalQuestions})</span></td>` +
                `<td class="mono" style="font-size:16px; font-weight:800; color:${p.academicScore >= kkm ? "var(--purple)" : "var(--red)"};">${p.academicScore}</td>` +
                `<td>${passTag}</td>` +
                `<td class="mono" style="font-weight:700;">${p.totalPoints}</td>` +
                `<td>${cheatTag}</td>` +
                `<td class="mono">${formatDurationSec(p.durationSec)}</td>` +
                `<td><button type="button" class="btn plain compact" style="min-height:34px; font-size:12.5px;" data-inspect-pid="${escapeHtml(p.playerId)}">Detail</button></td>` +
                `</tr>`
              );
            })
            .join("")) +
      `</tbody></table></div>` +
      pagerHtml;

    const rerenderFromFilter = () => {
      state.resultsPage = 1;
      renderLiveResultsTablePanel(room, players);
    };
    $("resFilterSearch").addEventListener("input", e => {
      state.resultsFilter.search = e.target.value;
      const caret = e.target.selectionStart;
      rerenderFromFilter();
      const again = $("resFilterSearch");
      if (again) {
        again.focus();
        try {
          again.setSelectionRange(caret, caret);
        } catch (err) {}
      }
    });
    $("resFilterClass").addEventListener("change", e => {
      state.resultsFilter.classCode = e.target.value;
      rerenderFromFilter();
    });
    $("resFilterHonesty").addEventListener("change", e => {
      state.resultsFilter.honesty = e.target.value;
      rerenderFromFilter();
    });
    $("resSortBy").addEventListener("change", e => {
      state.resultsFilter.sortBy = e.target.value;
      rerenderFromFilter();
    });
    panel.querySelectorAll("[data-res-page]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.resultsPage = Number(btn.getAttribute("data-res-page")) || 1;
        renderLiveResultsTablePanel(room, players);
        const tableTop = panel.querySelector(".table-toolbar");
        if (tableTop && tableTop.scrollIntoView) tableTop.scrollIntoView({ block: "nearest" });
      });
    });
    panel.querySelectorAll("[data-inspect-pid]").forEach(btn => {
      btn.addEventListener("click", () => openPlayerDetailModal(btn.getAttribute("data-inspect-pid")));
    });

    enhanceAllDropdowns(panel);
  }

  function renderLiveItemAnalysisPanel(items) {
    const panel = $("liveSubPanelAnalysis");
    panel.innerHTML =
      `<div class="state-banner state-banner-error" style="margin-bottom:14px;">` +
      `<span><strong>Khusus Guru:</strong> Hindari menampilkan tab Kunci &amp; Analisis Soal ini ke layar proyektor selama kuis masih berlangsung.</span>` +
      `</div>` +
      `<div class="table-scroll"><table class="data-table">` +
      `<thead><tr><th>No</th><th>Pertanyaan</th><th>Kunci Jawaban</th><th>Ketepatan Siswa</th></tr></thead>` +
      `<tbody>` +
      items
        .map(it => {
          let keyLabel = "";
          if (it.type === "short") {
            keyLabel = (it.acceptedAnswers || []).join(" / ");
          } else if (it.type === "multi") {
            keyLabel = (it.correctIndices || []).map(i => (it.options || [])[i] || "").join("; ");
          } else {
            keyLabel = (it.options || [])[it.correctIndex] || "";
          }
          return (
            `<tr>` +
            `<td class="mono">#${it.number}</td>` +
            `<td><div style="font-weight:700;">${escapeHtml(it.prompt)}</div>${it.explanation ? `<div style="font-size:12px; color:var(--soft); margin-top:4px;">Pembahasan: ${escapeHtml(it.explanation)}</div>` : ""}</td>` +
            `<td><span class="tag tag-success">${escapeHtml(keyLabel)}</span></td>` +
            `<td class="mono"><strong>${it.accuracyPct}%</strong> (${it.correct}/${it.attempts})</td>` +
            `</tr>`
          );
        })
        .join("") +
      `</tbody></table></div>`;
  }

  async function sendTeacherRoomControl(command, playerId) {
    if (!state.activeTeacherPin) return;
    try {
      await apiPost({
        action: "teacher_room_control",
        pin: state.activeTeacherPin,
        command,
        playerId
      });
      await fetchActiveTeacherRoomDetail();
      await loadTeacherOverview();
      if (command === "unlock_player") showToast("Kunci layar siswa berhasil dibuka.");
      else if (command === "start_room") showToast("Kuis dimulai serentak untuk seluruh siswa!");
      else if (command === "end_room") showToast("Sesi kuis selesai. Hasil tersimpan di Tabel Hasil Akhir.");
    } catch (err) {
      showToast(err.message || "Gagal mengirim perintah ruang.");
    }
  }

  async function openPlayerDetailModal(playerId) {
    let detail = state.activeRoomDetail;
    if (!detail || !detail.room) return;
    if (!detail.includesAnswers) {
      try {
        detail = await getRoomDetailForExport(detail.room.pin);
      } catch (err) {
        showToast("Gagal memuat rincian jawaban: " + err.message);
        return;
      }
    }
    const p = (detail.players || []).find(x => x.playerId === playerId);
    if (!p) return;

    const violationsHtml = (p.violations || []).length === 0
      ? `<p style="font-size:13.5px; color:var(--soft);">Tidak ada pelanggaran layar yang tercatat.</p>`
      : `<ul style="padding-left:20px; margin-bottom:16px; display:flex; flex-direction:column; gap:6px; font-size:13.5px;">` +
        p.violations
          .map(
            (v, idx) =>
              `<li><strong>#${idx + 1} [${escapeHtml(formatViolationClock(v.at))}]</strong>: ${escapeHtml(v.label)}${v.awayMs >= 500 ? ` (di luar layar ${(v.awayMs / 1000).toFixed(1)} detik)` : ""}</li>`
          )
          .join("") +
        `</ul>`;

    const questionsHtml = (detail.questions || [])
      .map((q, idx) => {
        const ans = p.answers && p.answers[q.id];
        const statusTag = !ans
          ? `<span class="tag">Kosong</span>`
          : (ans.isCorrect ? `<span class="tag tag-success">Benar (+${ans.points})</span>` : `<span class="tag tag-danger">Salah (0)</span>`);
        return (
          `<tr>` +
          `<td class="mono">${idx + 1}</td>` +
          `<td>${escapeHtml(q.prompt)}</td>` +
          `<td>${statusTag}</td>` +
          `<td class="mono">${ans ? (ans.responseMs / 1000).toFixed(1) + "d" : "-"}</td>` +
          `</tr>`
        );
      })
      .join("");

    $("modalPlayerDetailTitle").textContent = `${p.name} (${p.classCode}, Absen ${p.absentNumber}) · Nilai: ${p.academicScore}`;
    $("modalPlayerDetailBody").innerHTML =
      `<div style="margin-bottom:14px; font-size:13.5px; display:flex; gap:12px; flex-wrap:wrap;">` +
      `<span>Kode Bukti: <strong class="mono">${escapeHtml(p.receiptCode || "-")}</strong></span>` +
      `<span>Benar: <strong class="mono">${p.correctCount}/${p.totalQuestions}</strong></span>` +
      `<span>Poin: <strong class="mono">${p.totalPoints}</strong></span>` +
      `<span>Durasi: <strong class="mono">${formatDurationSec(p.durationSec)}</strong></span>` +
      `</div>` +
      `<h3 style="font-size:16px; margin-bottom:8px;">Riwayat Deteksi Kecurangan (${p.violationCount ?? (p.violations || []).length})</h3>` +
      violationsHtml +
      `<h3 style="font-size:16px; margin:14px 0 8px;">Rincian Jawaban per Soal</h3>` +
      `<div class="table-scroll"><table class="data-table"><thead><tr><th>No</th><th>Pertanyaan</th><th>Hasil</th><th>Waktu</th></tr></thead><tbody>${questionsHtml}</tbody></table></div>`;

    openModal("modalPlayerDetail");
  }

  // --------------------------------------------------------------------------
  // TAB 3: HISTORY, EXCEL, CSV & /nilai TP EXPORTS
  // --------------------------------------------------------------------------
  function renderTeacherHistoryTable() {
    const wrap = $("historyRoomsTableWrap");
    if (!wrap) return;
    if (state.roomsSummary.length === 0) {
      wrap.innerHTML =
        `<div class="empty-box">` +
        `<h3>Belum Ada Riwayat Sesi Kuis</h3>` +
        `<p>Setelah Anda membuka Ruang Live dari tab Bank Soal, seluruh rekap nilai dan log kecurangan siswa akan tersimpan di sini.</p>` +
        `</div>`;
      return;
    }

    wrap.innerHTML =
      `<div class="table-scroll"><table class="data-table">` +
      `<thead><tr><th>Kode PIN</th><th>Judul Kuis &amp; Mapel</th><th>Status</th><th>Peserta</th><th>Rata-Rata</th><th>Pelanggaran</th><th>Aksi</th></tr></thead>` +
      `<tbody>` +
      state.roomsSummary
        .map(r => {
          const stLabel = r.status === "lobby" ? "Ruang Tunggu" : (r.status === "live" ? "Berlangsung" : "Selesai");
          return (
            `<tr>` +
            `<td class="mono" style="font-weight:800;">${formatPinDisplay(r.pin)}</td>` +
            `<td><div style="font-weight:750;">${escapeHtml(r.quizTitle)}</div><div style="font-size:12px; color:var(--soft);">${escapeHtml(r.subjectLabel)} · ${escapeHtml(r.hostName)}</div></td>` +
            `<td><span class="tag">${stLabel}</span></td>` +
            `<td class="mono">${r.playerCount} siswa</td>` +
            `<td class="mono" style="font-weight:800;">${r.avgScore}</td>` +
            `<td class="mono">${r.totalViolations}</td>` +
            `<td><div style="display:flex; gap:6px; flex-wrap:wrap;">` +
            `<button type="button" class="btn primary compact" style="min-height:36px; font-size:12.5px;" data-open-hist-res="${escapeHtml(r.pin)}">Tabel Hasil</button>` +
            `<button type="button" class="btn plain compact" style="min-height:36px; font-size:12.5px;" data-xlsx-hist-pin="${escapeHtml(r.pin)}">Excel</button>` +
            `<button type="button" class="btn plain compact" style="min-height:36px; font-size:12.5px;" data-csv-hist-pin="${escapeHtml(r.pin)}">CSV</button>` +
            `</div></td>` +
            `</tr>`
          );
        })
        .join("") +
      `</tbody></table></div>`;

    wrap.querySelectorAll("[data-open-hist-res]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.activeTeacherPin = btn.getAttribute("data-open-hist-res");
        state.liveSubTab = "results";
        switchTeacherTab("live");
      });
    });
    wrap.querySelectorAll("[data-xlsx-hist-pin]").forEach(btn => {
      btn.addEventListener("click", () => exportRoomToExcel(btn.getAttribute("data-xlsx-hist-pin")));
    });
    wrap.querySelectorAll("[data-csv-hist-pin]").forEach(btn => {
      btn.addEventListener("click", () => exportRoomToCsv(btn.getAttribute("data-csv-hist-pin")));
    });
  }

  // Exports & per-student inspection need the full payload (answers + question list).
  async function getRoomDetailForExport(pin) {
    const cur = state.activeRoomDetail;
    if (cur && cur.room && cur.room.pin === pin && cur.includesAnswers) return cur;
    return apiPost({ action: "teacher_room_detail", pin, includeAnswers: true });
  }

  async function exportRoomToExcel(pin) {
    if (!pin) return;
    try {
      const detail = await getRoomDetailForExport(pin);
      if (!window.DKVExcelExporter || typeof window.DKVExcelExporter.exportHasilQuizXlsx !== "function") {
        showToast("Modul pengekspor Excel belum termuat.");
        return;
      }
      window.DKVExcelExporter.exportHasilQuizXlsx({
        pin: detail.room.pin,
        quizTitle: detail.room.quizTitle,
        subjectLabel: detail.room.subjectLabel,
        kkm: detail.room.kkm ?? 75,
        teacherName: detail.room.hostName || state.teacher.name,
        players: detail.players || [],
        itemAnalysis: detail.itemAnalysis || []
      });
      showToast("File Excel (.xlsx) hasil kuis berhasil diunduh.");
    } catch (err) {
      showToast("Gagal mengekspor Excel: " + err.message);
    }
  }

  async function exportRoomToCsv(pin) {
    if (!pin) return;
    try {
      const detail = await getRoomDetailForExport(pin);
      const kkm = Number(detail.room.kkm ?? 75);
      const csvCell = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const header = ["Rank", "Kode Bukti Nilai", "No Absen", "Nama Peserta", "Kelas", "Benar", "Salah", "Total Soal", "Nilai (0-100)", "Ketuntasan", "Poin", "Pelanggaran", "Status", "Durasi (detik)"];
      const rows = (detail.players || []).map(p => [
        p.rank,
        p.receiptCode || "",
        p.absentNumber || "-",
        p.name,
        p.classCode,
        p.correctCount,
        p.wrongCount,
        p.totalQuestions,
        p.academicScore,
        p.academicScore >= kkm ? "Tuntas" : "Remedial",
        p.totalPoints,
        p.warningCount,
        p.status,
        p.durationSec ?? ""
      ]);
      const csv = "\uFEFF" + [header, ...rows].map(r => r.map(csvCell).join(",")).join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Hasil_RuangKuis_${detail.room.pin}.csv`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(url);
        if (a.parentNode) a.parentNode.removeChild(a);
      }, 600);
      showToast("File CSV hasil kuis berhasil diunduh.");
    } catch (err) {
      showToast("Gagal mengekspor CSV: " + err.message);
    }
  }

  let pendingTpExportDetail = null;
  async function openPushToNilaiTpModal(pin) {
    try {
      pendingTpExportDetail = await getRoomDetailForExport(pin);
      if (pendingTpExportDetail.room && SUBJECT_META[pendingTpExportDetail.room.subjectKey]) {
        $("selectPushSubject").value = pendingTpExportDetail.room.subjectKey;
      }
      openModal("modalPushNilaiTp");
    } catch (err) {
      showToast("Gagal memuat data nilai sesi: " + err.message);
    }
  }

  function normalizeStudentMatchName(name) {
    return String(name || "").toUpperCase().replace(/[^A-Z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  }

  async function handlePushToNilaiTpSubmit(e) {
    e.preventDefault();
    if (!pendingTpExportDetail || !window.BinaBangsaDB || typeof window.BinaBangsaDB.bootstrapDb !== "function") {
      showToast("Database Buku Nilai TP belum tersedia.");
      return;
    }
    const subjKey = $("selectPushSubject").value;
    const slotChoice = $("selectPushTpSlot").value;
    const meta = SUBJECT_META[subjKey] || SUBJECT_META.editing_audio_video;
    const slotId = slotChoice === "PTS"
      ? `${meta.code}_SUM_PTS`
      : (slotChoice === "PAS" ? `${meta.code}_SUM_PAS` : `${meta.code}_${slotChoice}`);

    const db = window.BinaBangsaDB.bootstrapDb(window.RAW_STUDENTS || {});
    const roster = Array.isArray(db.students) ? db.students.filter(s => s.status !== "keluar") : [];
    let matchedCount = 0;

    (pendingTpExportDetail.players || []).forEach(p => {
      const targetName = normalizeStudentMatchName(p.name);
      if (!targetName) return;
      const stu = roster.find(s => normalizeStudentMatchName(s.name) === targetName || normalizeStudentMatchName(s.name).includes(targetName));
      if (stu && stu.nis) {
        window.BinaBangsaDB.setDirectGrade(db, {
          slotId,
          subjectKey: subjKey,
          nis: window.BinaBangsaDB.normalizeNis ? window.BinaBangsaDB.normalizeNis(stu.nis) : stu.nis,
          studentName: stu.name,
          classCode: stu.classCode,
          score: Number(p.academicScore || 0),
          updatedBy: "RuangKuis"
        });
        matchedCount++;
      }
    });

    if (typeof window.BinaBangsaDB.flushDirtyGradebookNow === "function") {
      try {
        await window.BinaBangsaDB.flushDirtyGradebookNow();
      } catch (err) {}
    }

    closeModal("modalPushNilaiTp");
    showToast(`${matchedCount} nilai cocok disimpan ke Buku Nilai TP (${slotId}).`);
  }

  // ==========================================================================
  // EVENT WIRING & INITIALIZATION
  // ==========================================================================
  function loadLocalPreferences() {
    try {
      const savedTheme = localStorage.getItem(LS_THEME);
      if (savedTheme === "dark" || savedTheme === "light") state.theme = savedTheme;

      const savedStu = JSON.parse(localStorage.getItem(LS_STUDENT) || "null");
      if (savedStu && typeof savedStu === "object") {
        state.student = { ...state.student, ...savedStu };
      }
    } catch (e) {}

    if (window.RuangKuisAudio) {
      state.soundOn = window.RuangKuisAudio.isSfxOn();
      state.musicOn = window.RuangKuisAudio.isMusicOn();
      window.RuangKuisAudio.onChange(info => {
        state.soundOn = Boolean(info.sfxOn);
        state.musicOn = Boolean(info.musicOn);
        applySoundUI();
        applyMusicUI();
      });
    } else {
      try {
        const savedSound = localStorage.getItem(LS_SOUND);
        if (savedSound === "off") state.soundOn = false;
      } catch (e) {}
    }

    if (window.QuizCharacters) {
      state.student.avatar = window.QuizCharacters.normalizeConfig(state.student.avatar);
    }

    applyTheme(state.theme);
    applySoundUI();
    applyMusicUI();
  }

  function bindEvents() {
    // Topbar utility buttons (mode is route-based: / = student, /guru = teacher studio)
    $("btnOpenGuide").addEventListener("click", () => openModal("modalGuide"));

    $("btnToggleTheme").addEventListener("click", () => {
      applyTheme(state.theme === "dark" ? "light" : "dark");
    });

    const btnMusic = $("btnToggleMusic");
    if (btnMusic) {
      btnMusic.addEventListener("click", () => {
        if (window.RuangKuisAudio) {
          state.musicOn = window.RuangKuisAudio.toggleMusic();
        } else {
          state.musicOn = !state.musicOn;
        }
        applyMusicUI();
        showToast(state.musicOn ? "Musik Lo-Fi Jazz lembut aktif." : "Musik Lo-Fi Jazz dimatikan.");
      });
    }

    $("btnToggleSound").addEventListener("click", () => {
      if (window.RuangKuisAudio) {
        state.soundOn = window.RuangKuisAudio.toggleSfx();
      } else {
        state.soundOn = !state.soundOn;
        try {
          localStorage.setItem(LS_SOUND, state.soundOn ? "on" : "off");
        } catch (e) {}
      }
      applySoundUI();
      showToast(state.soundOn ? "Efek suara tombol aktif." : "Efek suara tombol dibisukan.");
    });

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.mode === "teacher" && state.teacherTab === "live" && state.activeTeacherPin) {
        fetchActiveTeacherRoomDetail();
      }
    });

    // Student Entry & QR
    $("formJoinPin").addEventListener("submit", e => {
      e.preventDefault();
      handlePinJoinAttempt($("inputJoinPin").value);
    });
    $("btnOpenQrScanner").addEventListener("click", () => openModal("modalQrScanner"));
    $("btnCloseQrScanner").addEventListener("click", () => closeModal("modalQrScanner"));
    $("btnStartCameraScan").addEventListener("click", () => startCameraScanner());
    $("inputQrImageFile").addEventListener("change", e => {
      const f = e.target.files && e.target.files[0];
      if (f) decodeQrImageFile(f);
    });
    $("formPasteJoinLink").addEventListener("submit", e => {
      e.preventDefault();
      const pin = extractPinFromInput($("inputPasteJoinLink").value);
      if (!pin) {
        showToast("Tidak ditemukan kode ruang 6 digit pada tautan tersebut.");
        return;
      }
      closeModal("modalQrScanner");
      $("inputJoinPin").value = pin;
      handlePinJoinAttempt(pin);
    });

    // Student Profile & SMA/SMK Avatar Studio
    $("inputStudentName").addEventListener("input", updateProfileLivePreview);
    $("inputStudentClass").addEventListener("input", e => {
      populateRosterDatalist(e.target.value);
      updateProfileLivePreview();
    });
    $("inputStudentAbsent").addEventListener("input", updateProfileLivePreview);
    $("btnRandomizeAvatar").addEventListener("click", () => {
      applyAvatarChange(window.QuizCharacters.randomConfig());
    });
    $("btnResetAvatar").addEventListener("click", resetAvatarToDefault);
    $("avatarWardrobe").addEventListener("click", handleWardrobeClick);
    $("btnBackToEntry").addEventListener("click", () => showView("viewStudentEntry"));
    $("formStudentProfile").addEventListener("submit", submitProfileAndEnterRoom);

    // Student Lobby
    $("btnEditProfileInLobby").addEventListener("click", () => openProfileCustomizationView(state.activePin));
    $("btnLeaveLobby").addEventListener("click", () => {
      stopStudentPolling();
      state.activePin = "";
      state.player = null;
      showView("viewStudentEntry");
    });
    $("btnToggleLobbyMotion").addEventListener("click", () => {
      if (!state.studentLobbyStage) return;
      const next = !state.studentLobbyStage.isPaused();
      state.studentLobbyStage.setPaused(next);
      $("btnToggleLobbyMotion").setAttribute("aria-pressed", next ? "true" : "false");
      $("btnToggleLobbyMotion").textContent = next ? "Lanjutkan Gerakan" : "Jeda Gerakan";
    });

    // Arena controls
    $("btnSubmitMultiChoice").addEventListener("click", () => {
      submitCurrentAnswer(Array.from(state.multiSelection), false);
    });
    $("formShortAnswer").addEventListener("submit", e => {
      e.preventDefault();
      submitCurrentAnswer($("inputShortAnswer").value.trim(), false);
    });

    // ProctorGuard Warning & Locked
    $("btnAcknowledgeWarning").addEventListener("click", async () => {
      closeModal("modalProctorWarning");
      if (state.room && state.room.settings && state.room.settings.requireFullscreen !== false) {
        await window.ProctorGuard.requestFullscreenSafe();
      }
      window.ProctorGuard.acknowledgeAndRearm();
    });

    $("btnCheckUnlockNow").addEventListener("click", async () => {
      if (!state.activePin || !state.student.sessionToken) return;
      try {
        const res = await apiPost({
          action: "player_sync",
          pin: state.activePin,
          sessionToken: state.student.sessionToken,
          receiptToken: loadReceipt(state.activePin)
        });
        saveReceipt(state.activePin, res.receiptToken);
        applyIncomingStudentSync(res, false);
        if (res.player && res.player.status === "locked") {
          showToast("Masih terkunci. Minta Guru menekan tombol Buka Kunci.");
        }
      } catch (e) {}
    });

    $("btnDownloadReceiptPng").addEventListener("click", downloadReceiptPng);
    $("btnReturnHomeFromFinish").addEventListener("click", () => {
      stopStudentPolling();
      state.activePin = "";
      state.player = null;
      showView("viewStudentEntry");
    });

    // Multi-Teacher Auth
    $("authTabLogin").addEventListener("click", () => switchAuthTab("login"));
    $("authTabRegister").addEventListener("click", () => switchAuthTab("register"));
    $("formTeacherLogin").addEventListener("submit", handleTeacherLoginSubmit);
    $("formTeacherRegister").addEventListener("submit", handleTeacherRegisterSubmit);
    $("btnTeacherLogout").addEventListener("click", logoutTeacher);

    // Teacher Workspace Tabs
    $("btnTeacherRefresh").addEventListener("click", () => loadTeacherOverview());
    $("tabBtnBank").addEventListener("click", () => switchTeacherTab("bank"));
    $("tabBtnLive").addEventListener("click", () => switchTeacherTab("live"));
    $("tabBtnHistory").addEventListener("click", () => switchTeacherTab("history"));
    $("btnJumpToBankFromLive").addEventListener("click", () => switchTeacherTab("bank"));
    $("inputBankSearch").addEventListener("input", () => renderQuizBankCards());

    // Builder & Word (.docx)
    $("btnCreateNewQuiz").addEventListener("click", () => openQuizBuilderModal(""));
    $("btnOpenDocxImportTop").addEventListener("click", () => openDocxImportModal());
    $("btnOpenDocxFromBuilder").addEventListener("click", () => openDocxImportModal());
    $("btnDownloadDocxTemplate").addEventListener("click", () => window.QuizDocx?.downloadTemplateDocx());
    $("btnDownloadDocxTemplateInModal").addEventListener("click", () => window.QuizDocx?.downloadTemplateDocx());

    $("btnAddBuilderQuestion").addEventListener("click", () => {
      syncBuilderDomToState();
      state.builderQuestions.push(makeBlankQuestion());
      renderBuilderQuestions();
    });
    $("formQuizBuilder").addEventListener("submit", handleSaveBuilderQuiz);
    $("btnExportBuilderDocx").addEventListener("click", () => {
      syncBuilderDomToState();
      if (!window.QuizDocx) return;
      window.QuizDocx.downloadQuizDocx({
        title: $("builderQuizTitle").value.trim() || "Naskah Soal Kuis",
        subjectLabel: $("builderQuizSubject").value.trim() || "Umum",
        gradeLevel: $("builderQuizGrade").value.trim() || "Semua Kelas",
        questions: state.builderQuestions
      }, true);
      showToast("Naskah soal Word (.docx) diunduh.");
    });

    // Word File Dropzone & File Input
    const dz = $("docxDropzone");
    if (dz) {
      dz.addEventListener("dragover", e => { e.preventDefault(); dz.classList.add("is-dragover"); });
      dz.addEventListener("dragleave", () => dz.classList.remove("is-dragover"));
      dz.addEventListener("drop", e => {
        e.preventDefault();
        dz.classList.remove("is-dragover");
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) handleDocxFileSelected(f);
      });
    }
    $("inputDocxFile").addEventListener("change", e => {
      const f = e.target.files && e.target.files[0];
      if (f) handleDocxFileSelected(f);
    });
    $("inputDocxKeyFile").addEventListener("change", async e => {
      const f = e.target.files && e.target.files[0];
      if (!f || !state.docxDraft || !window.QuizDocx) return;
      try {
        const keyMap = await window.QuizDocx.extractAnswerKeysFromDocxFile(f);
        const cnt = applyKeyMapToList(state.docxDraft.questions, keyMap);
        renderDocxDraftPreview();
        showToast(cnt > 0 ? `${cnt} kunci jawaban dipasangkan dari file Word!` : "Tidak ditemukan pola kunci A-E pada file tersebut.");
      } catch (err) {
        showToast("Gagal membaca file kunci Word.");
      }
    });
    $("btnApplyDocxPreviewKeys").addEventListener("click", () => {
      if (!state.docxDraft || !window.QuizDocx) return;
      const keyMap = window.QuizDocx.parseBulkAnswerKeyText($("inputDocxBulkKeys").value);
      const cnt = applyKeyMapToList(state.docxDraft.questions, keyMap);
      renderDocxDraftPreview();
      showToast(cnt > 0 ? `${cnt} kunci jawaban berhasil dipasangkan!` : "Format kunci belum dikenali. Contoh: 1.B 2.C 3.A atau BCADE.");
    });
    $("btnConfirmDocxImport").addEventListener("click", confirmDocxImportToBuilder);

    // Bulk Keys inside Builder & Quick Text Import
    $("btnOpenBulkKeyModal").addEventListener("click", () => {
      $("textareaBulkKeys").value = "";
      openModal("modalBulkKey");
    });
    $("btnApplyBuilderBulkKeys").addEventListener("click", () => {
      if (!window.QuizDocx) return;
      syncBuilderDomToState();
      const keyMap = window.QuizDocx.parseBulkAnswerKeyText($("textareaBulkKeys").value);
      const cnt = applyKeyMapToList(state.builderQuestions, keyMap);
      closeModal("modalBulkKey");
      renderBuilderQuestions();
      showToast(cnt > 0 ? `${cnt} kunci soal berhasil diperbarui!` : "Format kunci tidak dikenali.");
    });
    $("btnOpenQuickImport").addEventListener("click", () => openModal("modalQuickImport"));
    $("btnApplyQuickImport").addEventListener("click", applyQuickTextImport);

    // Live Room Controls & Exports
    $("formCreateRoomSettings").addEventListener("submit", handleCreateRoomSubmit);
    $("selectActiveLiveRoom").addEventListener("change", e => {
      state.activeTeacherPin = e.target.value;
      fetchActiveTeacherRoomDetail();
    });

    $("btnCopyRoomLink").addEventListener("click", async () => {
      if (!state.activeTeacherPin) return;
      const link = buildJoinLink(state.activeTeacherPin);
      try {
        await navigator.clipboard.writeText(link);
        showToast("Link disalin: " + link);
      } catch (e) {
        showToast(link);
      }
    });
    $("btnCopyRoomPin").addEventListener("click", async () => {
      if (!state.activeTeacherPin) return;
      try {
        await navigator.clipboard.writeText(state.activeTeacherPin);
        showToast("Kode " + state.activeTeacherPin + " disalin.");
      } catch (e) {}
    });
    $("btnEnlargeQrModal").addEventListener("click", () => {
      if (!state.activeTeacherPin || !window.QuizQR) return;
      const link = buildJoinLink(state.activeTeacherPin);
      $("bigQrModalSvgWrap").innerHTML = window.QuizQR.toSVG(link, { size: 300, margin: 3, label: "QR Ruang " + state.activeTeacherPin });
      $("bigQrModalPin").textContent = formatPinDisplay(state.activeTeacherPin);
      $("bigQrModalUrl").textContent = link;
      openModal("modalBigQr");
    });

    $("btnLiveSubArena").addEventListener("click", () => { state.liveSubTab = "arena"; renderActiveTeacherRoomDetail(); });
    $("btnLiveSubProctor").addEventListener("click", () => { state.liveSubTab = "proctor"; renderActiveTeacherRoomDetail(); });
    $("btnLiveSubResults").addEventListener("click", () => { state.liveSubTab = "results"; renderActiveTeacherRoomDetail(); });
    $("btnLiveSubAnalysis").addEventListener("click", () => { state.liveSubTab = "analysis"; renderActiveTeacherRoomDetail(); });

    $("btnLiveExportExcel").addEventListener("click", () => exportRoomToExcel(state.activeTeacherPin));
    $("btnLiveExportCsv").addEventListener("click", () => exportRoomToCsv(state.activeTeacherPin));
    $("btnLivePrintTable").addEventListener("click", () => {
      state.liveSubTab = "results";
      renderActiveTeacherRoomDetail();
      setTimeout(() => window.print(), 120);
    });
    $("btnLivePushToNilai").addEventListener("click", () => openPushToNilaiTpModal(state.activeTeacherPin));
    $("formPushNilaiTp").addEventListener("submit", handlePushToNilaiTpSubmit);

    // Close modals & Keyboard Shortcuts (Escape + A-E / 1-5 in arena)
    document.querySelectorAll("[data-close-modal]").forEach(btn => {
      btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close-modal")));
    });

    document.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        if (rkDropdown.menuEl && !rkDropdown.menuEl.hidden) {
          e.preventDefault();
          closeActiveDropdown();
          return;
        }
        const openModals = Array.from(document.querySelectorAll(".modal-backdrop:not([hidden])")).filter(m => m.id !== "modalProctorWarning");
        if (openModals.length > 0) {
          e.preventDefault();
          closeModal(openModals[openModals.length - 1].id);
          return;
        }
      }

      if (!$("viewStudentArena").hidden && $("arenaIntermissionCard").hidden && state.currentQuestion && !state.submittingAnswer) {
        const tag = (document.activeElement && document.activeElement.tagName) || "";
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        const q = state.currentQuestion;
        if (q.type === "mcq" || q.type === "tf") {
          const k = e.key.toUpperCase();
          const mapIdx = { "1": 0, "A": 0, "2": 1, "B": 1, "3": 2, "C": 2, "4": 3, "D": 3, "5": 4, "E": 4 };
          if (Object.prototype.hasOwnProperty.call(mapIdx, k)) {
            const idx = mapIdx[k];
            if (q.options && idx < q.options.length) {
              e.preventDefault();
              submitCurrentAnswer(idx, false);
            }
          }
        }
      }
    });
  }

  function handleInitialRoute() {
    const params = new URLSearchParams(window.location.search);
    const guideTeacherItem = $("guideTeacherItem");

    if (isTeacherRoute()) {
      document.title = "Studio Guru · RuangKuis · SMK Bina Bangsa";
      const sub = $("brandDomainSub");
      if (sub) sub.textContent = "Studio Guru · SMK Bina Bangsa";
      const brandLink = $("brandHomeLink");
      if (brandLink) brandLink.setAttribute("href", window.location.pathname || "/guru");
      if (guideTeacherItem) guideTeacherItem.hidden = false;
      openTeacherStudioView();
      return;
    }

    if (guideTeacherItem) guideTeacherItem.hidden = true;
    showView("viewStudentEntry");

    const pinParam = extractPinFromInput(params.get("pin") || params.get("code") || params.get("room") || "");
    if (pinParam) {
      $("inputJoinPin").value = pinParam;
      handlePinJoinAttempt(pinParam);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    loadLocalPreferences();
    renderHeroShowcase();
    bindEvents();
    enhanceAllDropdowns(document);
    handleInitialRoute();
  });
})();
