# SPENSATIS CAT — Migrasi PHP + MySQL

Paket ini memindahkan backend dari Google Apps Script/Google Sheets ke PHP + MySQL, sambil mempertahankan HTML, CSS, layout, dan pola pemanggilan callback frontend versi yang dikirim.

## Struktur

```text
spensatis-mysql/
├── config/
│   ├── config.php
│   └── config.local.php.example
├── database/schema.sql
├── public/
│   ├── index.html
│   └── api/api.php
├── templates/
│   ├── siswa.csv
│   └── bank_soal.csv
├── storage/
├── tools_import_csv.php
└── README.md
```

## A. Menjalankan lokal dengan XAMPP

1. Pastikan Apache dan MySQL aktif di XAMPP.
2. Salin folder `spensatis-mysql` ke `C:\xampp\htdocs\`.
3. Buka `http://localhost/phpmyadmin`.
4. Pilih menu **Import**, lalu impor `database/schema.sql`.
5. Salin `config/config.local.php.example` menjadi `config/config.local.php`.
6. Sesuaikan `db` di `config.local.php` dengan MySQL lokal (umumnya host `127.0.0.1`, user `root`, password kosong).
7. Isi `app_key` dengan kunci acak minimal 32 karakter. Buat dengan perintah:

   ```bash
   php -r "echo bin2hex(random_bytes(32)), PHP_EOL;"
   ```

8. Pastikan daftar `initial_admins` di `config.local.php` berisi akun admin/guru yang sama seperti aplikasi Apps Script. Contoh pada file `.example` mempertahankan akun awal lama. Ganti password sebelum dipasang online.
9. Buka `http://localhost/spensatis-mysql/public/`.

Akun admin dibuat otomatis oleh API pada request pertama setelah tabel database tersedia. Password disimpan dalam bentuk hash untuk autentikasi. Karena versi HTML lama juga menampilkan password di tabel siswa dan kartu ujian, password siswa disimpan pula dalam bentuk terenkripsi AES-GCM; kunci dekripsinya hanya ada di file konfigurasi server.

## B. Import data siswa lama

1. Dari Google Sheets, unduh sheet `Siswa` sebagai CSV.
2. Pastikan header CSV memuat `username,password,nama,kelas,no_ujian` (kolom no_ujian boleh kosong).
3. Jalankan dari terminal di folder proyek:

   ```bash
   php tools_import_csv.php students C:\path\siswa.csv
   ```

   Format kelas harus berupa kode lengkap, misalnya `7A`, `8B`, atau `9H`. Script akan membuat hash password dan ciphertext untuk kebutuhan kartu ujian.

## C. Import bank soal

Ekspor setiap sheet bank soal kelas/mata pelajaran dari Google Sheets sebagai CSV. Gunakan kolom seperti template `templates/bank_soal.csv`:

- `grade`: 7, 8, atau 9
- `subject`: nama mata pelajaran persis seperti di aplikasi
- `question_no`, `question_text`, `image_ref`
- `option_a` sampai `option_e`
- `answer_key`: huruf jawaban, contoh `B` atau `A,C`
- `question_type`: `PG` atau `PGK`
- `alignment`: `left`, `center`, `right`, atau `justify`

Jalankan satu kali untuk setiap CSV bank soal:

```bash
php tools_import_csv.php questions C:\path\bank-soal-kelas-7-matematika.csv
```

Gambar yang masih berupa ID/link Google Drive harus dapat diakses oleh server (sharing file Drive perlu mengizinkan akses yang sesuai). Gambar dengan URL HTTP(S) langsung juga dapat dipakai.

## D. Jika frontend tetap di Vercel dan API PHP online

Cara termudah untuk tahap awal adalah meng-host folder `public` pada domain PHP yang sama dengan API. Jika HTML tetap di Vercel:

1. Host folder proyek PHP di hosting yang menyediakan PHP 8+, MySQL, PDO MySQL, dan OpenSSL.
2. Buka `public/index.html` di repository frontend.
3. Sebelum shim `google.script.run` (script kompatibilitas di bagian atas), tambahkan konfigurasi berikut dan ganti URL dengan endpoint PHP Anda:

   ```html
   <script>
     window.SPENSATIS_API_URL = 'https://domain-php-anda.com/api/api.php';
   </script>
   ```

4. Atur CORS di `public/api/api.php` agar hanya mengizinkan domain Vercel milik Anda. Saat ini header CORS `*` disiapkan untuk pengujian; jangan biarkan wildcard pada produksi.
5. Jangan letakkan `config.local.php` di folder `public`. Letakkan di folder `config` di luar document root.

