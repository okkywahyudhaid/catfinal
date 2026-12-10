/**
 * UJIAN PILIHAN GANDA (opsi A-E) + LOGIN SISWA
 * ------------------------------------------------------------
 * - Bank soal per KELAS (7/8/9) dan per mata pelajaran; tiap siswa mengerjakan mapel sesuai kelasnya
 * - Tiap siswa mendapat soal PG + soal PGK yang DIPILIH ACAK dari bank soal, dengan urutan acak pula (berbeda untuk setiap siswa)
 *   jumlah soal & durasi diatur admin di menu "Aturan Ujian" (nilai bawaan: konstanta di bawah)
 * - Timer dihitung di SERVER (tidak bisa direset lewat refresh / login ulang); durasi dikunci saat siswa mulai
 * - Waktu habis -> jawaban dikumpulkan otomatis dan siswa logout
 *
 * Database = Google Spreadsheet dengan sheet:
 *   1. Siswa : username | password | nama | kelas | no_ujian
 *              kelas = KODE KELAS 7A..9H (huruf pertama = tingkat 7/8/9 yang menentukan soal; "7" saja tetap diterima)
 *              no_ujian = dibuat otomatis, mis. 7A-01
 *   2. Soal  : satu sheet per KELAS + MATA PELAJARAN, mis. "Kelas 7 - Matematika" (daftar mapel tiap kelas ada di MAPEL_KELAS).
 *              Kolom: no | soal | gambar | A | B | C | D | E | kunci | tipe
 *              tipe  = PG (pilihan ganda) atau PGK (pilihan ganda kompleks); kosong = PG
 *              kunci = PG: satu huruf (B)  |  PGK: beberapa huruf (A,C,E)
 *   3. Hasil : waktu | username | nama | jawaban | benar | skor | catatan
 *              catatan = alasan ujian dihentikan paksa (pelanggaran / waktu habis), kosong bila submit biasa
 *   4. Sesi  : username | mulai | urutan | jawaban   (diisi otomatis)
 *
 *   5. Aturan: kelas | mapel | durasi | pg | pgk       (diatur dari menu "Aturan Ujian" di panel admin)
 *              baris '*' | '*' = aturan default semua kelas & mapel; kolom kosong = ikut default
 *   7. LogReset : riwayat reset siswa (dicatat otomatis dari menu "Reset Siswa")
 *   6. Ruang / Denah : pengaturan ruang ujian & penempatan siswa (diisi dari menu "Cetak Kartu")
 *
 * Mengulang ujian untuk seorang siswa: hapus barisnya di sheet "Hasil" dan "Sesi".
 *
 * UPGRADE dari versi lama: jalankan fungsi migrasiKeKelas() SEKALI dari editor.
 */

// NILAI BAWAAN aturan ujian. Dipakai bila belum ada pengaturan di menu "Aturan Ujian" (sheet "Aturan").
const JUMLAH_PG = 30;                  // jumlah soal Pilihan Ganda (PG) yang muncul untuk setiap siswa
const JUMLAH_PGK = 5;                  // jumlah soal Pilihan Ganda Kompleks (PGK) yang muncul untuk setiap siswa
const MAKS_BANK_SOAL = 500;            // batas baris bank soal yang dibaca dari tiap sheet soal
const DURASI_MENIT = 60;
const TOLERANSI_DETIK = 60;            // jeda kirim jawaban setelah waktu habis (koneksi lambat)
const DURASI_SESI_DETIK = 6 * 60 * 60; // masa berlaku login 6 jam
const PGK_PARSIAL = false;             // false: PGK benar hanya jika SEMUA pilihan sama dengan kunci
                                       // true : PGK diberi nilai sebagian (benar dipilih - salah dipilih) / jumlah kunci

// Akun admin (input soal, kunci & data siswa). GANTI password bila perlu.
// Untuk menambah guru: tambahkan satu baris baru {user, pass, nama} di bawah.
// Semua akun di daftar ini punya akses admin yang sama. User tidak boleh mengandung spasi & tidak boleh sama dengan user siswa.
const AKUN_ADMIN = [
  { user: 'admin',  pass: 'spensatis', nama: 'Administrator' },
  { user: 'guru1',  pass: 'guru12345', nama: 'Guru 1' },
  { user: 'guru2',  pass: 'guru12345', nama: 'Guru 2' }
];
const ADMIN_USER = AKUN_ADMIN[0].user;   // dipertahankan agar kode lain tetap berjalan

function cariAdmin_(username, password) {
  for (let i = 0; i < AKUN_ADMIN.length; i++) {
    const a = AKUN_ADMIN[i];
    if (a.user === username && a.pass === password) return a;
  }
  return null;
}
function adalahUserAdmin_(username) {
  return AKUN_ADMIN.some(a => a.user === username);
}

// Daftar kelas & mata pelajaran TIAP KELAS. Ubah daftar di bawah bila mapel suatu kelas berbeda
// (tambah / hapus / ganti nama). Sheet bank soal otomatis bernama "Kelas <kelas> - <mapel>".
const KELAS = ['7', '8', '9'];
const MAPEL_DASAR = ['PAIBP', 'Pendidikan Pancasila', 'Bahasa Indonesia', 'Matematika', 'IPA', 'IPS',
                     'Bahasa Inggris', 'Bahasa Jawa', 'PJOK', 'Informatika', 'Seni dan Prakarya'];
const MAPEL_KELAS = {
  '7': MAPEL_DASAR.slice(),
  '8': MAPEL_DASAR.slice(),
  '9': MAPEL_DASAR.slice()
};

// Kode kelas (rombel) = tingkat + huruf, mis. 7A..7H, 8A..8H, 9A..9H. Soal mengikuti TINGKAT (7/8/9).
const ROMBEL = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const PREFIKS_NO_UJIAN = '';           // awalan nomor ujian, mis. 'SPN-' -> SPN-7A-01
// Denah ujian: tiap ruang berisi BARIS_MEJA x KOLOM_MEJA meja (4x4 = 16), tiap meja diisi 2 siswa dari 2 kelas berbeda
const BARIS_MEJA = 4;
const KOLOM_MEJA = 4;
const MEJA_PER_RUANG = BARIS_MEJA * KOLOM_MEJA;

// "7A" -> '7' ; "7" -> '7' (versi lama, tanpa huruf) ; selain itu ''
function tingkatDariKode_(kode) {
  const v = String(kode || '').trim().toUpperCase();
  if (!v || KELAS.indexOf(v.charAt(0)) < 0) return '';
  const sisa = v.slice(1);
  return (sisa === '' || (sisa.length === 1 && ROMBEL.indexOf(sisa) >= 0)) ? v.charAt(0) : '';
}
// kode lengkap (wajib ada huruf rombel): "7A"
function kodeLengkap_(kode) {
  const v = String(kode || '').trim().toUpperCase();
  return v.length === 2 && tingkatDariKode_(v) !== '' ? v : '';
}
function daftarKode_() {
  const o = {};
  KELAS.forEach(k => { o[k] = ROMBEL.map(r => k + r); });
  return o;
}

// kunci mapel = nama sheet bank soal = isi kolom "mapel" di sheet Hasil & Sesi
function kunciMapel_(kelas, mapel) { return 'Kelas ' + kelas + ' - ' + mapel; }
function uraiKunci_(kunci) {
  const m = /^Kelas (\d+) - (.+)$/.exec(String(kunci || ''));
  return m ? { kelas: m[1], mapel: m[2] } : null;
}
function kunciValid_(kunci) {
  const u = uraiKunci_(kunci);
  return !!u && (MAPEL_KELAS[u.kelas] || []).indexOf(u.mapel) >= 0;
}
function kelasValid_(kelas) { return KELAS.indexOf(String(kelas)) >= 0; }

// Logo sekolah: upload ke Google Drive, lalu tempel LINK atau ID file di sini (kosong = logo bawaan)
const LOGO_FILE_ID = '1hgr5zfum1HaBMm1uDEsx8sRfFVQ5PbSa';

/* ============ HALAMAN WEB ============ */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('#SPENSATIS')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* ============ SETUP (jalankan SEKALI dari editor) ============ */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let siswa = ss.getSheetByName('Siswa');
  if (!siswa) {
    siswa = ss.insertSheet('Siswa');
    siswa.appendRow(['username', 'password', 'nama', 'kelas', 'no_ujian']);
    siswa.getRange('D:E').setNumberFormat('@');
    siswa.appendRow(['siswa1', '12345', 'Andi Pratama', '7A', PREFIKS_NO_UJIAN + '7A-01']);
    siswa.appendRow(['siswa2', '12345', 'Siti Rahma', '8A', PREFIKS_NO_UJIAN + '8A-01']);
    siswa.appendRow(['siswa3', '12345', 'Budi Santoso', '9A', PREFIKS_NO_UJIAN + '9A-01']);
    siswa.setFrozenRows(1);
  }

  siapkanSheetKelas_();
  aturanSheet_();
  sheetBantu_('Ruang', ['ruang', 'kiri', 'kanan']);
  sheetBantu_('Denah', ['ruang', 'meja', 'sisi', 'username', 'kelas']);
  const mtk = ss.getSheetByName(kunciMapel_('7', 'Matematika'));   // contoh soal; sheet lain sengaja kosong
  if (mtk && mtk.getLastRow() < 2) {
    mtk.appendRow([1, '12 x 8 = ...', '', '86', '92', '96', '98', '104', 'C', 'PG']);
    mtk.appendRow([2, 'Manakah yang termasuk bilangan prima? (pilih lebih dari satu)', '', '2', '4', '5', '9', '11', 'A,C,E', 'PGK']);
  }

  let hasil = ss.getSheetByName('Hasil');
  if (!hasil) {
    hasil = ss.insertSheet('Hasil');
    hasil.appendRow(['waktu', 'username', 'nama', 'jawaban', 'benar', 'skor', 'catatan', 'mapel']);
    hasil.setFrozenRows(1);
  }

  sesiSheet_().getRange('E1:F1').setValues([['mapel', 'durasi']]); // membuat sheet Sesi bila belum ada
  hasil.getRange('H1').setValue('mapel');

  SpreadsheetApp.getUi().alert('Setup selesai. Isi sheet Siswa & sheet bank soal tiap kelas (atau lewat panel admin), lalu Deploy sebagai Web App.');
}

// buat sheet bank soal "Kelas X - Mapel" yang belum ada (semua kelas, sesuai MAPEL_KELAS)
function siapkanSheetKelas_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  KELAS.forEach(k => (MAPEL_KELAS[k] || []).forEach(m => {
    const kunci = kunciMapel_(k, m);
    if (!ss.getSheetByName(kunci)) buatSheetSoal_(ss, kunci);
  }));
}

function buatSheetSoal_(ss, kunci) {
  const sh = ss.insertSheet(kunci);
  sh.appendRow(['no', 'soal', 'gambar', 'A', 'B', 'C', 'D', 'E', 'kunci', 'tipe']);
  sh.getRange(2, 10, MAKS_BANK_SOAL, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(['PG', 'PGK'], true).setAllowInvalid(false).build()
  );
  sh.setFrozenRows(1);
  return sh;
}

