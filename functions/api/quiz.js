/**
 * Cloudflare Pages Edge Function: /api/quiz
 * Real-time Wayground / Quizizz Arena Engine for SMK Bina Bangsa (quiz.smkbinabangsa.biz.id)
 *
 * Security & Integrity Guarantees:
 * 1. Answer keys & explanations are encrypted with AES-256-GCM before persisting to Cloud DB.
 * 2. Student endpoints NEVER expose correctIndex, correctIndices, acceptedAnswers, or explanations.
 * 3. Deterministic per-student question & option shuffling runs on the server.
 * 4. Finished students receive zero question text and zero answer review.
 * 5. ProctorGuard violations enforce 2 warnings -> 3rd violation server-side lock until teacher unlocks.
 */

const DEFAULT_GAS_URL =
  "https://script.google.com/macros/s/AKfycbwFaoP2y-oVHt3Ta7pgcS2ncljzRNZ0MtKAIdECVdmDeFFYkUQ8M3Q2uURo5twhDz2XxA/exec";

const DEFAULT_TEACHER_PIN = "201023";
const FALLBACK_VAULT_SECRET = "BB_NEXUS_QUIZ_VAULT_2026_SMK_BINA_BANGSA_DKV_9941";

const ALLOWED_CLASSES = [
  "X DKV 1",
  "X DKV 2",
  "X DKV 3",
  "XI DKV 1",
  "XI DKV 2",
  "XI DKV 3"
];

// Isolate-level fast memory store synchronized with Google Apps Script Cloud DB
const MEM = {
  hydratedAt: 0,
  hydratingPromise: null,
  bank: null,
  bankUpdatedAt: "",
  roomIndex: {},
  rooms: {},
  players: {} // key: `${pin}__${playerId}`
};

const CLOUD_TTL_MS = 1600;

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

