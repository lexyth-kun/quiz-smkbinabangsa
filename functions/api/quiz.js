/**
 * Cloudflare Pages Edge Function: /api/quiz
 * Multi-Teacher, Multi-Subject Real-Time Quiz Engine (Wayground / Quizizz style)
 * for RuangKuis SMK Bina Bangsa (quiz.smkbinabangsa.biz.id)
 *
 * Security & Integrity Guarantees:
 * 1. Answer keys & explanations are encrypted with AES-256-GCM before persisting to Cloud DB.
 * 2. Student endpoints NEVER expose correctIndex, correctIndices, acceptedAnswers, or explanations.
 * 3. Deterministic per-student question & option shuffling runs on the server (every student gets unique order).
 * 4. Multi-teacher accounts use salted SHA-256 password hashes & HMAC-SHA256 signed session tokens.
 * 5. ProctorGuard anti-cheat records tab switches, app exits, minimizes, split-screen, and locks when threshold exceeded.
 */

const DEFAULT_GAS_URL =
  "https://script.google.com/macros/s/AKfycbwFaoP2y-oVHt3Ta7pgcS2ncljzRNZ0MtKAIdECVdmDeFFYkUQ8M3Q2uURo5twhDz2XxA/exec";

const DEFAULT_TEACHER_PIN = "201023";
const FALLBACK_VAULT_SECRET = "BB_NEXUS_QUIZ_VAULT_2026_SMK_BINA_BANGSA_MULTI_9941";

// Isolate-level fast memory store synchronized with Cloudflare Edge Cache + Cloud DB
const MEM = {
  hydratedAt: 0,
  hydratingPromise: null,
  teachers: null,
  teachersUpdatedAt: "",
  bank: null,
  bankUpdatedAt: "",
  roomIndex: {},
  rooms: {},
  players: {},        // key: `${pin}__${playerId}`
  vaultCache: {},     // key: `${pin}__${cipherHash}` -> decrypted vault obj
  lastCloudWrite: {}, // key: cloudKeyId -> timestamp ms
  lobbyTopCache: {},  // key: pin -> { at, total, top }
  aesKeys: {},        // secret -> CryptoKey
  hmacKeys: {}        // secret -> CryptoKey
};

const CLOUD_TTL_MS = 6000;
const TEACHER_CLOUD_TTL_MS = 2500;
const GAS_FETCH_TIMEOUT_MS = 4500;
const EDGE_SNAPSHOT_URL = "https://edge-cache.ruangkuis.internal/cloud-snapshot-v2";
const PLAYER_WRITE_THROTTLE_MS = 12000;

function corsHeaders() {
  return {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Teacher-Token"
  };
}

function jsonResp(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: corsHeaders()
  });
}

function getSecret(env) {
  return (env && env.QUIZ_VAULT_SECRET) ? String(env.QUIZ_VAULT_SECRET) : FALLBACK_VAULT_SECRET;
}

function getTeacherPin(env) {
  return (env && env.QUIZ_TEACHER_PIN) ? String(env.QUIZ_TEACHER_PIN) : DEFAULT_TEACHER_PIN;
}

function getGasUrl(env) {
  return (env && env.QUIZ_GAS_URL) ? String(env.QUIZ_GAS_URL) : DEFAULT_GAS_URL;
}

async function fetchWithTimeout(url, options, timeoutMs = GAS_FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...(options || {}), signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// WEB CRYPTO HELPERS (CACHED AES-256-GCM, HMAC-SHA256, SALTED PASSWORD HASH)
// ============================================================================
function bytesToBase64Url(bytes) {
  let bin = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(b64url) {
  const pad = "=".repeat((4 - (b64url.length % 4)) % 4);
  const b64 = (b64url + pad).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesKey(secret) {
  if (MEM.aesKeys[secret]) return MEM.aesKeys[secret];
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-256", enc.encode("AES::" + secret));
  const key = await crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  MEM.aesKeys[secret] = key;
  return key;
}

async function deriveHmacKey(secret) {
  if (MEM.hmacKeys[secret]) return MEM.hmacKeys[secret];
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode("HMAC::" + secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
  MEM.hmacKeys[secret] = key;
  return key;
}

async function hashPassword(password, salt, secret) {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    enc.encode(`PWD::${salt}::${password}::${secret}`)
  );
  return bytesToBase64Url(new Uint8Array(digest));
}

async function encryptVault(obj, secret) {
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(obj));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain);
  return "v1." + bytesToBase64Url(iv) + "." + bytesToBase64Url(cipher);
}

async function decryptVault(token, secret) {
  if (!token || typeof token !== "string" || !token.startsWith("v1.")) return null;
  const cacheKey = token.slice(0, 48) + ":" + token.length;
  if (MEM.vaultCache[cacheKey]) return MEM.vaultCache[cacheKey];
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const key = await deriveAesKey(secret);
    const iv = base64UrlToBytes(parts[1]);
    const cipher = base64UrlToBytes(parts[2]);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
    const parsed = JSON.parse(new TextDecoder().decode(plain));
    const cacheKeys = Object.keys(MEM.vaultCache);
    if (cacheKeys.length > 60) delete MEM.vaultCache[cacheKeys[0]];
    MEM.vaultCache[cacheKey] = parsed;
    return parsed;
  } catch (e) {
    return null;
  }
}

async function signToken(payloadObj, secret) {
  const body = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payloadObj)));
  const key = await deriveHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return body + "." + bytesToBase64Url(sig);
}

async function verifyToken(tokenStr, secret) {
  if (!tokenStr || typeof tokenStr !== "string") return null;
  const idx = tokenStr.lastIndexOf(".");
  if (idx <= 0) return null;
  const body = tokenStr.slice(0, idx);
  const sigStr = tokenStr.slice(idx + 1);
  try {
    const key = await deriveHmacKey(secret);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlToBytes(sigStr),
      new TextEncoder().encode(body)
    );
    if (!valid) return null;
    const data = JSON.parse(new TextDecoder().decode(base64UrlToBytes(body)));
    if (data && data.exp && Date.now() > data.exp) return null;
    return data;
  } catch (e) {
    return null;
  }
}

// ============================================================================
// DETERMINISTIC SEEDED SHUFFLE (Per-Student Anti-Peek)
// ============================================================================
function fnv1aHash(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function seededPermutation(length, seedStr) {
  const arr = [];
  for (let i = 0; i < length; i++) arr.push(i);
  let state = fnv1aHash(seedStr) || 1;
  for (let i = length - 1; i > 0; i--) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const j = (state >>> 0) % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function slugifySubject(label) {
  const s = String(label || "umum")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return s || "umum";
}

function normalizeUsername(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._@-]/g, "")
    .slice(0, 64);
}

function cleanClassLabel(cls) {
  const raw = String(cls || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 32);
  return raw ? raw.toUpperCase() : "UMUM";
}

function cleanAbsentNumber(raw) {
  const s = String(raw ?? "").trim().replace(/[^\dA-Za-z-]/g, "").slice(0, 12);
  if (!s) return "";
  const num = parseInt(s, 10);
  if (!Number.isNaN(num) && String(num) === s.replace(/^0+/, "") && num > 0 && num < 100) {
    return String(num).padStart(2, "0");
  }
  return s;
}

function sanitizeAvatarSpec(raw) {
  const s = String(raw || "").trim().slice(0, 120);
  if (s.startsWith("v2|")) return s;
  return "v2|male|side|t2|h1|none|smile|pants";
}