/* ============ MIGRASI KE VERSI KELAS (jalankan SEKALI dari editor) ============
 * - sheet mapel lama ("Matematika", dst) DISALIN menjadi "Kelas 7 - Matematika" (ubah KELAS_ASAL bila data lama milik kelas lain)
 * - sheet lama tidak dihapus (hapus manual setelah yakin)
 * - nama mapel di sheet Hasil & Sesi diubah mengikuti nama baru, agar nilai lama tetap terbaca
 * - kolom "kelas" di sheet Siswa ditambahkan; siswa tanpa kelas diisi KELAS_ASAL
 * - sheet bank soal kelas lain & sheet Aturan dibuat
 */
function migrasiKeKelas() {
  const KELAS_ASAL = '7';
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  MAPEL_DASAR.forEach(nama => {
    const lama = ss.getSheetByName(nama);
    const baru = kunciMapel_(KELAS_ASAL, nama);
    if (!lama || ss.getSheetByName(baru)) return;
    lama.copyTo(ss).setName(baru);
  });

  const ubahKolom = (sh, kol) => {
    if (!sh || sh.getLastRow() < 2) return;
    const rng = sh.getRange(2, kol, sh.getLastRow() - 1, 1);
    rng.setValues(rng.getValues().map(r => {
      const v = String(r[0]).trim();
      return [MAPEL_DASAR.indexOf(v) >= 0 ? kunciMapel_(KELAS_ASAL, v) : r[0]];
    }));
  };
  ubahKolom(ss.getSheetByName('Hasil'), 8);
  ubahKolom(ss.getSheetByName('Sesi'), 5);

  const siswa = ss.getSheetByName('Siswa');
  if (siswa) {
    siswa.getRange('D1:E1').setValues([['kelas', 'no_ujian']]);
    siswa.getRange('E:E').setNumberFormat('@');
    if (siswa.getLastRow() >= 2) {
      const rng = siswa.getRange(2, 4, siswa.getLastRow() - 1, 1);
      rng.setNumberFormat('@');
      rng.setValues(rng.getValues().map(r => [String(r[0]).trim() === '' ? KELAS_ASAL : String(r[0]).trim()]));
    }
  }
  sesiSheet_().getRange('F1').setValue('durasi');
  siapkanSheetKelas_();
  aturanSheet_();
  sheetBantu_('Ruang', ['ruang', 'kiri', 'kanan']);
  sheetBantu_('Denah', ['ruang', 'meja', 'sisi', 'username', 'kelas']);
  SpreadsheetApp.getUi().alert('Migrasi selesai. Cek kelas tiap siswa di menu Data Siswa, lalu atur durasi & jumlah soal di menu Aturan Ujian.');
}

/* ============ UPDATE SHEET SOAL YANG SUDAH ADA (jalankan SEKALI) ============
 * Menambah kolom "tipe" (J), mengisi 'PG' pada soal lama, dan memberi dropdown PG / PGK.
 */
function perbaruiSheetSoal() {
  const semua = [];
  KELAS.forEach(k => (MAPEL_KELAS[k] || []).forEach(m => semua.push(kunciMapel_(k, m))));
  semua.forEach(nama => {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nama);
    if (!sh) return;
    sh.getRange('J1').setValue('tipe');
    const last = Math.max(sh.getLastRow(), 2);
    const rng = sh.getRange(2, 10, last - 1, 1);
    rng.setValues(rng.getValues().map(r => [r[0] === '' ? 'PG' : r[0]]));
    rng.setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(['PG', 'PGK'], true).setAllowInvalid(false).build()
    );
  });
  SpreadsheetApp.getUi().alert('Kolom "tipe" siap di semua sheet mata pelajaran. Ubah ke PGK untuk soal pilihan ganda kompleks, lalu tulis kunci seperti A,C,E.');
}

/* ============ LOGIN / LOGOUT ============ */
function login(username, password) {
  username = String(username || '').trim();
  password = String(password || '').trim();
  if (!username || !password) return { ok: false, pesan: 'Username dan password wajib diisi.' };

  const adm = cariAdmin_(username, password);
  if (adm) {   // login admin / guru
    const tokenA = Utilities.getUuid();
    const c = CacheService.getScriptCache();
    c.put('sesi_' + tokenA, adm.user, DURASI_SESI_DETIK);
    c.put('aktif_' + adm.user, tokenA, DURASI_SESI_DETIK);
    c.put('admin_' + tokenA, '1', DURASI_SESI_DETIK);
    return { ok: true, token: tokenA, nama: adm.nama || adm.user, admin: true };
  }

  const data = sheet_('Siswa').getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    const u = String(data[i][0]).trim();
    const p = String(data[i][1]).trim();
    if (u === username && p === password) {
      const token = Utilities.getUuid();
      const cache = CacheService.getScriptCache();
      cache.put('sesi_' + token, u, DURASI_SESI_DETIK);
      cache.put('aktif_' + u, token, DURASI_SESI_DETIK); // login baru menggantikan login lama (1 perangkat aktif)
      return { ok: true, token: token, nama: String(data[i][2] || u), mapel: menuMapel_(u) };   // mapel = sesuai kelas siswa
    }
  }
  return { ok: false, pesan: 'Username atau Token salah.' };
}

function logout(token) {
  if (token) { CacheService.getScriptCache().remove('sesi_' + token); CacheService.getScriptCache().remove('admin_' + token); }
  return true;
}

function pulihkanSesi(token) {
  const u = cekSesi_(token);
  if (CacheService.getScriptCache().get('admin_' + token) === '1') {
    const a = AKUN_ADMIN.filter(x => x.user === u)[0];
    return { admin: true, nama: a ? (a.nama || a.user) : 'Administrator' };
  }
  return { nama: namaSiswa_(u), mapel: menuMapel_(u) };
}

// kelas siswa (kolom D sheet Siswa); '' bila belum diatur / tidak valid
// TINGKAT kelas siswa (7/8/9) dari kode kelas di kolom D ("7A" -> '7'); '' bila belum diatur / tidak valid
function kelasSiswa_(username) {
  return infoKelasSiswa_(username).tingkat;
}
function infoKelasSiswa_(username) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Siswa');
  if (!sh) return { tingkat: '', kode: '' };
  const data = sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim() === username) {
      const kode = String(data[i][3] || '').trim().toUpperCase();
      const t = tingkatDariKode_(kode);
      return { tingkat: t, kode: t ? kode : '' };
    }
  }
  return { tingkat: '', kode: '' };
}

// kunci mapel untuk siswa: kelas diambil dari data siswa, mapel harus termasuk daftar mapel kelasnya
function kunciSiswaAman_(username, mapel) {
  const kelas = kelasSiswa_(username);
  if (!kelas || (MAPEL_KELAS[kelas] || []).indexOf(mapel) < 0) return '';
  return kunciMapel_(kelas, mapel);
}
function kunciSiswa_(username, mapel) {
  if (!kelasSiswa_(username)) throw new Error('Kelas kamu belum diatur. Hubungi guru / admin.');
  const k = kunciSiswaAman_(username, mapel);
  if (!k) throw new Error('Mata pelajaran tidak tersedia untuk kelasmu.');
  return k;
}

// daftar mapel SESUAI KELAS siswa + status (ada soal? sedang berjalan? sudah selesai?). Ujian yang waktunya habis dinilai di sini.
function menuMapel_(u) {
  const info = infoKelasSiswa_(u), kelas = info.tingkat;
  if (!kelas) return [];
  const hasil = semuaHasil_(u), sesi = semuaSesi_(u);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return (MAPEL_KELAS[kelas] || []).map(nama => {
    const kunci = kunciMapel_(kelas, nama);
    const sh = ss.getSheetByName(kunci);
    const jml = sh ? jumlahTersedia_(kunci) : 0;
    const s = sesi[kunci] || null;
    let h = hasil[kunci] || null;
    if (!h && s && sisaDetik_(s) <= 0) {
      const r = finalisasi_(u, kunci, s.jawaban, 'Waktu habis (dinilai dari jawaban tersimpan)');
      h = { benar: r.benar, skor: r.skor };
    }
    return {
      nama: nama, kelas: kelas, kode: info.kode, jumlah: jml, selesai: !!h, skor: h ? h.skor : null, benar: h ? h.benar : null,
      total: s && s.urutan.length ? s.urutan.length : jml, berjalan: !!s && !h
    };
  });
}

// dipanggil saat siswa menekan salah satu kartu mata pelajaran
function bukaMapel(token, mapel) {
  const u = cekSesi_(token);
  const kunci = kunciSiswa_(u, mapel);
  const sh = sheetMapel_(kunci);
  const jml = sh ? jumlahTersedia_(kunci) : 0;
  const hasil = cariHasil_(u, kunci);
  if (hasil) return { ok: true, sudahSubmit: true, hasil: hasil };
  if (!jml) return { ok: false, kosong: true, pesan: 'Soal ' + mapel + ' belum tersedia. Silakan pilih mata pelajaran lain.' };
  const sesi = cariSesi_(u, kunci);
  if (sesi && sisaDetik_(sesi) <= 0) {
    return { ok: true, sudahSubmit: true, hasil: finalisasi_(u, kunci, sesi.jawaban, 'Waktu habis (dinilai dari jawaban tersimpan)') };
  }
  const durasi = aturanKunci_(kunci).durasi;
  return {
    ok: true, info: { total: jml, durasi: sesi && sesi.durasi ? sesi.durasi : durasi },
    berjalan: !!sesi, sisaDetik: sesi ? sisaDetik_(sesi) : durasi * 60
  };
}

/* ============ ADMIN: INPUT SOAL & KUNCI JAWABAN ============ */
function cekAdmin_(token) {
  const u = cekSesi_(token);
  if (!adalahUserAdmin_(u) || CacheService.getScriptCache().get('admin_' + token) !== '1') throw new Error('Akses ditolak. Hanya admin.');
  return u;
}

// kunci mapel dari pilihan admin (kelas + mapel), divalidasi terhadap MAPEL_KELAS
function kunciAdmin_(kelas, mapel) {
  kelas = String(kelas || '');
  if (!kelasValid_(kelas)) throw new Error('Kelas tidak dikenal.');
  if ((MAPEL_KELAS[kelas] || []).indexOf(mapel) < 0) throw new Error('Mata pelajaran tidak ada di kelas ' + kelas + '.');
  return kunciMapel_(kelas, mapel);
}