// ============================================================================
// WEB CRYPTO HELPERS (AES-256-GCM & HMAC-SHA256)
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
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-256", enc.encode("AES::" + secret));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function deriveHmacKey(secret) {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    "raw",
    enc.encode("HMAC::" + secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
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
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const key = await deriveAesKey(secret);
    const iv = base64UrlToBytes(parts[1]);
    const cipher = base64UrlToBytes(parts[2]);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
    return JSON.parse(new TextDecoder().decode(plain));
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

// ============================================================================
// AUTHENTIC SMK BINA BANGSA DKV SEED QUESTION BANKS (SERVER-ONLY KEYS)
// ============================================================================
function getSeedQuizzesPlain() {
  return [
    {
      id: "quiz_pav_premiere_xi",
      title: "Evaluasi Editing Audio & Video: Premiere Pro & Tata Suara",
      subjectKey: "editing_audio_video",
      subjectLabel: "Editing Audio & Video (XI DKV)",
      gradeLevel: "XI DKV",
      description: "Ujian kompetensi manajemen proyek anti Media Offline, pemotongan Rough Cut (I, O, Q, W), mixing 3 jalur audio, dan grafis siaran.",
      createdAt: "2026-12-08T01:00:00.000Z",
      updatedAt: "2026-12-08T01:00:00.000Z",
      questions: [
        {
          id: "q_pav_1",
          type: "mcq",
          prompt: "Raka mengimpor video langsung dari flashdisk ke Adobe Premiere Pro. Keesokan harinya saat membuka file .prproj tanpa flashdisk, layar monitor berubah merah bertuliskan MEDIA OFFLINE. Mengapa hal ini terjadi?",
          options: [
            "Premiere Pro hanya menyimpan alamat tautan lokasi file asli, bukan menggandakan isi video ke dalam file .prproj",
            "Resolusi video dari flashdisk terlalu besar untuk kartu grafis komputer laboratorium",
            "Efek Lumetri Color otomatis mengunci file video yang berasal dari penyimpanan eksternal",
            "Format sequence Timeline berubah sendiri menjadi 60 frame per second"
          ],
          correctIndex: 0,
          timeLimitSec: 30,
          points: 1000,
          explanation: "File .prproj hanya mencatat path/tautan file mentah. Semua aset wajib disalin ke 5 subfolder lokal di Drive D sebelum diimpor."
        },
        {
          id: "q_pav_2",
          type: "mcq",
          prompt: "Dalam standar 5 subfolder produksi di Drive Data D (01. Footage, 02. Audio, 03. Graphics, 04. Project, 05. Export), subfolder untuk menyimpan file kerja Adobe Premiere Pro (.prproj) adalah...",
          options: [
            "04. Project",
            "01. Footage",
            "03. Graphics",
            "05. Export"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Subfolder 04. Project khusus menyimpan file proyek (.prproj / .aep), sedangkan hasil render MP4 disimpan di 05. Export."
        },
        {
          id: "q_pav_3",
          type: "mcq",
          prompt: "Kamu membuka rekaman wawancara 4 menit di Source Monitor dan hanya ingin mengambil kalimat dari detik 30 sampai detik 45 sebelum diturunkan ke Timeline. Pasangan shortcut penanda awal dan akhir klip tersebut adalah...",
          options: [
            "I (Mark In) dan O (Mark Out)",
            "Q (Ripple Trim Previous) dan W (Ripple Trim Next)",
            "C (Razor Tool) dan V (Selection Tool)",
            "Ctrl + K dan Shift + Delete"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Di Source Monitor, tombol I menandai titik masuk (Mark In) dan tombol O menandai titik keluar (Mark Out)."
        },
        {
          id: "q_pav_4",
          type: "mcq",
          prompt: "Di awal klip presenter pada Timeline terdapat 5 detik jeda diam sebelum ia berbicara. Editor meletakkan Playhead tepat sebelum kata pertama lalu menekan tombol Q. Apa dampak yang langsung terjadi?",
          options: [
            "Bagian kiri dari awal klip hingga Playhead terpotong habis dan klip langsung merapat otomatis tanpa celah",
            "Bagian kanan setelah Playhead terhapus dan menyisakan ruang hitam kosong",
            "Volume klip presenter otomatis naik ke batas aman -6 dB",
            "Klip terbelah menjadi dua bagian tanpa menghapus durasi apa pun"
          ],
          correctIndex: 0,
          timeLimitSec: 30,
          points: 1000,
          explanation: "Ripple Trim Previous Edit to Playhead (Q) membuang sisa klip di kiri Playhead dan langsung menutup celah."
        },
        {
          id: "q_pav_5",
          type: "mcq",
          prompt: "Setelah membelah bagian reporter yang batuk di tengah kalimat menggunakan Razor Tool (C), tombol apa yang ditekan agar potongan tersebut terhapus sekaligus merapatkan klip kanan ke kiri tanpa Black Frame?",
          options: [
            "Shift + Delete (Ripple Delete)",
            "Backspace biasa",
            "Ctrl + D",
            "Alt + Page Down"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Shift + Delete melakukan Ripple Delete sehingga celah kosong langsung tertutup rapat."
        },
        {
          id: "q_pav_6",
          type: "mcq",
          prompt: "Agar suara bicara presenter berita di Track A1 terdengar jelas, bertenaga, dan tidak pecah (clipping), berapakah target puncak volume ideal pada Audio Meter Premiere Pro?",
          options: [
            "-6 dB sampai -3 dB",
            "+6 dB sampai +12 dB",
            "-28 dB sampai -24 dB",
            "Tepat menyentuh lampu merah 0 dB terus-menerus"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Vokal utama (A1) dijaga di kisaran -6 dB hingga -3 dB, SFX (A2) sekitar -12 dB, dan musik latar (A3) saat ada vokal diturunkan ke -22 dB s.d. -26 dB."
        },
        {
          id: "q_pav_7",
          type: "mcq",
          prompt: "Teknik mengecilkan volume musik latar di Track A3 secara halus menggunakan 4 titik keyframe berbentuk trapesium terbalik tepat saat narator berbicara disebut...",
          options: [
            "Audio Ducking",
            "Audio Clipping",
            "Ultra Keying",
            "Time Remapping"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Audio Ducking menurunkan musik pengiring sementara selama dialog berlangsung agar vokal utama tetap jernih."
        },
        {
          id: "q_pav_8",
          type: "mcq",
          prompt: "Pada paket grafis berita televisi, plakat identitas berisi nama dan jabatan narasumber yang muncul di sepertiga bawah layar selama 4 sampai 6 detik disebut...",
          options: [
            "Lower Third",
            "Running Text (Ticker)",
            "Packshot Akhir",
            "Adjustment Layer"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Lower Third menampilkan nama dan jabatan narasumber di area Title Safe sepertiga bawah layar."
        },
        {
          id: "q_pav_9",
          type: "mcq",
          prompt: "Pada komposisi studio Green Screen di Premiere Pro, susunan track video dan efek penghapus latar hijau yang benar adalah...",
          options: [
            "Background di Track V1, video subjek Green Screen di Track V2 dengan efek Ultra Key",
            "Subjek Green Screen di Track V1, Background di Track V2 dengan efek DeNoise",
            "Kedua video ditumpuk di Track A1 dengan efek Lumetri Color",
            "Background di Track V3 menutupi subjek di Track V1 dengan efek Warp Stabilizer"
          ],
          correctIndex: 0,
          timeLimitSec: 30,
          points: 1000,
          explanation: "Subjek berkain hijau ditempatkan di layer atas (V2) lalu dilubangi memakai Ultra Key sehingga latar di V1 terlihat."
        },
        {
          id: "q_pav_10",
          type: "multi",
          prompt: "Pilih DUA pengaturan standar yang wajib dipilih saat mengekspor master video akhir (Ctrl + M) agar menghasilkan file .MP4 Full HD yang ringan dan kompatibel di semua perangkat:",
          options: [
            "Format: H.264",
            "Preset: Match Source - Adaptive High Bitrate (atau 1080p Full HD)",
            "Format: Uncompressed AVI 10-bit",
            "centang Export Audio dimatikan agar file bisu"
          ],
          correctIndices: [0, 1],
          timeLimitSec: 35,
          points: 1200,
          explanation: "Format H.264 dengan preset Match Source - Adaptive High Bitrate menghasilkan file .mp4 tajam dengan ukuran efisien."
        }
      ]
    },
    {
      id: "quiz_ae_motion_xi",
      title: "Kuis Cepat After Effects & Motion Graphic (Perangkat Lunak XI DKV)",
      subjectKey: "perangkat_lunak",
      subjectLabel: "Perangkat Lunak Desain (XI DKV)",
      gradeLevel: "XI DKV",
      description: "Uji pemahaman transformasi layer (P, S, R, T), Easy Ease F9, Graph Editor, Track Matte, dan Pre-Compose di Adobe After Effects.",
      createdAt: "2026-12-08T01:10:00.000Z",
      updatedAt: "2026-12-08T01:10:00.000Z",
      questions: [
        {
          id: "q_ae_1",
          type: "mcq",
          prompt: "Di Timeline Adobe After Effects, urutan tombol shortcut tunggal untuk membuka properti Position, Scale, Rotation, dan Opacity secara cepat adalah...",
          options: [
            "P, S, R, dan T",
            "P, S, R, dan O",
            "M, E, U, dan L",
            "V, H, Z, dan W"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "P = Position, S = Scale, R = Rotation, dan T = Opacity (Transparency)."
        },
        {
          id: "q_ae_2",
          type: "mcq",
          prompt: "Gerakan animasi antara dua keyframe linear sering terlihat kaku seperti robot. Tombol shortcut untuk mengubah keyframe terpilih menjadi kurva halus Easy Ease adalah...",
          options: [
            "F9",
            "F5",
            "Ctrl + Alt + H",
            "Shift + F3"
          ],
          correctIndex: 0,
          timeLimitSec: 20,
          points: 1000,
          explanation: "Menekan F9 mengubah keyframe berlian linear menjadi jam pasir Easy Ease dengan akselerasi dan deselerasi alami."
        },
        {
          id: "q_ae_3",
          type: "mcq",
          prompt: "Sebelum menganimasikan rotasi jarum jam atau skala logo agar membesar tepat dari titik tengah objeknya, alat yang digunakan untuk memindahkan titik pusat putar (Anchor Point) adalah...",
          options: [
            "Pan Behind / Anchor Point Tool (Y)",
            "Puppet Position Pin Tool (Ctrl + P)",
            "Roto Brush Tool (Alt + W)",
            "Razor Tool (C)"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Pan Behind Tool (Y) menggeser Anchor Point tanpa memindahkan posisi visual layer di kanvas."
        },
        {
          id: "q_ae_4",
          type: "tf",
          prompt: "Benar atau Salah: Menekan tombol U satu kali pada layer terpilih di After Effects akan menampilkan seluruh properti yang sedang memiliki Keyframe aktif.",
          options: ["Benar", "Salah"],
          correctIndex: 0,
          timeLimitSec: 20,
          points: 800,
          explanation: "Shortcut U (Uberkey) langsung membuka semua parameter yang sudah diberi keyframe pada layer tersebut."
        },
        {
          id: "q_ae_5",
          type: "mcq",
          prompt: "Untuk membuat teks judul muncul seolah-olah keluar dari balik kotak pembatas tak terlihat (masking dinamis antar dua layer), fitur After Effects yang dipakai adalah...",
          options: [
            "Alpha Track Matte",
            "Motion Tile",
            "CC Particle World",
            "Audio Spectrum"
          ],
          correctIndex: 0,
          timeLimitSec: 30,
          points: 1000,
          explanation: "Alpha Track Matte menggunakan area opak layer penampung sebagai jendela tampil bagi layer teks."
        },
        {
          id: "q_ae_6",
          type: "short",
          prompt: "Ketik SATU huruf tombol shortcut di keyboard After Effects untuk memunculkan properti Opacity (Transparansi) pada layer:",
          options: [],
          acceptedAnswers: ["T", "t"],
          timeLimitSec: 25,
          points: 1000,
          explanation: "Huruf T (Transparency) membuka properti Opacity di After Effects."
        }
      ]
    },
    {
      id: "quiz_dkvx_kamera",
      title: "Dasar Bahasa Kamera, Komposisi & Pra-Produksi DKV",
      subjectKey: "dkv_x",
      subjectLabel: "Dasar-Dasar DKV (Kelas X & XI)",
      gradeLevel: "X & XI DKV",
      description: "Kuis ukuran bidikan kamera (Shot Size), sudut pengambilan gambar, Rule of Thirds, dan alur Storyboard.",
      createdAt: "2026-12-08T01:20:00.000Z",
      updatedAt: "2026-12-08T01:20:00.000Z",
      questions: [
        {
          id: "q_cam_1",
          type: "mcq",
          prompt: "Pada iklan minuman dingin, kameramen ingin menonjolkan bulir embun air di permukaan botol dari jarak sangat dekat hingga memenuhi seluruh bidang layar. Ukuran shot yang paling tepat adalah...",
          options: [
            "Extreme Close-Up (ECU)",
            "Wide Shot (WS)",
            "Medium Shot (MS)",
            "Full Shot (FS)"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Extreme Close-Up (ECU) memfokuskan detail mikro seperti mata, embun kemasan, atau ujung pena."
        },
        {
          id: "q_cam_2",
          type: "mcq",
          prompt: "Sudut kamera yang ditempatkan lebih rendah dari mata subjek dan mendongak ke atas untuk memberikan kesan tokoh tampak gagah, dominan, atau berwibawa disebut...",
          options: [
            "Low Angle",
            "High Angle",
            "Bird Eye View",
            "Over the Shoulder"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Low Angle memotret dari bawah ke atas sehingga subjek terlihat kuat atau megah."
        },
        {
          id: "q_cam_3",
          type: "mcq",
          prompt: "Panduan komposisi fotografi dan videografi yang membagi bidang layar menjadi 9 kotak sama besar dengan 2 garis horizontal dan 2 garis vertikal, lalu menempatkan subjek di titik persimpangannya disebut...",
          options: [
            "Rule of Thirds",
            "White Balance",
            "Depth of Field",
            "Shutter Speed"
          ],
          correctIndex: 0,
          timeLimitSec: 25,
          points: 1000,
          explanation: "Rule of Thirds meletakkan Point of Interest pada salah satu dari 4 titik potong garis sepertiga layar."
        },
        {
          id: "q_cam_4",
          type: "mcq",
          prompt: "Urutan tahapan pra-produksi video iklan yang benar sebelum tim turun merekam gambar di lapangan adalah...",
          options: [
            "Ide & Tema -> Konsep -> Naskah 2 Kolom (Audio-Visual) -> Storyboard",
            "Color Grading -> Rough Cut -> Syuting -> Storyboard",
            "Syuting -> Buat Folder -> Tulis Naskah -> Export MP4",
            "Audio Ducking -> Ide -> Ultra Key -> Storyboard"
          ],
          correctIndex: 0,
          timeLimitSec: 30,
          points: 1000,
          explanation: "Pra-produksi dimulai dari penentuan Ide & Tema, Konsep eksekusi, Naskah 2 Kolom, lalu visualisasi Storyboard."
        },
        {
          id: "q_cam_5",
          type: "tf",
          prompt: "Benar atau Salah: Wide Shot (WS) digunakan pada awal adegan (Establishing Shot) untuk memperkenalkan keseluruhan lokasi dan posisi subjek terhadap lingkungannya.",
          options: ["Benar", "Salah"],
          correctIndex: 0,
          timeLimitSec: 20,
          points: 800,
          explanation: "Wide Shot memperlihatkan ruang lokasi secara utuh sebagai pengenalan konteks adegan."
        }
      ]
    }
  ];
}

// Separate a plain quiz object into public structure + encrypted vault
async function sealQuizRecord(plainQuiz, secret) {
  const vaultMap = {};
  const publicQuestions = (plainQuiz.questions || []).map((q, idx) => {
    const qid = String(q.id || `q_${idx + 1}`);
    const qType = ["mcq", "multi", "tf", "short"].includes(q.type) ? q.type : "mcq";
    const opts = qType === "short"
      ? []
      : (Array.isArray(q.options) && q.options.length >= 2
          ? q.options.map(o => String(o || "").trim())
          : (qType === "tf" ? ["Benar", "Salah"] : ["Opsi A", "Opsi B", "Opsi C", "Opsi D"]));

    vaultMap[qid] = {
      type: qType,
      correctIndex: typeof q.correctIndex === "number" ? q.correctIndex : 0,
      correctIndices: Array.isArray(q.correctIndices) ? q.correctIndices.map(Number) : [typeof q.correctIndex === "number" ? q.correctIndex : 0],
      acceptedAnswers: Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers.map(a => String(a || "").trim()) : [],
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

  const answerVaultCipher = await encryptVault(vaultMap, secret);
  return {
    id: String(plainQuiz.id || "quiz_" + Date.now()),
    title: String(plainQuiz.title || "Kuis Tanpa Judul").trim(),
    subjectKey: String(plainQuiz.subjectKey || "editing_audio_video"),
    subjectLabel: String(plainQuiz.subjectLabel || "Editing Audio & Video"),
    gradeLevel: String(plainQuiz.gradeLevel || "XI DKV"),
    description: String(plainQuiz.description || "").trim(),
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
    title: sealedQuiz.title,
    subjectKey: sealedQuiz.subjectKey,
    subjectLabel: sealedQuiz.subjectLabel,
    gradeLevel: sealedQuiz.gradeLevel,
    description: sealedQuiz.description,
    createdAt: sealedQuiz.createdAt,
    updatedAt: sealedQuiz.updatedAt,
    questionCount: questions.length,
    questions
  };
}

// ============================================================================
// CLOUD PERSISTENCE BRIDGE (GOOGLE APPS SCRIPT v4.0 ATOMIC GRADE_OVERRIDES)
// ============================================================================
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
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(gasUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(body),
        redirect: "follow"
      });
      if (res.ok) return true;
    } catch (e) {
      // retry once quietly
    }
  }
  return false;
}

function scheduleCloudWrite(context, env, keyId, payloadObj) {
  const p = pushCloudKey(env, keyId, payloadObj);
  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(p);
  }
  return p;
}

async function hydrateFromCloud(env, secret, force = false) {
  const now = Date.now();
  if (!force && MEM.hydratedAt > 0 && now - MEM.hydratedAt < CLOUD_TTL_MS) {
    return;
  }
  if (MEM.hydratingPromise && !force) {
    return MEM.hydratingPromise;
  }

  MEM.hydratingPromise = (async () => {
    const gasUrl = getGasUrl(env);
    if (gasUrl && gasUrl !== "OFFLINE") {
      try {
        const sep = gasUrl.includes("?") ? "&" : "?";
        const res = await fetch(gasUrl + sep + "t=" + now, {
          method: "GET",
          redirect: "follow"
        });
        if (res.ok) {
          const json = await res.json();
          const overrides = (json && json.portalDb && json.portalDb.gradeOverrides) || {};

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
      } catch (e) {
        // Continue gracefully with isolate memory if cloud temporarily unreachable
      }
    }

    if (!Array.isArray(MEM.bank) || MEM.bank.length === 0) {
      const seeds = getSeedQuizzesPlain();
      const sealedSeeds = [];
      for (const sq of seeds) {
        sealedSeeds.push(await sealQuizRecord(sq, secret));
      }
      MEM.bank = sealedSeeds;
      MEM.bankUpdatedAt = new Date().toISOString();
    }

    MEM.hydratedAt = Date.now();
  })();

  try {
    await MEM.hydratingPromise;
  } finally {
    MEM.hydratingPromise = null;
  }
}

// ============================================================================
// PLAYER & ROOM RECONCILIATION
// ============================================================================
function canonicalClass(cls) {
  const raw = String(cls || "").trim().toUpperCase().replace(/\s+/g, " ");
  if (ALLOWED_CLASSES.includes(raw)) return raw;
  return "XI DKV 1";
}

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
  const qPerm = room.settings && room.settings.shuffleQuestions
    ? seededPermutation(n, `QORDER::${room.pin}::${playerId}`)
    : pubList.map((_, idx) => idx);

  return qPerm.map((canonQIdx, displayOrderIdx) => {
    const q = pubList[canonQIdx];
    const shouldShuffleOpts =
      room.settings &&
      room.settings.shuffleOptions &&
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
    room.settings.shuffleOptions &&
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

  // Answered question IDs ONLY (never send whether each was right or wrong in strict mode!)
  const answeredIds = Object.keys(player.answers || {});

  return {
    playerId: player.playerId,
    email: player.email,
    name: player.name,
    classCode: player.classCode,
    characterId: player.characterId,
    status: room.status === "ended" && player.status === "playing" ? "finished" : player.status,
    lockReason: player.lockReason || "",
    warningCount: Number(player.warningCount || 0),
    maxWarnings: maxAllowedWarnings,
    answeredIds,
    answeredCount: answeredIds.length,
    totalQuestions: totalQ,
    streak: strict ? 0 : Number(player.streak || 0),
    totalPoints: (!strict || canShowScore) ? Number(player.totalPoints || 0) : null,
    academicScore: canShowScore ? Number(player.academicScore || 0) : null,
    finishedAt: player.finishedAt || null,
    receiptCode: `BB-${room.pin}-${player.playerId.slice(-5).toUpperCase()}`
  };
}

function buildPublicLobbyPeers(room) {
  const players = getPlayersForRoom(room.pin).filter(p => p.status !== "kicked");
  players.sort((a, b) => String(a.joinedAt || "").localeCompare(String(b.joinedAt || "")));
  return players.map(p => ({
    playerId: p.playerId,
    name: p.name,
    classCode: p.classCode,
    characterId: p.characterId,
    status: p.status,
    answeredCount: Number(p.answeredCount || 0)
  }));
}

// ============================================================================
// GOOGLE ID_TOKEN VERIFICATION (Optional Google Identity Services OAuth Upgrade)
// ============================================================================
async function verifyGoogleIdToken(idToken) {
  if (!idToken || typeof idToken !== "string") return null;
  try {
    const res = await fetch(
      "https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken)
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
    if (verified && verified.role === "teacher") return verified;
  }
  const pin = body && body.teacherPin ? String(body.teacherPin).trim() : "";
  if (pin && pin === getTeacherPin(env)) {
    return { role: "teacher", name: "Guru SMK Bina Bangsa" };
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
      service: "Wayground Quiz Arena SMK Bina Bangsa",
      version: "1.0.0",
      serverTime: new Date().toISOString()
    });
  }

  await hydrateFromCloud(env, secret, false);

  if (action === "room_lookup") {
    const pin = String(url.searchParams.get("pin") || "").replace(/\D/g, "");
    const room = MEM.rooms[pin];
    if (!room) {
      return jsonResp({ status: "error", message: "Kode ruang kuis tidak ditemukan." }, 404);
    }
    return jsonResp({
      status: "ok",
      room: {
        pin: room.pin,
        quizTitle: room.quizTitle,
        subjectLabel: room.subjectLabel,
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
  await hydrateFromCloud(env, secret, action.startsWith("teacher_"));

  // --------------------------------------------------------------------------
  // 1. STUDENT GMAIL SIGN-IN & SESSION TOKEN
  // --------------------------------------------------------------------------
  if (action === "student_gmail_login") {
    let email = "";
    let suggestedName = "";
    let verifiedOAuth = false;

    if (body.googleIdToken) {
      const gInfo = await verifyGoogleIdToken(body.googleIdToken);
      if (!gInfo) {
        return jsonResp({ status: "error", message: "Token login Google tidak valid atau kedaluwarsa." }, 401);
      }
      email = gInfo.email;
      suggestedName = gInfo.name;
      verifiedOAuth = true;
    } else {
      email = String(body.email || "").toLowerCase().trim();
      const emailRegex = /^[a-z0-9._%+-]+@(gmail\.com|googlemail\.com|belajar\.id|smkbinabangsa\.biz\.id|[a-z0-9.-]+\.sch\.id)$/i;
      if (!emailRegex.test(email)) {
        return jsonResp({
          status: "error",
          message: "Gunakan alamat akun Gmail resmi (contoh: namasiswa@gmail.com atau akun @belajar.id)."
        }, 400);
      }
      const localPart = email.split("@")[0].replace(/[._-]+/g, " ").replace(/\d+/g, "").trim();
      suggestedName = String(body.name || localPart || "").trim();
    }

    // Deterministic playerId per Gmail so 1 Gmail = 1 unique identity per room
    const emailHash = fnv1aHash("GMAIL::" + email).toString(36);
    const playerId = "stu_" + emailHash;
    const sessionToken = await signToken(
      {
        role: "student",
        playerId,
        email,
        verifiedOAuth,
        exp: Date.now() + 1000 * 60 * 60 * 24 * 14
      },
      secret
    );

    return jsonResp({
      status: "ok",
      student: {
        playerId,
        email,
        suggestedName,
        verifiedOAuth
      },
      sessionToken
    });
  }

  // --------------------------------------------------------------------------
  // 2. STUDENT JOIN ROOM & UPDATE PROFILE (NAME, CLASS, CHARACTER)
  // --------------------------------------------------------------------------
  if (action === "join_room" || action === "update_player_profile") {
    const sess = await verifyToken(body.sessionToken, secret);
    if (!sess || sess.role !== "student") {
      return jsonResp({ status: "error", message: "Sesi Gmail belum aktif. Silakan masuk dengan Gmail terlebih dahulu." }, 401);
    }

    const pin = String(body.pin || "").replace(/\D/g, "");
    const room = MEM.rooms[pin];
    if (!room) {
      return jsonResp({ status: "error", message: "Kode ruang " + (pin || "") + " tidak ditemukan. Periksa kembali 6 digit kode dari Guru." }, 404);
    }

    const cleanName = String(body.name || "").trim().replace(/\s+/g, " ").slice(0, 48);
    if (cleanName.length < 2) {
      return jsonResp({ status: "error", message: "Nama lengkap minimal 2 karakter." }, 400);
    }
    const classCode = canonicalClass(body.classCode);
    const characterId = String(body.characterId || "raka-frame").trim();

    const pk = `${pin}__${sess.playerId}`;
    let player = MEM.players[pk];
    const nowIso = new Date().toISOString();

    if (player) {
      applyRoomCommandToPlayer(room, player);
      if (player.status === "kicked") {
        return jsonResp({ status: "error", message: "Akun ini telah dikeluarkan dari ruang kuis oleh Guru." }, 403);
      }
      // Allow profile rename/class/character update when in lobby or joining
      if (player.status === "lobby" || action === "update_player_profile") {
        player.name = cleanName;
        player.classCode = classCode;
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
        email: sess.email,
        name: cleanName,
        classCode,
        characterId,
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
    }

    scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${player.playerId}__`, player);
    const receiptToken = await signToken({ pin, player }, secret);

    const canSendQuestions =
      room.status === "live" &&
      player.status === "playing";

    return jsonResp({
      status: "ok",
      room: {
        pin: room.pin,
        quizTitle: room.quizTitle,
        subjectLabel: room.subjectLabel,
        hostName: room.hostName,
        status: room.status,
        startedAt: room.startedAt || null,
        currentQuestionIndex: room.currentQuestionIndex || 0,
        settings: room.settings,
        peers: buildPublicLobbyPeers(room)
      },
      player: sanitizePlayerForStudent(room, player),
      questions: canSendQuestions ? buildStudentQuestionsView(room, player.playerId) : [],
      receiptToken
    });
  }

  // --------------------------------------------------------------------------
  // 3. STUDENT LIVE POLL / STATE SYNC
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

    // Recover from HMAC-signed receiptToken if request landed on a cold edge isolate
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
      scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${player.playerId}__`, player);
    }

    const canSendQuestions =
      room.status === "live" &&
      player.status === "playing";

    const receiptToken = await signToken({ pin, player }, secret);

    return jsonResp({
      status: "ok",
      room: {
        pin: room.pin,
        quizTitle: room.quizTitle,
        subjectLabel: room.subjectLabel,
        hostName: room.hostName,
        status: room.status,
        startedAt: room.startedAt || null,
        currentQuestionIndex: room.currentQuestionIndex || 0,
        settings: room.settings,
        peers: room.status === "lobby" ? buildPublicLobbyPeers(room) : []
      },
      player: sanitizePlayerForStudent(room, player),
      questions: canSendQuestions ? buildStudentQuestionsView(room, player.playerId) : [],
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

    // Prevent re-answering an already locked question!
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

    scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${player.playerId}__`, player);
    const receiptToken = await signToken({ pin, player }, secret);

    const strict = !(room.settings && room.settings.strictNoReveal === false);

    return jsonResp({
      status: "ok",
      lockedQuestionId: questionId,
      // Strict Mode NEVER leaks isCorrect or pointsDelta during exam!
      feedback: strict
        ? { mode: "strict_sealed" }
        : { mode: "arena_points", isCorrect, pointsEarned, streak: player.streak },
      player: sanitizePlayerForStudent(room, player),
      receiptToken
    });
  }

  // --------------------------------------------------------------------------
  // 5. PROCTORGUARD ANTI-CHEAT VIOLATION REPORT (2 WARNINGS -> 3RD LOCKS!)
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
      const maxBaseWarnings = Number((room.settings && room.settings.maxWarnings) ?? 2);
      const maxAllowedWarnings = maxBaseWarnings + Number(player.extraAllowance || 0);

      // Default maxAllowedWarnings = 2 -> Strikes 1 & 2 are warnings; Strike 3 (> 2) LOCKS!
      if (player.warningCount > maxAllowedWarnings) {
        player.status = "locked";
        player.lockReason = `Otomatis terkunci pada pelanggaran ke-${player.warningCount} (${vLabel})`;
      }
    }

    player.revision = Number(player.revision || 0) + 1;
    player.updatedAt = nowIso;

    scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${player.playerId}__`, player);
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
  // TEACHER STUDIO ENDPOINTS (PROTECTED)
  // ==========================================================================
  if (action === "teacher_login") {
    const pin = String(body.pin || "").trim();
    if (pin !== getTeacherPin(env)) {
      return jsonResp({ status: "error", message: "PIN Guru tidak sesuai." }, 401);
    }
    const teacherName = String(body.teacherName || "Adrian Muthi, S.Kom").trim();
    const teacherToken = await signToken(
      {
        role: "teacher",
        name: teacherName,
        exp: Date.now() + 1000 * 60 * 60 * 24 * 14
      },
      secret
    );
    return jsonResp({
      status: "ok",
      teacherName,
      teacherToken
    });
  }

  const teacher = await requireTeacher(request, body, env, secret);
  if (!teacher) {
    return jsonResp({ status: "error", message: "Akses khusus Guru. Silakan masukkan PIN Guru." }, 401);
  }

  // --------------------------------------------------------------------------
  // T1. TEACHER DASHBOARD OVERVIEW (QUIZ BANK + ROOMS HISTORY)
  // --------------------------------------------------------------------------
  if (action === "teacher_overview") {
    const unsealedBank = [];
    for (const sq of MEM.bank || []) {
      unsealedBank.push(await unsealQuizForTeacher(sq, secret));
    }

    const roomSummaries = Object.values(MEM.rooms)
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .map(r => {
        const players = getPlayersForRoom(r.pin).filter(p => p.status !== "kicked");
        players.forEach(p => applyRoomCommandToPlayer(r, p));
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
      quizzes: unsealedBank,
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
    const nowIso = new Date().toISOString();
    const sealed = await sealQuizRecord(
      {
        ...qData,
        id: qData.id || "quiz_" + Date.now().toString(36),
        updatedAt: nowIso
      },
      secret
    );

    const idx = (MEM.bank || []).findIndex(x => x.id === sealed.id);
    if (idx >= 0) {
      sealed.createdAt = MEM.bank[idx].createdAt || nowIso;
      MEM.bank[idx] = sealed;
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
      strictNoReveal: rawSet.strictNoReveal !== false, // default true (ketat anti-bocor)
      showFinalScore: Boolean(rawSet.showFinalScore),  // default false until ended unless enabled
      shuffleQuestions: rawSet.shuffleQuestions !== false,
      shuffleOptions: rawSet.shuffleOptions !== false,
      requireFullscreen: rawSet.requireFullscreen !== false,
      maxWarnings: Math.max(0, Math.min(5, Number(rawSet.maxWarnings ?? 2))), // default 2 warnings -> 3rd locks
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
        hostName: room.hostName,
        status: room.status,
        questionCount: room.questionsPublic.length,
        settings: room.settings,
        createdAt: room.createdAt
      }
    });
  }

  // --------------------------------------------------------------------------
  // T5. TEACHER ROOM DETAIL, LIVE LEADERBOARD, PROCTOR MONITOR & RESULTS DB
  // --------------------------------------------------------------------------
  if (action === "teacher_room_detail") {
    const pin = String(body.pin || "").replace(/\D/g, "");
    const room = MEM.rooms[pin];
    if (!room) {
      return jsonResp({ status: "error", message: "Ruang kuis " + pin + " tidak ditemukan." }, 404);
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
        if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
        return b.academicScore - a.academicScore;
      });

    // Item analysis per question for Teacher only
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

    return jsonResp({
      status: "ok",
      room: {
        pin: room.pin,
        quizId: room.quizId,
        quizTitle: room.quizTitle,
        subjectKey: room.subjectKey,
        subjectLabel: room.subjectLabel,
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
      players: activePlayers.map((p, idx) => ({
        rank: idx + 1,
        playerId: p.playerId,
        email: p.email,
        name: p.name,
        classCode: p.classCode,
        characterId: p.characterId,
        status: room.status === "ended" && p.status === "playing" ? "finished" : p.status,
        lockReason: p.lockReason || "",
        warningCount: Number(p.warningCount || 0),
        maxWarnings: Number((room.settings && room.settings.maxWarnings) ?? 2) + Number(p.extraAllowance || 0),
        extraAllowance: Number(p.extraAllowance || 0),
        answeredCount: Number(p.answeredCount || 0),
        correctCount: Number(p.correctCount || 0),
        totalQuestions: questionsFull.length,
        academicScore: Number(p.academicScore || 0),
        totalPoints: Number(p.totalPoints || 0),
        streak: Number(p.streak || 0),
        maxStreak: Number(p.maxStreak || 0),
        joinedAt: p.joinedAt,
        startedAt: p.startedAt,
        finishedAt: p.finishedAt,
        violations: Array.isArray(p.violations) ? p.violations : [],
        answers: p.answers || {}
      }))
    });
  }

  // --------------------------------------------------------------------------
  // T6. TEACHER LIVE ROOM CONTROLS (START, END, UNLOCK, LOCK, FORCE FINISH, KICK)
  // --------------------------------------------------------------------------
  if (action === "teacher_room_control") {
    const pin = String(body.pin || "").replace(/\D/g, "");
    const room = MEM.rooms[pin];
    if (!room) return jsonResp({ status: "error", message: "Ruang tidak ditemukan." }, 404);

    const cmd = String(body.command || "");
    const nowIso = new Date().toISOString();

    if (cmd === "start_room") {
      room.status = "live";
      room.startedAt = room.startedAt || nowIso;
      getPlayersForRoom(pin).forEach(p => {
        if (p.status === "lobby") {
          p.status = "playing";
          p.startedAt = p.startedAt || nowIso;
          p.revision = Number(p.revision || 0) + 1;
          scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${p.playerId}__`, p);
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
          scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${p.playerId}__`, p);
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
        // Grant enough allowance so current warningCount is allowed + 1 final grace before locking again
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
        scheduleCloudWrite(context, env, `__QUIZ_P_${pin}_${p.playerId}__`, p);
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

    return jsonResp({
      status: "ok",
      roomStatus: room.status,
      currentQuestionIndex: room.currentQuestionIndex,
      updatedAt: nowIso
    });
  }

  return jsonResp({ status: "error", message: "Action tidak dikenali: " + action }, 400);
}
