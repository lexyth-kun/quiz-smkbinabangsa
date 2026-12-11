# RuangKuis · SMK Bina Bangsa (`quiz.smkbinabangsa.biz.id`)

Platform kuis kelas live multi-guru semua mata pelajaran bergaya **Wayground / Quizizz** dengan tampilan **RuangKuis** (`kuis-sas-pav.html`), dilengkapi Cloudflare Pages Edge Function (`/api/quiz`), enkripsi kunci jawaban AES-256-GCM, impor & ekspor naskah soal Word (`.docx`), karakter siswa SMA/SMK berseragam putih-abu yang interaktif di ruang tunggu, jeda otomatis antar soal, pengacakan urutan soal per siswa, pengawas layar anti-curang **ProctorGuard**, serta tabel hasil akhir lengkap dengan ekspor Excel (`.xlsx`), CSV, dan Cetak/PDF.

## Fitur Utama

- **Multi-Guru & Semua Mata Pelajaran**: Setiap guru dapat mendaftar dan login akun pribadi (Nama, Username, Mata Pelajaran Utama, Password/PIN) untuk mengelola Bank Soal dan riwayat sesi sendiri, plus dukungan PIN Admin Sekolah (`201023`).
- **Pembuat Soal Manual 1 per 1 & Impor Word (`.docx`)**: Mendukung Pilihan Ganda 4 atau 5 opsi (A sampai E), Pilihan Kompleks, Benar/Salah, dan Isian Singkat. Guru dapat mengunggah naskah soal Word (`.docx`) untuk dipecah otomatis menjadi soal 1 per 1, memasangkan kunci massal, atau mengekspor kembali ke `.docx`.
- **Masuk Siswa Instan**: Siswa langsung memasukkan 6 digit kode ruang (atau pindai QR), lalu mengisi **Nama Lengkap**, **Kelas** (mendukung semua kelas & jurusan SMA/SMK), dan **Nomor Absen** tanpa wajib login Gmail.
- **Ruang Tunggu Karakter SMA/SMK Interaktif**: Kustomisasi karakter berseragam putih dan celana/rok abu-abu (Pria/Wanita, gaya rambut & hijab, warna kulit, kacamata, ekspresi) yang bergerak berjalan, berkedip, melambai, melompat, dan menyapa teman di ruang tunggu sebelum kuis dimulai Guru.
- **Mode Fokus Soal, Acak Per Siswa & Jeda Antar Soal**: Layar kuis hanya menampilkan soal dan pilihan jawaban. Urutan soal dan opsi A sampai E diacak unik per peserta di server, diikuti layar jeda otomatis sebelum lanjut ke soal berikutnya.
- **Pengawas Anti-Curang & Tabel Hasil Lengkap**: Memantau secara real-time siswa yang membuka tab lain, keluar dari Chrome/aplikasi, memperkecil jendela, atau memakai split-screen. Hasil akhir tersimpan rapi pada tabel guru yang dapat dicari, difilter per kelas/kejujuran, diurutkan, dicetak/PDF, dan diekspor ke Excel (`.xlsx`) serta CSV.

## Cara Deploy ke Cloudflare Pages (Tanpa Build Command)

1. Buka **Cloudflare Dashboard** -> **Workers & Pages** -> **Create** -> tab **Pages** -> **Connect to Git**.
2. Pilih repository GitHub **`lexyth-kun/quiz-smkbinabangsa`** (branch: `main`).
3. Pada bagian **Build settings**:
   - **Framework preset**: `None`
   - **Build command**: *(kosongkan)*
   - **Build output directory**: `/`
4. Klik **Save and Deploy**. Cloudflare otomatis mengaktifkan halaman utama dan Edge Function `functions/api/quiz.js`.

## Akses Cepat

- **Halaman Peserta**: `https://quiz.smkbinabangsa.biz.id/`
- **Studio Guru (Daftar / Masuk / Admin PIN `201023`)**: `https://quiz.smkbinabangsa.biz.id/?mode=guru`