// ringkasan bank soal satu kelas (jumlah soal, PG, PGK tiap mapel) + jumlah siswa + daftar kelas & mapel
function adminRingkas(token, kelas) {
  cekAdmin_(token);
  kelas = kelasValid_(kelas) ? String(kelas) : KELAS[0];
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const mapel = (MAPEL_KELAS[kelas] || []).map(n => {
    const sh = ss.getSheetByName(kunciMapel_(kelas, n));
    const c = sh ? hitungSoalSheet_(sh) : { jumlah: 0, pg: 0, pgk: 0 };
    return { nama: n, jumlah: c.jumlah, pg: c.pg, pgk: c.pgk };
  });
  return { kelas: kelas, mapel: mapel, siswa: adminDaftarSiswa(token).length, daftarKelas: KELAS, mapelKelas: MAPEL_KELAS, daftarKode: daftarKode_() };
}

/* ---- data siswa (sheet "Siswa": username | password | nama | kelas) ---- */
function adminDaftarSiswa(token) {
  cekAdmin_(token);
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Siswa');
  if (!sh) return [];
  return sh.getDataRange().getValues().slice(1)
    .filter(r => String(r[0]).trim() !== '')
    .map(r => {
      const kode = String(r[3] || '').trim().toUpperCase(), t = tingkatDariKode_(kode);
      return {
        username: String(r[0]).trim(), password: String(r[1]), nama: String(r[2] || ''),
        kelas: t ? kode : '', tingkat: t, noUjian: String(r[4] || '').trim()
      };
    });
}

// tambah siswa (d.lama kosong) atau ubah nama/password siswa (d.lama = user login yang diedit; user login tidak bisa diganti)
function adminSimpanSiswa(token, d) {
  cekAdmin_(token);
  d = d || {};
  const nama = String(d.nama || '').trim();
  const username = String(d.username || '').trim();
  const password = String(d.password || '').trim();
  const lama = String(d.lama || '').trim();
  const kelas = kodeLengkap_(d.kelas);
  if (!nama) throw new Error('Nama siswa wajib diisi.');
  if (!kelas) throw new Error('Pilih kode kelas siswa (7A – 9H).');
  if (!username) throw new Error('User login wajib diisi.');
  if (/\s/.test(username)) throw new Error('User login tidak boleh mengandung spasi.');
  if (!password) throw new Error('Password wajib diisi.');
  if (adalahUserAdmin_(username)) throw new Error('User "' + username + '" dipakai untuk admin/guru.');
  if (lama && username !== lama) throw new Error('User login tidak dapat diubah. Hapus lalu tambah siswa baru bila perlu.');

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sh = ss.getSheetByName('Siswa');
    if (!sh) { sh = ss.insertSheet('Siswa'); sh.appendRow(['username', 'password', 'nama', 'kelas']); sh.setFrozenRows(1); }
    sh.getRange('D1:E1').setValues([['kelas', 'no_ujian']]);
    const data = sh.getDataRange().getValues();
    let baris = 0;
    for (let i = 1; i < data.length; i++) {
      const u = String(data[i][0]).trim();
      if (lama && u === lama) baris = i + 1;
      else if (u === username) throw new Error('User login "' + username + '" sudah dipakai siswa lain.');
    }
    if (lama && !baris) throw new Error('Siswa tidak ditemukan (mungkin sudah dihapus).');
    if (!lama) baris = Math.max(sh.getLastRow(), 1) + 1;
    // nomor ujian: dipertahankan bila kode kelas tidak berubah, selain itu dibuat baru (urutan berikutnya di kelas itu)
    const lamaRow = baris ? data[baris - 1] : null;
    const awal = PREFIKS_NO_UJIAN + kelas + '-';
    let noUjian = lamaRow ? String(lamaRow[4] || '').trim() : '';
    if (!(lamaRow && String(lamaRow[3]).trim().toUpperCase() === kelas && noUjian.indexOf(awal) === 0)) {
      noUjian = nomorUjianBerikut_(data, kelas, baris);
    }
    const rng = sh.getRange(baris, 1, 1, 5);
    rng.setNumberFormat('@');                         // teks biasa: password "00123" / "=..." tidak diubah Sheets
    rng.setValues([[username, password, nama, kelas, noUjian]]);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function adminHapusSiswa(token, username) {
  cekAdmin_(token);
  username = String(username || '').trim();
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Siswa');
  if (!sh) throw new Error('Sheet Siswa belum ada.');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const data = sh.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim() === username) {
        sh.deleteRow(i + 1);
        CacheService.getScriptCache().remove('aktif_' + username);   // siswa yang sedang login otomatis keluar
        return true;
      }
    }
    throw new Error('Siswa tidak ditemukan.');
  } finally {
    lock.releaseLock();
  }
}

// seluruh bank soal satu mapel, lengkap dengan kunci (huruf tebal terbaca sebagai **teks**)
function adminDaftarSoal(token, kelas, mapel) {
  cekAdmin_(token);
  const kunci = kunciAdmin_(kelas, mapel);
  if (!sheetMapel_(kunci)) return [];
  return soalRowsRich_(kunci).map(r => ({
    no: r[0], soal: String(r[1]), gambar: String(r[2] || ''),
    A: String(r[3]), B: String(r[4]), C: String(r[5]), D: String(r[6]),
    kunci: rapikanHuruf_(r[8]), tipe: tipeSoal_(r)
  }));
}

// tambah soal baru (d.no kosong) atau ubah soal yang ada (d.no terisi)
function adminSimpanSoal(token, kelas, mapel, d) {
  cekAdmin_(token);
  const kunci_ = kunciAdmin_(kelas, mapel);
  d = d || {};
  const tipe = d.tipe === 'PGK' ? 'PGK' : 'PG';
  const soal = String(d.soal || '').trim();
  const opsi = ['A', 'B', 'C', 'D'].map(h => String(d[h] || '').trim());
  const kunci = rapikanHuruf_(d.kunci);
  if (!soal) throw new Error('Teks soal wajib diisi.');
  if (opsi.some(o => !o)) throw new Error('Pilihan A, B, C, dan D wajib diisi.');
  if (!kunci) throw new Error('Pilih kunci jawaban.');
  if (tipe === 'PG' && kunci.length !== 1) throw new Error('Soal Pilihan Ganda hanya boleh punya satu kunci.');

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sh = ss.getSheetByName(kunci_);
    if (!sh) sh = buatSheetSoal_(ss, kunci_);
    const data = sh.getDataRange().getValues();
    const baru = d.no === '' || d.no == null;
    let baris = 0, maks = 0;
    for (let i = 1; i < data.length; i++) {
      const n = Number(data[i][0]);
      if (n > maks) maks = n;
      if (!baru && String(data[i][0]) === String(d.no)) baris = i + 1;
    }
    if (!baru && !baris) throw new Error('Soal tidak ditemukan (mungkin sudah dihapus).');
    const no = baru ? maks + 1 : Number(d.no);
    if (baru) baris = Math.max(sh.getLastRow(), 1) + 1;

    const rng = sh.getRange(baris, 2, 1, 9);
    rng.setNumberFormat('@').setFontWeight('normal');        // teks biasa: "=..." tidak dianggap rumus
    sh.getRange(baris, 1).setValue(no);
    rng.setValues([[soal, String(d.gambar || '').trim(), opsi[0], opsi[1], opsi[2], opsi[3], '', kunci.split('').join(','), tipe]]);
    return { ok: true, no: no };
  } finally {
    lock.releaseLock();
  }
}

function adminHapusSoal(token, kelas, mapel, no) {
  cekAdmin_(token);
  const sh = sheetMapel_(kunciAdmin_(kelas, mapel));
  if (!sh) throw new Error('Sheet mapel belum ada.');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const data = sh.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]) === String(no)) { sh.deleteRow(i + 1); return true; }
    }
    throw new Error('Soal tidak ditemukan.');
  } finally {
    lock.releaseLock();
  }
}

/* ============ LOGO SEKOLAH ============ */
function getLogo() {
  const id = ekstrakId_(LOGO_FILE_ID);
  if (!id) return '';
  const cache = CacheService.getScriptCache();
  const tersimpan = cache.get('logo_' + id);
  if (tersimpan) return tersimpan;
  const uri = gambarKeDataUri_(id);
  if (uri && uri.length < 90000) cache.put('logo_' + id, uri, 21600);
  return uri;
}

/* ============ HURUF TEBAL DARI SHEET ============
 * Teks yang dicetak tebal (Ctrl+B) di sel soal / opsi A-E dibaca dan dikirim ke siswa sebagai **teks**.
 * Mengetik **teks** langsung di sel juga tetap berlaku.
 */
function richKeMarkup_(rtv, asli) {
  if (!rtv) return asli;
  const runs = rtv.getRuns();
  if (!runs.some(run => run.getTextStyle().isBold())) return asli; // tanpa tebal: nilai asli dipakai
  let out = '';
  runs.forEach(run => {
    const t = run.getText();
    if (!t) return;
    if (run.getTextStyle().isBold()) {
      const m = t.match(/^(\s*)([\s\S]*?)(\s*)$/);   // spasi di tepi tidak ikut ditebalkan
      out += m[2] ? m[1] + '**' + m[2] + '**' + m[3] : t;
    } else {
      out += t;
    }
  });
  return out.replace(/\*\*\*\*/g, '');  // gabungkan potongan tebal yang bersebelahan
}

// perataan teks soal: rata kiri / tengah / kanan yang diatur di sel soal (kolom B) dipakai apa adanya;
// sel dengan perataan bawaan (tidak diatur) ditampilkan rata kanan-kiri (justify)
function rataSoal_(nilai) {
  const a = String(nilai || '').toLowerCase();
  return (a === 'left' || a === 'center' || a === 'right') ? a : 'justify';
}

// seperti soalRows_ tetapi kolom soal (B) dan opsi (D-H) membawa penanda tebal; dipakai untuk menampilkan soal
// setiap baris juga membawa properti .rata (perataan teks soal)
function soalRowsRich_(mapel) {
  const rng = sheetSoal_(mapel).getDataRange();
  const vals = rng.getValues();
  const rich = rng.getRichTextValues();
  const rata = rng.getHorizontalAlignments();
  const out = [];
  for (let i = 1; i < vals.length && out.length < MAKS_BANK_SOAL; i++) {
    const r = vals[i];
    if (r[1] === '') continue;
    [1, 3, 4, 5, 6, 7].forEach(c => { r[c] = richKeMarkup_(rich[i][c], r[c]); });
    r.rata = rataSoal_(rata[i][1]);
    out.push(r);
  }
  return out;
}

