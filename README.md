# Absensi ROSKO — Rohis Indonesia PC. Kota Semarang

Aplikasi web presensi responsif (HP & Desktop) berbahasa Indonesia berbasis **Firebase Authentication** (Email & Google) dan **Cloud Firestore** untuk **ROSKO (Rohis Indonesia PC. Kota Semarang)**.

## Fitur Utama
- **Login & Peran Aman (`admin` / `anggota`)**:
  - Masuk dengan Email/Password atau akun Google (pilihan akun otomatis).
  - Pendaftaran akun baru otomatis berstatus `anggota` (dikunci di `firestore.rules`).
  - Admin dapat mengangkat/menurunkan peran anggota menjadi admin langsung dari menu **Anggota**.
- **Panel Admin (`ROSKO Admin`)**:
  - Buat, kelola, tutup, dan hapus pertemuan.
  - Tampilkan **QR Code dinamis** yang otomatis berganti setiap **60 detik** + salin link absen.
  - Pantau kehadiran *real-time* (`Hadir / Izin / Sakit / Alpa`), lihat foto selfie anggota, dan kelola keterangan Izin/Sakit.
  - Rekap bulanan format buku absen kelas + **Download Microsoft Excel (`.xlsx`)** berdesain rapi (3 sheet: Rekap Absensi, Keterangan Izin & Sakit, Daftar Pertemuan).
  - Admin tetap memiliki menu **Absen** sendiri dan otomatis masuk ke rekap.
- **Panel Anggota**:
  - Scan QR pertemuan → verifikasi kamera **Selfie** → tekan **Ambil foto & Hadir** (maksimal 1 kali per pertemuan).
  - Ajukan **Izin / Sakit** mandiri beserta keterangan (*izin ke mana / sakit apa*).
  - Lihat riwayat kehadiran sendiri & progres kehadiran bulan ini.

## Keamanan
Seluruh pembatasan peran, pencegahan absen ganda, validasi token QR 60 detik, dan privasi data ditegakkan di server Firebase melalui [`firestore.rules`](./firestore.rules).
