# Quiz Arena SMK Bina Bangsa (`quiz.smkbinabangsa.biz.id`)

Aplikasi kuis kelas interaktif real-time bergaya **Quizizz / Wayground** khusus Jurusan Desain Komunikasi Visual (DKV) SMK Bina Bangsa, dilengkapi Cloudflare Pages Edge Function (`/api/quiz`), enkripsi kunci jawaban AES-256-GCM, 12 karakter kreatif DKV, kode QR proyektor vektor SVG, serta pengawas layar ketat **ProctorGuard**.

## Cara Deploy ke Cloudflare Pages (Tanpa Build Command)

1. Buka **Cloudflare Dashboard** -> **Workers & Pages** -> **Create** -> tab **Pages** -> **Connect to Git**.
2. Pilih repository GitHub **`lexyth-kun/quiz-smkbinabangsa`** (branch: `main`).
3. Pada bagian **Build settings**, biarkan kosong / default:
   - **Framework preset**: `None`
   - **Build command**: *(kosongkan)*
   - **Build output directory**: `/` *(atau `./`)*
4. Klik **Save and Deploy**. Cloudflare otomatis mengaktifkan halaman utama sekaligus server Edge Function `functions/api/quiz.js`.
5. Buka tab **Custom domains** pada project Pages tersebut -> klik **Set up a custom domain** -> ketik **`quiz.smkbinabangsa.biz.id`** -> klik **Activate domain**.

## Akses Cepat

- **Halaman Peserta**: `https://quiz.smkbinabangsa.biz.id/`
- **Studio Guru & Pengawas Live**: `https://quiz.smkbinabangsa.biz.id/?mode=guru` (PIN Guru: `201023`)