/* ============ AMBIL SOAL (urutan acak per siswa, tanpa kunci) ============ */
function getSoal(token, mapel) {
  const u = cekSesi_(token);
  const kunci = kunciSiswa_(u, mapel);
  sheetMapel_(kunci);

  const sudah = cariHasil_(u, kunci);
  if (sudah) return { selesai: true, hasil: sudah };
  if (!soalRows_(kunci).length) return { kosong: true };   // tidak ada soal -> klien kembali ke menu mapel

  // timer mulai saat siswa pertama kali membuka soal mapel ini
  const sesi = ambilAtauBuatSesi_(u, kunci);
  const sisa = sisaDetik_(sesi);
  if (sisa <= 0) {
    return { selesai: true, waktuHabis: true, hasil: finalisasi_(u, kunci, sesi.jawaban, 'Waktu habis (dinilai dari jawaban tersimpan)') };
  }

  const peta = {};
  soalRowsRich_(kunci).forEach(r => { peta[String(r[0])] = r; });

  const daftar = sesi.urutan
    .map(id => peta[String(id)])
    .filter(Boolean)
    .map(r => ({
      id: String(r[0]),
      soal: String(r[1]),
      tipe: tipeSoal_(r),
      rata: r.rata || 'justify',
      adaGambar: !!ekstrakId_(r[2]),
      opsi: { A: String(r[3]), B: String(r[4]), C: String(r[5]), D: String(r[6]), E: String(r[7]) }
    }));

  return { selesai: false, soal: daftar, sisaDetik: sisa, jawaban: sesi.jawaban };
}

/* ============ GAMBAR (dimuat per soal agar cepat) ============ */
function getGambar(token, mapel, id) {
  const u = cekSesi_(token);
  const rows = sheetSoal_(kunciSiswa_(u, mapel)).getDataRange().getValues().slice(1);
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === String(id)) return gambarKeDataUri_(rows[i][2]);
  }
  return '';
}

/* ============ SIMPAN SEMENTARA (autosave) ============ */
function simpanJawaban(token, mapel, jawaban) {
  const u = cekSesiAman_(token);
  const kunci = u ? kunciSiswaAman_(u, mapel) : '';
  if (!kunci || cariHasil_(u, kunci)) return false;
  const sesi = cariSesi_(u, kunci);
  if (!sesi || sisaDetik_(sesi) < -TOLERANSI_DETIK) return false;
  sesiSheet_().getRange(sesi.baris, 4).setValue(JSON.stringify(bersihkan_(jawaban)));
  return true;
}

/* ============ SUBMIT JAWABAN ============ */
function submitJawaban(token, mapel, jawaban, catatan) {
  const u = cekSesi_(token);
  const kunci = kunciSiswa_(u, mapel);
  sheetMapel_(kunci);
  const sesi = cariSesi_(u, kunci);
  let pakai = jawaban;
  // lewat batas toleransi -> abaikan kiriman klien, pakai jawaban yang tersimpan di server
  if (sesi && sisaDetik_(sesi) < -TOLERANSI_DETIK) pakai = sesi.jawaban;
  return finalisasi_(u, kunci, pakai, catatan);
}

/* ============ PENILAIAN ============ */
function finalisasi_(username, mapel, jawaban, catatan) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ada = cariHasil_(username, mapel);
    if (ada) return ada;

    jawaban = bersihkan_(jawaban);
    // hanya soal yang diterima siswa ini (hasil acak dari bank soal mapel) yang dinilai
    const sesiSiswa = cariSesi_(username, mapel);
    let rows = soalRows_(mapel);
    if (sesiSiswa && sesiSiswa.urutan.length) {
      const milik = {};
      sesiSiswa.urutan.forEach(id => { milik[String(id)] = true; });
      rows = rows.filter(r => milik[String(r[0])]);
    } else {
      rows = pilihSoal_(rows, false, aturanKunci_(mapel)); // belum pernah membuka soal
    }
    let benar = 0;
    let poin = 0;
    const ringkas = [];
    rows.forEach(r => {
      const no = String(r[0]);
      const pilih = jawaban[no] || '';
      const nilai = nilaiSoal_(tipeSoal_(r), pilih, kunciSoal_(r));
      poin += nilai;
      if (nilai === 1) benar++;
      ringkas.push(no + ':' + (pilih || '-'));
    });
    const skor = rows.length ? Math.round((poin / rows.length) * 100) : 0;

    const sh = sheet_('Hasil');
    if (!sh.getRange('G1').getValue()) sh.getRange('G1').setValue('catatan');
    if (!sh.getRange('H1').getValue()) sh.getRange('H1').setValue('mapel');
    sh.appendRow([new Date(), username, namaSiswa_(username), ringkas.join(', '), benar, skor, catatanAman_(catatan), mapel]);
    return { benar: benar, total: rows.length, skor: skor };
  } finally {
    lock.releaseLock();
  }
}

/* ============ SESI UJIAN (timer + urutan acak, terpisah per mata pelajaran) ============ */
function sesiSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName('Sesi');
  if (!sh) {
    sh = ss.insertSheet('Sesi');
    sh.appendRow(['username', 'mulai', 'urutan', 'jawaban', 'mapel', 'durasi']);
    sh.getRange('C:D').setNumberFormat('@'); // teks biasa agar JSON tidak diubah Sheets
    sh.setFrozenRows(1);
  }
  return sh;
}

function bentukSesi_(row, baris) {
  return {
    baris: baris, mulai: new Date(row[1]), urutan: parseJson_(row[2], []), jawaban: parseJson_(row[3], {}),
    mapel: String(row[4] || '').trim(), durasi: Number(row[5]) || 0   // durasi (menit) dikunci saat ujian dimulai
  };
}

function cariSesi_(username, mapel) {
  const data = sesiSheet_().getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim() === username && String(data[i][4]).trim() === mapel) return bentukSesi_(data[i], i + 1);
  }
  return null;
}

// semua sesi satu siswa sekaligus: { namaMapel: sesi }
function semuaSesi_(username) {
  const out = {};
  const data = sesiSheet_().getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim() === username && data[i][4]) out[String(data[i][4]).trim()] = bentukSesi_(data[i], i + 1);
  }
  return out;
}

function ambilAtauBuatSesi_(username, mapel) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ada = cariSesi_(username, mapel);
    if (ada) return selaraskanSesi_(ada, mapel);   // sesi lama (dibuat sebelum aturan 30 PG + 5 PGK) dirapikan otomatis
    const atr = aturanKunci_(mapel);
    const ids = acak_(pilihSoal_(soalRows_(mapel), true, atr).map(r => String(r[0])));
    const sh = sesiSheet_();
    if (!sh.getRange('F1').getValue()) sh.getRange('F1').setValue('durasi');
    sh.appendRow([username, new Date(), JSON.stringify(ids), '{}', mapel, atr.durasi]);
    return cariSesi_(username, mapel);
  } finally {
    lock.releaseLock();
  }
}

// Merapikan sesi yang sudah tersimpan agar sesuai aturan ujian (jumlah soal PG + PGK dari menu Aturan Ujian).
// Soal yang SUDAH dijawab siswa tidak pernah dibuang; waktu mulai tidak berubah.
function selaraskanSesi_(sesi, mapel) {
  const rows = soalRows_(mapel);
  const tipe = {};
  rows.forEach(r => { tipe[String(r[0])] = tipeSoal_(r); });
  const jawab = sesi.jawaban || {};
  const kini = sesi.urutan.map(String).filter(id => tipe[id]);          // buang id yang sudah tidak ada di bank soal
  const atr = aturanKunci_(mapel);
  const adaPgk = rows.filter(r => tipeSoal_(r) === 'PGK').length;
  const adaPg = rows.length - adaPgk;
  const targetPgk = Math.min(atr.pgk, adaPgk), targetPg = Math.min(atr.pg, adaPg);

  const kurangi = (ids, target) => {            // hapus kelebihan, utamakan yang belum dijawab
    let lebih = ids.length - target;
    if (lebih <= 0) return ids;
    const buang = {};
    ids.filter(id => !jawab[id]).reverse().forEach(id => { if (lebih > 0) { buang[id] = true; lebih--; } });
    return ids.filter(id => !buang[id]);
  };
  let pgk = kurangi(kini.filter(id => tipe[id] === 'PGK'), targetPgk);
  let pg = kurangi(kini.filter(id => tipe[id] === 'PG'), targetPg);

  const tambah = (ids, jenis, target) => {     // tambah soal baru bila kurang dari target
    const pakai = {}; kini.forEach(id => { pakai[id] = true; });
    const sisa = acak_(rows.filter(r => tipeSoal_(r) === jenis && !pakai[String(r[0])]).map(r => String(r[0])));
    return ids.concat(sisa.slice(0, Math.max(0, target - ids.length)));
  };
  const pgBaru = tambah(pg, 'PG', targetPg), pgkBaru = tambah(pgk, 'PGK', targetPgk);
  const boleh = {}; pgBaru.concat(pgkBaru).forEach(id => { boleh[id] = true; });
  const dipertahankan = kini.filter(id => boleh[id]);
  const baru = pgBaru.concat(pgkBaru).filter(id => dipertahankan.indexOf(id) < 0);
  const hasil = dipertahankan.slice();
  baru.forEach(id => hasil.splice(Math.floor(Math.random() * (hasil.length + 1)), 0, id));

  const sama = hasil.length === sesi.urutan.length && hasil.every((id, i) => id === String(sesi.urutan[i]));
  if (sama) return sesi;
  sesiSheet_().getRange(sesi.baris, 3).setValue(JSON.stringify(hasil));
  sesi.urutan = hasil;
  return sesi;
}

function sisaDetik_(sesi) {
  const lewat = (Date.now() - sesi.mulai.getTime()) / 1000;
  const menit = sesi.durasi || aturanKunci_(sesi.mapel).durasi;   // sesi lama (tanpa durasi tersimpan) memakai aturan saat ini
  return Math.round(menit * 60 - lewat);
}

/* ============ ATURAN UJIAN (durasi & jumlah soal) ============
 * Sheet "Aturan": kelas | mapel | durasi | pg | pgk
 *   baris '*' | '*'        -> default semua kelas & mapel
 *   baris '7' | 'IPA' dst  -> khusus kelas & mapel itu (kolom kosong = ikut default)
 * Urutan prioritas tiap kolom: baris khusus -> baris default -> konstanta bawaan di atas file.
 */
let ATURAN_CACHE_ = null;

function aturanSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName('Aturan');
  if (!sh) {
    sh = ss.insertSheet('Aturan');
    sh.appendRow(['kelas', 'mapel', 'durasi', 'pg', 'pgk']);
    sh.getRange('A:B').setNumberFormat('@');
    sh.appendRow(['*', '*', DURASI_MENIT, JUMLAH_PG, JUMLAH_PGK]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function angkaAturan_(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

function bacaAturan_() {
  if (ATURAN_CACHE_) return ATURAN_CACHE_;
  const data = aturanSheet_().getDataRange().getValues();
  const out = [];
  for (let i = 1; i < data.length; i++) {
    const r = data[i];
    if (String(r[0]).trim() === '' && String(r[1]).trim() === '') continue;
    out.push({
      kelas: String(r[0]).trim(), mapel: String(r[1]).trim(),
      durasi: angkaAturan_(r[2]), pg: angkaAturan_(r[3]), pgk: angkaAturan_(r[4])
    });
  }
  ATURAN_CACHE_ = out;
  return out;
}

// aturan efektif satu kelas + mapel
function aturanUntuk_(kelas, mapel) {
  const baris = bacaAturan_();
  const cari = (k, m) => baris.filter(b => b.kelas === String(k) && b.mapel === m)[0] || {};
  const khusus = cari(kelas, mapel), dasar = cari('*', '*');
  const ambil = (f, bawaan) => {
    if (khusus[f] != null) return khusus[f];
    if (dasar[f] != null) return dasar[f];
    return bawaan;
  };
  return {
    durasi: Math.max(1, Math.round(ambil('durasi', DURASI_MENIT))),
    pg: Math.max(0, Math.round(ambil('pg', JUMLAH_PG))),
    pgk: Math.max(0, Math.round(ambil('pgk', JUMLAH_PGK)))
  };
}
function aturanKunci_(kunci) {
  const u = uraiKunci_(kunci);
  return u ? aturanUntuk_(u.kelas, u.mapel) : { durasi: DURASI_MENIT, pg: JUMLAH_PG, pgk: JUMLAH_PGK };
}

// data untuk halaman Aturan Ujian: baris aturan tersimpan + nilai bawaan
function adminAturan(token) {
  cekAdmin_(token);
  ATURAN_CACHE_ = null;
  return {
    baris: bacaAturan_(),
    bawaan: { durasi: DURASI_MENIT, pg: JUMLAH_PG, pgk: JUMLAH_PGK },
    daftarKelas: KELAS, mapelKelas: MAPEL_KELAS, daftarKode: daftarKode_()
  };
}

// simpan aturan satu cakupan. d = { kelas: '*' | '7' | '8' | '9', rows: [{ mapel, durasi, pg, pgk }] }
//   kelas '*'  -> rows[0] = aturan default semua kelas & mapel
//   kelas '7'  -> satu row per mapel; row yang semua kolomnya kosong dihapus (ikut default)
function adminSimpanAturan(token, d) {
  cekAdmin_(token);
  d = d || {};
  const kelas = String(d.kelas || '');
  const semua = kelas === '*';
  if (!semua && !kelasValid_(kelas)) throw new Error('Kelas tidak dikenal.');

  const cek = (v, nama, min, maks) => {
    if (v === '' || v == null) return '';
    const n = Number(v);
    if (!isFinite(n) || n !== Math.floor(n) || n < min || n > maks) throw new Error(nama + ' harus bilangan bulat ' + min + '–' + maks + '.');
    return n;
  };

  const baru = [];
  (d.rows || []).forEach(r => {
    const mapel = semua ? '*' : String(r.mapel || '');
    if (!semua && (MAPEL_KELAS[kelas] || []).indexOf(mapel) < 0) throw new Error('Mata pelajaran "' + mapel + '" tidak ada di kelas ' + kelas + '.');
    const lab = semua ? '' : mapel + ': ';
    const durasi = cek(r.durasi, lab + 'Durasi', 1, 600);
    const pg = cek(r.pg, lab + 'Jumlah soal PG', 0, MAKS_BANK_SOAL);
    const pgk = cek(r.pgk, lab + 'Jumlah soal PGK', 0, MAKS_BANK_SOAL);
    if (semua && (durasi === '' || pg === '' || pgk === '')) throw new Error('Pengaturan default wajib diisi lengkap.');
    if (durasi === '' && pg === '' && pgk === '') return;        // ikut default
    if (pg !== '' && pgk !== '' && pg + pgk < 1) throw new Error(lab + 'Jumlah soal minimal 1.');
    baru.push([kelas, mapel, durasi, pg, pgk]);
  });

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = aturanSheet_();
    const data = sh.getDataRange().getValues().slice(1).filter(r => String(r[0]).trim() !== '' || String(r[1]).trim() !== '');
    const sisa = data.filter(r => String(r[0]).trim() !== kelas);   // baris cakupan lain dipertahankan
    const tulis = sisa.concat(baru);
    const lama = sh.getLastRow();
    if (lama > 1) sh.getRange(2, 1, lama - 1, 5).clearContent();
    if (tulis.length) {
      const kiri = sh.getRange(2, 1, tulis.length, 2);   // kelas & mapel: teks biasa ('7' tidak berubah jadi angka)
      kiri.setNumberFormat('@');
      kiri.setValues(tulis.map(r => [String(r[0]), String(r[1])]));
      const kanan = sh.getRange(2, 3, tulis.length, 3);  // durasi, pg, pgk: angka
      kanan.setNumberFormat('0');
      kanan.setValues(tulis.map(r => [r[2], r[3], r[4]]));
    }
    ATURAN_CACHE_ = null;
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/* ============ RESET SISWA (hapus sesi ujian) ============
 * Sheet "Sesi" menyimpan satu baris per siswa per mata pelajaran sejak ia membuka soal. Siswa yang menutup web di tengah
 * ujian tetap tercatat "sedang berjalan"; siswa yang melanggar langsung dinilai (baris "Hasil" dengan catatan "Pelanggaran: ...")
 * tetapi barisnya di "Sesi" tetap ada, jadi tidak bisa mengulang. Reset menghapus baris Sesi (dan baris Hasil bila sudah ada)
 * sehingga siswa mengerjakan ulang dari awal: soal diacak ulang dan waktu penuh. Semua reset dicatat di sheet "LogReset".
 */
const BATAS_RESET = 500;                // jumlah sesi maksimal sekali reset

function statusSesi_(adaHasil, catatan, sisaDetik) {
  if (adaHasil) return /^pelanggaran/i.test(String(catatan || '').trim()) ? 'pelanggaran' : 'selesai';
  return sisaDetik > 0 ? 'berjalan' : 'habis';
}

// menghapus baris sheet (nomor baris mulai dari 1); baris yang berurutan dihapus sekaligus
function hapusBaris_(sh, nomor) {
  const urut = nomor.slice().sort((a, b) => b - a);
  let i = 0;
  while (i < urut.length) {
    let j = i;
    while (j + 1 < urut.length && urut[j + 1] === urut[j] - 1) j++;
    sh.deleteRows(urut[j], j - i + 1);
    i = j + 1;
  }
}

function logResetSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName('LogReset');
  if (!sh) {
    sh = ss.insertSheet('LogReset');
    sh.appendRow(['waktu', 'admin', 'username', 'nama', 'kelas', 'mapel', 'status', 'skor', 'catatan', 'jawaban']);
    sh.getRange('A:A').setNumberFormat('dd/mm/yyyy hh:mm:ss');
    sh.getRange('B:J').setNumberFormat('@');
    sh.setFrozenRows(1);
  }
  return sh;
}

// daftar sesi dari sheet "Sesi", digabung dengan data siswa & nilai (sheet "Hasil")
function adminDaftarSesi(token) {
  cekAdmin_(token);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const hasil = {};
  const shH = ss.getSheetByName('Hasil');
  if (shH && shH.getLastRow() > 1) {
    const h = shH.getDataRange().getValues();
    for (let i = 1; i < h.length; i++) {
      const u = String(h[i][1]).trim(), k = String(h[i][7] || '').trim();
      if (u && k) hasil[u + '|' + k] = { skor: Number(h[i][5]) || 0, benar: Number(h[i][4]) || 0, catatan: String(h[i][6] || '') };
    }
  }
  const siswa = {};
  adminDaftarSiswa(token).forEach(s => { if (!siswa[s.username]) siswa[s.username] = s; });
  const out = [];
  const shS = ss.getSheetByName('Sesi');
  if (shS && shS.getLastRow() > 1) {
    const data = shS.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      const u = String(data[i][0]).trim();
      if (!u) continue;
      const sesi = bentukSesi_(data[i], i + 1);
      const k = sesi.mapel, uk = uraiKunci_(k), s = siswa[u], h = hasil[u + '|' + k] || null;
      const sisa = sisaDetik_(sesi);
      const mulai = sesi.mulai.getTime();
      out.push({
        username: u, nama: s ? s.nama : u, kelas: s ? s.kelas : '', noUjian: s ? s.noUjian : '',
        kunci: k, tingkat: uk ? uk.kelas : (s ? s.tingkat : ''), mapel: uk ? uk.mapel : k,
        mulai: isNaN(mulai) ? 0 : mulai, durasi: sesi.durasi || aturanKunci_(k).durasi, sisaDetik: Math.max(0, sisa),
        terjawab: Object.keys(sesi.jawaban).filter(no => String(sesi.jawaban[no]) !== '').length, total: sesi.urutan.length,
        status: statusSesi_(!!h, h ? h.catatan : '', sisa), adaHasil: !!h,
        skor: h ? h.skor : null, benar: h ? h.benar : null, catatan: h ? h.catatan : ''
      });
    }
  }
  out.sort((a, b) => b.mulai - a.mulai);
  return { sesi: out, sekarang: Date.now(), daftarKelas: KELAS, mapelKelas: MAPEL_KELAS, daftarKode: daftarKode_() };
}

// daftar = [{ username, kunci }]. Menghapus baris Sesi dan baris Hasil milik siswa + mata pelajaran itu.
function adminResetSesi(token, daftar) {
  const admin = cekAdmin_(token);
  if (!Array.isArray(daftar) || !daftar.length) throw new Error('Tidak ada sesi yang dipilih.');
  if (daftar.length > BATAS_RESET) throw new Error('Maksimal ' + BATAS_RESET + ' sesi sekali reset.');
  const target = {};
  daftar.forEach(d => {
    const u = String((d && d.username) || '').trim(), k = String((d && d.kunci) || '').trim();
    if (u && k) target[u + '|' + k] = { username: u, kunci: k };
  });
  const kunciTarget = Object.keys(target);
  if (!kunciTarget.length) throw new Error('Tidak ada sesi yang valid.');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const shS = ss.getSheetByName('Sesi');
    if (!shS || shS.getLastRow() < 2) throw new Error('Belum ada sesi ujian.');
    const dataS = shS.getDataRange().getValues();
    const barisSesi = [], ketemu = {}, infoSesi = {};
    for (let i = 1; i < dataS.length; i++) {
      const key = String(dataS[i][0]).trim() + '|' + String(dataS[i][4] || '').trim();
      if (!target[key]) continue;
      barisSesi.push(i + 1); ketemu[key] = true;
      if (!infoSesi[key]) infoSesi[key] = bentukSesi_(dataS[i], i + 1);
    }
    if (!barisSesi.length) throw new Error('Sesi yang dipilih tidak ditemukan (mungkin sudah direset).');

    const barisHasil = [], infoHasil = {};
    const shH = ss.getSheetByName('Hasil');
    if (shH && shH.getLastRow() > 1) {
      const dataH = shH.getDataRange().getValues();
      for (let i = 1; i < dataH.length; i++) {
        const key = String(dataH[i][1]).trim() + '|' + String(dataH[i][7] || '').trim();
        if (!target[key]) continue;
        barisHasil.push(i + 1);
        if (!infoHasil[key]) infoHasil[key] = { skor: Number(dataH[i][5]) || 0, catatan: String(dataH[i][6] || ''), jawaban: String(dataH[i][3] || '') };
      }
    }

    const siswa = {};
    adminDaftarSiswa(token).forEach(s => { if (!siswa[s.username]) siswa[s.username] = s; });
    const waktu = new Date();
    const log = Object.keys(ketemu).map(key => {
      const t = target[key], s = siswa[t.username], uk = uraiKunci_(t.kunci), h = infoHasil[key];
      return [waktu, admin, t.username, s ? s.nama : t.username, s ? s.kelas : '', uk ? uk.mapel : t.kunci,
        statusSesi_(!!h, h ? h.catatan : '', sisaDetik_(infoSesi[key])), h ? h.skor : '', catatanAman_(h ? h.catatan : ''), catatanAman_(h ? h.jawaban : '')];
    });

    // urutan aman: catat dulu, hapus Sesi, lalu Hasil (bila terhenti di tengah, siswa tidak kehilangan nilai tanpa catatan)
    const shL = logResetSheet_();
    shL.getRange(shL.getLastRow() + 1, 1, log.length, 10).setValues(log);
    hapusBaris_(shS, barisSesi);
    if (barisHasil.length) hapusBaris_(shH, barisHasil);

    // keluarkan siswa dari akun yang sedang login: halaman ujian lama tidak boleh menulis ulang hasil
    const cache = CacheService.getScriptCache(), users = {};
    Object.keys(ketemu).forEach(k => { users[target[k].username] = true; });
    cache.removeAll(Object.keys(users).map(u => 'aktif_' + u));

    return { ok: true, sesiDihapus: barisSesi.length, nilaiDihapus: barisHasil.length, diproses: Object.keys(ketemu).length,
      tidakDitemukan: kunciTarget.filter(k => !ketemu[k]).map(k => target[k].username) };
  } finally {
    lock.releaseLock();
  }
}

// riwayat reset terbaru (paling baru di atas)
function adminRiwayatReset(token, batas) {
  cekAdmin_(token);
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('LogReset');
  const maks = Math.min(Number(batas) || 300, 1000);
  if (!sh || sh.getLastRow() < 2) return { log: [] };
  const n = Math.min(maks, sh.getLastRow() - 1), mulai = sh.getLastRow() - n + 1;
  const v = sh.getRange(mulai, 1, n, 10).getValues();
  return {
    log: v.reverse().map(r => ({
      waktu: r[0] instanceof Date ? r[0].getTime() : 0, admin: String(r[1]), username: String(r[2]), nama: String(r[3]), kelas: String(r[4]),
      mapel: String(r[5]), status: String(r[6]), skor: r[7] === '' ? null : Number(r[7]), catatan: String(r[8] || '')
    }))
  };
}

/* ============ USERNAME GANDA ============
 * Username harus unik: login, sesi, nilai, dan denah semuanya dikenali lewat username. Baris yang disalin langsung di sheet
 * (tanpa lewat form) bisa membuat username kembar sehingga dua siswa tertukar. Pendeteksi ini dipakai proses massal,
 * dan adminPerbaikiUsernameGanda() memperbaikinya: siswa pertama tetap, siswa lain diberi username unik (mis. bambang_9a).
 */
function usernameGanda_(data) {
  const hitung = {}, ganda = [];
  for (let i = 1; i < data.length; i++) {
    const u = String(data[i][0]).trim();
    if (!u) continue;
    hitung[u] = (hitung[u] || 0) + 1;
    if (hitung[u] === 2) ganda.push(u);
  }
  return ganda;
}
function tolakBilaGanda_(data, username) {
  const g = usernameGanda_(data).filter(u => username.indexOf(u) >= 0);
  if (g.length) throw new Error('Username ganda: ' + g.slice(0, 4).join(', ') + (g.length > 4 ? ', …' : '') + '. Perbaiki dulu lewat tombol “Perbaiki otomatis” di menu Data Siswa.');
}

function adminPerbaikiUsernameGanda(token) {
  cekAdmin_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Siswa');
    if (!sh || sh.getLastRow() < 2) return { ok: true, diubah: 0, daftar: [], denahDiperbarui: false };
    const data = sh.getDataRange().getValues();
    const grup = {}, dipakai = {};
    for (let i = 1; i < data.length; i++) {
      const u = String(data[i][0]).trim();
      if (!u) continue;
      (grup[u] = grup[u] || []).push(i);
      dipakai[u.toLowerCase()] = true;
    }
    const daftar = [];
    Object.keys(grup).forEach(u => {
      grup[u].slice(1).forEach(i => {                      // baris pertama tetap, sisanya diganti
        const kode = String(data[i][3] || '').trim().toLowerCase();
        const dasar = u + (kode ? '_' + kode : '');
        let baru = dasar, n = 2;
        while (dipakai[baru.toLowerCase()]) { baru = dasar + '_' + n; n++; }
        dipakai[baru.toLowerCase()] = true;
        daftar.push({ lama: u, baru: baru, nama: String(data[i][2] || ''), kelas: kode.toUpperCase(), baris: i + 1 });
        data[i][0] = baru;
      });
    });
    if (!daftar.length) return { ok: true, diubah: 0, daftar: [], denahDiperbarui: false };
    const rng = sh.getRange(2, 1, data.length - 1, 1);
    rng.setNumberFormat('@');
    rng.setValues(data.slice(1).map(r => [String(r[0])]));
    // denah tersimpan memakai username: susun ulang dari pengaturan ruang yang ada supaya tetap cocok
    let denahDiperbarui = false;
    const ruang = bacaRuang_();
    if (ruang.length) {
      const siswa = data.slice(1).filter(r => String(r[0]).trim()).map(r => ({
        username: String(r[0]).trim(), nama: String(r[2] || ''), kelas: String(r[3] || '').trim().toUpperCase()
      }));
      tulisSheetRuangDenah_(ruang, susunDenah_(ruang, siswa).denah);
      denahDiperbarui = true;
    }
    return { ok: true, diubah: daftar.length, daftar: daftar, denahDiperbarui: denahDiperbarui };
  } finally {
    lock.releaseLock();
  }
}

