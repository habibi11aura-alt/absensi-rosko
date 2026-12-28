# Absensi ROSKO — Rohis Indonesia PC. Kota Semarang

Aplikasi web presensi responsif (**HP & Desktop**) dengan dukungan **PWA** berbahasa Indonesia, memakai **Firebase Authentication** (Email & Google) dan **Cloud Firestore** untuk **ROSKO (Rohis Indonesia PC. Kota Semarang)**.

## Fitur Utama
- **Login & Peran Aman (`admin` / `anggota`)**:
  - Masuk dengan Email/Password atau akun Google (pilihan akun otomatis).
  - Pendaftaran akun baru otomatis berstatus `anggota` (dikunci di `firestore.rules`).
  - Pilihan dropdown baku sekolah se-Kota Semarang (SMA/SMK/MA) + opsi *Lainnya*, serta pilihan **7 Divisi ROSKO** (*BPH, Kaderisasi, Humas, Media Iptek dan Jurnalistik, Sapras dan Evaluasi, Dakwah dan Dai, Enterpreneur*).
  - Admin dapat mengangkat/menurunkan pengurus lain menjadi admin langsung dari menu **Anggota**.
- **Panel Admin (`ROSKO Admin`)**:
  - Buat pertemuan (dilengkapi opsi **Jam Tutup Otomatis** & **Buka Lagi** fleksibel), tutup manual, dan hapus pertemuan.
  - Tampilkan **QR Code dinamis** (durasi 30 detik s.d. 30 menit), tombol **Bagikan Gambar QR ke WA**, dan **Salin Link**.
  - Pantau kehadiran *real-time* lengkap dengan **jam hadir (WIB)** dan galeri **Cek Selfie** (bisa menolak foto tidak valid menjadi Alpa).
  - Status yang sudah diisi sendiri oleh anggota otomatis terkunci (tidak dapat diubah dari daftar, kecuali penolakan foto di *Cek Selfie*).
  - Rekap bulanan format buku absen kelas + **Download Microsoft Excel (`.xlsx`)** berdesain rapi (3 sheet: *Rekap Absensi*, *Keterangan Izin & Sakit*, *Daftar Pertemuan*).
  - Admin tetap memiliki menu **Absen** sendiri dan otomatis masuk ke rekap.
- **Panel Anggota**:
  - Scan QR pertemuan lewat **Kamera** atau **Galeri / Gambar** (seperti Google Lens) → verifikasi **Selfie langsung** → tekan **Ambil foto & Hadir** (maksimal 1 kali per pertemuan).
  - Ajukan **Izin / Sakit** mandiri beserta keterangan (*izin ke mana / sakit apa*).
  - Lihat riwayat kehadiran sendiri & progres kehadiran bulan ini.
- **Ramah HP (Android & iPhone)**:
  - Mendukung **PWA** (pasang ke layar utama HP berlogo resmi ROSKO).
  - Deteksi otomatis jika dibuka dari browser bawaan WhatsApp/Instagram dengan panduan sesuai HP (Android/iPhone).

## Keamanan
Seluruh pembatasan peran, pencegahan absen ganda, validasi token QR dinamis, batas tutup otomatis berbasis waktu server, serta penguncian pilihan mandiri anggota ditegakkan langsung di server Firebase melalui [`firestore.rules`](./firestore.rules).
