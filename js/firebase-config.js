// =====================================================================
// KONFIGURASI FIREBASE — ABSENSI ROSKO
// =====================================================================
// Ganti nilai di bawah ini dengan konfigurasi dari Firebase Console:
// 1. Buka https://console.firebase.google.com
// 2. Pilih project kamu -> klik ikon Gerigi (Project settings)
// 3. Scroll ke "Your apps" -> klik ikon Web (</>) untuk mendaftarkan web app
// 4. Salin isi "firebaseConfig" ke objek di bawah ini lalu simpan file ini.
// =====================================================================

export const firebaseConfig = {
  apiKey: "AIzaSyDgFsGNMtgzCJEVrcB7qaIxFa41NYUM7Ng",
  authDomain: "absensi-rosko.firebaseapp.com",
  projectId: "absensi-rosko",
  storageBucket: "absensi-rosko.firebasestorage.app",
  messagingSenderId: "798085492712",
  appId: "1:798085492712:web:94d6e961b13fc3d806be5d",
  measurementId: "G-876D7GDF5W"
};

/**
 * Mengecek apakah konfigurasi Firebase sudah diisi oleh pengguna.
 */
export function isFirebaseConfigured() {
  return (
    firebaseConfig.apiKey &&
    !firebaseConfig.apiKey.startsWith("GANTI_DENGAN_") &&
    firebaseConfig.projectId &&
    !firebaseConfig.projectId.startsWith("GANTI_DENGAN_")
  );
}