/* ============ ATUR NOMOR UJIAN MASSAL ============
 * daftar = [{ username, noUjian }]  (urutan & format dibuat di sisi klien)
 * Nomor harus unik di seluruh siswa. Bentrok dengan siswa lain / ganda dalam daftar -> seluruh proses dibatalkan.
 */
function adminAturNomorUjian(token, daftar) {
  cekAdmin_(token);
  if (!Array.isArray(daftar) || !daftar.length) throw new Error('Tidak ada siswa yang dipilih.');
  if (daftar.length > 2000) throw new Error('Maksimal 2000 siswa sekali proses.');
  const baru = {}, dipakai = {};
  daftar.forEach(d => {
    const u = String((d && d.username) || '').trim();
    const no = String((d && d.noUjian) || '').trim();
    if (!u) return;
    if (!no) throw new Error('Nomor ujian untuk "' + u + '" kosong.');
    if (no.length > 30 || !/^[A-Za-z0-9._\/-]+$/.test(no)) throw new Error('Nomor ujian "' + no + '" tidak valid (hanya huruf, angka, - . _ / dan maks. 30 karakter).');
    const kunci = no.toUpperCase();
    if (dipakai[kunci] && dipakai[kunci] !== u) throw new Error('Nomor ujian "' + no + '" dipakai dua kali dalam daftar.');
    dipakai[kunci] = u; baru[u] = no;
  });
  if (!Object.keys(baru).length) throw new Error('Tidak ada siswa yang dipilih.');

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Siswa');
    if (!sh || sh.getLastRow() < 2) throw new Error('Belum ada data siswa.');
    sh.getRange('D1:E1').setValues([['kelas', 'no_ujian']]);
    const data = sh.getDataRange().getValues();
    tolakBilaGanda_(data, Object.keys(baru));
    const bentrok = [];
    for (let i = 1; i < data.length; i++) {
      const u = String(data[i][0]).trim();
      if (!u || Object.prototype.hasOwnProperty.call(baru, u)) continue;
      const e = String(data[i][4] || '').trim().toUpperCase();
      if (e && dipakai[e]) bentrok.push('"' + String(data[i][4]).trim() + '" (' + String(data[i][2] || u) + ')');
    }
    if (bentrok.length) throw new Error('Nomor ujian bentrok dengan siswa lain yang tidak ikut diubah: ' + bentrok.slice(0, 3).join(', ') + (bentrok.length > 3 ? ', …' : '') + '.');
    const kolom = [], diubah = [], ketemu = {};
    for (let i = 1; i < data.length; i++) {
      const u = String(data[i][0]).trim();
      if (u && Object.prototype.hasOwnProperty.call(baru, u)) { kolom.push([baru[u]]); diubah.push(u); ketemu[u] = true; }
      else kolom.push([String(data[i][4] || '')]);
    }
    const rng = sh.getRange(2, 5, kolom.length, 1);
    rng.setNumberFormat('@');
    rng.setValues(kolom);
    return { ok: true, diubah: diubah.length, tidakDitemukan: Object.keys(baru).filter(u => !ketemu[u]) };
  } finally {
    lock.releaseLock();
  }
}

/* ============ GANTI PASSWORD MASSAL ============
 * daftar = [{ username, password }]  (dibuat di sisi klien: acak / sama untuk semua / tempel daftar)
 * opsi.keluarkan = true -> siswa yang sedang login dikeluarkan (harus login ulang dengan password baru)
 * Username yang tidak ditemukan dilewati dan dilaporkan; password tidak valid membatalkan seluruh proses.
 */
function adminGantiPasswordMassal(token, daftar, opsi) {
  cekAdmin_(token);
  opsi = opsi || {};
  if (!Array.isArray(daftar) || !daftar.length) throw new Error('Tidak ada siswa yang dipilih.');
  if (daftar.length > 2000) throw new Error('Maksimal 2000 siswa sekali proses.');
  const baru = {};
  daftar.forEach(d => {
    const u = String((d && d.username) || '').trim();
    const p = String((d && d.password) || '').trim();
    if (!u) return;
    if (p.length < 4) throw new Error('Password untuk "' + u + '" minimal 4 karakter.');
    if (p.length > 50) throw new Error('Password untuk "' + u + '" terlalu panjang (maks. 50 karakter).');
    if (/\s/.test(p)) throw new Error('Password untuk "' + u + '" tidak boleh mengandung spasi.');
    baru[u] = p;
  });
  if (!Object.keys(baru).length) throw new Error('Tidak ada siswa yang dipilih.');

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Siswa');
    if (!sh || sh.getLastRow() < 2) throw new Error('Belum ada data siswa.');
    const data = sh.getDataRange().getValues();
    tolakBilaGanda_(data, Object.keys(baru));
    const kolom = [], diubah = [], ditemukan = {};
    for (let i = 1; i < data.length; i++) {
      const u = String(data[i][0]).trim();
      if (u && Object.prototype.hasOwnProperty.call(baru, u)) {
        kolom.push([baru[u]]); diubah.push(u); ditemukan[u] = true;
      } else kolom.push([data[i][1]]);               // siswa lain: isi lama dipertahankan
    }
    const rng = sh.getRange(2, 2, kolom.length, 1);
    rng.setNumberFormat('@');                       // teks biasa: "00123" / "=..." tidak diubah Sheets
    rng.setValues(kolom);
    if (opsi.keluarkan && diubah.length) {
      CacheService.getScriptCache().removeAll(diubah.map(u => 'aktif_' + u));
    }
    return { ok: true, diubah: diubah.length, tidakDitemukan: Object.keys(baru).filter(u => !ditemukan[u]) };
  } finally {
    lock.releaseLock();
  }
}

