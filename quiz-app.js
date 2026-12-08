/**
 * Quiz Arena SMK Bina Bangsa (quiz.smkbinabangsa.biz.id)
 * Main Frontend Controller: Student Arena + ProctorGuard UI + Teacher Studio & Cloud DB
 */
(function () {
  "use strict";

  const API_URL = "/api/quiz";

  const LS_THEME = "BB_QUIZ_THEME_V1";
  const LS_SOUND = "BB_QUIZ_SOUND_V1";
  const LS_STUDENT = "BB_QUIZ_STUDENT_V1";
  const LS_TEACHER = "BB_QUIZ_TEACHER_V1";
  const LS_CONFIG = "BB_QUIZ_CONFIG_V1";
  const LS_RECEIPT_PREFIX = "BB_QUIZ_RECEIPT_";

  const SUBJECT_META = {
    editing_audio_video: { code: "EAV", label: "Editing Audio & Video (XI DKV)" },
    perangkat_lunak: { code: "PL", label: "Perangkat Lunak Desain (XI DKV)" },
    dkv_x: { code: "DKVX", label: "Dasar-Dasar DKV (X DKV)" }
  };

  const state = {
    mode: "student", // "student" | "teacher"
    theme: "light",
    soundOn: true,
    config: {
      shareDomainPref: "auto",
      googleClientId: ""
    },

    // Student state
    student: {
      email: "",
      playerId: "",
      sessionToken: "",
      name: "",
      classCode: "XI DKV 1",
      characterId: "raka-frame"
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
    submittingAnswer: false,
    studentPollTimer: null,
    countdownShownForPin: "",

    // QR scanner state
    qrStream: null,
    qrScanLoopId: null,

    // Teacher state
    teacher: {
      token: "",
      name: "Adrian Muthi, S.Kom"
    },
    teacherTab: "bank", // "bank" | "live" | "history"
    liveSubTab: "arena", // "arena" | "proctor" | "analysis"
    quizzes: [],
    roomsSummary: [],
    activeTeacherPin: "",
    activeRoomDetail: null,
    teacherPollTimer: null,
    builderQuestions: []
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
    if (state.config.shareDomainPref === "quiz_subdomain") {
      return "https://quiz.smkbinabangsa.biz.id";
    }
    return window.location.origin;
  }

  function buildJoinLink(pin) {
    const base = getShareBaseOrigin().replace(/\/+$/, "");
    return `${base}/?pin=${encodeURIComponent(pin)}`;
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
    }, 2600);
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
      btn.className = "btn btn-sm";
      btn.textContent = "Coba Lagi";
      btn.addEventListener("click", retryFn);
      el.appendChild(btn);
    }
    el.hidden = false;
  }

  let audioCtx = null;
  function playTone(kind) {
    if (!state.soundOn) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === "suspended") audioCtx.resume();

      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      if (kind === "lock") {
        osc.type = "triangle";
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.setValueAtTime(680, now + 0.06);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        osc.start(now);
        osc.stop(now + 0.19);
      } else if (kind === "tick") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(440, now);
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        osc.start(now);
        osc.stop(now + 0.13);
      } else if (kind === "go") {
        osc.type = "triangle";
        osc.frequency.setValueAtTime(784, now);
        gain.gain.setValueAtTime(0.16, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.start(now);
        osc.stop(now + 0.29);
      } else if (kind === "warn" || kind === "alarm") {
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(320, now);
        osc.frequency.setValueAtTime(240, now + 0.15);
        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
        osc.start(now);
        osc.stop(now + 0.38);
      }
    } catch (e) {}
  }

  function applyTheme(theme) {
    state.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    try {
      localStorage.setItem(LS_THEME, state.theme);
    } catch (e) {}
    const svg = $("iconThemeSvg");
    if (svg) {
      svg.innerHTML = state.theme === "dark"
        ? `<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line>`
        : `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>`;
    }
  }

  function applySoundUI() {
    const svg = $("iconSoundSvg");
    if (!svg) return;
    svg.innerHTML = state.soundOn
      ? `<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>`
      : `<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line>`;
  }

  // ==========================================================================
  // API CLIENT
  // ==========================================================================
  async function apiPost(payload) {
    const headers = { "Content-Type": "application/json" };
    if (state.teacher.token) {
      headers["X-Teacher-Token"] = state.teacher.token;
    }
    const res = await fetch(API_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({ status: "error", message: "Respons server tidak valid." }));
    if (!res.ok && data.status !== "locked") {
      const err = new Error(data.message || `Permintaan gagal (${res.status})`);
      err.httpStatus = res.status;
      err.payload = data;
      throw err;
    }
    return data;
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

  // ==========================================================================
  // MODAL HELPERS (FOCUS & ESCAPE ACCESSIBILITY R-32)
  // ==========================================================================
  let lastFocusedBeforeModal = null;

  function openModal(id) {
    const el = $(id);
    if (!el) return;
    lastFocusedBeforeModal = document.activeElement;
    el.hidden = false;
    const focusable = el.querySelector("input:not([type='hidden']), select, textarea, button");
    if (focusable) setTimeout(() => focusable.focus(), 20);
  }

  function closeModal(id) {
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
  // VIEW ROUTER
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

  function showView(viewId) {
    ALL_VIEWS.forEach(v => {
      const el = $(v);
      if (el) el.hidden = v !== viewId;
    });

    const isArena = viewId === "viewStudentArena";
    const topbar = $("appTopbar");
    if (topbar) topbar.hidden = isArena;

    if (!isArena && window.ProctorGuard && window.ProctorGuard.isArmed()) {
      window.ProctorGuard.disarm();
    }
    if (!isArena) {
      stopQuestionTimer();
    }

    const navStu = $("btnNavStudent");
    const navTea = $("btnNavTeacher");
    if (viewId === "viewTeacherStudio") {
      state.mode = "teacher";
      navTea.classList.add("btn-primary");
      navTea.setAttribute("aria-current", "page");
      navStu.classList.remove("btn-primary");
      navStu.removeAttribute("aria-current");
    } else {
      state.mode = "student";
      navStu.classList.add("btn-primary");
      navStu.setAttribute("aria-current", "page");
      navTea.classList.remove("btn-primary");
      navTea.removeAttribute("aria-current");
    }
  }

  // ==========================================================================
  // STUDENT GMAIL LOGIN & GOOGLE IDENTITY SERVICES
  // ==========================================================================
  function saveStudentLocal() {
    try {
      localStorage.setItem(LS_STUDENT, JSON.stringify(state.student));
    } catch (e) {}
  }

  function renderGmailAuthBar() {
    const loggedIn = Boolean(state.student.email && state.student.sessionToken);
    $("gmailStatusTitle").textContent = loggedIn ? "Terhubung dengan Akun Gmail" : "Belum Masuk Akun Gmail";
    $("gmailStatusEmail").textContent = loggedIn
      ? `${state.student.email}${state.student.name ? " (" + state.student.name + ")" : ""}`
      : "Wajib masuk Gmail sebelum bergabung ke ruang tunggu";
    $("btnOpenGmailModal").textContent = loggedIn ? "Ubah Email" : "Masuk dengan Gmail";
    $("btnOpenGmailModal").className = loggedIn ? "btn btn-sm" : "btn btn-sm btn-primary";
    $("btnLogoutGmail").hidden = !loggedIn;
  }

  function tryInitGoogleGsi() {
    const cid = String(state.config.googleClientId || "").trim();
    const wrap = $("googleGsiButtonWrap");
    if (!cid || !wrap) {
      if (wrap) wrap.hidden = true;
      return;
    }
    if (!document.getElementById("gsiClientScript")) {
      const sc = document.createElement("script");
      sc.id = "gsiClientScript";
      sc.src = "https://accounts.google.com/gsi/client";
      sc.async = true;
      sc.defer = true;
      sc.onload = () => renderGsiButton(cid);
      document.head.appendChild(sc);
    } else if (window.google && window.google.accounts && window.google.accounts.id) {
      renderGsiButton(cid);
    }
  }

  function renderGsiButton(clientId) {
    if (!window.google || !window.google.accounts || !window.google.accounts.id) return;
    const wrap = $("googleGsiButtonWrap");
    wrap.hidden = false;
    wrap.innerHTML = "";
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: async resp => {
        if (resp && resp.credential) {
          await completeStudentGmailLogin({ googleIdToken: resp.credential });
        }
      }
    });
    window.google.accounts.id.renderButton(wrap, {
      theme: "outline",
      size: "large",
      text: "signin_with",
      width: 320
    });
  }

  async function completeStudentGmailLogin(authPayload) {
    const btn = $("btnSubmitGmailLogin");
    if (btn) btn.disabled = true;
    try {
      const res = await apiPost({
        action: "student_gmail_login",
        ...authPayload
      });
      state.student.email = res.student.email;
      state.student.playerId = res.student.playerId;
      state.student.sessionToken = res.sessionToken;
      if (!state.student.name && res.student.suggestedName) {
        state.student.name = res.student.suggestedName.toUpperCase();
      }
      saveStudentLocal();
      renderGmailAuthBar();
      closeModal("modalGmailAuth");
      showToast("Berhasil masuk sebagai " + state.student.email);

      if (state.pendingPin) {
        openProfileCustomizationView(state.pendingPin);
      }
    } catch (err) {
      showToast(err.message || "Gagal memverifikasi Gmail.");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ==========================================================================
  // STUDENT PIN / QR / LINK JOIN & PROFILE CHARACTER PICKER
  // ==========================================================================
  async function handlePinJoinAttempt(rawVal) {
    const pin = extractPinFromInput(rawVal);
    if (!pin) {
      showToast("Masukkan 6 digit kode ruang yang valid dari Guru.");
      $("inputJoinPin").focus();
      return;
    }

    setGlobalBanner("Memeriksa kode ruang kuis " + pin + "...", false);
    try {
      const res = await fetch(`${API_URL}?action=room_lookup&pin=${encodeURIComponent(pin)}`);
      const data = await res.json();
      setGlobalBanner("");
      if (!res.ok || data.status !== "ok") {
        showToast(data.message || "Kode ruang tidak ditemukan.");
        return;
      }
      state.pendingPin = pin;
      state.room = data.room;

      if (!state.student.email || !state.student.sessionToken) {
        $("inputGmailAddress").value = state.student.email || "";
        openModal("modalGmailAuth");
        tryInitGoogleGsi();
        return;
      }

      openProfileCustomizationView(pin);
    } catch (err) {
      setGlobalBanner(
        "Gagal menghubungi server kuis: " + (err.message || "Periksa jaringan internet Anda."),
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
      const cls = window.BinaBangsaDB.canonicalClassCode
        ? window.BinaBangsaDB.canonicalClassCode(classCode)
        : classCode;
      const names = (db.students || [])
        .filter(s => s.status !== "keluar" && s.classCode === cls)
        .map(s => `<option value="${escapeHtml(s.name)}"></option>`)
        .join("");
      dl.innerHTML = names;
    } catch (e) {}
  }

  function openProfileCustomizationView(pin) {
    state.pendingPin = pin;
    $("profileRoomBadge").textContent = "RUANG " + formatPinDisplay(pin);
    if (state.room && state.room.quizTitle) {
      $("profileRoomSub").textContent = `${state.room.quizTitle} (${state.room.subjectLabel || "DKV"})`;
    }
    $("profileEmailTag").textContent = state.student.email;
    $("inputStudentName").value = state.student.name || "";
    $("selectStudentClass").value = state.student.classCode || "XI DKV 1";
    populateRosterDatalist($("selectStudentClass").value);

    renderCharacterPicker();
    updateProfileSelectedCharPreview();
    showView("viewStudentProfile");
  }

  function renderCharacterPicker() {
    const grid = $("charPickerGrid");
    if (!grid || !window.QuizCharacters) return;
    const list = window.QuizCharacters.list;
    grid.innerHTML = list
      .map(ch => {
        const active = ch.id === state.student.characterId;
        return (
          `<button type="button" class="char-tile" data-char-id="${escapeHtml(ch.id)}" aria-pressed="${active ? "true" : "false"}">` +
          window.QuizCharacters.renderSVG(ch.id, 54, true) +
          `<span class="char-tile-name">${escapeHtml(ch.name)}</span>` +
          `<span class="char-tile-role">${escapeHtml(ch.role)}</span>` +
          `</button>`
        );
      })
      .join("");

    grid.querySelectorAll(".char-tile").forEach(btn => {
      btn.addEventListener("click", () => {
        state.student.characterId = btn.getAttribute("data-char-id") || "raka-frame";
        saveStudentLocal();
        grid.querySelectorAll(".char-tile").forEach(b => {
          b.setAttribute("aria-pressed", b === btn ? "true" : "false");
        });
        updateProfileSelectedCharPreview();
      });
    });
  }

  function updateProfileSelectedCharPreview() {
    if (!window.QuizCharacters) return;
    const ch = window.QuizCharacters.get(state.student.characterId);
    $("profileBigAvatarBox").innerHTML = window.QuizCharacters.renderSVG(ch.id, 92, false);
    $("profileCharName").textContent = ch.name;
    $("profileCharRole").textContent = ch.role;
  }

  async function submitProfileAndEnterRoom(e) {
    if (e) e.preventDefault();
    const cleanName = $("inputStudentName").value.trim().replace(/\s+/g, " ");
    if (cleanName.length < 2) {
      showToast("Ketik nama lengkap Anda minimal 2 huruf.");
      $("inputStudentName").focus();
      return;
    }
    state.student.name = cleanName;
    state.student.classCode = $("selectStudentClass").value || "XI DKV 1";
    saveStudentLocal();

    const pin = state.pendingPin || state.activePin;
    const btn = $("btnSaveProfileAndJoin");
    btn.disabled = true;
    try {
      const actionName = state.activePin === pin && state.player ? "update_player_profile" : "join_room";
      const res = await apiPost({
        action: actionName,
        pin,
        sessionToken: state.student.sessionToken,
        name: state.student.name,
        classCode: state.student.classCode,
        characterId: state.student.characterId
      });
      state.activePin = pin;
      saveReceipt(pin, res.receiptToken);
      applyIncomingStudentSync(res, true);
    } catch (err) {
      showToast(err.message || "Gagal bergabung ke ruang tunggu.");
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
      msg.textContent = "Kamera tidak didukung di browser ini. Gunakan tombol Pilih Gambar QR atau tempel link di bawah.";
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
              const raw = codes[0].rawValue;
              const pin = extractPinFromInput(raw);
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
        msg.textContent = "Browser ini tidak memiliki pemindai QR bawaan. Gunakan Google Lens / Kamera HP langsung atau tempel link undangan di bawah.";
      }
    } catch (err) {
      msg.textContent = "Izin kamera ditolak atau tidak tersedia. Silakan tempel tautan ruang kuis di kolom bawah.";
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
      showToast("Pemindai gambar QR tidak tersedia di browser ini. Tempel link atau ketik 6 digit kode.");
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
  // STUDENT LOBBY, LIVE SYNC & ARENA GAMEPLAY
  // ==========================================================================
  function startStudentPolling() {
    stopStudentPolling();
    state.studentPollTimer = setInterval(async () => {
      if (state.mode !== "student" || !state.activePin || !state.student.sessionToken) return;
      try {
        const res = await apiPost({
          action: "player_sync",
          pin: state.activePin,
          sessionToken: state.student.sessionToken,
          receiptToken: loadReceipt(state.activePin)
        });
        saveReceipt(state.activePin, res.receiptToken);
        applyIncomingStudentSync(res, false);
      } catch (e) {}
    }, 2000);
  }

  function stopStudentPolling() {
    if (state.studentPollTimer) {
      clearInterval(state.studentPollTimer);
      state.studentPollTimer = null;
    }
  }

  function applyIncomingStudentSync(res, isInitialJoin) {
    const prevStatus = state.player ? state.player.status : "";
    state.room = res.room;
    state.player = res.player;
    if (Array.isArray(res.questions) && res.questions.length > 0) {
      state.questions = res.questions;
    }

    startStudentPolling();

    // 1. Kicked
    if (state.player.status === "kicked") {
      stopStudentPolling();
      state.activePin = "";
      showView("viewStudentEntry");
      showToast("Anda dikeluarkan dari ruang kuis oleh Guru.");
      return;
    }

    // 2. Locked by ProctorGuard / Teacher
    if (state.player.status === "locked") {
      closeModal("modalProctorWarning");
      renderStudentLockedView();
      showView("viewStudentLocked");
      return;
    }

    // If previously locked and teacher unlocked!
    if (prevStatus === "locked" && state.player.status === "playing") {
      showToast("Guru Pengawas telah membuka kunci layar Anda. Silakan lanjutkan dengan tertib.");
    }

    // 3. Finished or Room Ended
    if (state.player.status === "finished" || state.room.status === "ended") {
      state.questions = []; // Wipe questions from memory immediately!
      renderStudentFinishedView();
      showView("viewStudentFinished");
      return;
    }

    // 4. Waiting Room Lobby
    if (state.room.status === "lobby") {
      renderStudentLobbyView();
      showView("viewStudentLobby");
      return;
    }

    // 5. Room is LIVE -> Play 3-2-1 countdown once then enter Arena!
    if (state.room.status === "live") {
      if (state.inCountdown) {
        return;
      }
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
        // Keep HUD warning count fresh
        updateArenaHud();
      }
    }
  }

  function renderStudentLobbyView() {
    const r = state.room;
    const p = state.player;
    $("lobbyPinTag").textContent = "KODE: " + formatPinDisplay(r.pin);
    $("lobbyQuizHeading").textContent = r.quizTitle || "Ruang Kuis";
    $("lobbySubjectMeta").textContent = `${r.subjectLabel || "DKV"} | Pengajar: ${r.hostName || "Guru SMK Bina Bangsa"}`;
    $("lobbyMyAvatar").innerHTML = window.QuizCharacters.renderSVG(p.characterId, 48, false);
    $("lobbyMyName").textContent = p.name;
    $("lobbyMyClassAndEmail").textContent = `${p.classCode} (${p.email})`;

    const peers = Array.isArray(r.peers) ? r.peers : [];
    $("lobbyPeerCount").textContent = String(peers.length);
    const grid = $("studentLobbyPeersGrid");

    if (peers.length === 0) {
      grid.innerHTML = `<div class="empty-box" style="grid-column:1/-1;"><p style="margin:0;">Menunggu daftar peserta ruang tunggu...</p></div>`;
      return;
    }

    grid.innerHTML = peers
      .map(peer => {
        const isMe = peer.playerId === p.playerId;
        return (
          `<div class="peer-card ${isMe ? "is-me" : ""}">` +
          window.QuizCharacters.renderSVG(peer.characterId, 44, true) +
          `<div class="peer-meta">` +
          `<div class="peer-name">${escapeHtml(peer.name)}${isMe ? " (Kamu)" : ""}</div>` +
          `<div class="peer-class">${escapeHtml(peer.classCode)}</div>` +
          `</div>` +
          `</div>`
        );
      })
      .join("");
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
    }, 850);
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
        document.body.classList.toggle("proctor-curtain-on", concealed);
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
        const rem = Math.max(0, maxW - w);
        $("proctorWarnCounterTag").textContent = `PERINGATAN PENGAWAS ${w} / ${maxW}`;
        $("proctorWarnReasonText").textContent = `Terdeteksi: ${incident.label}`;
        $("proctorWarnRemainingText").textContent = rem > 0
          ? `Tersisa ${rem} kesempatan peringatan lagi sebelum layar ujian dikunci otomatis.`
          : `Ini adalah peringatan terakhir! Pelanggaran berikutnya akan langsung mengunci layar ujian Anda.`;
        openModal("modalProctorWarning");
      }
    } catch (e) {}
  }

  function updateArenaHud() {
    if (!state.player || !state.room) return;
    $("arenaAvatarMini").innerHTML = window.QuizCharacters.renderSVG(state.player.characterId, 40, true);
    $("arenaPlayerName").textContent = state.player.name;
    $("arenaPlayerClass").textContent = state.player.classCode;

    const w = Number(state.player.warningCount || 0);
    const maxW = Number(state.player.maxWarnings ?? 2);
    const pTag = $("arenaProctorTag");
    pTag.textContent = `Pengawas: ${w}/${maxW} Peringatan`;
    pTag.className = w === 0 ? "tag tag-success" : (w >= maxW ? "tag tag-danger" : "tag tag-warning");
  }

  function getShapeIconSvg(idx) {
    switch (idx % 4) {
      case 0: // Triangle
        return `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="12,3 22,20 2,20"/></svg>`;
      case 1: // Diamond
        return `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="12,2 22,12 12,22 2,12"/></svg>`;
      case 2: // Circle
        return `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="9"/></svg>`;
      default: // Square
        return `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>`;
    }
  }

  function renderNextUnansweredQuestion() {
    stopQuestionTimer();
    updateArenaHud();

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
    const totalQ = state.questions.length;
    $("arenaProgressTag").textContent = `Soal ${qNum} / ${totalQ}`;

    const typeLabels = {
      mcq: "Pilihan Ganda",
      multi: "Pilihan Kompleks (Pilih Lebih dari Satu)",
      tf: "Benar atau Salah",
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

      const classes = ["buzzer-a", "buzzer-b", "buzzer-c", "buzzer-d"];
      const letters = ["A", "B", "C", "D", "E"];
      optGrid.innerHTML = (nextQ.options || [])
        .map((optText, idx) => {
          const cls = classes[idx % classes.length];
          const roleAttr = nextQ.type === "multi" ? `role="checkbox" aria-checked="false"` : "";
          return (
            `<button type="button" class="buzzer-btn ${cls}" data-opt-idx="${idx}" ${roleAttr}>` +
            `<span class="buzzer-shape">${getShapeIconSvg(idx)}</span>` +
            `<span><strong class="mono">${letters[idx] || idx + 1}.</strong> ${escapeHtml(optText)}</span>` +
            `</button>`
          );
        })
        .join("");

      optGrid.querySelectorAll(".buzzer-btn").forEach(btn => {
        btn.addEventListener("click", () => {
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
            submitCurrentAnswer(idx, false);
          }
        });
      });
    }

    // Start millisecond question countdown
    const sec = Math.max(5, Number(nextQ.timeLimitSec) || 30);
    state.questionStartedAt = Date.now();
    state.questionDeadlineAt = state.questionStartedAt + sec * 1000;
    $("arenaTimerBadge").textContent = sec + "d";
    $("arenaTimerFill").style.width = "100%";

    state.questionTimerId = setInterval(() => {
      const remMs = Math.max(0, state.questionDeadlineAt - Date.now());
      const remSec = Math.ceil(remMs / 1000);
      const pct = Math.max(0, Math.min(100, (remMs / (sec * 1000)) * 100));
      $("arenaTimerBadge").textContent = remSec + "d";
      $("arenaTimerFill").style.width = pct.toFixed(1) + "%";
      if (remMs <= 0) {
        stopQuestionTimer();
        submitCurrentAnswer(nextQ.type === "multi" ? Array.from(state.multiSelection) : "", true);
      }
    }, 120);
  }

  function stopQuestionTimer() {
    if (state.questionTimerId) {
      clearInterval(state.questionTimerId);
      state.questionTimerId = null;
    }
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

    // Disable option buttons while locking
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
      playTone("lock");

      if (timedOut) {
        showToast("Waktu soal habis, lanjut ke soal berikutnya.");
      } else if (res.feedback && res.feedback.mode === "arena_points") {
        showToast(res.feedback.isCorrect ? `+${res.feedback.pointsEarned} Poin!` : "Jawaban terkunci.");
      } else {
        showToast("Jawaban berhasil dikunci.");
      }

      $("btnSubmitMultiChoice").disabled = false;
      $("btnSubmitShortAnswer").disabled = false;

      if (state.player.status === "finished") {
        state.questions = [];
        renderStudentFinishedView();
        showView("viewStudentFinished");
      } else {
        setTimeout(() => renderNextUnansweredQuestion(), 320);
      }
    } catch (err) {
      state.submittingAnswer = false;
      $("arenaOptionsGrid").querySelectorAll("button").forEach(b => (b.disabled = false));
      $("btnSubmitMultiChoice").disabled = false;
      $("btnSubmitShortAnswer").disabled = false;
      showToast(err.message || "Gagal mengirim jawaban. Mencoba ulang...");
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
      p.lockReason || "Sistem mendeteksi pelanggaran keluar layar melebihi batas maksimal 2 kali peringatan.";
    $("lockedStudentMeta").textContent = `${p.name || state.student.name} | ${p.classCode || state.student.classCode} | ${p.email || state.student.email} | Total Pelanggaran: ${p.warningCount || 3}x`;
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }

  function renderStudentFinishedView() {
    const p = state.player || {};
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    $("finishedAvatarBox").innerHTML = window.QuizCharacters.renderSVG(p.characterId || state.student.characterId, 84, false);
    $("finishedReceiptBadge").textContent = "KODE BUKTI: " + (p.receiptCode || "TERSIMPAN");
    $("finishedStudentInfo").textContent = `${p.name || state.student.name} (${p.classCode || state.student.classCode}) | ${p.email || state.student.email}`;
    $("finishedAnsweredStat").textContent = `${p.answeredCount || 0} / ${p.totalQuestions || 0}`;
    $("finishedWarningStat").textContent = `${p.warningCount || 0} Peringatan`;

    const scoreCard = $("finishedScoreCard");
    if (typeof p.academicScore === "number") {
      scoreCard.hidden = false;
      $("finishedScoreValue").textContent = String(p.academicScore);
    } else {
      scoreCard.hidden = true;
    }
  }

  // ==========================================================================
  // TEACHER STUDIO AUTH, QUIZ BANK & QUESTION BUILDER
  // ==========================================================================
  function checkExistingPortalTeacherSession() {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_TEACHER) || "null");
      if (saved && saved.token) {
        state.teacher.token = saved.token;
        state.teacher.name = saved.name || "Adrian Muthi, S.Kom";
        return true;
      }
      const nexusSess = JSON.parse(localStorage.getItem("BB_NEXUS_SESSION_V1") || "null");
      if (nexusSess && nexusSess.role === "teacher") {
        state.teacher.name = nexusSess.name || "Adrian Muthi, S.Kom";
        return "auto_pin";
      }
      if (localStorage.getItem("dkv_absensi_v2_auth") === "true") {
        return "auto_pin";
      }
    } catch (e) {}
    return false;
  }

  async function openTeacherStudioView() {
    showView("viewTeacherStudio");
    const status = checkExistingPortalTeacherSession();
    if (status === "auto_pin" && !state.teacher.token) {
      try {
        const res = await apiPost({
          action: "teacher_login",
          pin: "201023",
          teacherName: state.teacher.name
        });
        state.teacher.token = res.teacherToken;
        localStorage.setItem(LS_TEACHER, JSON.stringify({ token: res.teacherToken, name: state.teacher.name }));
      } catch (e) {}
    }

    if (!state.teacher.token) {
      $("teacherPinGateCard").hidden = false;
      $("teacherWorkspace").hidden = true;
      return;
    }

    $("teacherPinGateCard").hidden = true;
    $("teacherWorkspace").hidden = false;
    $("teacherWelcomeSub").textContent = `Pengajar Aktif: ${state.teacher.name} | Kunci jawaban dienkripsi AES-256 di server`;
    await loadTeacherOverview();
  }

  async function handleTeacherPinSubmit(e) {
    e.preventDefault();
    const name = $("inputTeacherName").value.trim() || "Adrian Muthi, S.Kom";
    const pin = $("inputTeacherPin").value.trim();
    try {
      const res = await apiPost({
        action: "teacher_login",
        pin,
        teacherName: name
      });
      state.teacher.token = res.teacherToken;
      state.teacher.name = res.teacherName;
      localStorage.setItem(LS_TEACHER, JSON.stringify({ token: res.teacherToken, name: res.teacherName }));
      $("inputTeacherPin").value = "";
      $("teacherPinGateCard").hidden = true;
      $("teacherWorkspace").hidden = false;
      await loadTeacherOverview();
    } catch (err) {
      showToast(err.message || "PIN Guru salah.");
    }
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
    setGlobalBanner("Memuat bank soal dan database ruang kuis Guru...", false);
    try {
      const res = await apiPost({ action: "teacher_overview" });
      setGlobalBanner("");
      state.quizzes = Array.isArray(res.quizzes) ? res.quizzes : [];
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
        state.teacher.token = "";
        localStorage.removeItem(LS_TEACHER);
        $("teacherPinGateCard").hidden = false;
        $("teacherWorkspace").hidden = true;
        setGlobalBanner("");
        return;
      }
      setGlobalBanner("Gagal memuat data Studio Guru: " + err.message, true, loadTeacherOverview);
    }
  }

  function renderQuizBankCards() {
    const box = $("quizBankContainer");
    if (!box) return;
    if (state.quizzes.length === 0) {
      box.innerHTML = `<div class="empty-box" style="grid-column:1/-1;"><h3>Bank Soal Masih Kosong</h3><p>Tekan tombol + Buat Kuis Baru di kanan atas untuk membuat kuis pertama Anda.</p></div>`;
      return;
    }

    box.innerHTML = state.quizzes
      .map(q => {
        const qCount = (q.questions || []).length;
        return (
          `<article class="quiz-bank-card">` +
          `<div>` +
          `<div style="display:flex; justify-content:space-between; gap:8px; align-items:center; margin-bottom:8px;">` +
          `<span class="tag">${escapeHtml(q.subjectLabel || q.subjectKey)}</span>` +
          `<span class="tag mono">${qCount} Soal</span>` +
          `</div>` +
          `<h3 style="margin:0 0 6px; font-size:17.5px; line-height:1.35;">${escapeHtml(q.title)}</h3>` +
          `<p style="margin:0; font-size:13px; color:var(--ink-muted);">${escapeHtml(q.description || "Siap dijalankan di ruang tunggu kelas.")}</p>` +
          `</div>` +
          `<div style="display:flex; gap:8px; flex-wrap:wrap; padding-top:10px; border-top:1px solid var(--border);">` +
          `<button type="button" class="btn btn-primary btn-sm" data-host-quiz="${escapeHtml(q.id)}" style="flex:1;">Buka Ruang Live</button>` +
          `<button type="button" class="btn btn-sm" data-edit-quiz="${escapeHtml(q.id)}">Edit Soal</button>` +
          `<button type="button" class="btn btn-sm" data-dup-quiz="${escapeHtml(q.id)}">Duplikat</button>` +
          `<button type="button" class="btn btn-sm" data-del-quiz="${escapeHtml(q.id)}">Hapus</button>` +
          `</div>` +
          `</article>`
        );
      })
      .join("");

    box.querySelectorAll("[data-host-quiz]").forEach(b => {
      b.addEventListener("click", () => openCreateRoomModal(b.getAttribute("data-host-quiz")));
    });
    box.querySelectorAll("[data-edit-quiz]").forEach(b => {
      b.addEventListener("click", () => openQuizBuilderModal(b.getAttribute("data-edit-quiz")));
    });
    box.querySelectorAll("[data-dup-quiz]").forEach(b => {
      b.addEventListener("click", () => duplicateQuiz(b.getAttribute("data-dup-quiz")));
    });
    box.querySelectorAll("[data-del-quiz]").forEach(b => {
      b.addEventListener("click", () => deleteQuiz(b.getAttribute("data-del-quiz")));
    });
  }

  // --------------------------------------------------------------------------
  // FULL QUESTION BUILDER & BULK IMPORTER
  // --------------------------------------------------------------------------
  function makeBlankQuestion(num) {
    return {
      id: "q_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      type: "mcq",
      prompt: "",
      codeSnippet: "",
      options: ["", "", "", ""],
      correctIndex: 0,
      correctIndices: [0],
      acceptedAnswers: [""],
      timeLimitSec: 30,
      points: 1000,
      explanation: ""
    };
  }

  function openQuizBuilderModal(quizId) {
    const existing = quizId ? state.quizzes.find(x => x.id === quizId) : null;
    $("builderQuizId").value = existing ? existing.id : "";
    $("builderQuizTitle").value = existing ? existing.title : "";
    $("builderQuizSubject").value = existing ? existing.subjectKey : "editing_audio_video";
    $("builderQuizDesc").value = existing ? existing.description || "" : "";

    state.builderQuestions = existing && Array.isArray(existing.questions) && existing.questions.length
      ? JSON.parse(JSON.stringify(existing.questions))
      : [makeBlankQuestion(1)];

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
    wrap.innerHTML = state.builderQuestions
      .map((q, idx) => {
        const letters = ["A", "B", "C", "D"];
        let answerControlsHtml = "";

        if (q.type === "short") {
          answerControlsHtml =
            `<div class="field-group">` +
            `<label class="field-label" for="bq_short_${idx}">Kunci Jawaban Teks Tepat (pisahkan dengan koma jika ada sinonim)</label>` +
            `<input type="text" id="bq_short_${idx}" class="input" data-bq-short value="${escapeHtml((q.acceptedAnswers || []).join(", "))}" placeholder="Contoh: T, Opacity" />` +
            `</div>`;
        } else if (q.type === "tf") {
          const cIdx = Number(q.correctIndex || 0);
          answerControlsHtml =
            `<div style="display:flex; gap:18px; align-items:center;">` +
            `<label style="display:flex; align-items:center; gap:6px; font-weight:700;"><input type="radio" name="bq_correct_${idx}" value="0" ${cIdx === 0 ? "checked" : ""}/> Kunci: Benar</label>` +
            `<label style="display:flex; align-items:center; gap:6px; font-weight:700;"><input type="radio" name="bq_correct_${idx}" value="1" ${cIdx === 1 ? "checked" : ""}/> Kunci: Salah</label>` +
            `</div>`;
        } else {
          const opts = Array.isArray(q.options) && q.options.length >= 2 ? q.options : ["", "", "", ""];
          while (opts.length < 4) opts.push("");
          answerControlsHtml = opts
            .slice(0, 4)
            .map((optVal, oIdx) => {
              const isMulti = q.type === "multi";
              const checked = isMulti
                ? (q.correctIndices || []).includes(oIdx)
                : Number(q.correctIndex || 0) === oIdx;
              const selectorInput = isMulti
                ? `<input type="checkbox" name="bq_multi_${idx}" value="${oIdx}" ${checked ? "checked" : ""} aria-label="Tandai opsi ${letters[oIdx]} benar" style="width:20px; height:20px;"/>`
                : `<input type="radio" name="bq_correct_${idx}" value="${oIdx}" ${checked ? "checked" : ""} aria-label="Tandai opsi ${letters[oIdx]} benar" style="width:20px; height:20px;"/>`;
              return (
                `<div class="builder-opt-row">` +
                `<span class="tag mono">${letters[oIdx]}</span>` +
                `<input type="text" class="input" data-bq-opt="${oIdx}" value="${escapeHtml(optVal)}" placeholder="Teks pilihan ${letters[oIdx]}" aria-label="Pilihan ${letters[oIdx]} Soal ${idx + 1}" />` +
                `<label style="display:flex; align-items:center; gap:5px; font-size:12px; font-weight:700;">${selectorInput} Kunci</label>` +
                `</div>`
              );
            })
            .join("");
        }

        return (
          `<div class="builder-q-card" data-q-idx="${idx}">` +
          `<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">` +
          `<strong class="mono" style="font-size:14px;">Pertanyaan #${idx + 1}</strong>` +
          `<div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">` +
          `<label class="sr-only" for="bq_type_${idx}">Tipe Soal</label>` +
          `<select id="bq_type_${idx}" class="select" data-bq-type style="width:auto; min-height:38px; padding:5px 10px; font-size:13px;">` +
          `<option value="mcq" ${q.type === "mcq" ? "selected" : ""}>Pilihan Ganda (1 Kunci)</option>` +
          `<option value="multi" ${q.type === "multi" ? "selected" : ""}>Pilihan Kompleks (Multi Kunci)</option>` +
          `<option value="tf" ${q.type === "tf" ? "selected" : ""}>Benar / Salah</option>` +
          `<option value="short" ${q.type === "short" ? "selected" : ""}>Isian Singkat</option>` +
          `</select>` +
          `<label class="sr-only" for="bq_time_${idx}">Durasi Detik</label>` +
          `<select id="bq_time_${idx}" class="select" data-bq-time style="width:auto; min-height:38px; padding:5px 10px; font-size:13px;">` +
          [15, 20, 25, 30, 45, 60, 90, 120]
            .map(s => `<option value="${s}" ${Number(q.timeLimitSec || 30) === s ? "selected" : ""}>${s} detik</option>`)
            .join("") +
          `</select>` +
          `<input type="number" class="input mono" data-bq-pts value="${Number(q.points || 1000)}" min="100" max="5000" step="100" style="width:96px; min-height:38px; padding:5px 8px; font-size:13px;" aria-label="Bobot poin soal ${idx + 1}" />` +
          (state.builderQuestions.length > 1
            ? `<button type="button" class="btn btn-sm" data-bq-remove="${idx}">Hapus</button>`
            : "") +
          `</div>` +
          `</div>` +
          `<label class="sr-only" for="bq_prompt_${idx}">Teks pertanyaan ${idx + 1}</label>` +
          `<textarea id="bq_prompt_${idx}" class="textarea" data-bq-prompt placeholder="Tulis kalimat pertanyaan di sini..." style="min-height:68px;">${escapeHtml(q.prompt)}</textarea>` +
          answerControlsHtml +
          `<label class="sr-only" for="bq_exp_${idx}">Pembahasan Guru soal ${idx + 1}</label>` +
          `<input type="text" id="bq_exp_${idx}" class="input" data-bq-exp value="${escapeHtml(q.explanation || "")}" placeholder="Catatan pembahasan (hanya terlihat oleh Guru, tidak pernah dikirim ke siswa)" style="font-size:13px;" />` +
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

    wrap.querySelectorAll("[data-bq-remove]").forEach(btn => {
      btn.addEventListener("click", () => {
        syncBuilderDomToState();
        const rIdx = Number(btn.getAttribute("data-bq-remove"));
        state.builderQuestions.splice(rIdx, 1);
        renderBuilderQuestions();
      });
    });
  }

  async function handleSaveBuilderQuiz(e) {
    e.preventDefault();
    syncBuilderDomToState();
    const title = $("builderQuizTitle").value.trim();
    const subjKey = $("builderQuizSubject").value;
    const desc = $("builderQuizDesc").value.trim();

    if (!title) {
      showToast("Judul kuis wajib diisi.");
      return;
    }

    for (let i = 0; i < state.builderQuestions.length; i++) {
      const q = state.builderQuestions[i];
      if (!String(q.prompt || "").trim()) {
        showToast(`Teks pertanyaan nomor ${i + 1} belum diisi.`);
        return;
      }
      if ((q.type === "mcq" || q.type === "multi") && q.options.some(o => !String(o || "").trim())) {
        showToast(`Lengkapi keempat pilihan jawaban A sampai D pada soal nomor ${i + 1}.`);
        return;
      }
      if (q.type === "short" && (!q.acceptedAnswers || q.acceptedAnswers.length === 0)) {
        showToast(`Isi minimal satu kunci jawaban teks pada soal nomor ${i + 1}.`);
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
          subjectKey: subjKey,
          subjectLabel: (SUBJECT_META[subjKey] && SUBJECT_META[subjKey].label) || "DKV",
          description: desc,
          questions: state.builderQuestions
        }
      });
      closeModal("modalQuizBuilder");
      showToast("Kuis beserta kunci jawaban terenkripsi berhasil disimpan.");
      await loadTeacherOverview();
    } catch (err) {
      showToast(err.message || "Gagal menyimpan kuis.");
    } finally {
      btn.disabled = false;
    }
  }

  function applyQuickTextImport() {
    const raw = $("textareaBulkQuestions").value.trim();
    if (!raw) {
      showToast("Tempel teks soal terlebih dahulu.");
      return;
    }
    syncBuilderDomToState();
    const blocks = raw.split(/\n\s*\n+/).map(b => b.trim()).filter(Boolean);
    let added = 0;

    blocks.forEach(block => {
      const lines = block.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      if (lines.length < 3) return;
      const prompt = lines[0].replace(/^\d+[\.\)]\s*/, "").trim();
      const opts = ["", "", "", ""];
      let keyIdx = 0;

      lines.slice(1).forEach(line => {
        const optM = line.match(/^([A-D])[\.\)]\s*(.+)$/i);
        if (optM) {
          const li = optM[1].toUpperCase().charCodeAt(0) - 65;
          opts[li] = optM[2].trim();
          return;
        }
        const keyM = line.match(/^(?:KUNCI|JAWABAN|ANSWER)\s*[:=]\s*([A-D])/i);
        if (keyM) {
          keyIdx = keyM[1].toUpperCase().charCodeAt(0) - 65;
        }
      });

      if (prompt && opts.filter(Boolean).length >= 2) {
        const q = makeBlankQuestion(state.builderQuestions.length + 1);
        q.prompt = prompt;
        q.options = opts.map((o, idx) => o || `Pilihan ${String.fromCharCode(65 + idx)}`);
        q.correctIndex = keyIdx;
        state.builderQuestions.push(q);
        added++;
      }
    });

    if (added === 0) {
      showToast("Format soal tidak dikenali. Gunakan baris pertanyaan, A. B. C. D., dan KUNCI: A.");
      return;
    }
    // Remove initial blank placeholder if empty
    if (state.builderQuestions.length > added && !state.builderQuestions[0].prompt.trim()) {
      state.builderQuestions.shift();
    }
    $("textareaBulkQuestions").value = "";
    closeModal("modalQuickImport");
    renderBuilderQuestions();
    showToast(`${added} soal berhasil diimpor ke editor.`);
  }

  async function duplicateQuiz(quizId) {
    const src = state.quizzes.find(x => x.id === quizId);
    if (!src) return;
    try {
      await apiPost({
        action: "teacher_save_quiz",
        quiz: {
          ...src,
          id: "quiz_" + Date.now().toString(36),
          title: src.title + " (Salinan)"
        }
      });
      showToast("Kuis berhasil diduplikat.");
      await loadTeacherOverview();
    } catch (err) {
      showToast(err.message);
    }
  }

  async function deleteQuiz(quizId) {
    const src = state.quizzes.find(x => x.id === quizId);
    if (!src) return;
    if (!window.confirm(`Hapus kuis "${src.title}" dari Bank Soal?`)) return;
    try {
      await apiPost({ action: "teacher_delete_quiz", quizId });
      showToast("Kuis dihapus.");
      await loadTeacherOverview();
    } catch (err) {
      showToast(err.message);
    }
  }

  // --------------------------------------------------------------------------
  // TEACHER CREATE LIVE ROOM, PROJECTOR LOBBY & ANTI-CHEAT PROCTOR TABLE
  // --------------------------------------------------------------------------
  function openCreateRoomModal(quizId) {
    const q = state.quizzes.find(x => x.id === quizId);
    if (!q) return;
    $("createRoomQuizId").value = q.id;
    $("createRoomQuizSubtitle").textContent = `${q.title} (${q.questions.length} soal)`;
    openModal("modalCreateRoom");
  }

  async function handleCreateRoomSubmit(e) {
    e.preventDefault();
    const quizId = $("createRoomQuizId").value;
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
          maxWarnings: Number($("selectMaxWarnings").value),
          startImmediately: $("selectRoomStartMode").value === "immediate"
        }
      });
      closeModal("modalCreateRoom");
      state.activeTeacherPin = res.room.pin;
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
    state.teacherPollTimer = setInterval(() => {
      if (state.mode === "teacher" && state.teacherTab === "live" && state.activeTeacherPin) {
        fetchActiveTeacherRoomDetail();
      }
    }, 2000);
  }

  function stopTeacherLivePolling() {
    if (state.teacherPollTimer) {
      clearInterval(state.teacherPollTimer);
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
        const st = r.status === "lobby" ? "Ruang Tunggu" : (r.status === "live" ? "Sedang Berlangsung" : "Selesai");
        return `<option value="${escapeHtml(r.pin)}" ${r.pin === state.activeTeacherPin ? "selected" : ""}>PIN ${formatPinDisplay(r.pin)} - ${escapeHtml(r.quizTitle)} (${st})</option>`;
      })
      .join("");

    fetchActiveTeacherRoomDetail();
  }

  async function fetchActiveTeacherRoomDetail() {
    if (!state.activeTeacherPin) return;
    try {
      const res = await apiPost({
        action: "teacher_room_detail",
        pin: state.activeTeacherPin
      });
      state.activeRoomDetail = res;
      renderActiveTeacherRoomDetail();
    } catch (e) {}
  }

  function renderActiveTeacherRoomDetail() {
    const detail = state.activeRoomDetail;
    if (!detail || !detail.room) return;
    const r = detail.room;
    const players = detail.players || [];

    const joinUrl = buildJoinLink(r.pin);
    $("hostJoinDomainLabel").textContent = joinUrl.replace(/^https?:\/\//, "").split("?")[0];
    $("hostBigPinDisplay").textContent = formatPinDisplay(r.pin);
    $("hostQuizTitleDisplay").textContent = `${r.quizTitle} (${r.questionCount} Soal)`;

    const stTag = $("hostRoomStatusTag");
    if (r.status === "lobby") {
      stTag.textContent = "RUANG TUNGGU TERBUKA";
      stTag.className = "tag tag-warning";
    } else if (r.status === "live") {
      stTag.textContent = "KUIS SEDANG BERLANGSUNG";
      stTag.className = "tag tag-success";
    } else {
      stTag.textContent = "SESI KUIS SELESAI";
      stTag.className = "tag";
    }

    $("hostRoomSecurityTag").textContent =
      r.settings && r.settings.strictNoReveal !== false
        ? `Mode Ketat Anti-Bocor | Maks ${r.settings.maxWarnings ?? 2}x Peringatan`
        : `Mode Arena Poin | Maks ${r.settings.maxWarnings ?? 2}x Peringatan`;

    // Render crisp vector SVG QR Code
    if (window.QuizQR) {
      $("hostQrSvgContainer").innerHTML = window.QuizQR.toSVG(joinUrl, {
        size: 148,
        margin: 2,
        label: "Kode QR Masuk Ruang " + r.pin
      });
    }

    // Primary Room Action Buttons
    const ctrlBox = $("teacherRoomPrimaryControls");
    if (r.status === "lobby") {
      ctrlBox.innerHTML = `<button type="button" class="btn btn-success btn-lg" id="btnHostStartQuiz">Mulai Kuis Sekarang (${players.length} Peserta)</button>`;
      $("btnHostStartQuiz").addEventListener("click", () => sendTeacherRoomControl("start_room"));
    } else if (r.status === "live") {
      ctrlBox.innerHTML = `<button type="button" class="btn btn-danger" id="btnHostEndQuiz">Akhiri Sesi Kuis</button>`;
      $("btnHostEndQuiz").addEventListener("click", () => {
        if (window.confirm("Akhiri sesi kuis untuk seluruh peserta sekarang?")) {
          sendTeacherRoomControl("end_room");
        }
      });
    } else {
      ctrlBox.innerHTML = `<button type="button" class="btn" id="btnHostReopenQuiz">Buka Kembali Sesi</button>`;
      $("btnHostReopenQuiz").addEventListener("click", () => sendTeacherRoomControl("reopen_room"));
    }

    const lockedCount = players.filter(p => p.status === "locked").length;
    $("liveCountTotal").textContent = String(players.length);
    $("liveCountLocked").textContent = String(lockedCount);
    $("btnLiveSubProctor").className =
      state.liveSubTab === "proctor"
        ? "btn btn-sm btn-primary"
        : (lockedCount > 0 ? "btn btn-sm btn-danger" : "btn btn-sm");
    $("btnLiveSubArena").className = state.liveSubTab === "arena" ? "btn btn-sm btn-primary" : "btn btn-sm";
    $("btnLiveSubAnalysis").className = state.liveSubTab === "analysis" ? "btn btn-sm btn-primary" : "btn btn-sm";

    $("liveSubPanelArena").hidden = state.liveSubTab !== "arena";
    $("liveSubPanelProctor").hidden = state.liveSubTab !== "proctor";
    $("liveSubPanelAnalysis").hidden = state.liveSubTab !== "analysis";

    if (state.liveSubTab === "arena") {
      renderLiveArenaProjectorPanel(r, players);
    } else if (state.liveSubTab === "proctor") {
      renderLiveProctorPanel(r, players);
    } else {
      renderLiveItemAnalysisPanel(detail.itemAnalysis || []);
    }
  }

  function renderLiveArenaProjectorPanel(room, players) {
    const panel = $("liveSubPanelArena");
    if (players.length === 0) {
      panel.innerHTML =
        `<div class="empty-box">` +
        `<h3>Menunggu Peserta Masuk ke Ruang Tunggu</h3>` +
        `<p>Minta siswa memindai Kode QR di atas atau membuka <strong>${escapeHtml(buildJoinLink(room.pin))}</strong> menggunakan akun Gmail mereka.</p>` +
        `</div>`;
      return;
    }

    if (room.status === "lobby") {
      panel.innerHTML =
        `<h3 style="margin:0 0 12px; font-size:17px;">Peserta Siap di Ruang Tunggu (${players.length})</h3>` +
        `<div class="peers-roster-grid">` +
        players
          .map(
            p =>
              `<div class="peer-card">` +
              window.QuizCharacters.renderSVG(p.characterId, 48, true) +
              `<div class="peer-meta">` +
              `<div class="peer-name">${escapeHtml(p.name)}</div>` +
              `<div class="peer-class">${escapeHtml(p.classCode)}</div>` +
              `</div>` +
              `</div>`
          )
          .join("") +
        `</div>`;
      return;
    }

    // Live Scoreboard / Progress Arena (Projector-safe: no answer keys shown!)
    panel.innerHTML =
      `<h3 style="margin:0 0 14px; font-size:17px;">Papan Klasemen &amp; Progres Pengerjaan Live</h3>` +
      `<div class="table-scroll">` +
      `<table class="data-table">` +
      `<thead><tr><th>Rank</th><th>Peserta</th><th>Kelas</th><th>Progres Soal</th><th>Poin Arena</th><th>Status</th></tr></thead>` +
      `<tbody>` +
      players
        .map(p => {
          const pct = p.totalQuestions ? Math.round((p.answeredCount / p.totalQuestions) * 100) : 0;
          const stTag = p.status === "locked"
            ? `<span class="tag tag-danger">TERKUNCI</span>`
            : (p.status === "finished" ? `<span class="tag tag-success">Selesai</span>` : `<span class="tag">Mengerjakan</span>`);
          return (
            `<tr class="${p.status === "locked" ? "row-locked" : ""}">` +
            `<td class="mono" style="font-weight:800;">#${p.rank}</td>` +
            `<td><div style="display:flex; align-items:center; gap:10px;">${window.QuizCharacters.renderSVG(p.characterId, 36, true)}<strong>${escapeHtml(p.name)}</strong></div></td>` +
            `<td>${escapeHtml(p.classCode)}</td>` +
            `<td class="mono">${p.answeredCount} / ${p.totalQuestions} (${pct}%)</td>` +
            `<td class="mono" style="font-weight:800;">${p.totalPoints}</td>` +
            `<td>${stTag}</td>` +
            `</tr>`
          );
        })
        .join("") +
      `</tbody></table></div>`;
  }

  function renderLiveProctorPanel(room, players) {
    const panel = $("liveSubPanelProctor");
    if (players.length === 0) {
      panel.innerHTML = `<div class="empty-box"><h3>Belum Ada Peserta</h3><p>Tabel pengawas anti-curang akan aktif begitu peserta bergabung ke ruangan.</p></div>`;
      return;
    }

    // Sort locked & warned students to the top so Teacher sees incidents immediately
    const sorted = players.slice().sort((a, b) => {
      const aLock = a.status === "locked" ? 1 : 0;
      const bLock = b.status === "locked" ? 1 : 0;
      if (bLock !== aLock) return bLock - aLock;
      return b.warningCount - a.warningCount;
    });

    panel.innerHTML =
      `<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">` +
      `<h3 style="margin:0; font-size:17px;">Pengawasan Layar &amp; Kontrol Buka Kunci Siswa</h3>` +
      `<span style="font-size:12.5px; color:var(--ink-muted);">Klik Buka Kunci untuk memberi 1 kesempatan lanjutan bagi siswa yang terkunci</span>` +
      `</div>` +
      `<div class="table-scroll">` +
      `<table class="data-table">` +
      `<thead><tr><th>Peserta &amp; Gmail</th><th>Kelas</th><th>Progres</th><th>Nilai (0-100)</th><th>Status Kejujuran</th><th>Tindakan Guru</th></tr></thead>` +
      `<tbody>` +
      sorted
        .map(p => {
          const lastV = p.violations && p.violations.length ? p.violations[p.violations.length - 1].label : "";
          let honestyBadge = `<span class="tag tag-success">Aman (0/${p.maxWarnings})</span>`;
          if (p.status === "locked") {
            honestyBadge = `<span class="tag tag-danger">TERKUNCI (${p.warningCount}x Pelanggaran)</span>`;
          } else if (p.warningCount > 0) {
            honestyBadge = `<span class="tag tag-warning">Peringatan ${p.warningCount}/${p.maxWarnings}</span>`;
          }

          return (
            `<tr class="${p.status === "locked" ? "row-locked" : ""}">` +
            `<td>` +
            `<div style="display:flex; align-items:center; gap:9px;">` +
            window.QuizCharacters.renderSVG(p.characterId, 34, true) +
            `<div><div style="font-weight:800;">${escapeHtml(p.name)}</div><div style="font-size:11.5px; color:var(--ink-muted);">${escapeHtml(p.email)}</div></div>` +
            `</div>` +
            `</td>` +
            `<td>${escapeHtml(p.classCode)}</td>` +
            `<td class="mono">${p.answeredCount}/${p.totalQuestions}</td>` +
            `<td class="mono" style="font-weight:800;">${p.academicScore}</td>` +
            `<td>${honestyBadge}${lastV ? `<div style="font-size:11.5px; color:var(--ink-muted); margin-top:3px; max-width:240px;">Terakhir: ${escapeHtml(lastV)}</div>` : ""}</td>` +
            `<td>` +
            `<div style="display:flex; gap:6px; flex-wrap:wrap;">` +
            (p.status === "locked"
              ? `<button type="button" class="btn btn-success btn-sm" data-proctor-cmd="unlock_player" data-pid="${escapeHtml(p.playerId)}">Buka Kunci</button>`
              : (p.status !== "finished"
                  ? `<button type="button" class="btn btn-sm" data-proctor-cmd="lock_player" data-pid="${escapeHtml(p.playerId)}">Kunci</button>`
                  : "")) +
            `<button type="button" class="btn btn-sm" data-inspect-pid="${escapeHtml(p.playerId)}">Detail Log (${p.violations.length})</button>` +
            (p.status !== "finished"
              ? `<button type="button" class="btn btn-sm" data-proctor-cmd="force_finish_player" data-pid="${escapeHtml(p.playerId)}">Selesaikan</button>`
              : "") +
            `<button type="button" class="btn btn-sm" data-proctor-cmd="kick_player" data-pid="${escapeHtml(p.playerId)}">Keluarkan</button>` +
            `</div>` +
            `</td>` +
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

  function renderLiveItemAnalysisPanel(items) {
    const panel = $("liveSubPanelAnalysis");
    panel.innerHTML =
      `<div class="state-banner state-banner-error" style="margin-bottom:14px;">` +
      `<span><strong>Khusus Guru:</strong> Jangan tampilkan tab Kunci &amp; Analisis Soal ini di proyektor kelas selama masih ada siswa yang mengerjakan.</span>` +
      `</div>` +
      `<div class="table-scroll"><table class="data-table">` +
      `<thead><tr><th>No</th><th>Pertanyaan</th><th>Kunci Jawaban</th><th>Ketepatan Kelas</th></tr></thead>` +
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
            `<td><div style="font-weight:700;">${escapeHtml(it.prompt)}</div>${it.explanation ? `<div style="font-size:12px; color:var(--ink-muted); margin-top:4px;">Pembahasan: ${escapeHtml(it.explanation)}</div>` : ""}</td>` +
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
      else if (command === "start_room") showToast("Kuis dimulai untuk seluruh peserta!");
      else if (command === "end_room") showToast("Sesi kuis diakhiri.");
    } catch (err) {
      showToast(err.message || "Gagal mengirim perintah ruang.");
    }
  }

  function openPlayerDetailModal(playerId) {
    const detail = state.activeRoomDetail;
    if (!detail) return;
    const p = (detail.players || []).find(x => x.playerId === playerId);
    if (!p) return;

    const violationsHtml = (p.violations || []).length === 0
      ? `<p style="font-size:13.5px; color:var(--ink-muted);">Tidak ada pelanggaran layar yang tercatat.</p>`
      : `<ul class="rule-list" style="margin-bottom:16px;">` +
        p.violations
          .map(
            (v, idx) =>
              `<li><strong>#${idx + 1} [${escapeHtml(String(v.at || "").slice(11, 19))}]</strong>: ${escapeHtml(v.label)}${v.awayMs ? ` (di luar fokus ${(v.awayMs / 1000).toFixed(1)} detik)` : ""}</li>`
          )
          .join("") +
        `</ul>`;

    const questionsHtml = (detail.questions || [])
      .map((q, idx) => {
        const ans = p.answers && p.answers[q.id];
        const statusTag = !ans
          ? `<span class="tag">Belum Dijawab</span>`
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

    $("modalPlayerDetailTitle").textContent = `${p.name} (${p.classCode}) - Nilai: ${p.academicScore}`;
    $("modalPlayerDetailBody").innerHTML =
      `<div style="margin-bottom:14px; font-size:13.5px;">Email: <strong>${escapeHtml(p.email)}</strong> | Poin Arena: <strong class="mono">${p.totalPoints}</strong> | Benar: <strong class="mono">${p.correctCount}/${p.totalQuestions}</strong></div>` +
      `<h3 style="font-size:15.5px; margin:0 0 8px;">Riwayat Deteksi Anti-Curang (${p.violations.length})</h3>` +
      violationsHtml +
      `<h3 style="font-size:15.5px; margin:14px 0 8px;">Rincian Jawaban per Soal (Khusus Guru)</h3>` +
      `<div class="table-scroll"><table class="data-table"><thead><tr><th>No</th><th>Soal</th><th>Hasil</th><th>Waktu Jawab</th></tr></thead><tbody>${questionsHtml}</tbody></table></div>`;

    openModal("modalPlayerDetail");
  }

  // --------------------------------------------------------------------------
  // TAB 3: PERSISTENT HISTORY DATABASE, EXCEL EXPORT & /nilai TP SYNC
  // --------------------------------------------------------------------------
  function renderTeacherHistoryTable() {
    const wrap = $("historyRoomsTableWrap");
    if (!wrap) return;
    if (state.roomsSummary.length === 0) {
      wrap.innerHTML =
        `<div class="empty-box">` +
        `<h3>Belum Ada Riwayat Sesi Kuis</h3>` +
        `<p>Setelah Anda membuka Ruang Live dari tab Bank Soal, seluruh rekap nilai siswa dan log pengawas akan tersimpan permanen di sini.</p>` +
        `</div>`;
      return;
    }

    wrap.innerHTML =
      `<div class="table-scroll"><table class="data-table">` +
      `<thead><tr><th>Kode PIN</th><th>Judul Kuis &amp; Mapel</th><th>Status</th><th>Peserta</th><th>Rata-Rata Nilai</th><th>Pelanggaran</th><th>Tindakan Database</th></tr></thead>` +
      `<tbody>` +
      state.roomsSummary
        .map(r => {
          const stLabel = r.status === "lobby" ? "Ruang Tunggu" : (r.status === "live" ? "Berlangsung" : "Selesai");
          return (
            `<tr>` +
            `<td class="mono" style="font-weight:800;">${formatPinDisplay(r.pin)}</td>` +
            `<td><div style="font-weight:800;">${escapeHtml(r.quizTitle)}</div><div style="font-size:12px; color:var(--ink-muted);">${escapeHtml(r.subjectLabel)}</div></td>` +
            `<td><span class="tag">${stLabel}</span></td>` +
            `<td class="mono">${r.playerCount} siswa</td>` +
            `<td class="mono" style="font-weight:800;">${r.avgScore}</td>` +
            `<td class="mono">${r.totalViolations} catatan</td>` +
            `<td>` +
            `<div style="display:flex; gap:6px; flex-wrap:wrap;">` +
            `<button type="button" class="btn btn-sm btn-primary" data-open-hist-pin="${escapeHtml(r.pin)}">Buka Pengawas &amp; Detail</button>` +
            `<button type="button" class="btn btn-sm" data-xlsx-hist-pin="${escapeHtml(r.pin)}">Unduh Excel (.xlsx)</button>` +
            `<button type="button" class="btn btn-sm" data-tp-hist-pin="${escapeHtml(r.pin)}">Kirim ke /nilai TP</button>` +
            `</div>` +
            `</td>` +
            `</tr>`
          );
        })
        .join("") +
      `</tbody></table></div>`;

    wrap.querySelectorAll("[data-open-hist-pin]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.activeTeacherPin = btn.getAttribute("data-open-hist-pin");
        switchTeacherTab("live");
      });
    });

    wrap.querySelectorAll("[data-xlsx-hist-pin]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const pin = btn.getAttribute("data-xlsx-hist-pin");
        await exportRoomToExcel(pin);
      });
    });

    wrap.querySelectorAll("[data-tp-hist-pin]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const pin = btn.getAttribute("data-tp-hist-pin");
        await openPushToNilaiTpModal(pin);
      });
    });
  }

  async function exportRoomToExcel(pin) {
    if (!pin) return;
    try {
      const detail =
        state.activeRoomDetail && state.activeRoomDetail.room && state.activeRoomDetail.room.pin === pin
          ? state.activeRoomDetail
          : await apiPost({ action: "teacher_room_detail", pin });

      if (!window.DKVExcelExporter || typeof window.DKVExcelExporter.exportHasilQuizXlsx !== "function") {
        showToast("Modul pengekspor Excel belum termuat.");
        return;
      }

      const players = (detail.players || []).map(p => ({
        ...p,
        characterName: window.QuizCharacters ? window.QuizCharacters.get(p.characterId).name : p.characterId
      }));

      window.DKVExcelExporter.exportHasilQuizXlsx({
        pin: detail.room.pin,
        quizTitle: detail.room.quizTitle,
        subjectLabel: detail.room.subjectLabel,
        teacherName: detail.room.hostName || state.teacher.name,
        players,
        itemAnalysis: detail.itemAnalysis || []
      });
      showToast("Laporan Excel Hasil Kuis (.xlsx) berhasil diunduh.");
    } catch (err) {
      showToast("Gagal mengekspor Excel: " + err.message);
    }
  }

  let pendingTpExportDetail = null;

  async function openPushToNilaiTpModal(pin) {
    try {
      const detail =
        state.activeRoomDetail && state.activeRoomDetail.room && state.activeRoomDetail.room.pin === pin
          ? state.activeRoomDetail
          : await apiPost({ action: "teacher_room_detail", pin });
      pendingTpExportDetail = detail;
      if (detail.room && detail.room.subjectKey && SUBJECT_META[detail.room.subjectKey]) {
        $("selectPushSubject").value = detail.room.subjectKey;
      }
      openModal("modalPushNilaiTp");
    } catch (err) {
      showToast("Gagal memuat detail nilai sesi: " + err.message);
    }
  }

  function normalizeStudentMatchName(name) {
    return String(name || "")
      .toUpperCase()
      .replace(/[^A-Z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  async function handlePushToNilaiTpSubmit(e) {
    e.preventDefault();
    if (!pendingTpExportDetail || !window.BinaBangsaDB || typeof window.BinaBangsaDB.bootstrapDb !== "function") {
      showToast("Database Buku Nilai TP tidak ditemukan.");
      return;
    }
    const subjKey = $("selectPushSubject").value;
    const slotChoice = $("selectPushTpSlot").value;
    const meta = SUBJECT_META[subjKey] || SUBJECT_META.editing_audio_video;
    const slotId =
      slotChoice === "PTS"
        ? `${meta.code}_SUM_PTS`
        : (slotChoice === "PAS" ? `${meta.code}_SUM_PAS` : `${meta.code}_${slotChoice}`);

    const db = window.BinaBangsaDB.bootstrapDb(window.RAW_STUDENTS || {});
    const roster = Array.isArray(db.students) ? db.students.filter(s => s.status !== "keluar") : [];
    let matchedCount = 0;

    (pendingTpExportDetail.players || []).forEach(p => {
      const targetName = normalizeStudentMatchName(p.name);
      if (!targetName) return;
      const pCls = window.BinaBangsaDB.canonicalClassCode
        ? window.BinaBangsaDB.canonicalClassCode(p.classCode)
        : p.classCode;

      const stu = roster.find(s => {
        const sName = normalizeStudentMatchName(s.name);
        const sCls = window.BinaBangsaDB.canonicalClassCode
          ? window.BinaBangsaDB.canonicalClassCode(s.classCode)
          : s.classCode;
        if (sCls === pCls && (sName === targetName || sName.includes(targetName) || targetName.includes(sName))) {
          return true;
        }
        return sName === targetName;
      });
      if (stu && stu.nis) {
        window.BinaBangsaDB.setDirectGrade(db, {
          slotId,
          subjectKey: subjKey,
          nis: window.BinaBangsaDB.normalizeNis ? window.BinaBangsaDB.normalizeNis(stu.nis) : stu.nis,
          studentName: stu.name,
          classCode: stu.classCode,
          score: Number(p.academicScore || 0),
          updatedBy: "Quiz Arena (/quiz)"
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
    showToast(`${matchedCount} nilai peserta berhasil disimpan ke Buku Nilai TP (${slotId}).`);
  }

  // ==========================================================================
  // EVENT WIRING & INITIALIZATION
  // ==========================================================================
  function loadLocalPreferences() {
    try {
      const savedTheme = localStorage.getItem(LS_THEME);
      if (savedTheme === "dark" || savedTheme === "light") state.theme = savedTheme;

      const savedSound = localStorage.getItem(LS_SOUND);
      if (savedSound === "off") state.soundOn = false;

      const savedStu = JSON.parse(localStorage.getItem(LS_STUDENT) || "null");
      if (savedStu && typeof savedStu === "object") {
        state.student = { ...state.student, ...savedStu };
      }

      const savedCfg = JSON.parse(localStorage.getItem(LS_CONFIG) || "null");
      if (savedCfg && typeof savedCfg === "object") {
        state.config = { ...state.config, ...savedCfg };
      }
    } catch (e) {}

    applyTheme(state.theme);
    applySoundUI();
    renderGmailAuthBar();
  }

  function bindEvents() {
    // Topbar navigation
    $("btnNavStudent").addEventListener("click", () => {
      stopTeacherLivePolling();
      if (state.activePin && state.player && state.player.status === "lobby") {
        showView("viewStudentLobby");
      } else {
        showView("viewStudentEntry");
      }
    });

    $("btnNavTeacher").addEventListener("click", () => openTeacherStudioView());
    $("btnQuickOpenTeacher").addEventListener("click", () => openTeacherStudioView());

    $("btnToggleTheme").addEventListener("click", () => {
      applyTheme(state.theme === "dark" ? "light" : "dark");
    });

    $("btnToggleSound").addEventListener("click", () => {
      state.soundOn = !state.soundOn;
      try {
        localStorage.setItem(LS_SOUND, state.soundOn ? "on" : "off");
      } catch (e) {}
      applySoundUI();
      showToast(state.soundOn ? "Efek suara diaktifkan." : "Efek suara dibisukan.");
    });

    // Student Entry & Gmail Modal
    $("formJoinPin").addEventListener("submit", e => {
      e.preventDefault();
      handlePinJoinAttempt($("inputJoinPin").value);
    });

    $("btnOpenGmailModal").addEventListener("click", () => {
      $("inputGmailAddress").value = state.student.email || "";
      openModal("modalGmailAuth");
      tryInitGoogleGsi();
    });

    $("btnLogoutGmail").addEventListener("click", () => {
      state.student.email = "";
      state.student.sessionToken = "";
      state.student.playerId = "";
      saveStudentLocal();
      renderGmailAuthBar();
      showToast("Akun Gmail dilepas dari perangkat ini.");
    });

    $("formGmailLogin").addEventListener("submit", e => {
      e.preventDefault();
      completeStudentGmailLogin({ email: $("inputGmailAddress").value.trim() });
    });

    // QR Scanner Modal
    $("btnOpenQrScanner").addEventListener("click", () => openModal("modalQrScanner"));
    $("btnCloseQrScanner").addEventListener("click", () => closeModal("modalQrScanner"));
    $("btnStartCameraScan").addEventListener("click", () => startCameraScanner());
    $("inputQrImageFile").addEventListener("change", e => {
      const f = e.target.files && e.target.files[0];
      if (f) decodeQrImageFile(f);
    });
    $("formPasteJoinLink").addEventListener("submit", e => {
      e.preventDefault();
      const val = $("inputPasteJoinLink").value.trim();
      const pin = extractPinFromInput(val);
      if (!pin) {
        showToast("Tidak ditemukan kode ruang 6 digit pada tautan tersebut.");
        return;
      }
      closeModal("modalQrScanner");
      $("inputJoinPin").value = pin;
      handlePinJoinAttempt(pin);
    });

    // Student Profile & Lobby
    $("selectStudentClass").addEventListener("change", e => populateRosterDatalist(e.target.value));
    $("btnBackToEntry").addEventListener("click", () => showView("viewStudentEntry"));
    $("formStudentProfile").addEventListener("submit", submitProfileAndEnterRoom);
    $("btnEditProfileInLobby").addEventListener("click", () => openProfileCustomizationView(state.activePin));
    $("btnLeaveLobby").addEventListener("click", () => {
      stopStudentPolling();
      state.activePin = "";
      state.player = null;
      showView("viewStudentEntry");
    });

    // Active Question Arena Controls
    $("btnSubmitMultiChoice").addEventListener("click", () => {
      submitCurrentAnswer(Array.from(state.multiSelection), false);
    });

    $("formShortAnswer").addEventListener("submit", e => {
      e.preventDefault();
      submitCurrentAnswer($("inputShortAnswer").value.trim(), false);
    });

    // Proctor Warning & Lock Screen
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
          showToast("Masih terkunci. Tunggu Guru menekan tombol Buka Kunci.");
        }
      } catch (e) {}
    });

    $("btnReturnHomeFromFinish").addEventListener("click", () => {
      stopStudentPolling();
      state.activePin = "";
      state.player = null;
      showView("viewStudentEntry");
    });

    // Teacher Studio
    $("formTeacherPin").addEventListener("submit", handleTeacherPinSubmit);
    $("btnTeacherRefresh").addEventListener("click", () => loadTeacherOverview());
    $("tabBtnBank").addEventListener("click", () => switchTeacherTab("bank"));
    $("tabBtnLive").addEventListener("click", () => switchTeacherTab("live"));
    $("tabBtnHistory").addEventListener("click", () => switchTeacherTab("history"));
    $("btnJumpToBankFromLive").addEventListener("click", () => switchTeacherTab("bank"));

    $("btnCreateNewQuiz").addEventListener("click", () => openQuizBuilderModal(""));
    $("btnAddBuilderQuestion").addEventListener("click", () => {
      syncBuilderDomToState();
      state.builderQuestions.push(makeBlankQuestion(state.builderQuestions.length + 1));
      renderBuilderQuestions();
    });
    $("formQuizBuilder").addEventListener("submit", handleSaveBuilderQuiz);
    $("btnOpenQuickImport").addEventListener("click", () => openModal("modalQuickImport"));
    $("btnApplyQuickImport").addEventListener("click", applyQuickTextImport);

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
        showToast("Link undangan disalin: " + link);
      } catch (e) {
        showToast(link);
      }
    });

    $("btnCopyRoomPin").addEventListener("click", async () => {
      if (!state.activeTeacherPin) return;
      try {
        await navigator.clipboard.writeText(state.activeTeacherPin);
        showToast("Kode ruang " + state.activeTeacherPin + " disalin.");
      } catch (e) {}
    });

    $("btnEnlargeQrModal").addEventListener("click", () => {
      if (!state.activeTeacherPin || !window.QuizQR) return;
      const link = buildJoinLink(state.activeTeacherPin);
      $("bigQrModalSvgWrap").innerHTML = window.QuizQR.toSVG(link, {
        size: 310,
        margin: 3,
        label: "Kode QR Proyektor Ruang " + state.activeTeacherPin
      });
      $("bigQrModalPin").textContent = formatPinDisplay(state.activeTeacherPin);
      $("bigQrModalUrl").textContent = link;
      openModal("modalBigQr");
    });

    $("btnLiveSubArena").addEventListener("click", () => {
      state.liveSubTab = "arena";
      renderActiveTeacherRoomDetail();
    });
    $("btnLiveSubProctor").addEventListener("click", () => {
      state.liveSubTab = "proctor";
      renderActiveTeacherRoomDetail();
    });
    $("btnLiveSubAnalysis").addEventListener("click", () => {
      state.liveSubTab = "analysis";
      renderActiveTeacherRoomDetail();
    });

    $("btnLiveExportExcel").addEventListener("click", () => exportRoomToExcel(state.activeTeacherPin));
    $("btnLivePushToNilai").addEventListener("click", () => openPushToNilaiTpModal(state.activeTeacherPin));
    $("formPushNilaiTp").addEventListener("submit", handlePushToNilaiTpSubmit);

    // OAuth & Domain Settings Modal
    $("btnOpenOAuthConfig").addEventListener("click", () => {
      $("inputShareDomainPref").value = state.config.shareDomainPref || "auto";
      $("inputGoogleClientId").value = state.config.googleClientId || "";
      openModal("modalOAuthConfig");
    });

    $("formOAuthConfig").addEventListener("submit", e => {
      e.preventDefault();
      state.config.shareDomainPref = $("inputShareDomainPref").value;
      state.config.googleClientId = $("inputGoogleClientId").value.trim();
      try {
        localStorage.setItem(LS_CONFIG, JSON.stringify(state.config));
      } catch (err) {}
      closeModal("modalOAuthConfig");
      showToast("Pengaturan domain & Google OAuth disimpan.");
      if (state.activeRoomDetail) renderActiveTeacherRoomDetail();
    });

    // Close modal buttons & Escape key handler + Arena Keyboard Shortcuts (1-4 / A-D)
    document.querySelectorAll("[data-close-modal]").forEach(btn => {
      btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close-modal")));
    });

    document.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        const openModals = Array.from(document.querySelectorAll(".modal-backdrop:not([hidden])"));
        // Proctor warning modal requires explicit acknowledge click so fullscreen can be requested via user gesture
        const closable = openModals.filter(m => m.id !== "modalProctorWarning");
        if (closable.length > 0) {
          e.preventDefault();
          closeModal(closable[closable.length - 1].id);
          return;
        }
      }

      // Keyboard 1-4 / A-D in active MCQ arena
      if (!$("viewStudentArena").hidden && state.currentQuestion && !state.submittingAnswer) {
        const tag = (document.activeElement && document.activeElement.tagName) || "";
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        const q = state.currentQuestion;
        if (q.type === "mcq" || q.type === "tf") {
          const k = e.key.toUpperCase();
          const mapIdx = { "1": 0, "A": 0, "2": 1, "B": 1, "3": 2, "C": 2, "4": 3, "D": 3 };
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

  function handleInitialUrlParams() {
    const host = (window.location.hostname || "").toLowerCase();
    if (host === "quiz.smkbinabangsa.biz.id" || host.startsWith("quiz.")) {
      $("brandHomeLink").setAttribute("href", "/");
      $("brandDomainSub").textContent = host;
    }

    const params = new URLSearchParams(window.location.search);
    const modeParam = (params.get("mode") || "").toLowerCase();
    const pinParam = extractPinFromInput(params.get("pin") || params.get("code") || params.get("room") || "");

    if (modeParam === "guru" || modeParam === "host" || modeParam === "teacher") {
      openTeacherStudioView();
      return;
    }

    if (pinParam) {
      $("inputJoinPin").value = pinParam;
      handlePinJoinAttempt(pinParam);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    loadLocalPreferences();
    bindEvents();
    showView("viewStudentEntry");
    handleInitialUrlParams();
  });
})();