// ============================================================================
// MULTI-SUBJECT STARTER TEMPLATE BANK (SERVER-ONLY KEYS, SHARED TEMPLATES)
// ============================================================================
function getSeedQuizzesPlain() {
  return [
    {
      id: "tpl_pav_premiere",
      ownerId: "school_template",
      ownerName: "Template Sekolah",
      isPublicTemplate: true,
      title: "Editing Audio & Video: Pra-Produksi & Premiere Pro",
      subjectKey: "editing_audio_video",
      subjectLabel: "Editing Audio & Video",
      gradeLevel: "XI DKV",
      kkm: 75,
      description: "Contoh kuis pilihan ganda 5 opsi (A-E) untuk manajemen proyek, shortcut Rough Cut, dan tata suara.",
      createdAt: "2026-12-08T01:00:00.000Z",
      updatedAt: "2026-12-08T01:00:00.000Z",
      questions: [
        {
          id: "q_pav_1",
          type: "mcq",
          prompt: "Mengapa layar monitor Premiere Pro berubah merah bertuliskan MEDIA OFFLINE ketika file .prproj dibuka tanpa flashdisk tempat video aslinya disimpan?",
          options: [
            "Premiere Pro hanya menyimpan alamat tautan lokasi file asli, bukan menggandakan isi video ke dalam file .prproj",
            "Resolusi video dari flashdisk terlalu besar untuk kartu grafis komputer laboratorium",
            "Efek Lumetri Color otomatis mengunci file video dari penyimpanan eksternal",
            "Format sequence Timeline berubah sendiri menjadi 60 frame per second",
            "Driver audio tidak mendukung format video MP4 dari penyimpanan portabel"
          ],
          correctIndex: 0,
          timeLimitSec: 30,
          points: 1000,
          explanation: "File .prproj hanya mencatat alamat path file mentah. Semua aset wajib disalin ke folder proyek lokal sebelum diimpor."
        },
        {
          id: "q_pav_2",
          type: "mcq",
          prompt: "Pada Source Monitor Premiere Pro, pasangan shortcut untuk menandai titik masuk dan titik keluar klip sebelum diturunkan ke Timeline adalah...",
          options: [
            "I (Mark In) dan O (Mark Out)",
            "Q (Ripple Trim Previous) dan W (Ripple Trim Next)",
            "C (Razor Tool) dan V (Selection Tool)",
            "Ctrl + K dan Shift + Delete",
            "J (Reverse) dan L (Forward)"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Tombol I menandai titik masuk (Mark In) dan tombol O menandai titik keluar (Mark Out)."
        },
        {
          id: "q_pav_3",
          type: "mcq",
          prompt: "Teknik mengecilkan volume musik latar secara halus menggunakan keyframe tepat saat narator berbicara agar vokal terdengar jelas disebut...",
          options: [
            "Audio Ducking",
            "Audio Clipping",
            "Ultra Keying",
            "Time Remapping",
            "Color Grading"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Audio Ducking menurunkan musik latar saat dialog masuk sehingga narasi tidak tenggelam."
        },
        {
          id: "q_pav_4",
          type: "mcq",
          prompt: "Plakat identitas berisi nama dan jabatan narasumber yang muncul di sepertiga bawah layar berita televisi disebut...",
          options: [
            "Lower Third",
            "Running Text",
            "Packshot Akhir",
            "Adjustment Layer",
            "Color Matte"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Lower Third berada pada area Title Safe sepertiga bawah layar."
        },
        {
          id: "q_pav_5",
          type: "mcq",
          prompt: "Dalam standar 5 subfolder produksi di Drive Data (01. Footage, 02. Audio, 03. Graphics, 04. Project, 05. Export), subfolder khusus untuk file .prproj adalah...",
          options: [
            "04. Project",
            "01. Footage",
            "02. Audio",
            "03. Graphics",
            "05. Export"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Subfolder 04. Project menyimpan file proyek, sedangkan hasil render disimpan di 05. Export."
        }
      ]
    },
    {
      id: "tpl_umum_literasi",
      ownerId: "school_template",
      ownerName: "Template Sekolah",
      isPublicTemplate: true,
      title: "Template Kuis Umum: Informatika & Literasi Digital",
      subjectKey: "informatika",
      subjectLabel: "Informatika",
      gradeLevel: "X Semua Jurusan",
      kkm: 75,
      description: "Contoh template kuis lintas jurusan (bisa disalin, diubah mapelnya, atau ditambah soal dari Word .docx).",
      createdAt: "2026-12-08T01:15:00.000Z",
      updatedAt: "2026-12-08T01:15:00.000Z",
      questions: [
        {
          id: "q_inf_1",
          type: "mcq",
          prompt: "Protokol standar yang mengenkripsi komunikasi antara peramban web dan server agar data formulir lebih aman dikirim melalui internet adalah...",
          options: [
            "HTTPS (Hypertext Transfer Protocol Secure)",
            "FTP (File Transfer Protocol)",
            "TELNET",
            "HTTP tanpa TLS"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "HTTPS menambahkan lapisan enkripsi TLS/SSL di atas HTTP."
        },
        {
          id: "q_inf_2",
          type: "mcq",
          prompt: "Saat membuat kata sandi untuk akun sekolah atau email pribadi, praktik keamanan yang paling kuat adalah...",
          options: [
            "Menggunakan kombinasi huruf besar, huruf kecil, angka, dan simbol yang unik untuk setiap layanan",
            "Menggunakan tanggal lahir sendiri agar mudah diingat",
            "Menggunakan kata sandi yang sama di seluruh aplikasi",
            "Menulis kata sandi pada bio profil media sosial"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Kata sandi unik yang panjang dan kompleks mencegah peretasan berantai antar akun."
        },
        {
          id: "q_inf_3",
          type: "mcq",
          prompt: "Pada aplikasi pengolah angka (spreadsheet), fungsi yang digunakan untuk menghitung rata-rata nilai dari sel B2 sampai B30 adalah...",
          options: [
            "=AVERAGE(B2:B30)",
            "=SUM(B2:B30)",
            "=COUNT(B2:B30)",
            "=MAX(B2:B30)"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "AVERAGE menghitung nilai rata-rata aritmetika pada rentang sel yang dipilih."
        },
        {
          id: "q_inf_4",
          type: "tf",
          prompt: "Benar atau Salah: Verifikasi dua langkah (2FA) membantu melindungi akun meskipun kata sandi utama diketahui orang lain.",
          options: ["Benar", "Salah"],
          correctIndex: 0,
          timeLimitSec: 20,
          points: 1000,
          explanation: "2FA membutuhkan faktor kedua (kode OTP atau kunci keamanan) selain kata sandi."
        }
      ]
    },
    /* === SEM2_SEM3_TEMPLATES_START === */
    {"id": "tpl_pav_s2_sts_ilm", "ownerId": "school_template", "ownerName": "Template Sekolah", "isPublicTemplate": true, "title": "Pra-STS Semester 2: Shooting Profesional & Produksi ILM Proper", "subjectKey": "editing_audio_video", "subjectLabel": "Editing Audio & Video", "gradeLevel": "XI DKV", "kkm": 75, "description": "20 soal pilihan ganda 5 opsi (A–E) persiapan STS Semester 2: standar set iklan komersial (Mitsubishi, Fore, Scarlett, Tango, Susu Kido), cahaya lapangan, B-Roll, Ultra Key, Audio Ducking, Safe Margins, Lumetri Color & Master Export H.264.", "createdAt": "2026-12-13T07:00:00.000Z", "updatedAt": "2026-12-13T07:00:00.000Z", "questions": [{"id": "s2sts_01", "type": "mcq", "prompt": "Mengapa DOP wajib mengaktifkan AE/AF Lock pada layar HP/kamera sebelum mulai merekam adegan ILM di area sekolah?", "options": ["Agar eksposur cahaya dan titik fokus terkunci stabil dan tidak berubah-ubah saat talent bergerak", "Supaya orientasi layar otomatis berubah menjadi vertikal 9:16", "Untuk menghilangkan suara bising angin secara otomatis saat merekam", "Agar frame rate naik dari 30 fps menjadi 120 fps", "Untuk menambahkan efek vignette gelap di pinggir layar"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "AE/AF Lock mencegah perubahan kecerahan dan pencarian fokus berulang (focus hunting) selama pengambilan gambar."}, {"id": "s2sts_02", "type": "mcq", "prompt": "Dalam standar set produksi iklan komersial seperti Mitsubishi, pemanfaatan koridor panjang atau garis lapangan sekolah yang mengarahkan mata penonton ke subjek disebut...", "options": ["Leading Lines", "Audio Clipping", "Running Text", "Color Matte", "Jump Cut"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Leading Lines menciptakan kedalaman ruang (depth) dan mengarahkan pandangan langsung ke tokoh utama."}, {"id": "s2sts_03", "type": "mcq", "prompt": "Saat syuting di ruang kelas siang hari, penempatan talent yang menghasilkan pencahayaan paling lembut dan bersih seperti standar iklan Fore dan Scarlett adalah...", "options": ["Talent menghadap 45° ke jendela kelas ditambah karton putih A3 sebagai reflektor di sisi gelap pipi", "Talent membelakangi jendela terang agar wajah menjadi siluet gelap", "Talent berdiri tepat di bawah lampu neon tengah kelas yang berkedip", "Talent berdiri di lapangan terbuka tepat pukul 12.00 siang menghadap matahari", "Talent merekam di ruangan gelap total hanya dengan flash HP lurus ke mata"], "correctIndex": 0, "timeLimitSec": 30, "points": 1000, "explanation": "Cahaya jendela 45° (side-light) menghasilkan dimensi lembut, dan karton putih berfungsi sebagai fill reflector gratis."}, {"id": "s2sts_04", "type": "mcq", "prompt": "Teknik 'Overlap Action' yang sering dipakai pada iklan dinamis seperti Tango dilakukan di lapangan dengan cara...", "options": ["Merekam gerakan aksi yang sama secara penuh pada dua ukuran shot berbeda (misal Medium Shot lalu Close-Up) agar mulus saat dipotong", "Memutar dua lagu latar secara bersamaan pada volume penuh", "Membiarkan dua aktor berbicara saling menimpa kalimatnya", "Merekam seluruh iklan hanya dalam satu kali take tanpa berhenti", "Menumpuk teks judul di atas wajah narator"], "correctIndex": 0, "timeLimitSec": 30, "points": 1000, "explanation": "Overlap Action memungkinkan editor melakukan cutting on action secara mulus dari Medium Shot ke Close-Up."}, {"id": "s2sts_05", "type": "mcq", "prompt": "Urutan protokol aba-aba set profesional yang benar sebelum merekam adegan bersama kru kelompok adalah...", "options": ["Quiet on set → Sound speed → Camera rolling → Slate Clap → 2 detik hening → Action → Tahan 2 detik → Cut", "Action → Camera rolling → Sound speed → Cut → Clap", "Cut → Action → Quiet on set → Camera rolling", "Clap → Cut → Sound speed → Action", "Langsung tekan REC sambil mengobrol lalu langsung mematikan kamera saat kata terakhir"], "correctIndex": 0, "timeLimitSec": 30, "points": 1000, "explanation": "Protokol set yang disiplin memastikan audio-video sinkron lewat Clap dan memberi pre-roll serta post-roll aman."}, {"id": "s2sts_06", "type": "mcq", "prompt": "Apa fungsi utama melakukan '1× Gladi Resik (Rehearsal)' tanpa merekam sebelum take pertama seperti pada penyutradaraan iklan Susu Kido?", "options": ["Membuat talent rileks, melancarkan dialog/blocking, dan mengecek pantulan cahaya/latar sebelum memori habis oleh take gagal", "Menghabiskan sisa waktu praktik di lapangan", "Membuat aktor menghafal shortcut keyboard Premiere Pro", "Menggantikan kebutuhan membuat Storyboard", "Mengunci format file menjadi AVI"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Gladi resik mengurangi kekakuan akting pelajar dan langsung memperlihatkan potensi gangguan latar atau cahaya."}, {"id": "s2sts_07", "type": "mcq", "prompt": "Dalam komposisi Rule of Thirds (Grid 3×3) untuk format Landscape 16:9, posisi garis mata subjek dan ruang kosong arah tatapan (Looking Room) yang ideal adalah...", "options": ["Garis mata berada di garis sepertiga atas dan ruang kosong berada di arah subjek memandang", "Kepala berada di garis paling bawah layar dengan headroom 60% ruang kosong di atas kepala", "Mata subjek terpotong di tepi atas layar", "Subjek menempel di tepi kanan sambil menatap ke tembok kanan yang sempit", "Wajah subjek wajib selalu berada di sudut kiri bawah"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Menempatkan mata di garis sepertiga atas dan memberi Looking Room menciptakan komposisi seimbang dan nyaman dilihat."}, {"id": "s2sts_08", "type": "mcq", "prompt": "Mengapa dalam sesi syuting B-Roll (Minggu 02) setiap klip dianjurkan direkam stabil minimal 6 detik meski di editing hanya dipakai 3–4 detik?", "options": ["Untuk menyediakan margin awal dan akhir (handles) bebas goyangan tombol REC agar editor leluasa memotong dan memberi transisi", "Karena Adobe Premiere Pro tidak bisa mengimpor video di bawah 6 detik", "Agar ukuran penyimpanan cepat penuh", "Supaya durasi ILM bisa diperpanjang menjadi 10 menit", "Karena kamera HP otomatis menghapus klip pendek"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Handles awal dan akhir mencegah masuknya getaran tangan saat menekan/melepas tombol rekam ke dalam timeline."}, {"id": "s2sts_09", "type": "mcq", "prompt": "Apa tujuan merekam 30 detik keheningan ruangan ('Room Tone') sebelum kru meninggalkan lokasi syuting?", "options": ["Menambal celah potongan audio dialog/VO agar transisi suara ruangan tetap alami tanpa jeda mati sunyi yang aneh", "Sebagai musik latar penutup layar Slogan CTA", "Untuk menguji daya tahan baterai mikrofon", "Untuk menghilangkan kebutuhan efek DeNoise selamanya", "Sebagai pengganti tepukan Slate Clap"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Room Tone menyatukan lantai suara (noise floor) pada celah potongan dialog di Timeline."}, {"id": "s2sts_10", "type": "mcq", "prompt": "Posisi mikrofon terbaik saat merekam Voice Over (VO) narator ILM di ruangan tenang sekolah agar bebas bunyi letupan huruf 'P' dan 'B' (plosive) adalah...", "options": ["Jarak sekitar 15–20 cm dengan posisi mikrofon sedikit menyamping 45° dari bibir dan kipas angin/AC dimatikan", "Menempel langsung menyentuh bibir sambil menyalakan kipas angin", "Diletakkan di ujung meja berjarak 3 meter dari pembicara", "Direkam di pinggir jalan raya saat jam pulang sekolah", "Ditutup bantal tebal hingga suara pembicara tidak terdengar"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Sudut 45° menghindari hembusan udara langsung ke kapsul mikrofon sehingga vokal terdengar bersih alami."}, {"id": "s2sts_11", "type": "mcq", "prompt": "Saat memasukkan potongan B-Roll dari Source Monitor ke Track V2 di atas suara narator (A1), mengapa editor disarankan menarik ikon 'Drag Video Only'?", "options": ["Agar suara bising bawaan rekaman B-Roll tidak ikut turun menimpa atau mengotori vokal narator di Track A1", "Supaya gambar B-Roll otomatis berubah warna menjadi hitam putih", "Agar durasi klip B-Roll memanjang dua kali lipat", "Karena Track V2 hanya bisa menerima file gambar JPG", "Untuk mengunci efek Ultra Key secara otomatis"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Drag Video Only hanya menurunkan jalur video klip sehingga Track A1 tetap bersih untuk dialog/VO."}, {"id": "s2sts_12", "type": "mcq", "prompt": "Efek bawaan Premiere Pro yang dipakai untuk menghapus latar kain hijau (Chroma Keying) secara presisi adalah...", "options": ["Ultra Key", "DeNoise", "Audio Gain", "Gaussian Blur", "Parametric EQ"], "correctIndex": 0, "timeLimitSec": 20, "points": 1000, "explanation": "Ultra Key memiliki pipet Key Color, Matte Generation, Matte Cleanup, dan Spill Suppression untuk green screen bersih."}, {"id": "s2sts_13", "type": "mcq", "prompt": "Untuk memeriksa apakah hasil penghapusan layar hijau pada efek Ultra Key sudah bersih total tanpa bercak abu-abu di latar, mode Output diubah sementara menjadi...", "options": ["Alpha Channel", "Composite", "Audio Meter", "Vectorscope", "Safe Margins"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Mode Alpha Channel menampilkan area transparan sebagai hitam pekat dan subjek solid sebagai putih bersih."}, {"id": "s2sts_14", "type": "mcq", "prompt": "Pada pemisahan 3 jalur audio ILM (A1 Vokal, A2 SFX, A3 Musik Latar), target puncak volume ideal untuk Track A1 (VO Narator) dan level musik A3 saat Audio Ducking adalah...", "options": ["A1 di -6 dB s.d. -3 dB dan A3 diturunkan ke sekitar -24 dB saat narator berbicara", "A1 di -30 dB dan A3 di 0 dB penuh", "A1 dan A3 sama-sama dinaikkan ke +6 dB (lampu merah)", "A1 dimatikan dan A2 dinaikkan ke 0 dB", "Semua jalur audio digabung ke dalam Track A1"], "correctIndex": 0, "timeLimitSec": 30, "points": 1000, "explanation": "Vokal di -6 s.d. -3 dB terdengar lantang bebas clipping sementara musik menunduk di -24 dB menjaga keterjelasan pesan."}, {"id": "s2sts_15", "type": "mcq", "prompt": "Batas aman slider Amount pada efek DeNoise Premiere Pro agar dengung ruangan berkurang namun suara narator tetap alami (tidak seperti robot) adalah...", "options": ["20% – 35%", "90% – 100%", "0% (mati)", "75% – 95%", "150%"], "correctIndex": 0, "timeLimitSec": 20, "points": 1000, "explanation": "Nilai DeNoise 20%–35% membersihkan noise tanpa memotong frekuensi alami vokal manusia."}, {"id": "s2sts_16", "type": "mcq", "prompt": "Pada panduan Safe Margins di Program Monitor Premiere Pro, kotak garis bagian dalam yang wajib ditempati seluruh teks Fakta Isu, Lower Third, dan Slogan CTA disebut...", "options": ["Title Safe (80%)", "Action Safe (90%)", "Crop Box (50%)", "Vignette Border (100%)", "Alpha Matte"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Title Safe (80%) menjamin teks tidak terpotong oleh tepi layar TV maupun ikon antarmuka ponsel."}, {"id": "s2sts_17", "type": "mcq", "prompt": "Perbedaan utama antara tahap Color Correction dan Color Grading pada proyek ILM adalah...", "options": ["Color Correction menormalkan/menyamakan eksposur dan keseimbangan warna antar-klip; Color Grading membentuk suasana emosi cerita", "Color Correction khusus untuk audio; Color Grading khusus untuk font teks", "Color Correction hanya dilakukan di HP; Color Grading dilakukan sebelum syuting", "Color Correction membuat video hitam putih; Color Grading mengekspor MP4", "Keduanya adalah istilah lain dari Audio Ducking"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Correction memastikan semua klip seragam normal terlebih dahulu sebelum Grading membangun mood visual."}, {"id": "s2sts_18", "type": "mcq", "prompt": "Mengapa pewarnaan mood Babak Masalah (dingin/pucat) vs Babak Solusi (hangat/cerah) pada ILM lebih efektif dipasang pada Adjustment Layer di Track teratas (V5)?", "options": ["Satu lapisan Adjustment Layer langsung mewarnai seluruh klip di bawahnya secara seragam dan mudah diberi transisi Cross Dissolve antar-babak", "Adjustment Layer otomatis menaikkan resolusi video dari 720p ke 8K", "Premiere Pro melarang pemasangan Lumetri Color pada klip biasa", "Adjustment Layer menghapus semua celah hitam (black gap) di timeline", "Adjustment Layer hanya berfungsi untuk menambah musik latar"], "correctIndex": 0, "timeLimitSec": 30, "points": 1000, "explanation": "Adjustment Layer bertindak sebagai kaca filter menyeluruh sehingga grading cepat, konsisten, dan non-destruktif."}, {"id": "s2sts_19", "type": "mcq", "prompt": "Pengaturan standar Master Export video ILM Full HD (1920×1080) siap tayang pada jendela Export Media (Ctrl + M) Premiere Pro adalah...", "options": ["Format: H.264 • Preset: Match Source - High Bitrate • Source Range: Sequence In/Out (.mp4)", "Format: MP3 • Preset: Audio Only (.mp3)", "Format: PNG Sequence • Preset: Thumbnail (.png)", "Format: GIF Animated • Resolusi 320×240", "Format: QuickTime Uncompressed 40 GB tanpa audio"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "H.264 (.mp4) dengan Match Source - High Bitrate menghasilkan kualitas Full HD tajam dengan ukuran file efisien."}, {"id": "s2sts_20", "type": "mcq", "prompt": "Manakah yang termasuk bagian dari Audit 5 Titik Quality Control (QC) wajib sebelum mengumpulkan Master Video STS ILM?", "options": ["Cek durasi 45–60 detik, nol Black Frame, vokal -6 dB & BGM Ducking -24 dB, teks aman Safe Margins bebas typo, serta warna seragam & credit kru lengkap", "Langsung mengunggah file .prproj mentah tanpa diekspor menjadi .mp4", "Menghapus seluruh audio latar belakang agar ukuran file kecil", "Membiarkan celah hitam 2 detik di tengah video sebagai jeda", "Mengumpulkan video tanpa menonton hasil akhirnya terlebih dahulu"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "QC 5 titik memastikan setiap kesalahan teknis tertangkap dan diperbaiki sebelum video diserahkan untuk penilaian."}]},
    {"id": "tpl_pav_s2_sas_shortmovie", "ownerId": "school_template", "ownerName": "Template Sekolah", "isPublicTemplate": true, "title": "Pra-SAS Semester 2: Produksi & Editing Short Movie 3 Menit", "subjectKey": "editing_audio_video", "subjectLabel": "Editing Audio & Video", "gradeLevel": "XI DKV", "kkm": 75, "description": "20 soal pilihan ganda 5 opsi (A–E) persiapan SAS Semester 2: Struktur 3 Babak, Floor Plan & 180-Degree Rule, Master/OTS Coverage, Insert Shot, Wild Foley, Sync Audio, J-Cut/L-Cut, Sound Design 5 Track, Lumetri Scopes & Rolling End Credits.", "createdAt": "2026-12-13T07:05:00.000Z", "updatedAt": "2026-12-13T07:05:00.000Z", "questions": [{"id": "s2sas_01", "type": "mcq", "prompt": "Proporsi pembagian Struktur 3 Babak yang ideal untuk Short Movie berdurasi 3 menit (180 detik) adalah...", "options": ["Babak 1 Setup ±45 detik — Babak 2 Konflik/Eskalasi ±90 detik — Babak 3 Klimaks & Resolusi ±45 detik", "Opening Credit 120 detik — Cerita 30 detik — End Credit 30 detik", "Setup 150 detik — Konflik 15 detik — Resolusi 15 detik", "Hanya berisi perkenalan tokoh selama 3 menit tanpa konflik", "Konflik 10 detik — Bloopers di balik layar 170 detik"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Rasio 25%–50%–25% menjaga struktur 3 babak terasa utuh, padat, dan memuaskan dalam 3 menit."}, {"id": "s2sas_02", "type": "mcq", "prompt": "Apa akibat visual jika kameramen melanggar aturan '180-Degree Rule' (menyeberangi Garis Aksi imajiner) saat merekam adegan dialog dua orang?", "options": ["Arah pandang kedua tokoh tampak tertukar atau menghadap arah yang sama sehingga penonton bingung orientasi ruang", "Audio dialog otomatis terbalik ke belakang", "Warna video berubah menjadi terlalu biru", "Resolusi kamera turun dari 1080p menjadi 480p", "Klip video tidak dapat dimasukkan ke Timeline Premiere Pro"], "correctIndex": 0, "timeLimitSec": 30, "points": 1000, "explanation": "Menjaga semua posisi kamera di satu sisi Garis Aksi memastikan Aktor A dan B terlihat saling bertatapan saat dipotong."}, {"id": "s2sas_03", "type": "mcq", "prompt": "Denah tampak atas (bird's-eye view) yang memetakan posisi aktor, jendela cahaya, Garis Aksi 180°, dan titik peletakan kamera sebelum syuting disebut...", "options": ["Floor Plan", "Waveform", "Lower Third", "Running Text", "Timecode"], "correctIndex": 0, "timeLimitSec": 20, "points": 1000, "explanation": "Floor Plan mempercepat setup kamera di lokasi dan mencegah pelanggaran 180-Degree Rule."}, {"id": "s2sas_04", "type": "mcq", "prompt": "Dalam strategi pengambilan gambar dialog film ('Coverage'), urutan shot yang paling efisien di satu lokasi adalah...", "options": ["Master Shot utuh → Over-the-Shoulder (OTS) A & B → Close-Up Emosi & Insert Shot", "Close-Up mata dulu → End Credit → baru mencari lokasi Master Shot", "Merekam hanya dengan 1 sudut Wide statis dari awal sampai akhir film", "Mengambil Insert Shot saja tanpa memperlihatkan aktor", "Langsung merekam suara musik di lapangan"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Master Shot mengunci blocking dan continuity ruang terlebih dahulu sebelum diperdalam dengan OTS, Close-Up, dan Insert."}, {"id": "s2sas_05", "type": "mcq", "prompt": "Apa fungsi utama kegiatan 'Table Read' memakai stopwatch sebelum hari syuting Short Movie?", "options": ["Menguji apakah dialog terasa alami diucapkan dan memastikan estimasi durasi cerita pas di kisaran 3 menit", "Menentukan harga sewa komputer lab", "Menggantikan proses Color Grading", "Menghapus peran Sound Recordist di lapangan", "Membuat animasi teks di Essential Graphics"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Table Read menemukan dialog yang kaku serta mengontrol durasi naskah sebelum turun ke lokasi."}, {"id": "s2sas_06", "type": "mcq", "prompt": "Jika pada Master Shot Aktor A berada di kiri layar menghadap ke kanan, maka pada shot Over-the-Shoulder (OTS) dan Close-Up Aktor A wajib...", "options": ["Tetap menghadap ke kanan layar dengan Looking Room di sebelah kanan (Eyeline Match)", "Berbalik menghadap ke kiri layar", "Menatap lurus ke tengah lensa kamera", "Membelakangi kamera sepenuhnya", "Berpindah duduk ke sisi kanan bingkai"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Eyeline Match menjaga kesinambungan arah pandang sehingga potongan antar-tokoh terasa saling berhadapan."}, {"id": "s2sas_07", "type": "mcq", "prompt": "Istilah 'Circle Take' yang dicatat oleh Script / Continuity Keeper di kertas Shot List saat syuting berarti...", "options": ["Nomor take terbaik yang dilingkari di lokasi untuk menjadi pilihan utama editor saat merakit Timeline", "Gerakan kamera berputar 360 derajat mengelilingi aktor", "Take yang rusak karena lupa menekan tombol REC", "Efek lingkaran Vignette pada Lumetri Color", "Rekaman suara bel sekolah di koridor"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Circle Take menghemat waktu editor saat menyortir puluhan file mentah di Lab Premiere Pro."}, {"id": "s2sas_08", "type": "mcq", "prompt": "Mengapa pengambilan 'Reaction Shot' (Close-Up wajah tokoh yang sedang diam mendengarkan) sangat penting dalam Short Movie 3 menit?", "options": ["Memperlihatkan dampak emosional dialog pada lawan bicara dan memungkinkan penerapan teknik L-Cut yang menyentuh", "Sekadar menambah jumlah file di folder 01_Footage", "Agar aktor tidak perlu menghafal dialog sama sekali", "Untuk menyembunyikan suara musik latar", "Karena kamera tidak boleh merekam orang yang sedang berbicara"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Reaksi wajah pendengar sering kali membawa bobot emosi lebih besar daripada sekadar melihat mulut pembicara."}, {"id": "s2sas_09", "type": "mcq", "prompt": "Shot detail jarak dekat pada benda atau aksi kecil (seperti tangan gemetar, jam dinding, pintu terbuka, catatan kertas) yang menyelamatkan editor dari Jump Cut disebut...", "options": ["Insert Shot", "Establishing Shot", "Aerial Shot", "Extreme Wide Shot", "Silhouette Shot"], "correctIndex": 0, "timeLimitSec": 20, "points": 1000, "explanation": "Insert Shot memperkuat narasi visual sekaligus menutupi potongan lompat (jump cut) secara halus."}, {"id": "s2sas_10", "type": "mcq", "prompt": "Rekaman efek suara asli di lokasi tanpa dialog (langkah sepatu di koridor, daun pintu ditutup, kursi digeser) sebelum kru bubar disebut...", "options": ["Wild Foley / Wild Sound", "Audio Ducking", "Comparison View", "Alpha Channel", "Auto Reframe"], "correctIndex": 0, "timeLimitSec": 20, "points": 1000, "explanation": "Wild Foley memberi tekstur suara autentik yang sinkron dengan lokasi nyata film pendek."}, {"id": "s2sas_11", "type": "mcq", "prompt": "Cara tercepat menyinkronkan klip video kamera utama (V1/A1) dengan rekaman audio bersih HP kedua (A2) menggunakan tepukan Slate Clap di Premiere Pro adalah...", "options": ["Blok klip video dan audio eksternal → Klik Kanan → Synchronize → pilih Audio (atau sejajarkan puncak spike Clap) → Ctrl + L", "Memasang efek Ultra Key pada klip audio", "Mengubah kecepatan video menjadi 200%", "Menghapus track V1 dan hanya menyisakan audio", "Menekan tombol Ctrl + M untuk ekspor dulu"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Fitur Synchronize berbasis Audio (atau penyelarasan manual clap spike) menyatukan gambar dan suara eksternal secara presisi."}, {"id": "s2sas_12", "type": "mcq", "prompt": "Prinsip 'Cutting on Action' (memotong pergantian shot tepat di tengah gerakan aktor) membuat hasil editing terasa mulus karena...", "options": ["Perhatian mata penonton mengikuti arah gerakan subjek sehingga perpindahan ukuran shot terasa alami dan tak menyentak", "Gerakan aktor otomatis menjadi slow motion", "Ukuran file ekspor berkurang drastis", "Suara bising latar belakang langsung hilang", "Warna kedua kamera otomatis menjadi sama"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Cutting on action memanfaatkan kontinuitas gerak untuk menyamarkan sambungan edit (invisible cut)."}, {"id": "s2sas_13", "type": "mcq", "prompt": "Perbedaan tepat antara teknik 'J-Cut' dan 'L-Cut' di Timeline Premiere Pro adalah...", "options": ["J-Cut memasukkan audio adegan berikutnya lebih dulu sebelum gambarnya berubah; L-Cut meneruskan audio sebelumnya ke atas gambar berikutnya (Reaction Shot)", "J-Cut khusus untuk teks judul; L-Cut khusus untuk logo penutup", "J-Cut mempercepat klip; L-Cut memperlambat klip", "J-Cut memotong sisi kiri Playhead; L-Cut memotong sisi kanan Playhead", "J-Cut dan L-Cut hanya tersedia di After Effects"], "correctIndex": 0, "timeLimitSec": 30, "points": 1000, "explanation": "J-Cut (pre-lap audio) dan L-Cut (post-lap audio) menghilangkan kesan dialog kaku 'ping-pong'."}, {"id": "s2sas_14", "type": "mcq", "prompt": "Shortcut yang ditahan saat menggeser ujung klip audio SAJA tanpa menggeser klip videonya (meski masih ter-link) untuk membentuk J-Cut atau L-Cut di Premiere Pro adalah...", "options": ["Tombol Alt (Option di Mac) + Drag tepi klip audio", "Tombol Shift + Delete", "Tombol Ctrl + N", "Tombol Capslock + Spasi", "Tombol F9"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Menahan Alt memungkinkan penyesuaian independen pada bagian audio atau video klip yang ter-link."}, {"id": "s2sas_15", "type": "mcq", "prompt": "Fungsi memasang audio crossfade 'Constant Power' (Ctrl + Shift + D) berdurasi 4–6 frame di sambungan antar-klip dialog adalah...", "options": ["Menghilangkan bunyi 'klik/pop' kasar dan menghaluskan perpindahan lantai suara antar-potongan", "Menaikkan volume dialog hingga +12 dB", "Mengubah dialog menjadi efek gema stadion", "Menghapus seluruh trek musik di Track A5", "Mengunci durasi film menjadi tepat 1 menit"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Constant Power mencegah suara patah mendadak pada sambungan potongan dialog."}, {"id": "s2sas_16", "type": "mcq", "prompt": "Dalam tata suara film pendek 5 lapisan (A1–A5), fungsi meletakkan 'Silence Moment' (menghentikan musik sejenak 1–2 detik tepat sebelum puncak klimaks) adalah...", "options": ["Membangun kontras ketegangan dramatis sehingga perhatian penonton terkunci penuh pada dialog/ekspresi klimaks", "Karena file musiknya lupa diperpanjang", "Untuk menghemat kapasitas harddisk lab", "Supaya penonton mengira videonya rusak", "Untuk menghapus suara Foley langkah kaki"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Dinamika suara dan keheningan strategis jauh lebih menyentuh daripada memutar musik datar non-stop 3 menit."}, {"id": "s2sas_17", "type": "mcq", "prompt": "Mengapa editor film menggunakan panel 'Lumetri Scopes' (Waveform & Vectorscope) saat melakukan Shot Matching daripada hanya mengandalkan mata pada layar monitor?", "options": ["Karena tiap layar monitor/HP punya kecerahan & kalibrasi berbeda, sedangkan Scopes memberi ukuran objektif kecerahan (0–100 IRE) dan garis Skin Tone", "Karena Lumetri Scopes otomatis menulis naskah film", "Agar komputer lab tidak membutuhkan layar monitor", "Untuk menambahkan subtitle secara otomatis", "Karena fitur Color Correction tidak bisa dibuka tanpa audio"], "correctIndex": 0, "timeLimitSec": 30, "points": 1000, "explanation": "Waveform menjaga highlight/shadow aman (0–100 IRE) dan Vectorscope memastikan warna kulit akurat di semua layar."}, {"id": "s2sas_18", "type": "mcq", "prompt": "Fitur pada panel Lumetri Color yang membelah layar Program Monitor menjadi Reference Shot (kiri) dan Current Shot (kanan) agar proses Shot Matching OTS A & OTS B cepat akurat adalah...", "options": ["Comparison View", "Razor View", "Safe Margins", "Audio Track Mixer", "Source Monitor"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Comparison View menampilkan dua shot berdampingan langsung untuk pencocokan warna dan eksposur presisi."}, {"id": "s2sas_19", "type": "mcq", "prompt": "Cara tercepat membuat Rolling End Credits (daftar kru & pemeran bergulir naik halus dari bawah ke atas seperti bioskop) di Essential Graphics Premiere Pro adalah...", "options": ["Mengetik seluruh daftar kredit dalam satu layer teks lalu mencentang opsi 'Roll' pada pengaturan Essential Graphics", "Membuat 40 layer teks terpisah dan menaruh keyframe Position satu per satu", "Memasang efek Ultra Key pada latar hitam", "Menggunakan tombol Q dan W berulang kali", "Mengimpor file Excel langsung ke Timeline"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Opsi 'Roll' otomatis menganimasikan guliran kredit; kecepatannya diatur cukup dengan memanjangkan/memendekkan durasi klip teks."}, {"id": "s2sas_20", "type": "mcq", "prompt": "Jika kecepatan gulir Rolling End Credits terasa terlalu cepat sehingga nama kru sulit dibaca saat Screening SAS, perbaikan paling tepat di Timeline adalah...", "options": ["Memanjangkan durasi klip grafis End Credits di Timeline (misal dari 8 detik menjadi 18 detik)", "Memotong setengah nama anggota kelompok agar teks lebih pendek", "Menaikkan volume musik penutup ke 0 dB", "Mengubah resolusi Sequence menjadi 480p", "Menghapus efek Fade-Out di akhir film"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Pada teks berfitur Roll, durasi klip yang lebih panjang secara otomatis memperlambat laju guliran agar nyaman dibaca."}]},
    {"id": "tpl_pav_s3_sts_tvc", "ownerId": "school_template", "ownerName": "Template Sekolah", "isPublicTemplate": true, "title": "Pra-STS Semester 3: Produksi TVC Komersial & Speed Ramping", "subjectKey": "editing_audio_video", "subjectLabel": "Editing Audio & Video", "gradeLevel": "XII DKV", "kkm": 75, "description": "15 soal pilihan ganda 5 opsi (A–E) persiapan STS Semester 3: Creative Brief, Hero Product 60fps, Label Out, Speed Ramping Time Remapping, Optical Flow, Sensory Foley, HSL Secondary Color Pop & Auto Reframe 16:9 + 9:16.", "createdAt": "2026-12-13T07:10:00.000Z", "updatedAt": "2026-12-13T07:10:00.000Z", "questions": [{"id": "s3sts_01", "type": "mcq", "prompt": "Mengapa bagian 3 detik pertama ('Visual Hook') pada iklan komersial 30–45 detik sangat krusial?", "options": ["Menahan perhatian penonton agar tidak skip dan langsung memicu rasa ingin tahu terhadap produk", "Untuk menampilkan daftar nama kru produksi lengkap", "Sebagai layar hitam jeda sebelum video mulai", "Untuk menurunkan kualitas resolusi gambar", "Agar durasi iklan bisa mencapai 10 menit"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Audiens digital memutuskan bertahan atau melewati iklan dalam 3 detik pertama."}, {"id": "s3sts_02", "type": "mcq", "prompt": "Tujuan merekam shot Hero Product (tuangan minuman, buka kemasan, detail tekstur) pada 60 fps adalah...", "options": ["Agar footage dapat diperlambat menjadi slow motion mulus di sequence 24/30 fps tanpa patah-patah", "Supaya file video tidak memiliki suara", "Agar orientasi layar berubah ke 1:1 persegi", "Untuk mengurangi ketajaman lensa", "Karena Premiere Pro tidak mendukung 30 fps"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "60 fps menyediakan dua kali lebih banyak frame per detik untuk slow-mo dan Speed Ramping halus."}, {"id": "s3sts_03", "type": "mcq", "prompt": "Apa arti aturan wajib 'Label Out' ketika talent memegang produk pada syuting TVC komersial?", "options": ["Logo dan nama merek kemasan selalu menghadap jelas ke kamera dan tidak tertutup jari talent", "Stiker label produk harus dilepas sebelum syuting", "Produk selalu disembunyikan di luar frame", "Kamera hanya menyorot bagian belakang kemasan", "Merek produk ditutupi efek blur"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Keterbacaan merek produk adalah prioritas mutlak dalam produksi iklan komersial."}, {"id": "s3sts_04", "type": "mcq", "prompt": "Fungsi menempatkan karton putih ('Bounce Card') di dekat depan kemasan produk saat memakai cahaya jendela samping adalah...", "options": ["Memantulkan cahaya lembut untuk menerangi label depan dan mengisi bayangan gelap secara natural", "Menghalangi cahaya agar produk menjadi gelap total", "Mengganti latar belakang menjadi warna biru", "Mempercepat frame rate kamera", "Menahan getaran suara kipas"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Bounce Card memantulkan cahaya alami sebagai fill light ekonomis yang rapi."}, {"id": "s3sts_05", "type": "mcq", "prompt": "Mengapa Packshot penutup TVC sebaiknya meletakkan produk di zona tengah aman (Center-Safe) dengan ruang kosong bersih?", "options": ["Memudahkan penempatan tagline/logo dan memastikan produk tetap utuh saat dikonversi ke format 9:16 (Reels/TikTok)", "Agar produk tampak sekecil mungkin di pojok layar", "Supaya editor tidak perlu menambahkan tagline", "Karena fitur Auto Reframe hanya bekerja pada layar hitam", "Agar durasi Packshot cukup 0,5 detik saja"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Center-Safe menjaga komposisi tetap kuat di layar lebar 16:9 maupun layar vertikal 9:16."}, {"id": "s3sts_06", "type": "mcq", "prompt": "Shortcut keyboard di Timeline Premiere Pro untuk menandai ketukan beat musik secara cepat saat lagu diputar adalah...", "options": ["Tombol M (Add Marker)", "Tombol G (Audio Gain)", "Tombol C (Razor)", "Tombol P (Pen Tool)", "Tombol V (Selection)"], "correctIndex": 0, "timeLimitSec": 20, "points": 1000, "explanation": "Marker (M) menandai puncak hentakan beat sehingga pemotongan klip komersial presisi."}, {"id": "s3sts_07", "type": "mcq", "prompt": "Untuk membuat Speed Ramp halus (cepat 300% lalu mengerem lembut ke 50%) pada klip Premiere Pro, menu yang dipilih lewat klik kanan lencana 'fx' klip adalah...", "options": ["Time Remapping > Speed", "Motion > Rotation", "Opacity > Blend Mode", "Audio > Volume", "Lumetri > Vignette"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Time Remapping > Speed membuka kurva kecepatan langsung pada klip di Timeline."}, {"id": "s3sts_08", "type": "mcq", "prompt": "Agar perubahan kecepatan pada Time Remapping tidak patah menyentak (sudut 90°), editor harus...", "options": ["Memisahkan/menarik belahan titik keyframe menjadi lereng kurva melengkung (ramp handle)", "Menghapus seluruh keyframe kecepatan", "Menambahkan efek DeNoise 100%", "Memotong klip menjadi 20 bagian kecil", "Menurunkan volume musik ke -40 dB"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Lereng kurva ramp menciptakan akselerasi dan deselerasi mulus yang sinematik."}, {"id": "s3sts_09", "type": "mcq", "prompt": "Mode Time Interpolation yang menghasilkan gerakan slow motion paling mulus dengan menghitung piksel frame sisipan adalah...", "options": ["Optical Flow", "Frame Sampling", "Ultra Key", "Constant Power", "Safe Margins"], "correctIndex": 0, "timeLimitSec": 20, "points": 1000, "explanation": "Optical Flow menginterpolasi gerak piksel sehingga slow-mo ekstrem tetap halus."}, {"id": "s3sts_10", "type": "mcq", "prompt": "Titik paling tepat meletakkan puncak volume efek suara 'Whoosh' saat mendampingi Speed Ramp adalah...", "options": ["Tepat pada puncak kecepatan tertinggi / titik sambungan perpindahan antar-klip", "5 detik setelah video selesai", "Di tengah layar hitam awal sebelum gambar muncul", "Berlawanan arah dengan tempo musik", "Di akhir credit title saja"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Keselarasan puncak Whoosh dengan puncak gerak cepat menguatkan sensasi energi transisi."}, {"id": "s3sts_11", "type": "mcq", "prompt": "Suara es berdenting, desis botol dibuka, atau bunyi renyah gigitan pada iklan F&B termasuk kategori...", "options": ["Sensory Foley / SFX", "Room Tone", "Running Text", "Shot Matching", "Lower Third"], "correctIndex": 0, "timeLimitSec": 20, "points": 1000, "explanation": "Sensory Foley menggugah indra audiens sehingga produk terasa segar dan menggoda."}, {"id": "s3sts_12", "type": "mcq", "prompt": "Efek suara menanjak berdurasi 1–2 detik ('Riser') paling efektif ditempatkan pada momen...", "options": ["Menjelang kemunculan layar Packshot & tagline merek penutup untuk membangun klimaks", "Sepanjang seluruh 45 detik tanpa berhenti", "Menggantikan seluruh suara narator", "Hanya saat layar menjadi hitam kosong", "Di belakang suara kipas angin"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Riser membangun antisipasi naik sebelum klimaks visual Packshot."}, {"id": "s3sts_13", "type": "mcq", "prompt": "Tab di Lumetri Color yang dipakai editor untuk mengisolasi dan meningkatkan saturasi khusus warna kemasan produk tanpa mengubah warna kulit talent adalah...", "options": ["HSL Secondary", "Vignette", "Basic Exposure", "Safe Margins", "Audio Gain"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "HSL Secondary memungkinkan seleksi warna spesifik (Hue/Sat/Luma) secara terisolasi."}, {"id": "s3sts_14", "type": "mcq", "prompt": "Fitur bawaan Premiere Pro yang mengubah Sequence 16:9 menjadi format vertikal 9:16 sambil melacak posisi subjek secara otomatis adalah...", "options": ["Auto Reframe Sequence", "Ultra Key", "Ripple Delete", "Create Proxy", "Render and Replace"], "correctIndex": 0, "timeLimitSec": 20, "points": 1000, "explanation": "Auto Reframe Sequence mengotomatisasi reframing ke 9:16 untuk Reels, TikTok, dan Shorts."}, {"id": "s3sts_15", "type": "mcq", "prompt": "Resolusi Full HD standar yang benar untuk paket Multi-Aspect Delivery (16:9 Landscape & 9:16 Vertical) adalah...", "options": ["1920 × 1080 px (16:9) dan 1080 × 1920 px (9:16)", "1080 × 1080 px dan 640 × 480 px", "720 × 720 px dan 1280 × 720 px", "3840 × 1080 px dan 500 × 500 px", "800 × 600 px untuk keduanya"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "1920×1080 untuk layar mendatar dan 1080×1920 untuk layar vertikal Full HD."}]},
    {"id": "tpl_pav_s3_sas_doc", "ownerId": "school_template", "ownerName": "Template Sekolah", "isPublicTemplate": true, "title": "Pra-SAS Semester 3: Mini Dokumenter, Multicam & Showreel Portofolio", "subjectKey": "editing_audio_video", "subjectLabel": "Editing Audio & Video", "gradeLevel": "XII DKV", "kkm": 75, "description": "15 soal pilihan ganda 5 opsi (A–E) persiapan SAS Semester 3: Riset & Pertanyaan Terbuka, Setup 2 Kamera 30° Rule, Silent Nod, B-Roll Observasional, Radio Cut, Multicam Switch, Captions, Broadcast Loudness -14 LUFS & Personal Showreel.", "createdAt": "2026-12-13T07:15:00.000Z", "updatedAt": "2026-12-13T07:15:00.000Z", "questions": [{"id": "s3sas_01", "type": "mcq", "prompt": "Contoh pertanyaan terbuka (open-ended) yang paling efektif memancing cerita mendalam dari narasumber Mini Dokumenter adalah...", "options": ["'Bagaimana kisah perjuangan terberat yang Bapak lalui saat pertama merintis usaha ini?'", "'Apakah Bapak jualan setiap hari?'", "'Sudah buka dari jam 7 pagi ya Bu?'", "'Ini usaha milik sendiri kan Pak?'", "'Harganya sepuluh ribu rupiah ya?'"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Pertanyaan 'Bagaimana/Mengapa' menghasilkan cerita emosional, bukan jawaban singkat 'Ya/Tidak'."}, {"id": "s3sas_02", "type": "mcq", "prompt": "Dalam wawancara dokumenter sinematik 2 kamera, sudut perbedaan minimal antara Cam A (Medium Shot) dan Cam B (Close-Up) agar perpindahan angle terasa mulus tanpa Jump Cut adalah...", "options": ["Sekitar 30 derajat (30-Degree Rule) dengan perubahan ukuran shot yang jelas", "0 derajat dengan ukuran shot sama persis", "180 derajat saling berhadapan di belakang kepala narasumber", "Cam B diarahkan ke langit-langit ruangan", "Kamera A vertikal 9:16 dan Kamera B 16:9"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Perbedaan sudut ±30° dan ukuran shot MS vs CU memungkinkan potongan wawancara tak terasa melompat."}, {"id": "s3sas_03", "type": "mcq", "prompt": "Di manakah posisi duduk pewawancara yang ideal saat syuting wawancara dokumenter gaya off-axis?", "options": ["Tepat di samping lensa Cam A sehingga narasumber menatap pewawancara ke arah Looking Room (tidak kaku melotot ke lensa)", "Di belakang punggung narasumber", "Berdiri di ujung jalan berjarak 10 meter", "Duduk di depan lensa menutupi wajah narasumber", "Di luar ruangan menggunakan pengeras suara"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Off-axis eye-line membuat wawancara terasa intim, nyaman, dan sinematik."}, {"id": "s3sas_04", "type": "mcq", "prompt": "Apa yang dimaksud dengan etika 'Silent Nod' yang wajib dipraktikkan pewawancara saat narasumber sedang berbicara?", "options": ["Mengangguk ramah dan tersenyum tanpa mengeluarkan gumaman ('iya/he-eh') yang akan bocor mengotori rekaman audio", "Mematikan mikrofon narasumber di tengah jawaban", "Tidak melihat wajah narasumber sama sekali", "Memotong kalimat narasumber sebelum selesai", "Menggelengkan kepala saat narasumber bercerita"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Gumaman pewawancara menempel di suara narasumber dan merusak kualitas potongan Radio Cut."}, {"id": "s3sas_05", "type": "mcq", "prompt": "Pendekatan pengambilan B-Roll dokumenter secara autentik tanpa menyuruh narasumber berpose kaku ke kamera disebut gaya...", "options": ["Fly on the Wall (Observasional)", "Hard-Selling Vlog", "Selfie Monolog", "Green Screen Studio", "Stop Motion"], "correctIndex": 0, "timeLimitSec": 20, "points": 1000, "explanation": "Gaya observasional menangkap kejujuran aktivitas nyata narasumber."}, {"id": "s3sas_06", "type": "mcq", "prompt": "Apa fungsi suara aktivitas asli lokasi ('Natural Sound / Nat Sound') di pembuka dan jeda antar-babak Mini Dokumenter?", "options": ["Menghadirkan keaslian suasana ruang nyata dan memberi 'Breathing Room' agar emosi cerita meresap", "Menenggelamkan suara wawancara narasumber", "Menggantikan kebutuhan subtitle", "Memperbesar ukuran resolusi kamera", "Menghapus warna pada video"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Nat Sound membuat dokumenter terasa hidup dan autentik."}, {"id": "s3sas_07", "type": "mcq", "prompt": "Langkah paling strategis bagi editor dokumenter saat mulai mengolah wawancara mentah 15 menit menjadi cerita 3–4 menit adalah...", "options": ["Menyusun Paper Edit dan 'Radio Cut' (tulang punggung cerita audio) terlebih dahulu sebelum menutup gambar dengan B-Roll", "Langsung melakukan Color Grading pada seluruh 15 menit mentah", "Memasang efek transisi 3D setiap 2 detik", "Menaruh seluruh B-Roll secara acak lalu membuang suara wawancara", "Mempercepat wawancara 400% agar selesai dalam 3 menit"], "correctIndex": 0, "timeLimitSec": 30, "points": 1000, "explanation": "Radio Cut memastikan alur emosi dan struktur narasi kuat sebelum pemolesan visual."}, {"id": "s3sas_08", "type": "mcq", "prompt": "Fungsi segmen 'Cold Open' (10–15 detik kutipan terkuat sebelum judul muncul) pada Mini Dokumenter adalah...", "options": ["Langsung memancing rasa penasaran penonton sejak detik pertama sebelum masuk ke judul dan perkenalan tokoh", "Menampilkan daftar pustaka riset selama 15 detik", "Menutup film dengan layar hitam kosong", "Menurunkan volume audio hingga bisu", "Menguji kecepatan koneksi internet"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Cold Open memberi pengait emosional instan bagi audiens dokumenter."}, {"id": "s3sas_09", "type": "mcq", "prompt": "Pada mode Multi-Camera Monitor Premiere Pro, cara cepat berpindah antara Cam A (MS) dan Cam B (CU) secara real-time saat video diputar adalah...", "options": ["Menekan tombol angka 1 dan 2 pada keyboard", "Menekan Ctrl + M berulang kali", "Menghapus track V1 secara manual", "Menekan tombol F9 pada audio", "Mengubah font pada Essential Graphics"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Angka 1, 2, 3 pada mode Multicam memotong dan memilih angle kamera secara instan."}, {"id": "s3sas_10", "type": "mcq", "prompt": "Kaidah keterbacaan standar untuk pemasangan Subtitle / Captions pada Mini Dokumenter adalah...", "options": ["Maksimal 1–2 baris per tampilan (≤42 karakter/baris), Sans-Serif kontras tinggi, bebas typo, dan aman di Title Safe", "Satu paragraf 6 baris memenuhi setengah layar", "Menggunakan huruf sambung tipis warna kuning di latar putih", "Tampil hanya 0,3 detik per kalimat panjang", "Ditempatkan menutupi mata narasumber"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Maksimal 2 baris dengan kontras jelas memastikan subtitle nyaman dibaca di layar HP maupun proyektor."}, {"id": "s3sas_11", "type": "mcq", "prompt": "Standar tingkat kekerasan audio rata-rata (Integrated Loudness) yang direkomendasikan untuk penayangan digital seperti YouTube & streaming modern adalah...", "options": ["-14 LUFS dengan True Peak maksimal -1.0 dBTP", "+6 LUFS dengan lampu indikator merah penuh", "-45 LUFS agar nyaris tidak terdengar", "0 LUFS tanpa batas limiter", "-1 LUFS pada semua track"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "-14 LUFS adalah standar loudness platform digital modern agar nyaman dan konsisten."}, {"id": "s3sas_12", "type": "mcq", "prompt": "Perbedaan utama antara 'Burn-in Captions' dengan file subtitle '.SRT' saat ekspor dokumenter adalah...", "options": ["Burn-in Captions tertanam permanen ke dalam gambar video; file .SRT terpisah sehingga bisa dinyalakan/dimatikan penonton (CC)", "Burn-in Captions hanya berupa suara; .SRT berupa gambar JPG", "Burn-in Captions tidak bisa dibaca di HP; .SRT tidak bisa dibaca di YouTube", "Keduanya otomatis menghapus suara narasumber", "File .SRT hanya dapat dibuka di Microsoft Excel"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Burn-in cocok untuk media sosial/screening offline, sedangkan .SRT ideal untuk tombol CC di YouTube."}, {"id": "s3sas_13", "type": "mcq", "prompt": "Karakter Color Grading yang paling tepat untuk Mini Dokumenter profil UMKM atau komunitas sekolah adalah...", "options": ["Natural, bersih, skin tone sehat dan autentik sehingga cerita narasumber terasa jujur dan dekat", "Warna neon ekstrem ungu-hijau pada seluruh wajah", "Efek strobo berkedip cepat sepanjang wawancara", "Over-exposed putih silau hingga detail wajah hilang", "Saturasi dinaikkan ke 200%"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Kejujuran visual dan warna kulit natural memperkuat empati penonton terhadap tokoh dokumenter."}, {"id": "s3sas_14", "type": "mcq", "prompt": "Aturan emas penyusunan Personal Editor Showreel berdurasi 30–45 detik untuk melamar PKL, kerja, atau klien adalah...", "options": ["Buka dengan 3–5 detik cuplikan TERBAIK, cantumkan label peran jujur di tiap cuplikan, dan tutup dengan kartu kontak bersih", "Taruh video terlama dan paling biasa saja di 20 detik pertama", "Masukkan seluruh proyek 4 menit secara utuh hingga Showreel berdurasi 20 menit", "Jangan mencantumkan nama dan kontak agar tampak misterius", "Klaim seluruh pekerjaan tim sebagai karya sendiri tanpa label peran"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Showreel adalah CV visual: kualitas tertinggi di 5 detik pertama + transparansi peran + kontak jelas."}, {"id": "s3sas_15", "type": "mcq", "prompt": "Mengapa mencantumkan label peran (misal 'Editor & Colorist' atau 'DOP') pada cuplikan karya kelompok di Personal Showreel menjadi etika profesional wajib?", "options": ["Agar klien/rekruter mengetahui secara jujur keahlian dan kontribusi spesifik kita di dalam proyek tim tersebut", "Supaya layar tampak penuh tulisan", "Untuk menutupi kesalahan framing di sudut gambar", "Agar durasi video bertambah 2 menit", "Karena diwajibkan menyembunyikan nama sekolah"], "correctIndex": 0, "timeLimitSec": 25, "points": 1000, "explanation": "Kejujuran peran membangun kepercayaan profesional di industri kreatif dan pengujian UKK."}]}
    /* === SEM2_SEM3_TEMPLATES_END === */
  ];
}

// Separate a plain quiz object into public structure + encrypted vault
async function sealQuizRecord(plainQuiz, secret) {
  const vaultMap = {};
  const publicQuestions = (plainQuiz.questions || []).map((q, idx) => {
    const qid = String(q.id || `q_${idx + 1}`);
    const qType = ["mcq", "multi", "tf", "short"].includes(q.type) ? q.type : "mcq";
    let opts = [];
    if (qType === "tf") {
      opts = ["Benar", "Salah"];
    } else if (qType !== "short") {
      opts = (Array.isArray(q.options) ? q.options : [])
        .map(o => String(o || "").trim())
        .filter(Boolean)
        .slice(0, 5);
      if (opts.length < 2) {
        opts = ["Opsi A", "Opsi B", "Opsi C", "Opsi D"];
      }
    }

    const safeCorrectIdx = Math.max(0, Math.min(Math.max(0, opts.length - 1), Number(q.correctIndex) || 0));
    const safeCorrectIndices = Array.isArray(q.correctIndices) && q.correctIndices.length
      ? q.correctIndices.map(Number).filter(n => n >= 0 && n < opts.length)
      : [safeCorrectIdx];

    vaultMap[qid] = {
      type: qType,
      correctIndex: safeCorrectIdx,
      correctIndices: safeCorrectIndices.length ? safeCorrectIndices : [0],
      acceptedAnswers: Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers.map(a => String(a || "").trim()).filter(Boolean) : [],
      explanation: String(q.explanation || "").trim()
    };

    return {
      id: qid,
      type: qType,
      prompt: String(q.prompt || "").trim(),
      codeSnippet: q.codeSnippet ? String(q.codeSnippet) : "",
      mediaUrl: q.mediaUrl ? String(q.mediaUrl) : "",
      options: opts,
      timeLimitSec: Math.max(5, Math.min(300, Number(q.timeLimitSec) || 30)),
      points: Math.max(100, Math.min(5000, Number(q.points) || 1000))
    };
  });

  const subjectLabel = String(plainQuiz.subjectLabel || plainQuiz.subject || "Mata Pelajaran Umum").trim().slice(0, 80);
  const subjectKey = String(plainQuiz.subjectKey || slugifySubject(subjectLabel));
  const answerVaultCipher = await encryptVault(vaultMap, secret);

  return {
    id: String(plainQuiz.id || "quiz_" + Date.now().toString(36)),
    ownerId: String(plainQuiz.ownerId || "admin_school"),
    ownerName: String(plainQuiz.ownerName || "Guru SMK Bina Bangsa"),
    isPublicTemplate: Boolean(plainQuiz.isPublicTemplate),
    title: String(plainQuiz.title || "Kuis Tanpa Judul").trim().slice(0, 140),
    subjectKey,
    subjectLabel,
    gradeLevel: String(plainQuiz.gradeLevel || "Semua Kelas").trim().slice(0, 48),
    kkm: Math.max(0, Math.min(100, Number(plainQuiz.kkm ?? 75) || 75)),
    description: String(plainQuiz.description || "").trim().slice(0, 300),
    createdAt: plainQuiz.createdAt || new Date().toISOString(),
    updatedAt: plainQuiz.updatedAt || new Date().toISOString(),
    questionCount: publicQuestions.length,
    questionsPublic: publicQuestions,
    answerVaultCipher
  };
}

async function unsealQuizForTeacher(sealedQuiz, secret) {
  const vault = (await decryptVault(sealedQuiz.answerVaultCipher, secret)) || {};
  const questions = (sealedQuiz.questionsPublic || []).map(q => {
    const v = vault[q.id] || {};
    return {
      ...q,
      correctIndex: typeof v.correctIndex === "number" ? v.correctIndex : 0,
      correctIndices: Array.isArray(v.correctIndices) ? v.correctIndices : [0],
      acceptedAnswers: Array.isArray(v.acceptedAnswers) ? v.acceptedAnswers : [],
      explanation: v.explanation || ""
    };
  });
  return {
    id: sealedQuiz.id,
    ownerId: sealedQuiz.ownerId || "admin_school",
    ownerName: sealedQuiz.ownerName || "Guru SMK Bina Bangsa",
    isPublicTemplate: Boolean(sealedQuiz.isPublicTemplate),
    title: sealedQuiz.title,
    subjectKey: sealedQuiz.subjectKey,
    subjectLabel: sealedQuiz.subjectLabel,
    gradeLevel: sealedQuiz.gradeLevel || "Semua Kelas",
    kkm: Number(sealedQuiz.kkm ?? 75),
    description: sealedQuiz.description,
    createdAt: sealedQuiz.createdAt,
    updatedAt: sealedQuiz.updatedAt,
    questionCount: questions.length,
    questions
  };
}

// ============================================================================
// CLOUD PERSISTENCE BRIDGE (CLOUDFLARE EDGE CACHE + SWR + GAS v4.0)
// Designed for 1,000++ concurrent students without GAS throttling / Load failed
// ============================================================================
function getEdgeCache() {
  try {
    return typeof caches !== "undefined" && caches && caches.default ? caches.default : null;
  } catch (e) {
    return null;
  }
}

async function invalidateEdgeSnapshot() {
  const cache = getEdgeCache();
  if (!cache) return;
  try {
    await cache.delete(new Request(EDGE_SNAPSHOT_URL, { method: "GET" }));
  } catch (e) {}
}

async function pushCloudKey(env, keyId, payloadObj) {
  const gasUrl = getGasUrl(env);
  if (!gasUrl || gasUrl === "OFFLINE") return false;
  const nowIso = new Date().toISOString();
  const body = {
    action: "grade_submission",
    grade: {
      ...payloadObj,
      id: keyId,
      updatedAt: payloadObj.updatedAt || nowIso,
      graded_at_iso: payloadObj.updatedAt || nowIso
    }
  };
  try {
    const res = await fetchWithTimeout(
      gasUrl,
      {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(body),
        redirect: "follow"
      },
      5200
    );
    return Boolean(res && res.ok);
  } catch (e) {
    return false;
  }
}

function scheduleCloudWrite(context, env, keyId, payloadObj, opts) {
  const options = opts || {};
  const forceImmediate = options.immediate !== false;
  const now = Date.now();

  if (!forceImmediate) {
    const prevAt = Number(MEM.lastCloudWrite[keyId] || 0);
    if (now - prevAt < PLAYER_WRITE_THROTTLE_MS) {
      return Promise.resolve(false);
    }
  }
  MEM.lastCloudWrite[keyId] = now;

  const isGlobalMeta =
    keyId.startsWith("__QUIZ_ROOM_") ||
    keyId === "__QUIZ_INDEX_V1__" ||
    keyId === "__QUIZ_BANK_V1__" ||
    keyId === "__QUIZ_TEACHERS_V1__";

  const p = pushCloudKey(env, keyId, payloadObj).then(ok => {
    if (ok && isGlobalMeta) return invalidateEdgeSnapshot().then(() => ok);
    return ok;
  });

  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(p);
  }
  return p;
}

function applyOverridesSnapshot(overrides) {
  if (!overrides || typeof overrides !== "object") return;

  // 0. Teachers registry
  const cloudTeachers = overrides["__QUIZ_TEACHERS_V1__"];
  if (cloudTeachers && Array.isArray(cloudTeachers.teachers)) {
    if (!MEM.teachersUpdatedAt || String(cloudTeachers.updatedAt || "") >= MEM.teachersUpdatedAt) {
      MEM.teachers = cloudTeachers.teachers;
      MEM.teachersUpdatedAt = String(cloudTeachers.updatedAt || "");
    }
  }

  // 1. Bank
  const cloudBank = overrides["__QUIZ_BANK_V1__"];
  if (cloudBank && Array.isArray(cloudBank.quizzes)) {
    if (!MEM.bankUpdatedAt || String(cloudBank.updatedAt || "") >= MEM.bankUpdatedAt) {
      MEM.bank = cloudBank.quizzes;
      MEM.bankUpdatedAt = String(cloudBank.updatedAt || "");
    }
  }

  // 2. Room Index
  const cloudIdx = overrides["__QUIZ_INDEX_V1__"];
  if (cloudIdx && cloudIdx.rooms && typeof cloudIdx.rooms === "object") {
    Object.keys(cloudIdx.rooms).forEach(pin => {
      const inc = cloudIdx.rooms[pin];
      const cur = MEM.roomIndex[pin];
      if (!cur || String(inc.updatedAt || "") >= String(cur.updatedAt || "")) {
        MEM.roomIndex[pin] = inc;
      }
    });
  }

  // 3. Rooms & Players
  Object.keys(overrides).forEach(k => {
    if (k.startsWith("__QUIZ_ROOM_") && k.endsWith("__")) {
      const r = overrides[k];
      if (r && r.pin) {
        const cur = MEM.rooms[r.pin];
        if (!cur || String(r.updatedAt || "") > String(cur.updatedAt || "")) {
          MEM.rooms[r.pin] = r;
        }
      }
    } else if (k.startsWith("__QUIZ_P_")) {
      const p = overrides[k];
      if (p && p.pin && p.playerId) {
        const pk = `${p.pin}__${p.playerId}`;
        const cur = MEM.players[pk];
        if (!cur || Number(p.revision || 0) > Number(cur.revision || 0)) {
          MEM.players[pk] = p;
        }
      }
    }
  });
}

async function hydrateFromCloud(env, secret, force = false) {
  const now = Date.now();
  const ttl = force ? TEACHER_CLOUD_TTL_MS : CLOUD_TTL_MS;
  if (MEM.hydratedAt > 0 && now - MEM.hydratedAt < ttl) {
    return;
  }
  if (MEM.hydratingPromise) {
    return MEM.hydratingPromise;
  }

  MEM.hydratingPromise = (async () => {
    const gasUrl = getGasUrl(env);
    if (gasUrl && gasUrl !== "OFFLINE") {
      try {
        const cache = getEdgeCache();
        const cacheReq = new Request(EDGE_SNAPSHOT_URL, { method: "GET" });
        let overrides = null;

        // Try Cloudflare Edge Cache first (shares 1 GAS fetch across all isolates for 6s)
        if (!force && cache) {
          try {
            const cachedRes = await cache.match(cacheReq);
            if (cachedRes && cachedRes.ok) {
              const cachedJson = await cachedRes.json();
              if (cachedJson && cachedJson.overrides) {
                overrides = cachedJson.overrides;
              }
            }
          } catch (e) {}
        }

        if (!overrides) {
          const sep = gasUrl.includes("?") ? "&" : "?";
          const res = await fetchWithTimeout(
            gasUrl + sep + "t=" + now,
            { method: "GET", redirect: "follow" },
            GAS_FETCH_TIMEOUT_MS
          );
          if (res && res.ok) {
            const json = await res.json();
            overrides = (json && json.portalDb && json.portalDb.gradeOverrides) || {};
            if (cache) {
              try {
                await cache.put(
                  cacheReq,
                  new Response(JSON.stringify({ overrides, cachedAt: Date.now() }), {
                    headers: {
                      "Content-Type": "application/json",
                      "Cache-Control": "public, max-age=6"
                    }
                  })
                );
              } catch (e) {}
            }
          }
        }

        if (overrides) {
          applyOverridesSnapshot(overrides);
        }
      } catch (e) {
        // Continue gracefully with isolate memory if cloud temporarily slow/unreachable
      }
    }

    if (!Array.isArray(MEM.teachers)) {
      MEM.teachers = [];
      MEM.teachersUpdatedAt = new Date().toISOString();
    }

    if (!Array.isArray(MEM.bank) || MEM.bank.length === 0) {
      const seeds = getSeedQuizzesPlain();
      const sealedSeeds = [];
      for (const sq of seeds) {
        sealedSeeds.push(await sealQuizRecord(sq, secret));
      }
      MEM.bank = sealedSeeds;
      MEM.bankUpdatedAt = new Date().toISOString();
    } else {
      const existingIds = new Set(MEM.bank.map(x => x && x.id));
      const seeds = getSeedQuizzesPlain();
      let addedSeed = false;
      for (const sq of seeds) {
        if (!existingIds.has(sq.id)) {
          MEM.bank.push(await sealQuizRecord(sq, secret));
          addedSeed = true;
        }
      }
      if (addedSeed) {
        MEM.bankUpdatedAt = new Date().toISOString();
      }
    }

    MEM.hydratedAt = Date.now();
  })();

  try {
    await MEM.hydratingPromise;
  } finally {
    MEM.hydratingPromise = null;
  }
}

async function ensureHydratedSWR(context, env, secret, options) {
  const opts = options || {};
  const force = Boolean(opts.force);
  const mustHavePin = opts.pin ? String(opts.pin) : "";
  const now = Date.now();
  const ttl = force ? TEACHER_CLOUD_TTL_MS : CLOUD_TTL_MS;

  // Cold start OR requested room PIN missing from isolate memory -> must await once
  if (MEM.hydratedAt === 0 || (mustHavePin && !MEM.rooms[mustHavePin])) {
    await hydrateFromCloud(env, secret, Boolean(mustHavePin && !MEM.rooms[mustHavePin]));
    return;
  }

  // Already warm in memory -> serve in <2ms, refresh asynchronously if stale!
  if (now - MEM.hydratedAt >= ttl) {
    const bg = hydrateFromCloud(env, secret, force);
    if (context && typeof context.waitUntil === "function") {
      context.waitUntil(bg);
    }
  }
}

// ============================================================================
// PLAYER & ROOM RECONCILIATION
// ============================================================================
function getPlayersForRoom(pin) {
  const prefix = `${pin}__`;
  const list = [];
  Object.keys(MEM.players).forEach(k => {
    if (k.startsWith(prefix)) {
      const p = MEM.players[k];
      if (p) list.push(p);
    }
  });
  return list;
}

function applyRoomCommandToPlayer(room, player) {
  if (!room || !player || !room.playerOverrides) return false;
  const cmd = room.playerOverrides[player.playerId];
  if (!cmd || !cmd.seq) return false;
  if (Number(player.appliedCommandSeq || 0) >= Number(cmd.seq)) return false;

  let changed = false;
  player.appliedCommandSeq = Number(cmd.seq);

  if (cmd.action === "unlock") {
    if (player.status === "locked") {
      player.status = room.status === "live" ? "playing" : "lobby";
    }
    player.extraAllowance = Number(cmd.extraAllowance || (Number(player.extraAllowance || 0) + 1));
    player.unlockedAt = cmd.issuedAt || new Date().toISOString();
    changed = true;
  } else if (cmd.action === "lock") {
    if (player.status !== "finished") {
      player.status = "locked";
      player.lockReason = cmd.reason || "Dikunci langsung oleh Guru Pengawas";
      changed = true;
    }
  } else if (cmd.action === "force_finish") {
    player.status = "finished";
    player.finishedAt = player.finishedAt || new Date().toISOString();
    changed = true;
  } else if (cmd.action === "kick") {
    player.status = "kicked";
    changed = true;
  }

  if (changed) {
    player.revision = Number(player.revision || 0) + 1;
    player.updatedAt = new Date().toISOString();
  }
  return changed;
}

function buildStudentQuestionsView(room, playerId) {
  const pubList = Array.isArray(room.questionsPublic) ? room.questionsPublic : [];
  const n = pubList.length;
  const qPerm = room.settings && room.settings.shuffleQuestions !== false
    ? seededPermutation(n, `QORDER::${room.pin}::${playerId}`)
    : pubList.map((_, idx) => idx);

  return qPerm.map((canonQIdx, displayOrderIdx) => {
    const q = pubList[canonQIdx];
    const shouldShuffleOpts =
      room.settings &&
      room.settings.shuffleOptions !== false &&
      (q.type === "mcq" || q.type === "multi") &&
      Array.isArray(q.options) &&
      q.options.length > 1;

    const optPerm = shouldShuffleOpts
      ? seededPermutation(q.options.length, `OPT::${room.pin}::${playerId}::${q.id}`)
      : (q.options || []).map((_, idx) => idx);

    return {
      id: q.id,
      orderIndex: displayOrderIdx,
      type: q.type,
      prompt: q.prompt,
      codeSnippet: q.codeSnippet || "",
      mediaUrl: q.mediaUrl || "",
      options: optPerm.map(i => q.options[i]),
      timeLimitSec: q.timeLimitSec,
      points: q.points
    };
  });
}

function mapStudentChoiceToCanonical(room, playerId, question, pickedDisplay) {
  const shouldShuffleOpts =
    room.settings &&
    room.settings.shuffleOptions !== false &&
    (question.type === "mcq" || question.type === "multi") &&
    Array.isArray(question.options) &&
    question.options.length > 1;

  const optPerm = shouldShuffleOpts
    ? seededPermutation(question.options.length, `OPT::${room.pin}::${playerId}::${question.id}`)
    : (question.options || []).map((_, idx) => idx);

  if (question.type === "multi") {
    const arr = Array.isArray(pickedDisplay) ? pickedDisplay : [];
    return arr
      .map(dIdx => optPerm[Number(dIdx)])
      .filter(v => typeof v === "number" && !Number.isNaN(v))
      .sort((a, b) => a - b);
  }
  if (question.type === "short") {
    return String(pickedDisplay || "").trim();
  }
  const idx = Number(pickedDisplay);
  return typeof optPerm[idx] === "number" ? optPerm[idx] : -1;
}

function recomputePlayerTotals(room, player) {
  const totalQ = (room.questionsPublic || []).length || 1;
  const ansMap = player.answers || {};
  let totalPoints = 0;
  let correctCount = 0;
  let answeredCount = 0;

  Object.keys(ansMap).forEach(qid => {
    const a = ansMap[qid];
    if (!a) return;
    answeredCount++;
    if (a.isCorrect) correctCount++;
    totalPoints += Number(a.points || 0);
  });

  player.answeredCount = answeredCount;
  player.correctCount = correctCount;
  player.totalPoints = totalPoints;
  player.academicScore = Math.round((correctCount / totalQ) * 100);
}

function computeDurationSec(startedAt, finishedAt) {
  if (!startedAt || !finishedAt) return null;
  const s = Date.parse(startedAt);
  const e = Date.parse(finishedAt);
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return null;
  return Math.round((e - s) / 1000);
}

function sanitizePlayerForStudent(room, player) {
  const maxBaseWarnings = Number((room.settings && room.settings.maxWarnings) ?? 2);
  const maxAllowedWarnings = maxBaseWarnings + Number(player.extraAllowance || 0);
  const totalQ = (room.questionsPublic || []).length;
  const isFinished = player.status === "finished" || room.status === "ended";
  const strict = !(room.settings && room.settings.strictNoReveal === false);
  const canShowScore = Boolean(
    room.settings &&
    (room.settings.showFinalScore === true || room.status === "ended") &&
    isFinished
  );

  const answeredIds = Object.keys(player.answers || {});

  return {
    playerId: player.playerId,
    email: player.email || "",
    name: player.name,
    classCode: player.classCode,
    absentNumber: player.absentNumber || "",
    characterId: player.characterId,
    lobbyState: player.lobbyState || null,
    status: room.status === "ended" && player.status === "playing" ? "finished" : player.status,
    lockReason: player.lockReason || "",
    warningCount: Number(player.warningCount || 0),
    maxWarnings: maxAllowedWarnings,
    answeredIds,
    answeredCount: answeredIds.length,
    correctCount: canShowScore ? Number(player.correctCount || 0) : null,
    totalQuestions: totalQ,
    streak: strict ? 0 : Number(player.streak || 0),
    totalPoints: (!strict || canShowScore) ? Number(player.totalPoints || 0) : null,
    academicScore: canShowScore ? Number(player.academicScore || 0) : null,
    durationSec: isFinished ? computeDurationSec(player.startedAt, player.finishedAt) : null,
    finishedAt: player.finishedAt || null,
    receiptCode: `RK-${room.pin}-${player.playerId.slice(-5).toUpperCase()}`
  };
}

function projectLobbyPeer(p) {
  return {
    playerId: p.playerId,
    name: p.name,
    classCode: p.classCode,
    absentNumber: p.absentNumber || "",
    characterId: p.characterId,
    lobbyState: p.lobbyState || null,
    status: p.status,
    answeredCount: Number(p.answeredCount || 0)
  };
}

function getPublicLobbySnapshot(room, priorityPlayerId, maxPeers = 36) {
  const pin = room.pin;
  const now = Date.now();
  const cached = MEM.lobbyTopCache[pin];

  // Fast O(1) path for large rooms (> maxPeers) within 900ms window
  if (cached && cached.total > maxPeers && now - cached.at < 900) {
    let peers = cached.top;
    if (priorityPlayerId && !peers.some(x => x.playerId === priorityPlayerId)) {
      const selfObj = MEM.players[`${pin}__${priorityPlayerId}`];
      if (selfObj && selfObj.status !== "kicked") {
        peers = [projectLobbyPeer(selfObj), ...peers.slice(0, maxPeers - 1)];
      }
    }
    return { peerCount: cached.total, peers };
  }

  const all = getPlayersForRoom(pin).filter(p => p.status !== "kicked");
  const total = all.length;

  if (total <= maxPeers) {
    all.sort((a, b) => String(a.joinedAt || "").localeCompare(String(b.joinedAt || "")));
    const projected = all.map(projectLobbyPeer);
    MEM.lobbyTopCache[pin] = { at: now, total, top: projected };
    return { peerCount: total, peers: projected };
  }

  // For 1,000++ concurrent students: cache top-36 most recently active classmates for 900ms
  all.sort((a, b) => {
    const aEmote = Number(a.lobbyState?.emoteAt || 0);
    const bEmote = Number(b.lobbyState?.emoteAt || 0);
    if (bEmote !== aEmote) return bEmote - aEmote;
    return String(b.joinedAt || "").localeCompare(String(a.joinedAt || ""));
  });

  const top = all.slice(0, maxPeers).map(projectLobbyPeer);
  MEM.lobbyTopCache[pin] = { at: now, total, top };

  let peers = top;
  if (priorityPlayerId && !peers.some(x => x.playerId === priorityPlayerId)) {
    const selfObj = MEM.players[`${pin}__${priorityPlayerId}`];
    if (selfObj && selfObj.status !== "kicked") {
      peers = [projectLobbyPeer(selfObj), ...peers.slice(0, maxPeers - 1)];
    }
  }
  return { peerCount: total, peers };
}

function buildPublicLobbyPeers(room, priorityPlayerId) {
  return getPublicLobbySnapshot(room, priorityPlayerId, 36).peers;
}

// ============================================================================
// GOOGLE ID_TOKEN VERIFICATION (Optional backward-compatible helper)
// ============================================================================
async function verifyGoogleIdToken(idToken) {
  if (!idToken || typeof idToken !== "string") return null;
  try {
    const res = await fetchWithTimeout(
      "https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken),
      {},
      4000
    );
    if (!res.ok) return null;
    const info = await res.json();
    if (!info || !info.email || info.email_verified === "false") return null;
    return {
      email: String(info.email).toLowerCase().trim(),
      name: String(info.name || info.given_name || "").trim(),
      picture: String(info.picture || ""),
      verifiedOAuth: true
    };
  } catch (e) {
    return null;
  }
}

// ============================================================================
// TEACHER AUTH CHECK
// ============================================================================
async function requireTeacher(request, body, env, secret) {
  const headerTok =
    request.headers.get("X-Teacher-Token") ||
    (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const tok = headerTok || (body && body.teacherToken) || "";
  if (tok) {
    const verified = await verifyToken(tok, secret);
    if (verified && verified.role === "teacher") {
      return {
        role: "teacher",
        teacherId: verified.teacherId || "admin_school",
        username: verified.username || "admin",
        name: verified.name || "Guru SMK Bina Bangsa",
        subject: verified.subject || "Semua Mata Pelajaran",
        isAdmin: Boolean(verified.isAdmin)
      };
    }
  }
  const pin = body && body.teacherPin ? String(body.teacherPin).trim() : "";
  if (pin && pin === getTeacherPin(env)) {
    return {
      role: "teacher",
      teacherId: "admin_school",
      username: "admin",
      name: "Admin Sekolah",
      subject: "Semua Mata Pelajaran",
      isAdmin: true
    };
  }
  return null;
}

// ============================================================================
// HTTP HANDLERS
// ============================================================================
export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const secret = getSecret(env);
  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "ping";

  if (action === "ping") {
    return jsonResp({
      status: "ok",
      service: "RuangKuis SMK Bina Bangsa (Multi-Teacher Live Engine)",
      version: "2.1.0",
      serverTime: new Date().toISOString()
    });
  }

  if (action === "room_lookup") {
    const pin = String(url.searchParams.get("pin") || "").replace(/\D/g, "");
    await ensureHydratedSWR(context, env, secret, { pin });
    const room = MEM.rooms[pin];
    if (!room) {
      return jsonResp({ status: "error", message: "Kode ruang kuis tidak ditemukan. Periksa 6 digit kode dari Guru." }, 404);
    }
    return jsonResp({
      status: "ok",
      room: {
        pin: room.pin,
        quizTitle: room.quizTitle,
        subjectLabel: room.subjectLabel,
        gradeLevel: room.gradeLevel || "",
        kkm: Number(room.kkm ?? 75),
        hostName: room.hostName,
        status: room.status,
        questionCount: (room.questionsPublic || []).length,
        settings: room.settings,
        peerCount: getPlayersForRoom(room.pin).filter(p => p.status !== "kicked").length
      }
    });
  }

  return jsonResp({ status: "error", message: "Gunakan metode POST untuk operasi kuis." }, 400);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const secret = getSecret(env);

  let body = {};
  try {
    body = await request.json();
  } catch (e) {
    return jsonResp({ status: "error", message: "Format JSON tidak valid." }, 400);
  }

  const action = String(body.action || "").trim();
  const reqPin = String(body.pin || "").replace(/\D/g, "");
  const isTeacherAction = action.startsWith("teacher_");
  await ensureHydratedSWR(context, env, secret, {
    force: isTeacherAction,
    pin: reqPin
  });

  // --------------------------------------------------------------------------
  // 1A. STUDENT QUICK JOIN (NO GMAIL REQUIRED: CODE + NAME + CLASS + ABSEN + AVATAR)
  // --------------------------------------------------------------------------
  if (action === "student_quick_join") {
    const pin = reqPin;
    const room = MEM.rooms[pin];
    if (!room) {
      return jsonResp({ status: "error", message: "Kode ruang " + (pin || "") + " tidak ditemukan. Periksa kembali 6 digit kode dari Guru." }, 404);
    }

    const cleanName = String(body.name || "").trim().replace(/\s+/g, " ").slice(0, 60);
    if (cleanName.length < 2) {
      return jsonResp({ status: "error", message: "Nama lengkap peserta minimal 2 karakter." }, 400);
    }
    const classCode = cleanClassLabel(body.classCode);
    if (!classCode || classCode === "UMUM" && !String(body.classCode || "").trim()) {
      return jsonResp({ status: "error", message: "Kelas peserta wajib diisi." }, 400);
    }
    const absentNumber = cleanAbsentNumber(body.absentNumber);
    if (!absentNumber) {
      return jsonResp({ status: "error", message: "Nomor absen wajib diisi." }, 400);
    }
    const characterId = sanitizeAvatarSpec(body.characterId);

    // Preserve existing session if updating profile in same room
    let playerId = "";
    if (body.sessionToken) {
      const existingSess = await verifyToken(body.sessionToken, secret);
      if (existingSess && existingSess.role === "student" && existingSess.playerId) {
        playerId = existingSess.playerId;
      }
    }

    if (!playerId) {
      const clientKey = String(body.clientKey || "").trim().slice(0, 64);
      const seedKey = clientKey
        ? `DEV::${pin}::${clientKey}`
        : `STU::${pin}::${classCode}::${absentNumber}::${cleanName.toLowerCase()}::${Date.now()}`;
      playerId = "stu_" + fnv1aHash(seedKey).toString(36) + "_" + Math.abs(fnv1aHash(cleanName + absentNumber)).toString(36).slice(0, 4);
    }

    const sessionToken = await signToken(
      {
        role: "student",
        playerId,
        email: "",
        exp: Date.now() + 1000 * 60 * 60 * 24 * 14
      },
      secret
    );

    const pk = `${pin}__${playerId}`;
    let player = MEM.players[pk];
    const nowIso = new Date().toISOString();

    if (player) {
      applyRoomCommandToPlayer(room, player);
      if (player.status === "kicked") {
        return jsonResp({ status: "error", message: "Peserta ini telah dikeluarkan dari ruang kuis oleh Guru." }, 403);
      }
      if (player.status === "lobby" || body.allowProfileUpdate) {
        player.name = cleanName;
        player.classCode = classCode;
        player.absentNumber = absentNumber;
        player.characterId = characterId;
      }
      if (room.status === "live" && player.status === "lobby") {
        player.status = "playing";
        player.startedAt = player.startedAt || nowIso;
      }
      player.revision = Number(player.revision || 0) + 1;
      player.updatedAt = nowIso;
    } else {
      if (room.status === "ended") {
        return jsonResp({ status: "error", message: "Sesi ruang kuis ini sudah ditutup oleh Guru." }, 403);
      }
      const initialX = 18 + (fnv1aHash(playerId + "X") % 64);
      const initialY = 64 + (fnv1aHash(playerId + "Y") % 28);
      player = {
        pin,
        playerId,
        email: "",
        name: cleanName,
        classCode,
        absentNumber,
        characterId,
        lobbyState: {
          x: initialX,
          y: initialY,
          emote: "wave",
          message: "Baru bergabung!",
          emoteAt: Date.now()
        },
        status: room.status === "live" ? "playing" : "lobby",
        joinedAt: nowIso,
        startedAt: room.status === "live" ? nowIso : "",
        finishedAt: "",
        answers: {},
        answeredCount: 0,
        correctCount: 0,
        totalPoints: 0,
        academicScore: 0,
        streak: 0,
        maxStreak: 0,
        violations: [],
        warningCount: 0,
        extraAllowance: 0,
        appliedCommandSeq: 0,
        lockReason: "",
        revision: 1,
        updatedAt: nowIso
      };
      MEM.players[pk] = player;
      if (MEM.lobbyTopCache[pin]) MEM.lobbyTopCache[pin].total += 1;
    }

    scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${player.playerId}__`, player, { immediate: true });
    const receiptToken = await signToken({ pin, player }, secret);
    const canSendQuestions = room.status === "live" && player.status === "playing";
    const lobbySnap = getPublicLobbySnapshot(room, player.playerId, 36);

    return jsonResp({
      status: "ok",
      sessionToken,
      room: {
        pin: room.pin,
        quizTitle: room.quizTitle,
        subjectLabel: room.subjectLabel,
        gradeLevel: room.gradeLevel || "",
        kkm: Number(room.kkm ?? 75),
        hostName: room.hostName,
        status: room.status,
        startedAt: room.startedAt || null,
        currentQuestionIndex: room.currentQuestionIndex || 0,
        settings: room.settings,
        peerCount: lobbySnap.peerCount,
        peers: lobbySnap.peers
      },
      player: sanitizePlayerForStudent(room, player),
      questions: canSendQuestions ? buildStudentQuestionsView(room, player.playerId) : [],
      receiptToken
    });
  }

  // --------------------------------------------------------------------------
  // 1B. LEGACY GMAIL LOGIN (Kept for backward compatibility)
  // --------------------------------------------------------------------------
  if (action === "student_gmail_login") {
    let email = "";
    let suggestedName = "";
    let verifiedOAuth = false;

    if (body.googleIdToken) {
      const gInfo = await verifyGoogleIdToken(body.googleIdToken);
      if (!gInfo) {
        return jsonResp({ status: "error", message: "Token login Google tidak valid." }, 401);
      }
      email = gInfo.email;
      suggestedName = gInfo.name;
      verifiedOAuth = true;
    } else {
      email = String(body.email || "").toLowerCase().trim();
      const emailRegex = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
      if (!emailRegex.test(email)) {
        return jsonResp({ status: "error", message: "Format alamat email tidak valid." }, 400);
      }
      suggestedName = String(body.name || email.split("@")[0].replace(/[._-]+/g, " ")).trim();
    }

    const emailHash = fnv1aHash("GMAIL::" + email).toString(36);
    const playerId = "stu_" + emailHash;
    const sessionToken = await signToken(
      { role: "student", playerId, email, verifiedOAuth, exp: Date.now() + 1000 * 60 * 60 * 24 * 14 },
      secret
    );

    return jsonResp({
      status: "ok",
      student: { playerId, email, suggestedName, verifiedOAuth },
      sessionToken
    });
  }

  // --------------------------------------------------------------------------
  // 2. STUDENT PROFILE UPDATE IN LOBBY
  // --------------------------------------------------------------------------
  if (action === "join_room" || action === "update_player_profile") {
    const sess = await verifyToken(body.sessionToken, secret);
    if (!sess || sess.role !== "student") {
      return jsonResp({ status: "error", message: "Sesi peserta belum aktif." }, 401);
    }

    const pin = String(body.pin || "").replace(/\D/g, "");
    const room = MEM.rooms[pin];
    if (!room) {
      return jsonResp({ status: "error", message: "Kode ruang " + (pin || "") + " tidak ditemukan." }, 404);
    }

    const cleanName = String(body.name || "").trim().replace(/\s+/g, " ").slice(0, 60);
    if (cleanName.length < 2) {
      return jsonResp({ status: "error", message: "Nama lengkap minimal 2 karakter." }, 400);
    }
    const classCode = cleanClassLabel(body.classCode);
    const absentNumber = cleanAbsentNumber(body.absentNumber || "01");
    const characterId = sanitizeAvatarSpec(body.characterId);

    const pk = `${pin}__${sess.playerId}`;
    let player = MEM.players[pk];
    const nowIso = new Date().toISOString();

    if (player) {
      applyRoomCommandToPlayer(room, player);
      if (player.status === "kicked") {
        return jsonResp({ status: "error", message: "Peserta telah dikeluarkan dari ruang kuis oleh Guru." }, 403);
      }
      if (player.status === "lobby" || action === "update_player_profile") {
        player.name = cleanName;
        player.classCode = classCode;
        player.absentNumber = absentNumber;
        player.characterId = characterId;
      }
      if (room.status === "live" && player.status === "lobby") {
        player.status = "playing";
        player.startedAt = player.startedAt || nowIso;
      }
      player.revision = Number(player.revision || 0) + 1;
      player.updatedAt = nowIso;
    } else {
      if (room.status === "ended") {
        return jsonResp({ status: "error", message: "Sesi ruang kuis ini sudah ditutup oleh Guru." }, 403);
      }
      player = {
        pin,
        playerId: sess.playerId,
        email: sess.email || "",
        name: cleanName,
        classCode,
        absentNumber,
        characterId,
        lobbyState: {
          x: 15 + (fnv1aHash(sess.playerId + "X") % 70),
          y: 28 + (fnv1aHash(sess.playerId + "Y") % 54),
          emote: "wave",
          message: "Siap!",
          emoteAt: Date.now()
        },
        status: room.status === "live" ? "playing" : "lobby",
        joinedAt: nowIso,
        startedAt: room.status === "live" ? nowIso : "",
        finishedAt: "",
        answers: {},
        answeredCount: 0,
        correctCount: 0,
        totalPoints: 0,
        academicScore: 0,
        streak: 0,
        maxStreak: 0,
        violations: [],
        warningCount: 0,
        extraAllowance: 0,
        appliedCommandSeq: 0,
        lockReason: "",
        revision: 1,
        updatedAt: nowIso
      };
      MEM.players[pk] = player;
      if (MEM.lobbyTopCache[pin]) MEM.lobbyTopCache[pin].total += 1;
    }

    scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${player.playerId}__`, player, { immediate: true });
    const receiptToken = await signToken({ pin, player }, secret);
    const canSendQuestions = room.status === "live" && player.status === "playing";
    const lobbySnap = getPublicLobbySnapshot(room, player.playerId, 36);

    return jsonResp({
      status: "ok",
      room: {
        pin: room.pin,
        quizTitle: room.quizTitle,
        subjectLabel: room.subjectLabel,
        gradeLevel: room.gradeLevel || "",
        kkm: Number(room.kkm ?? 75),
        hostName: room.hostName,
        status: room.status,
        startedAt: room.startedAt || null,
        currentQuestionIndex: room.currentQuestionIndex || 0,
        settings: room.settings,
        peerCount: lobbySnap.peerCount,
        peers: lobbySnap.peers
      },
      player: sanitizePlayerForStudent(room, player),
      questions: canSendQuestions ? buildStudentQuestionsView(room, player.playerId) : [],
      receiptToken
    });
  }

  // --------------------------------------------------------------------------
  // 2B. STUDENT INTERACTIVE WAITING ROOM ACTION (MOVE / EMOTE / WAVE - MEMORY ONLY)
  // --------------------------------------------------------------------------
  if (action === "player_lobby_action") {
    const sess = await verifyToken(body.sessionToken, secret);
    if (!sess || sess.role !== "student") {
      return jsonResp({ status: "error", message: "Sesi tidak valid." }, 401);
    }
    const pin = String(body.pin || "").replace(/\D/g, "");
    const room = MEM.rooms[pin];
    if (!room) return jsonResp({ status: "error", message: "Ruang tidak ditemukan." }, 404);
    const pk = `${pin}__${sess.playerId}`;
    const player = MEM.players[pk];
    if (!player) return jsonResp({ status: "error", message: "Peserta tidak ditemukan." }, 404);

    if (room.status === "lobby") {
      const allowedEmotes = ["wave", "jump", "cheer", "ready", "focus", "greet"];
      const emote = allowedEmotes.includes(body.emote) ? body.emote : (player.lobbyState?.emote || "wave");
      const message = String(body.message || "").trim().slice(0, 36);
      const curX = Number(player.lobbyState?.x ?? 50);
      const curY = Number(player.lobbyState?.y ?? 76);
      const nextX = typeof body.x === "number" ? Math.max(18, Math.min(82, Math.round(body.x))) : curX;
      const nextY = typeof body.y === "number" ? Math.max(64, Math.min(92, Math.round(body.y))) : curY;

      player.lobbyState = {
        x: nextX,
        y: nextY,
        emote,
        message,
        emoteAt: Date.now()
      };
      player.updatedAt = new Date().toISOString();
    }

    const lobbySnap = getPublicLobbySnapshot(room, player.playerId, 36);
    return jsonResp({
      status: "ok",
      peerCount: lobbySnap.peerCount,
      peers: lobbySnap.peers
    });
  }

  // --------------------------------------------------------------------------
  // 3. STUDENT LIVE POLL / STATE SYNC (LIGHTWEIGHT FOR 1,000++ STUDENTS)
  // --------------------------------------------------------------------------
  if (action === "player_sync") {
    const sess = await verifyToken(body.sessionToken, secret);
    if (!sess || sess.role !== "student") {
      return jsonResp({ status: "error", message: "Sesi tidak valid." }, 401);
    }
    const pin = String(body.pin || "").replace(/\D/g, "");
    const room = MEM.rooms[pin];
    if (!room) {
      return jsonResp({ status: "error", message: "Ruang kuis tidak ditemukan." }, 404);
    }

    const pk = `${pin}__${sess.playerId}`;
    let player = MEM.players[pk];

    if (body.receiptToken) {
      const rec = await verifyToken(body.receiptToken, secret);
      if (rec && rec.pin === pin && rec.player && rec.player.playerId === sess.playerId) {
        if (!player || Number(rec.player.revision || 0) > Number(player.revision || 0)) {
          player = rec.player;
          MEM.players[pk] = player;
        }
      }
    }

    if (!player) {
      return jsonResp({ status: "error", message: "Peserta belum terdaftar di ruang ini." }, 404);
    }

    let dirty = applyRoomCommandToPlayer(room, player);

    if (room.status === "live" && player.status === "lobby") {
      player.status = "playing";
      player.startedAt = player.startedAt || new Date().toISOString();
      player.revision = Number(player.revision || 0) + 1;
      dirty = true;
    } else if (room.status === "ended" && player.status === "playing") {
      player.status = "finished";
      player.finishedAt = player.finishedAt || new Date().toISOString();
      player.revision = Number(player.revision || 0) + 1;
      dirty = true;
    }

    if (dirty) {
      scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${player.playerId}__`, player, {
        immediate: player.status === "finished" || player.status === "locked"
      });
    }

    const canSendQuestions = room.status === "live" && player.status === "playing" && !body.hasQuestions;
    const receiptToken = dirty ? await signToken({ pin, player }, secret) : (body.receiptToken || await signToken({ pin, player }, secret));
    const lobbySnap = room.status === "lobby" ? getPublicLobbySnapshot(room, player.playerId, 36) : { peerCount: 0, peers: [] };

    return jsonResp({
      status: "ok",
      room: {
        pin: room.pin,
        quizTitle: room.quizTitle,
        subjectLabel: room.subjectLabel,
        gradeLevel: room.gradeLevel || "",
        kkm: Number(room.kkm ?? 75),
        hostName: room.hostName,
        status: room.status,
        startedAt: room.startedAt || null,
        currentQuestionIndex: room.currentQuestionIndex || 0,
        settings: room.settings,
        peerCount: lobbySnap.peerCount,
        peers: lobbySnap.peers
      },
      player: sanitizePlayerForStudent(room, player),
      questions: canSendQuestions ? buildStudentQuestionsView(room, player.playerId) : undefined,
      receiptToken
    });
  }

  // --------------------------------------------------------------------------
  // 4. STUDENT SUBMIT ANSWER (SERVER-SIDE GRADING, ZERO ANSWER-KEY LEAK)
  // --------------------------------------------------------------------------
  if (action === "submit_answer") {
    const sess = await verifyToken(body.sessionToken, secret);
    if (!sess || sess.role !== "student") {
      return jsonResp({ status: "error", message: "Sesi tidak valid." }, 401);
    }
    const pin = String(body.pin || "").replace(/\D/g, "");
    const room = MEM.rooms[pin];
    if (!room) return jsonResp({ status: "error", message: "Ruang tidak ditemukan." }, 404);
    if (room.status !== "live") {
      return jsonResp({ status: "error", message: "Kuis belum dimulai atau sudah berakhir." }, 403);
    }

    const pk = `${pin}__${sess.playerId}`;
    let player = MEM.players[pk];
    if (body.receiptToken) {
      const rec = await verifyToken(body.receiptToken, secret);
      if (rec && rec.pin === pin && rec.player && rec.player.playerId === sess.playerId) {
        if (!player || Number(rec.player.revision || 0) > Number(player.revision || 0)) {
          player = rec.player;
          MEM.players[pk] = player;
        }
      }
    }
    if (!player) return jsonResp({ status: "error", message: "Peserta tidak ditemukan." }, 404);

    applyRoomCommandToPlayer(room, player);

    if (player.status === "locked") {
      return jsonResp({
        status: "locked",
        message: "Layar ujian sedang terkunci karena pelanggaran pengawas. Tunggu Guru membuka kunci."
      }, 423);
    }
    if (player.status === "finished" || player.status === "kicked") {
      return jsonResp({ status: "error", message: "Sesi pengerjaan Anda sudah selesai." }, 403);
    }
    if (player.status === "lobby") {
      player.status = "playing";
      player.startedAt = new Date().toISOString();
    }

    const questionId = String(body.questionId || "");
    const question = (room.questionsPublic || []).find(q => q.id === questionId);
    if (!question) {
      return jsonResp({ status: "error", message: "Soal tidak valid." }, 400);
    }

    if (!player.answers) player.answers = {};
    if (player.answers[questionId]) {
      const receiptToken = await signToken({ pin, player }, secret);
      return jsonResp({
        status: "ok",
        alreadyLocked: true,
        player: sanitizePlayerForStudent(room, player),
        receiptToken
      });
    }

    const vault = (await decryptVault(room.answerVaultCipher, secret)) || {};
    const qSecret = vault[questionId];
    const canonicalChoice = mapStudentChoiceToCanonical(room, player.playerId, question, body.answer);
    const timedOut = Boolean(body.timedOut);
    const responseMs = Math.max(200, Math.min(question.timeLimitSec * 1000, Number(body.responseMs) || question.timeLimitSec * 1000));

    let isCorrect = false;
    if (!timedOut && qSecret) {
      if (question.type === "multi") {
        const expected = (qSecret.correctIndices || []).slice().sort((a, b) => a - b);
        isCorrect =
          Array.isArray(canonicalChoice) &&
          canonicalChoice.length === expected.length &&
          canonicalChoice.every((val, i) => val === expected[i]);
      } else if (question.type === "short") {
        const normAns = String(canonicalChoice || "").trim().toLowerCase();
        const accepted = (qSecret.acceptedAnswers || []).map(a => String(a || "").trim().toLowerCase());
        isCorrect = normAns.length > 0 && accepted.includes(normAns);
      } else {
        isCorrect = Number(canonicalChoice) === Number(qSecret.correctIndex);
      }
    }

    let pointsEarned = 0;
    if (isCorrect) {
      player.streak = Number(player.streak || 0) + 1;
      if (player.streak > Number(player.maxStreak || 0)) player.maxStreak = player.streak;
      const basePts = Math.round(question.points * 0.6);
      const speedRatio = Math.max(0, 1 - responseMs / (question.timeLimitSec * 1000));
      const speedBonus = Math.round(question.points * 0.4 * speedRatio);
      const streakBonus = Math.min(300, (player.streak - 1) * 50);
      pointsEarned = basePts + speedBonus + streakBonus;
    } else {
      player.streak = 0;
    }

    const nowIso = new Date().toISOString();
    player.answers[questionId] = {
      pickedCanonical: canonicalChoice,
      timedOut,
      isCorrect,
      points: pointsEarned,
      responseMs,
      answeredAt: nowIso
    };

    recomputePlayerTotals(room, player);

    const totalQ = (room.questionsPublic || []).length;
    if (player.answeredCount >= totalQ) {
      player.status = "finished";
      player.finishedAt = nowIso;
    }

    player.revision = Number(player.revision || 0) + 1;
    player.updatedAt = nowIso;

    scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${player.playerId}__`, player, {
      immediate: player.status === "finished"
    });
    const receiptToken = await signToken({ pin, player }, secret);

    const strict = !(room.settings && room.settings.strictNoReveal === false);

    return jsonResp({
      status: "ok",
      lockedQuestionId: questionId,
      feedback: strict
        ? { mode: "strict_sealed" }
        : { mode: "arena_points", isCorrect, pointsEarned, streak: player.streak },
      player: sanitizePlayerForStudent(room, player),
      receiptToken
    });
  }

  // --------------------------------------------------------------------------
  // 5. PROCTORGUARD ANTI-CHEAT VIOLATION REPORT
  // --------------------------------------------------------------------------
  if (action === "report_violation") {
    const sess = await verifyToken(body.sessionToken, secret);
    if (!sess || sess.role !== "student") {
      return jsonResp({ status: "error", message: "Sesi tidak valid." }, 401);
    }
    const pin = String(body.pin || "").replace(/\D/g, "");
    const room = MEM.rooms[pin];
    if (!room) return jsonResp({ status: "error", message: "Ruang tidak ditemukan." }, 404);

    const pk = `${pin}__${sess.playerId}`;
    let player = MEM.players[pk];
    if (body.receiptToken) {
      const rec = await verifyToken(body.receiptToken, secret);
      if (rec && rec.pin === pin && rec.player && rec.player.playerId === sess.playerId) {
        if (!player || Number(rec.player.revision || 0) > Number(player.revision || 0)) {
          player = rec.player;
          MEM.players[pk] = player;
        }
      }
    }
    if (!player) return jsonResp({ status: "error", message: "Peserta tidak ditemukan." }, 404);

    applyRoomCommandToPlayer(room, player);

    if (player.status === "finished" || player.status === "kicked" || room.status !== "live") {
      const receiptToken = await signToken({ pin, player }, secret);
      return jsonResp({ status: "ok", player: sanitizePlayerForStudent(room, player), receiptToken });
    }

    const nowIso = new Date().toISOString();
    const vType = String(body.violationType || "visibility_blur").slice(0, 64);
    const vLabel = String(body.violationLabel || "Keluar dari tampilan kuis").slice(0, 180);
    const awayMs = Math.max(0, Number(body.awayMs) || 0);
    const countAsStrike = body.countAsStrike !== false;

    if (!Array.isArray(player.violations)) player.violations = [];
    player.violations.push({
      id: "v_" + Date.now() + "_" + (player.violations.length + 1),
      type: vType,
      label: vLabel,
      awayMs,
      strike: countAsStrike,
      at: nowIso
    });

    if (countAsStrike && player.status !== "locked") {
      player.warningCount = Number(player.warningCount || 0) + 1;
      const autoLock = !(room.settings && room.settings.autoLockOnCheat === false);
      const maxBaseWarnings = Number((room.settings && room.settings.maxWarnings) ?? 2);
      const maxAllowedWarnings = maxBaseWarnings + Number(player.extraAllowance || 0);

      if (autoLock && player.warningCount > maxAllowedWarnings) {
        player.status = "locked";
        player.lockReason = `Otomatis terkunci pada pelanggaran ke-${player.warningCount} (${vLabel})`;
      }
    }

    player.revision = Number(player.revision || 0) + 1;
    player.updatedAt = nowIso;

    scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${player.playerId}__`, player, { immediate: true });
    const receiptToken = await signToken({ pin, player }, secret);

    return jsonResp({
      status: "ok",
      locked: player.status === "locked",
      player: sanitizePlayerForStudent(room, player),
      receiptToken
    });
  }

  // --------------------------------------------------------------------------
  // 6. STUDENT EXPLICIT FINISH
  // --------------------------------------------------------------------------
  if (action === "finish_quiz") {
    const sess = await verifyToken(body.sessionToken, secret);
    if (!sess || sess.role !== "student") {
      return jsonResp({ status: "error", message: "Sesi tidak valid." }, 401);
    }
    const pin = String(body.pin || "").replace(/\D/g, "");
    const room = MEM.rooms[pin];
    if (!room) return jsonResp({ status: "error", message: "Ruang tidak ditemukan." }, 404);
    const pk = `${pin}__${sess.playerId}`;
    let player = MEM.players[pk];
    if (body.receiptToken) {
      const rec = await verifyToken(body.receiptToken, secret);
      if (rec && rec.pin === pin && rec.player && rec.player.playerId === sess.playerId) {
        if (!player || Number(rec.player.revision || 0) > Number(player.revision || 0)) {
          player = rec.player;
          MEM.players[pk] = player;
        }
      }
    }
    if (!player) return jsonResp({ status: "error", message: "Peserta tidak ditemukan." }, 404);
    if (player.status === "locked") {
      return jsonResp({ status: "locked", message: "Layar sedang terkunci. Hubungi Guru Pengawas." }, 423);
    }

    player.status = "finished";
    player.finishedAt = player.finishedAt || new Date().toISOString();
    recomputePlayerTotals(room, player);
    player.revision = Number(player.revision || 0) + 1;
    player.updatedAt = new Date().toISOString();

    scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${player.playerId}__`, player);
    const receiptToken = await signToken({ pin, player }, secret);

    return jsonResp({
      status: "ok",
      player: sanitizePlayerForStudent(room, player),
      receiptToken
    });
  }

  // ==========================================================================
  // MULTI-TEACHER REGISTRATION & LOGIN ENDPOINTS
  // ==========================================================================
  if (action === "teacher_register") {
    const name = String(body.teacherName || body.name || "").trim().replace(/\s+/g, " ").slice(0, 64);
    const username = normalizeUsername(body.username);
    const subject = String(body.subject || "Mata Pelajaran Umum").trim().slice(0, 64);
    const password = String(body.password || "").trim();

    if (name.length < 3) {
      return jsonResp({ status: "error", message: "Nama lengkap guru minimal 3 karakter." }, 400);
    }
    if (username.length < 3) {
      return jsonResp({ status: "error", message: "Username guru minimal 3 karakter (huruf/angka)." }, 400);
    }
    if (username === "admin") {
      return jsonResp({ status: "error", message: "Username 'admin' dicadangkan untuk sistem sekolah." }, 400);
    }
    if (password.length < 4) {
      return jsonResp({ status: "error", message: "Password atau PIN pribadi minimal 4 karakter." }, 400);
    }

    if (!Array.isArray(MEM.teachers)) MEM.teachers = [];
    if (MEM.teachers.some(t => normalizeUsername(t.username) === username)) {
      return jsonResp({ status: "error", message: "Username sudah terdaftar. Silakan masuk di tab Login Guru atau pilih username lain." }, 409);
    }

    const salt = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(12)));
    const passwordHash = await hashPassword(password, salt, secret);
    const nowIso = new Date().toISOString();
    const teacherId = "tch_" + fnv1aHash(username + "::" + nowIso).toString(36);

    const newTeacher = {
      id: teacherId,
      username,
      name,
      subject,
      salt,
      passwordHash,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    MEM.teachers.push(newTeacher);
    MEM.teachersUpdatedAt = nowIso;

    await pushCloudKey(env, "__QUIZ_TEACHERS_V1__", {
      teachers: MEM.teachers,
      updatedAt: nowIso
    });

    const teacherToken = await signToken(
      {
        role: "teacher",
        teacherId,
        username,
        name,
        subject,
        isAdmin: false,
        exp: Date.now() + 1000 * 60 * 60 * 24 * 30
      },
      secret
    );

    return jsonResp({
      status: "ok",
      teacherId,
      username,
      teacherName: name,
      subject,
      isAdmin: false,
      teacherToken
    });
  }

  if (action === "teacher_login") {
    const username = normalizeUsername(body.username || "");
    const password = String(body.password || body.pin || "").trim();

    // Path 1: Account login by username + password
    if (username) {
      const found = (MEM.teachers || []).find(t => normalizeUsername(t.username) === username);
      if (!found) {
        return jsonResp({ status: "error", message: "Akun guru tidak ditemukan. Periksa username atau daftar akun baru." }, 401);
      }
      const checkHash = await hashPassword(password, found.salt, secret);
      if (checkHash !== found.passwordHash) {
        return jsonResp({ status: "error", message: "Password atau PIN guru tidak sesuai." }, 401);
      }
      const teacherToken = await signToken(
        {
          role: "teacher",
          teacherId: found.id,
          username: found.username,
          name: found.name,
          subject: found.subject || "Mata Pelajaran Umum",
          isAdmin: false,
          exp: Date.now() + 1000 * 60 * 60 * 24 * 30
        },
        secret
      );
      return jsonResp({
        status: "ok",
        teacherId: found.id,
        username: found.username,
        teacherName: found.name,
        subject: found.subject || "Mata Pelajaran Umum",
        isAdmin: false,
        teacherToken
      });
    }

    // Path 2: School Admin PIN login (backward compatible)
    if (password !== getTeacherPin(env)) {
      return jsonResp({ status: "error", message: "PIN Admin Sekolah tidak sesuai." }, 401);
    }
    const teacherName = String(body.teacherName || "Admin Sekolah SMK Bina Bangsa").trim().slice(0, 64);
    const subject = String(body.subject || "Semua Mata Pelajaran").trim().slice(0, 64);
    const teacherToken = await signToken(
      {
        role: "teacher",
        teacherId: "admin_school",
        username: "admin",
        name: teacherName,
        subject,
        isAdmin: true,
        exp: Date.now() + 1000 * 60 * 60 * 24 * 14
      },
      secret
    );
    return jsonResp({
      status: "ok",
      teacherId: "admin_school",
      username: "admin",
      teacherName,
      subject,
      isAdmin: true,
      teacherToken
    });
  }

  const teacher = await requireTeacher(request, body, env, secret);
  if (!teacher) {
    return jsonResp({ status: "error", message: "Akses khusus Guru. Silakan masuk terlebih dahulu." }, 401);
  }

  // --------------------------------------------------------------------------
  // T1. TEACHER DASHBOARD OVERVIEW (OWN QUIZZES + SHARED TEMPLATES + OWN ROOMS)
  // --------------------------------------------------------------------------
  if (action === "teacher_overview") {
    const myQuizzes = [];
    const templates = [];

    for (const sq of MEM.bank || []) {
      const unsealed = await unsealQuizForTeacher(sq, secret);
      const isMine = teacher.isAdmin || unsealed.ownerId === teacher.teacherId;
      if (isMine && !unsealed.isPublicTemplate) {
        myQuizzes.push(unsealed);
      } else if (unsealed.isPublicTemplate || unsealed.ownerId === "school_template") {
        templates.push(unsealed);
      } else if (teacher.isAdmin) {
        myQuizzes.push(unsealed);
      }
    }

    const roomSummaries = Object.values(MEM.rooms)
      .filter(r => teacher.isAdmin || !r.hostId || r.hostId === teacher.teacherId)
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .map(r => {
        const players = getPlayersForRoom(r.pin).filter(p => p.status !== "kicked");
        players.forEach(p => {
          applyRoomCommandToPlayer(r, p);
          recomputePlayerTotals(r, p);
        });
        const finished = players.filter(p => p.status === "finished" || r.status === "ended");
        const locked = players.filter(p => p.status === "locked");
        const avgScore = finished.length
          ? Math.round(finished.reduce((s, p) => s + Number(p.academicScore || 0), 0) / finished.length)
          : 0;
        const totalViolations = players.reduce((s, p) => s + Number(p.warningCount || 0), 0);
        return {
          pin: r.pin,
          quizId: r.quizId,
          quizTitle: r.quizTitle,
          subjectKey: r.subjectKey,
          subjectLabel: r.subjectLabel,
          gradeLevel: r.gradeLevel || "",
          kkm: Number(r.kkm ?? 75),
          hostId: r.hostId || "admin_school",
          hostName: r.hostName,
          status: r.status,
          questionCount: (r.questionsPublic || []).length,
          playerCount: players.length,
          finishedCount: finished.length,
          lockedCount: locked.length,
          avgScore,
          totalViolations,
          settings: r.settings,
          createdAt: r.createdAt,
          startedAt: r.startedAt || null,
          endedAt: r.endedAt || null
        };
      });

    return jsonResp({
      status: "ok",
      teacher: {
        teacherId: teacher.teacherId,
        username: teacher.username,
        name: teacher.name,
        subject: teacher.subject,
        isAdmin: teacher.isAdmin
      },
      quizzes: myQuizzes,
      templates,
      rooms: roomSummaries
    });
  }

  // --------------------------------------------------------------------------
  // T2. TEACHER SAVE / CREATE / EDIT QUIZ
  // --------------------------------------------------------------------------
  if (action === "teacher_save_quiz") {
    const qData = body.quiz;
    if (!qData || !qData.title || !Array.isArray(qData.questions) || qData.questions.length === 0) {
      return jsonResp({ status: "error", message: "Judul kuis dan minimal 1 soal wajib diisi." }, 400);
    }

    const existingIdx = qData.id ? (MEM.bank || []).findIndex(x => x.id === qData.id) : -1;
    const existing = existingIdx >= 0 ? MEM.bank[existingIdx] : null;
    if (existing && !teacher.isAdmin && existing.ownerId !== teacher.teacherId) {
      return jsonResp({ status: "error", message: "Anda hanya dapat mengubah kuis milik Anda sendiri. Gunakan tombol Salin untuk membuat versi Anda." }, 403);
    }

    const nowIso = new Date().toISOString();
    const sealed = await sealQuizRecord(
      {
        ...qData,
        id: existing ? existing.id : ("quiz_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5)),
        ownerId: existing ? existing.ownerId : teacher.teacherId,
        ownerName: existing ? existing.ownerName : teacher.name,
        isPublicTemplate: Boolean(qData.isPublicTemplate && teacher.isAdmin),
        createdAt: existing ? existing.createdAt : nowIso,
        updatedAt: nowIso
      },
      secret
    );

    if (existingIdx >= 0) {
      MEM.bank[existingIdx] = sealed;
    } else {
      MEM.bank.unshift(sealed);
    }
    MEM.bankUpdatedAt = nowIso;

    await pushCloudKey(env, "__QUIZ_BANK_V1__", {
      quizzes: MEM.bank,
      updatedAt: nowIso
    });

    return jsonResp({
      status: "ok",
      quiz: await unsealQuizForTeacher(sealed, secret)
    });
  }

  // --------------------------------------------------------------------------
  // T3. TEACHER DELETE QUIZ
  // --------------------------------------------------------------------------
  if (action === "teacher_delete_quiz") {
    const qid = String(body.quizId || "");
    const target = (MEM.bank || []).find(x => x.id === qid);
    if (target && !teacher.isAdmin && target.ownerId !== teacher.teacherId) {
      return jsonResp({ status: "error", message: "Anda tidak memiliki izin menghapus kuis milik guru lain." }, 403);
    }
    MEM.bank = (MEM.bank || []).filter(x => x.id !== qid);
    const nowIso = new Date().toISOString();
    MEM.bankUpdatedAt = nowIso;
    await pushCloudKey(env, "__QUIZ_BANK_V1__", {
      quizzes: MEM.bank,
      updatedAt: nowIso
    });
    return jsonResp({ status: "ok", deletedId: qid });
  }

  // --------------------------------------------------------------------------
  // T4. TEACHER CREATE LIVE ROOM (GENERATES 6-DIGIT PIN & SEALED SNAPSHOT)
  // --------------------------------------------------------------------------
  if (action === "teacher_create_room") {
    const qid = String(body.quizId || "");
    const sealedQuiz = (MEM.bank || []).find(x => x.id === qid);
    if (!sealedQuiz) {
      return jsonResp({ status: "error", message: "Kuis tidak ditemukan di Bank Soal." }, 404);
    }
    if (!teacher.isAdmin && !sealedQuiz.isPublicTemplate && sealedQuiz.ownerId !== teacher.teacherId) {
      return jsonResp({ status: "error", message: "Kuis ini milik guru lain." }, 403);
    }

    let pin = "";
    for (let tries = 0; tries < 25; tries++) {
      const candidate = String(Math.floor(100000 + Math.random() * 900000));
      if (!MEM.rooms[candidate]) {
        pin = candidate;
        break;
      }
    }
    if (!pin) pin = String(Date.now()).slice(-6);

    const rawSet = body.settings || {};
    const settings = {
      strictNoReveal: rawSet.strictNoReveal !== false,
      showFinalScore: Boolean(rawSet.showFinalScore),
      shuffleQuestions: rawSet.shuffleQuestions !== false,
      shuffleOptions: rawSet.shuffleOptions !== false,
      requireFullscreen: rawSet.requireFullscreen !== false,
      autoLockOnCheat: rawSet.autoLockOnCheat !== false,
      maxWarnings: Math.max(0, Math.min(5, Number(rawSet.maxWarnings ?? 2))),
      interQuestionDelaySec: Math.max(1, Math.min(6, Number(rawSet.interQuestionDelaySec ?? 3) || 3)),
      pacingMode: rawSet.pacingMode === "instructor" ? "instructor" : "self",
      targetClass: String(rawSet.targetClass || "ALL")
    };

    const nowIso = new Date().toISOString();
    const room = {
      pin,
      quizId: sealedQuiz.id,
      quizTitle: sealedQuiz.title,
      subjectKey: sealedQuiz.subjectKey,
      subjectLabel: sealedQuiz.subjectLabel,
      gradeLevel: sealedQuiz.gradeLevel || "",
      kkm: Number(sealedQuiz.kkm ?? 75),
      hostId: teacher.teacherId,
      hostName: String(body.hostName || teacher.name || "Guru SMK Bina Bangsa"),
      status: rawSet.startImmediately ? "live" : "lobby",
      currentQuestionIndex: 0,
      settings,
      questionsPublic: sealedQuiz.questionsPublic,
      answerVaultCipher: sealedQuiz.answerVaultCipher,
      playerOverrides: {},
      createdAt: nowIso,
      startedAt: rawSet.startImmediately ? nowIso : "",
      endedAt: "",
      updatedAt: nowIso
    };

    MEM.rooms[pin] = room;
    MEM.roomIndex[pin] = {
      pin,
      quizTitle: room.quizTitle,
      subjectKey: room.subjectKey,
      hostId: room.hostId,
      status: room.status,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    await Promise.all([
      pushCloudKey(env, `__QUIZ_ROOM_${pin}__`, room),
      pushCloudKey(env, "__QUIZ_INDEX_V1__", { rooms: MEM.roomIndex, updatedAt: nowIso })
    ]);

    return jsonResp({
      status: "ok",
      room: {
        pin: room.pin,
        quizId: room.quizId,
        quizTitle: room.quizTitle,
        subjectKey: room.subjectKey,
        subjectLabel: room.subjectLabel,
        gradeLevel: room.gradeLevel,
        kkm: room.kkm,
        hostName: room.hostName,
        status: room.status,
        questionCount: room.questionsPublic.length,
        settings: room.settings,
        createdAt: room.createdAt
      }
    });
  }

  // --------------------------------------------------------------------------
  // T5. TEACHER ROOM DETAIL, LIVE LEADERBOARD, PROCTOR MONITOR & RESULTS TABLE
  // --------------------------------------------------------------------------
  if (action === "teacher_room_detail") {
    const pin = String(body.pin || "").replace(/\D/g, "");
    const room = MEM.rooms[pin];
    if (!room) {
      return jsonResp({ status: "error", message: "Ruang kuis " + pin + " tidak ditemukan." }, 404);
    }
    if (!teacher.isAdmin && room.hostId && room.hostId !== teacher.teacherId) {
      return jsonResp({ status: "error", message: "Sesi ruang ini milik guru lain." }, 403);
    }

    const vault = (await decryptVault(room.answerVaultCipher, secret)) || {};
    const questionsFull = (room.questionsPublic || []).map(q => ({
      ...q,
      ...(vault[q.id] || {})
    }));

    const rawPlayers = getPlayersForRoom(pin);
    rawPlayers.forEach(p => {
      applyRoomCommandToPlayer(room, p);
      recomputePlayerTotals(room, p);
    });

    const activePlayers = rawPlayers
      .filter(p => p.status !== "kicked")
      .sort((a, b) => {
        if (b.academicScore !== a.academicScore) return b.academicScore - a.academicScore;
        if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
        return String(a.absentNumber || "").localeCompare(String(b.absentNumber || ""), "id", { numeric: true });
      });

    const itemAnalysis = questionsFull.map((q, idx) => {
      let attempts = 0;
      let correct = 0;
      activePlayers.forEach(p => {
        const a = p.answers && p.answers[q.id];
        if (a) {
          attempts++;
          if (a.isCorrect) correct++;
        }
      });
      return {
        id: q.id,
        number: idx + 1,
        type: q.type,
        prompt: q.prompt,
        options: q.options,
        correctIndex: q.correctIndex,
        correctIndices: q.correctIndices,
        acceptedAnswers: q.acceptedAnswers,
        explanation: q.explanation,
        attempts,
        correct,
        accuracyPct: attempts > 0 ? Math.round((correct / attempts) * 100) : 0
      };
    });

    const kkm = Number(room.kkm ?? 75);

    return jsonResp({
      status: "ok",
      room: {
        pin: room.pin,
        quizId: room.quizId,
        quizTitle: room.quizTitle,
        subjectKey: room.subjectKey,
        subjectLabel: room.subjectLabel,
        gradeLevel: room.gradeLevel || "",
        kkm,
        hostName: room.hostName,
        status: room.status,
        currentQuestionIndex: room.currentQuestionIndex || 0,
        settings: room.settings,
        createdAt: room.createdAt,
        startedAt: room.startedAt,
        endedAt: room.endedAt,
        questionCount: questionsFull.length
      },
      questions: questionsFull,
      itemAnalysis,
      players: activePlayers.map((p, idx) => {
        const answered = Number(p.answeredCount || 0);
        const correct = Number(p.correctCount || 0);
        const wrong = Math.max(0, answered - correct);
        const effStatus = room.status === "ended" && p.status === "playing" ? "finished" : p.status;
        return {
          rank: idx + 1,
          playerId: p.playerId,
          email: p.email || "",
          name: p.name,
          classCode: p.classCode,
          absentNumber: p.absentNumber || "-",
          characterId: p.characterId,
          lobbyState: p.lobbyState || null,
          status: effStatus,
          lockReason: p.lockReason || "",
          warningCount: Number(p.warningCount || 0),
          maxWarnings: Number((room.settings && room.settings.maxWarnings) ?? 2) + Number(p.extraAllowance || 0),
          extraAllowance: Number(p.extraAllowance || 0),
          answeredCount: answered,
          correctCount: correct,
          wrongCount: wrong,
          totalQuestions: questionsFull.length,
          academicScore: Number(p.academicScore || 0),
          passedKkm: Number(p.academicScore || 0) >= kkm,
          totalPoints: Number(p.totalPoints || 0),
          streak: Number(p.streak || 0),
          maxStreak: Number(p.maxStreak || 0),
          durationSec: computeDurationSec(p.startedAt, p.finishedAt),
          joinedAt: p.joinedAt,
          startedAt: p.startedAt,
          finishedAt: p.finishedAt,
          violations: Array.isArray(p.violations) ? p.violations : [],
          answers: p.answers || {}
        };
      })
    });
  }

  // --------------------------------------------------------------------------
  // T6. TEACHER LIVE ROOM CONTROLS (START, END, UNLOCK, LOCK, FORCE FINISH, KICK)
  // --------------------------------------------------------------------------
  if (action === "teacher_room_control") {
    const pin = String(body.pin || "").replace(/\D/g, "");
    const room = MEM.rooms[pin];
    if (!room) return jsonResp({ status: "error", message: "Ruang tidak ditemukan." }, 404);
    if (!teacher.isAdmin && room.hostId && room.hostId !== teacher.teacherId) {
      return jsonResp({ status: "error", message: "Anda tidak memiliki izin mengendalikan ruang milik guru lain." }, 403);
    }

    const cmd = String(body.command || "");
    const nowIso = new Date().toISOString();

    if (cmd === "start_room") {
      room.status = "live";
      room.startedAt = room.startedAt || nowIso;
      // Update in-memory immediately without fanning out 1,000+ subrequests (Cloudflare limit is 50/request);
      // persisted room.status guarantees cross-isolate reconciliation on student sync/submit.
      getPlayersForRoom(pin).forEach(p => {
        if (p.status === "lobby") {
          p.status = "playing";
          p.startedAt = p.startedAt || nowIso;
          p.revision = Number(p.revision || 0) + 1;
        }
      });
    } else if (cmd === "end_room") {
      room.status = "ended";
      room.endedAt = nowIso;
      getPlayersForRoom(pin).forEach(p => {
        if (p.status === "playing" || p.status === "lobby") {
          p.status = "finished";
          p.finishedAt = p.finishedAt || nowIso;
          p.revision = Number(p.revision || 0) + 1;
        }
      });
    } else if (cmd === "reopen_room") {
      room.status = "live";
      room.endedAt = "";
    } else if (cmd === "next_question") {
      const maxIdx = Math.max(0, (room.questionsPublic || []).length - 1);
      room.currentQuestionIndex = Math.min(maxIdx, Number(room.currentQuestionIndex || 0) + 1);
    } else if (cmd === "prev_question") {
      room.currentQuestionIndex = Math.max(0, Number(room.currentQuestionIndex || 0) - 1);
    } else if (cmd === "update_settings" && body.settings) {
      room.settings = {
        ...room.settings,
        ...body.settings
      };
    } else if (["unlock_player", "lock_player", "force_finish_player", "kick_player"].includes(cmd)) {
      const pid = String(body.playerId || "");
      if (!pid) return jsonResp({ status: "error", message: "playerId wajib diisi." }, 400);
      if (!room.playerOverrides) room.playerOverrides = {};
      const prev = room.playerOverrides[pid] || { seq: 0, extraAllowance: 0 };
      const nextSeq = Number(prev.seq || 0) + 1;

      const pk = `${pin}__${pid}`;
      const p = MEM.players[pk];
      const curExtra = p ? Number(p.extraAllowance || 0) : Number(prev.extraAllowance || 0);
      const curWarns = p ? Number(p.warningCount || 0) : 0;
      const baseMax = Number((room.settings && room.settings.maxWarnings) ?? 2);

      if (cmd === "unlock_player") {
        const neededExtra = Math.max(curExtra + 1, curWarns - baseMax);
        room.playerOverrides[pid] = {
          action: "unlock",
          extraAllowance: neededExtra,
          seq: nextSeq,
          issuedAt: nowIso
        };
      } else if (cmd === "lock_player") {
        room.playerOverrides[pid] = {
          action: "lock",
          reason: String(body.reason || "Dikunci oleh Guru Pengawas"),
          seq: nextSeq,
          issuedAt: nowIso
        };
      } else if (cmd === "force_finish_player") {
        room.playerOverrides[pid] = {
          action: "force_finish",
          seq: nextSeq,
          issuedAt: nowIso
        };
      } else if (cmd === "kick_player") {
        room.playerOverrides[pid] = {
          action: "kick",
          seq: nextSeq,
          issuedAt: nowIso
        };
      }

      if (p) {
        applyRoomCommandToPlayer(room, p);
        scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${p.playerId}__`, p, { immediate: true });
      }
    } else {
      return jsonResp({ status: "error", message: "Perintah kontrol tidak dikenali." }, 400);
    }

    room.updatedAt = nowIso;
    if (MEM.roomIndex[pin]) {
      MEM.roomIndex[pin].status = room.status;
      MEM.roomIndex[pin].updatedAt = nowIso;
    }

    await Promise.all([
      pushCloudKey(env, `__QUIZ_ROOM_${pin}__`, room),
      pushCloudKey(env, "__QUIZ_INDEX_V1__", { rooms: MEM.roomIndex, updatedAt: nowIso })
    ]);
    await invalidateEdgeSnapshot();

    return jsonResp({
      status: "ok",
      roomStatus: room.status,
      currentQuestionIndex: room.currentQuestionIndex,
      updatedAt: nowIso
    });
  }

  return jsonResp({ status: "error", message: "Action tidak dikenali: " + action }, 400);
}