/* ============ NOMOR UJIAN ============ */
function pad2_(n) { return (n < 10 ? '0' : '') + n; }

// nomor berikut untuk kode kelas: <PREFIKS><kode>-NN (NN = nomor terbesar yang ada + 1). barisAbaikan = baris sheet yang diabaikan.
function nomorUjianBerikut_(data, kode, barisAbaikan) {
  const awal = PREFIKS_NO_UJIAN + kode + '-';
  let mx = 0;
  data.forEach((r, i) => {
    if (i === 0 || i + 1 === barisAbaikan) return;
    const e = String(r[4] || '').trim();
    if (e.indexOf(awal) === 0) { const n = parseInt(e.slice(awal.length), 10); if (n > mx) mx = n; }
  });
  return awal + pad2_(mx + 1);
}

// beri nomor ujian untuk siswa yang sudah punya kode kelas lengkap tetapi belum bernomor (mis. data lama)
function pastikanNomorUjian_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Siswa');
  if (!sh || sh.getLastRow() < 2) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sh.getRange('D1:E1').setValues([['kelas', 'no_ujian']]);
    const data = sh.getDataRange().getValues();
    const kosong = [];
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim() === '') continue;
      const kode = kodeLengkap_(data[i][3]);
      if (kode && !String(data[i][4] || '').trim()) kosong.push({ i: i, kode: kode, nama: String(data[i][2] || '') });
    }
    if (!kosong.length) return;
    kosong.sort((a, b) => a.kode < b.kode ? -1 : a.kode > b.kode ? 1 : a.nama.localeCompare(b.nama, 'id'));
    kosong.forEach(k => { data[k.i][4] = nomorUjianBerikut_(data, k.kode, -1); });
    const kol = sh.getRange(2, 5, data.length - 1, 1);
    kol.setNumberFormat('@');
    kol.setValues(data.slice(1).map(r => [String(r[4] || '')]));
  } finally {
    lock.releaseLock();
  }
}

/* ============ PENILAIAN (rekap nilai per kelas) ============ */
// rekap nilai satu TINGKAT: tiap siswa x tiap mapel. Hanya mapel yang sudah dikerjakan yang berisi nilai.
function adminRekapNilai(token, tingkat) {
  cekAdmin_(token);
  tingkat = kelasValid_(tingkat) ? String(tingkat) : KELAS[0];
  const mapel = (MAPEL_KELAS[tingkat] || []).slice();
  const siswa = adminDaftarSiswa(token).filter(s => s.tingkat === tingkat);
  const hasil = {};
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Hasil');
  if (sh && sh.getLastRow() > 1) {
    const data = sh.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      const u = String(data[i][1]).trim();
      const k = uraiKunci_(String(data[i][7]).trim());
      if (!u || !k || k.kelas !== tingkat) continue;
      const jawab = String(data[i][3] || '').split(', ').filter(Boolean).length;
      (hasil[u] = hasil[u] || {})[k.mapel] = {
        skor: Number(data[i][5]) || 0, benar: Number(data[i][4]) || 0, total: jawab, catatan: String(data[i][6] || '')
      };
    }
  }
  const baris = siswa.map(s => {
    const nilai = hasil[s.username] || {};
    const skor = mapel.filter(m => nilai[m]).map(m => nilai[m].skor);
    return {
      username: s.username, nama: s.nama, kelas: s.kelas, noUjian: s.noUjian, nilai: nilai,
      selesai: skor.length, rata: skor.length ? Math.round(skor.reduce((a, b) => a + b, 0) / skor.length * 10) / 10 : null
    };
  });
  baris.sort((a, b) => (a.kelas < b.kelas ? -1 : a.kelas > b.kelas ? 1 : a.nama.localeCompare(b.nama, 'id')));
  return { tingkat: tingkat, mapel: mapel, siswa: baris, daftarKelas: KELAS, mapelKelas: MAPEL_KELAS, daftarKode: daftarKode_() };
}

/* ============ CETAK KARTU: RUANG & DENAH UJIAN ============
 * Tiap ruang: BARIS_MEJA x KOLOM_MEJA meja (4x4 = 16). Tiap meja 2 kursi: kursi KIRI dan kursi KANAN dari kelas yang BERBEDA.
 * Tiap sisi boleh berisi beberapa kelas (mis. kiri 7A,7B dan kanan 9A,9B): kelas-kelas dalam satu sisi BERGANTIAN per meja,
 * jadi meja 1 = 7A-9A, meja 2 = 7B-9B, meja 3 = 7A-9A, dst. Meja diisi dari kiri-atas ke kanan-bawah; siswa tiap kelas
 * diurutkan menurut nama. Bila satu kelas lebih dari 16 siswa, cantumkan kelas itu di beberapa ruang: siswa dibagi berurutan.
 */
const MAKS_KELAS_PER_SISI = 4;          // jumlah kelas yang boleh digabung dalam satu sisi kursi

// "7A,7B" | ['7A','7B'] -> ['7A','7B'] (unik, huruf besar)
function daftarKelasRuang_(v) {
  const arr = Array.isArray(v) ? v : String(v || '').split(/[,;\s]+/);
  const out = [];
  arr.forEach(x => { const k = String(x || '').trim().toUpperCase(); if (k && out.indexOf(k) < 0) out.push(k); });
  return out;
}
function sheetBantu_(nama, header) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(nama);
  if (!sh) {
    sh = ss.insertSheet(nama);
    sh.appendRow(header);
    sh.getRange('A:E').setNumberFormat('@');
    sh.setFrozenRows(1);
  }
  return sh;
}

function bacaRuang_() {
  const sh = sheetBantu_('Ruang', ['ruang', 'kiri', 'kanan']);
  return sh.getDataRange().getValues().slice(1)
    .filter(r => String(r[0]).trim() !== '')
    .map(r => ({ ruang: String(r[0]).trim(), kiri: daftarKelasRuang_(r[1]), kanan: daftarKelasRuang_(r[2]) }));
}
function bacaDenah_() {
  const sh = sheetBantu_('Denah', ['ruang', 'meja', 'sisi', 'username', 'kelas']);
  return sh.getDataRange().getValues().slice(1)
    .filter(r => String(r[0]).trim() !== '')
    .map(r => ({ ruang: String(r[0]).trim(), meja: Number(r[1]), sisi: String(r[2]).trim(), username: String(r[3]).trim(), kelas: String(r[4] || '').trim().toUpperCase() }));
}

// data halaman Cetak Kartu: siswa (lengkap dengan nomor ujian), pengaturan ruang, denah tersimpan
function adminDataKartu(token) {
  cekAdmin_(token);
  pastikanNomorUjian_();
  return {
    siswa: adminDaftarSiswa(token),
    ruang: bacaRuang_(), denah: bacaDenah_(),
    mejaPerRuang: MEJA_PER_RUANG, kolomMeja: KOLOM_MEJA,
    daftarKelas: KELAS, mapelKelas: MAPEL_KELAS, daftarKode: daftarKode_()
  };
}

// menyusun penempatan: [{ruang, meja, sisi: 'kiri'|'kanan', username}] + peringatan
// r.kiri / r.kanan = daftar kelas; kelas dalam satu sisi bergantian per meja (meja 1 -> kelas ke-1, meja 2 -> kelas ke-2, ...)
function susunDenah_(ruangList, siswa) {
  const antrian = {};
  siswa.filter(s => kodeLengkap_(s.kelas)).sort((a, b) => a.nama.localeCompare(b.nama, 'id')).forEach(s => {
    (antrian[s.kelas] = antrian[s.kelas] || []).push(s);
  });
  const jumlah = {};
  Object.keys(antrian).forEach(k => { jumlah[k] = antrian[k].length; });
  const out = [];
  ruangList.forEach(r => {
    ['kiri', 'kanan'].forEach(sisi => {
      const kelas = daftarKelasRuang_(r[sisi]).filter(k => antrian[k]);
      if (!kelas.length) return;
      for (let m = 1; m <= MEJA_PER_RUANG; m++) {
        let pilih = '';
        for (let j = 0; j < kelas.length; j++) {            // mulai dari kelas ke-(m-1) mod n, lewati kelas yang sudah habis
          const k = kelas[(m - 1 + j) % kelas.length];
          if (antrian[k].length) { pilih = k; break; }
        }
        if (!pilih) break;
        out.push({ ruang: r.ruang, meja: m, sisi: sisi, username: antrian[pilih].shift().username, kelas: pilih });
      }
    });
  });
  const peringatan = [];
  Object.keys(antrian).sort().forEach(k => {
    if (antrian[k].length) peringatan.push('Kelas ' + k + ': ' + antrian[k].length + ' dari ' + jumlah[k] + ' siswa belum mendapat tempat. Tambahkan ruang untuk kelas ini.');
  });
  return { denah: out, peringatan: peringatan };
}

// menulis ulang sheet Ruang & Denah (pemanggil bertanggung jawab atas kunci)
function tulisSheetRuangDenah_(ruangList, denah) {
  const tulis = (sh, baris, kolom) => {
    const lama = sh.getLastRow();
    if (lama > 1) sh.getRange(2, 1, lama - 1, kolom).clearContent();
    if (baris.length) {
      const rng = sh.getRange(2, 1, baris.length, kolom);
      rng.setNumberFormat('@');
      rng.setValues(baris);
    }
  };
  tulis(sheetBantu_('Ruang', ['ruang', 'kiri', 'kanan']), ruangList.map(r => [r.ruang, r.kiri.join(','), r.kanan.join(',')]), 3);
  const shDenah = sheetBantu_('Denah', ['ruang', 'meja', 'sisi', 'username', 'kelas']);
  shDenah.getRange('E1').setValue('kelas');                 // sheet Denah versi lama belum punya kolom kelas
  tulis(shDenah, denah.map(d => [d.ruang, String(d.meja), d.sisi, d.username, d.kelas || '']), 5);
}