## E. Persyaratan server

- PHP 8.1 atau lebih baru
- MySQL 5.7+ (disarankan MySQL 8)
- Ekstensi PHP: `pdo_mysql`, `openssl`; `curl` direkomendasikan untuk mengambil gambar Drive
- HTTPS untuk penggunaan online

## F. Catatan migrasi dan kompatibilitas

- HTML asli dipertahankan; sebuah shim JavaScript mengubah pemanggilan `google.script.run` menjadi POST JSON ke PHP API sehingga mayoritas logika UI dan callback tetap sama.
- Fitur login admin/siswa, menu mapel, timer server, pengacakan soal per siswa, autosave jawaban, submit otomatis, penilaian PG/PGK, bank soal, data siswa, aturan ujian, rekap nilai, reset sesi/riwayat reset, nomor ujian, ruang/denah, dan cetak kartu disediakan pada API.
- Fungsi admin `Perbaiki Username Ganda` sekarang menjadi no-op karena MySQL menerapkan `UNIQUE` pada username sehingga duplikasi ditolak sejak awal.
- Format rich text Google Sheets (bold dari format sel) tidak dapat dipindahkan otomatis ke MySQL. Jika ingin teks tebal pada soal, masukkan penanda `**teks**` pada isi soal/opsi.
- Logo dan gambar Google Drive harus dapat diakses server. Uji gambar setelah deploy.
- SQL schema di atas ditujukan untuk database baru. Jangan impor ulang ke database produksi yang sudah berisi data tanpa backup. Import CSV yang disediakan mencakup data siswa dan bank soal; riwayat hasil ujian, sesi ujian yang sedang berjalan, dan log reset lama belum dipindahkan otomatis. Untuk itu diperlukan ekspor/import terpisah sebelum cutover bila riwayat lama harus dipertahankan.
- Sebelum go-live, uji akun siswa/admin, mulai ujian, autosave, timer, submit, rekap nilai, reset, denah, dan cetak kartu pada data uji.

## G. Keamanan sebelum online

- Ganti password awal admin/guru.
- Buat `APP_KEY` unik dan simpan cadangan aman. Jika APP_KEY hilang/berubah, password siswa yang terenkripsi untuk tampilan kartu tidak dapat didekripsi lagi (login tetap memakai password hash).
- Jangan commit `config.local.php` ke GitHub.
- Batasi CORS ke domain frontend yang benar.
- Gunakan HTTPS, backup database rutin, dan user MySQL khusus dengan hak minimum (hindari `root` untuk hosting online).

## H. Impor Excel & hapus massal (fitur tambahan)

**Data Siswa → 📥 Impor dari Excel**
- Unduh template di dialog impor, isi kolom `nama, kelas, username, password` (`no_ujian` opsional), lalu unggah file `.xlsx`, `.xls`, atau `.csv`.
- Baris dicek dulu di browser (kelas harus seperti `7A`, username tanpa spasi dan tidak ganda). Baris bermasalah ditampilkan dengan nomor barisnya dan dilewati.
- Pilihan username yang sudah terdaftar: **lewati**, atau **perbarui** (password kosong = password lama dipertahankan).
- Data dikirim per 50 baris karena hashing password memakan waktu.

**Bank Soal → 📥 Impor dari Excel**
- Pilih kelas dan mata pelajaran dulu; soal masuk ke mapel yang sedang dibuka.
- Kolom wajib: `soal, A, B, C, D, kunci`. Opsional: `tipe` (PG/PGK) dan `gambar`. Kunci PGK ditulis `A,C`. Nomor soal dibuat otomatis berurutan.
- Mode **tambahkan** (nomor lanjut setelah soal terakhir) atau **ganti seluruh soal mapel** (soal lama dihapus, dengan konfirmasi). Seluruh impor soal berjalan dalam satu transaksi.

**Bank Soal → hapus massal**
- Centang soal (atau "Pilih semua yang tampil", mengikuti hasil pencarian), lalu tekan **Hapus terpilih**.

Catatan: pustaka SheetJS dimuat dari cdnjs hanya saat file Excel dibaca atau template diunduh. Tanpa internet, impor CSV tetap berjalan dan template diunduh sebagai CSV.

Endpoint baru di `api.php`: `adminImportSiswa`, `adminImportSoal`, `adminHapusSoalMassal`.