// simpan pengaturan ruang lalu buat denah. ruangList = [{ruang, kiri, kanan}]
function adminSimpanRuang(token, ruangList) {
  cekAdmin_(token);
  pastikanNomorUjian_();
  const bersih = [], nama = {};
  (ruangList || []).forEach((r, i) => {
    const ruang = String(r.ruang || '').trim().slice(0, 30);
    const kiri = daftarKelasRuang_(r.kiri), kanan = daftarKelasRuang_(r.kanan);
    if (!ruang) throw new Error('Nama ruang ke-' + (i + 1) + ' wajib diisi.');
    if (nama[ruang.toLowerCase()]) throw new Error('Nama ruang "' + ruang + '" dipakai dua kali.');
    nama[ruang.toLowerCase()] = true;
    kiri.concat(kanan).forEach(k => { if (!kodeLengkap_(k)) throw new Error(ruang + ': kode kelas "' + k + '" tidak valid.'); });
    if (kiri.length > MAKS_KELAS_PER_SISI || kanan.length > MAKS_KELAS_PER_SISI) throw new Error(ruang + ': maksimal ' + MAKS_KELAS_PER_SISI + ' kelas per sisi kursi.');
    if (!kiri.length && !kanan.length) throw new Error(ruang + ': pilih minimal satu kelas.');
    const dobel = kiri.filter(k => kanan.indexOf(k) >= 0);
    if (dobel.length) throw new Error(ruang + ': kelas ' + dobel.join(', ') + ' tidak boleh berada di kursi kiri dan kanan sekaligus (satu meja = 2 kelas yang berbeda).');
    bersih.push({ ruang: ruang, kiri: kiri, kanan: kanan });
  });

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const hasil = susunDenah_(bersih, adminDaftarSiswa(token));
    tulisSheetRuangDenah_(bersih, hasil.denah);
    return { ok: true, ruang: bersih, denah: hasil.denah, peringatan: hasil.peringatan };
  } finally {
    lock.releaseLock();
  }
}

// saran susunan ruang otomatis. mode 'beda' = pasangkan kelas dari tingkat berbeda (7 dengan 9, lalu 8 dst.),
// mode 'sama' = pasangkan kelas dalam tingkat yang sama. Tiap sisi kursi berisi sampai 2 kelas yang bergantian per meja,
// mis. ruang: kiri 7A,7B | kanan 9A,9B -> meja 1 = 7A-9A, meja 2 = 7B-9B, meja 3 = 7A-9A, ...
function adminSaranRuang(token, mode) {
  cekAdmin_(token);
  const cacah = {};
  adminDaftarSiswa(token).forEach(s => { if (kodeLengkap_(s.kelas)) cacah[s.kelas] = (cacah[s.kelas] || 0) + 1; });
  return saranRuang_(cacah, mode === 'sama' ? 'sama' : 'beda');
}
function saranRuang_(cacah, mode) {
  const KELAS_PER_SISI = 2;
  const antrian = {};                                   // tingkat -> [{kode, n}]
  Object.keys(cacah).sort().forEach(k => { (antrian[k.charAt(0)] = antrian[k.charAt(0)] || []).push({ kode: k, n: cacah[k] }); });
  const ruang = [];
  const total = a => a.reduce((s, x) => s + x.n, 0);
  const sisa = t => total(antrian[t]);
  const aktif = () => Object.keys(antrian).filter(t => antrian[t].length).sort();
  const ambil = t => antrian[t].splice(0, KELAS_PER_SISI);
  const keluarkan = (kiri, kanan) => {                  // jumlah ruang = kebutuhan sisi yang terbanyak
    const jml = Math.max(1, Math.ceil(Math.max(total(kiri), total(kanan)) / MEJA_PER_RUANG));
    for (let i = 0; i < jml; i++) ruang.push({ ruang: 'Ruang ' + (ruang.length + 1), kiri: kiri.map(x => x.kode), kanan: kanan.map(x => x.kode) });
  };
  if (mode === 'beda') {
    for (;;) {
      const a = aktif();
      if (a.length < 2) break;
      let terbaik = null;                               // pasangan tingkat paling seimbang; seri -> yang berjauhan (7 dengan 9)
      for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) {
        const skor = Math.min(sisa(a[i]), sisa(a[j])), jauh = Math.abs(Number(a[i]) - Number(a[j]));
        if (!terbaik || skor > terbaik.skor || (skor === terbaik.skor && jauh > terbaik.jauh)) terbaik = { x: a[i], y: a[j], skor: skor, jauh: jauh };
      }
      keluarkan(ambil(terbaik.x), ambil(terbaik.y));
    }
  }
  aktif().forEach(t => {                                // sisa satu tingkat: kelas-kelasnya dibagi ke sisi kiri dan kanan
    while (antrian[t].length) {
      const kiri = antrian[t].splice(0, Math.min(KELAS_PER_SISI, Math.ceil(antrian[t].length / 2)));
      const kanan = antrian[t].splice(0, KELAS_PER_SISI);
      keluarkan(kiri, kanan);
    }
  });
  return ruang;
}

/* ============ FUNGSI BANTU ============ */
function sheet_(nama) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nama);
  if (!sh) throw new Error('Sheet "' + nama + '" tidak ditemukan. Jalankan fungsi setup() dulu.');
  return sh;
}

// sheet bank soal berdasarkan KUNCI ("Kelas 7 - Matematika"): null bila sheet belum dibuat (dianggap belum ada soal)
function sheetMapel_(kunci) {
  if (!kunciValid_(kunci)) throw new Error('Mata pelajaran tidak dikenal.');
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(kunci);
}

function sheetSoal_(kunci) {
  const sh = sheetMapel_(kunci);
  if (!sh) throw new Error('Sheet "' + kunci + '" tidak ditemukan. Jalankan setup() / migrasiKeKelas() dulu.');
  return sh;
}

function jumlahSoalSheet_(sh) {
  const n = sh.getLastRow() - 1;
  if (n < 1) return 0;
  return sh.getRange(2, 2, Math.min(n, MAKS_BANK_SOAL), 1).getValues().filter(r => r[0] !== '').length;
}

// pilih soal untuk satu siswa sesuai aturan ujian: atr.pg soal PG + atr.pgk soal PGK.
// Jika bank soal kurang dari kuota (mis. PGK hanya 3), yang tersedia saja yang dipakai.
// acakDulu=true -> dipilih acak dari bank soal (siswa baru); false -> hanya untuk menghitung jumlah
function pilihSoal_(rows, acakDulu, atr) {
  const pg = [], pgk = [];
  rows.forEach(r => { (tipeSoal_(r) === 'PGK' ? pgk : pg).push(r); });
  if (acakDulu) { acak_(pg); acak_(pgk); }
  return pg.slice(0, atr.pg).concat(pgk.slice(0, atr.pgk));
}
function jumlahTersedia_(kunci) {
  return pilihSoal_(soalRows_(kunci), false, aturanKunci_(kunci)).length;
}

// hitung soal satu sheet: { jumlah, pg, pgk }
function hitungSoalSheet_(sh) {
  const n = sh.getLastRow() - 1;
  if (n < 1) return { jumlah: 0, pg: 0, pgk: 0 };
  const v = sh.getRange(2, 2, Math.min(n, MAKS_BANK_SOAL), 9).getValues();   // kolom B..J
  let pg = 0, pgk = 0;
  v.forEach(r => { if (r[0] === '') return; if (tipeSoal_([0, 0, 0, 0, 0, 0, 0, 0, 0, r[8]]) === 'PGK') pgk++; else pg++; });
  return { jumlah: pg + pgk, pg: pg, pgk: pgk };
}

function soalRows_(mapel) {
  const sh = sheetMapel_(mapel);
  if (!sh) return [];
  return sh.getDataRange().getValues().slice(1)
    .filter(r => r[1] !== '').slice(0, MAKS_BANK_SOAL);
}

function cekSesi_(token) {
  const u = cekSesiAman_(token);
  if (!u) throw new Error('Sesi berakhir atau akun dipakai login di perangkat lain. Silakan login kembali.');
  return u;
}

function cekSesiAman_(token) {
  if (!token) return null;
  const cache = CacheService.getScriptCache();
  const u = cache.get('sesi_' + token);
  if (!u) return null;
  if (cache.get('aktif_' + u) !== token) return null; // sudah ada login yang lebih baru
  return u;
}

// batasi panjang & cegah teks diperlakukan sebagai rumus di Sheets
function catatanAman_(teks) {
  let t = String(teks || '').slice(0, 300);
  if (/^[=+\-@]/.test(t)) t = "'" + t;
  return t;
}

function namaSiswa_(username) {
  const data = sheet_('Siswa').getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim() === username) return String(data[i][2] || username);
  }
  return username;
}

function cariHasil_(username, mapel) {
  const data = sheet_('Hasil').getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][1]).trim() === username && String(data[i][7]).trim() === mapel) {
      const sesi = cariSesi_(username, mapel);
      const total = sesi && sesi.urutan.length ? sesi.urutan.length : jumlahTersedia_(mapel);
      return { benar: data[i][4], total: total, skor: data[i][5] };
    }
  }
  return null;
}

// semua hasil satu siswa sekaligus: { namaMapel: {benar, skor} }
function semuaHasil_(username) {
  const out = {};
  const data = sheet_('Hasil').getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][1]).trim() === username && data[i][7]) out[String(data[i][7]).trim()] = { benar: data[i][4], skor: data[i][5] };
  }
  return out;
}

// hanya terima pasangan {id soal: huruf A-D}; PGK boleh beberapa huruf (disimpan terurut, mis. "ACE")
function bersihkan_(jawaban) {
  const out = {};
  Object.keys(jawaban || {}).forEach(k => {
    const huruf = rapikanHuruf_(jawaban[k]);
    if (huruf) out[String(k)] = huruf;
  });
  return out;
}

// "c, a,A" -> "AC"
function rapikanHuruf_(teks) {
  const v = String(teks || '').toUpperCase().replace(/[^A-D]/g, '');
  return Array.from(new Set(v.split(''))).sort().join('');
}

// kolom J: PG (default) atau PGK / "kompleks"
function tipeSoal_(r) {
  return /KOMPLEKS|PGK|MULTI/i.test(String(r[9] || '')) ? 'PGK' : 'PG';
}

function kunciSoal_(r) {
  return rapikanHuruf_(r[8]);
}

// hasil 0..1 untuk satu soal
function nilaiSoal_(tipe, pilih, kunci) {
  if (!pilih || !kunci) return 0;
  if (tipe !== 'PGK') return pilih === kunci ? 1 : 0;
  if (!PGK_PARSIAL) return pilih === kunci ? 1 : 0;
  let benarDipilih = 0;
  pilih.split('').forEach(h => { if (kunci.indexOf(h) >= 0) benarDipilih++; });
  const salahDipilih = pilih.length - benarDipilih;
  return Math.max(0, (benarDipilih - salahDipilih) / kunci.length);
}

function parseJson_(teks, cadangan) {
  try { return JSON.parse(teks) || cadangan; } catch (e) { return cadangan; }
}

// Fisher-Yates
function acak_(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

function ekstrakId_(nilai) {
  const m = String(nilai || '').trim().match(/[-\w]{25,}/);
  return m ? m[0] : '';
}

// Terima link Drive / ID file, kembalikan data URI agar gambar pasti tampil
function gambarKeDataUri_(nilai) {
  const id = ekstrakId_(nilai);
  if (!id) return '';
  try {
    const blob = DriveApp.getFileById(id).getBlob();
    return 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
  } catch (e) {
    return '';
  }
}