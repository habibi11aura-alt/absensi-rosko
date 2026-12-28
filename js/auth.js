import {
  auth,
  db,
  isFirebaseConfigured,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp
} from "./firebase-app.js";

/**
 * Mengubah kode error Firebase menjadi pesan bahasa Indonesia yang mudah dipahami.
 */
export function translateAuthError(error) {
  const code = error?.code || "";
  switch (code) {
    case "auth/invalid-email":
      return "Format email tidak valid. Contoh yang benar: nama@email.com";
    case "auth/user-disabled":
      return "Akun ini telah dinonaktifkan. Hubungi admin ROSKO.";
    case "auth/user-not-found":
    case "auth/wrong-password":
    case "auth/invalid-credential":
      return "Email atau kata sandi salah. Periksa kembali dan coba lagi.";
    case "auth/email-already-in-use":
      return "Email ini sudah terdaftar. Silakan masuk (login) atau gunakan email lain.";
    case "auth/weak-password":
      return "Kata sandi terlalu lemah. Gunakan minimal 6 karakter.";
    case "auth/too-many-requests":
      return "Terlalu banyak percobaan gagal. Tunggu beberapa menit lalu coba lagi.";
    case "auth/network-request-failed":
      return "Koneksi internet bermasalah. Periksa jaringan kamu dan coba lagi.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Login Google dibatalkan. Silakan coba lagi.";
    case "auth/popup-blocked":
      return "Popup login Google diblokir oleh browser. Izinkan popup untuk situs ini lalu coba lagi.";
    case "auth/operation-not-allowed":
      return "Metode login ini belum diaktifkan di Firebase Authentication (aktifkan Email/Password dan Google).";
    case "auth/unauthorized-domain":
      return "Domain ini belum diizinkan di Firebase Authentication → Settings → Authorized domains.";
    case "permission-denied":
      return "Akses ditolak oleh Firestore Rules (permission-denied). Pastikan isi file firestore.rules sudah di-Publish di Firebase Console → Firestore Database → Rules.";
    case "unavailable":
    case "failed-precondition":
      return `Tidak bisa terhubung ke Firestore (${code}). Periksa koneksi internet kamu dan pastikan Firestore Database sudah aktif di Firebase Console.`;
    default:
      if (String(error?.message || "").toLowerCase().includes("client is offline")) {
        return "Firestore belum merespons (offline). Periksa koneksi internet kamu dan pastikan Firestore Database sudah dibuat di Firebase Console.";
      }
      return code ? `${error?.message || "Terjadi kesalahan."} (${code})` : error?.message || "Terjadi kesalahan. Silakan coba lagi.";
  }
}

function ensureConfigured() {
  if (!isFirebaseConfigured() || !auth || !db) {
    throw new Error(
      "Firebase belum dikonfigurasi. Isi file js/firebase-config.js terlebih dahulu."
    );
  }
}

/**
 * Login memakai email & kata sandi.
 */
export async function loginUser(email, password) {
  ensureConfigured();
  const cleanEmail = email.trim().toLowerCase();
  const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
  return cred.user;
}

let isRegistering = false;
let activeProfileDeliver = null;

function normalizeProfile(user, data) {
  return {
    uid: user.uid,
    nama: data.nama || "Pengguna",
    sekolah: data.sekolah || "-",
    divisi: data.divisi || "",
    email: data.email || user.email,
    role: data.role === "admin" ? "admin" : "anggota",
    aktif: data.aktif !== false
  };
}

/**
 * Login atau daftar memakai akun Google.
 * - Selalu menampilkan pilihan akun Google ("select_account") agar bisa memilih
 *   salah satu dari beberapa akun Google yang ada di browser/HP.
 * - Jika akun Google baru pertama kali masuk, otomatis dibuatkan profil di Firestore
 *   dengan role "anggota" lalu langsung masuk ke aplikasi tanpa menunggu lama.
 */
export async function loginWithGoogle() {
  ensureConfigured();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  isRegistering = true;
  try {
    const cred = await signInWithPopup(auth, provider);
    const user = cred.user;

    const userRef = doc(db, "users", user.uid);
    const snap = await getDoc(userRef);

    let profileData;
    if (!snap.exists()) {
      const rawName = (user.displayName || user.email?.split("@")[0] || "Anggota ROSKO").trim();
      const safeNama = rawName.length >= 2 ? rawName : "Anggota ROSKO";

      profileData = {
        nama: safeNama,
        sekolah: "Belum diisi",
        divisi: "Belum diisi",
        email: user.email,
        role: "anggota",
        aktif: true
      };

      await setDoc(userRef, {
        ...profileData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else {
      profileData = snap.data();
    }

    // Langsung kirim profil ke UI tanpa perlu menunggu ulang handshake onSnapshot
    activeProfileDeliver?.(user, normalizeProfile(user, profileData));
    return user;
  } finally {
    isRegistering = false;
  }
}

/**
 * Daftar akun baru.
 * KEAMANAN: Tidak menerima pilihan role. Semua akun baru otomatis role = "anggota".
 */
export async function registerMember({ nama, sekolah, divisi, email, password }) {
  ensureConfigured();
  const cleanNama = nama.trim();
  const cleanSekolah = sekolah.trim();
  const cleanDivisi = String(divisi || "").trim();
  const cleanEmail = email.trim().toLowerCase();

  if (cleanNama.length < 2) {
    throw new Error("Nama lengkap minimal 2 huruf.");
  }
  if (cleanSekolah.length < 2) {
    throw new Error("Asal sekolah minimal 2 huruf.");
  }
  if (cleanDivisi.length < 2) {
    throw new Error("Pilih divisi terlebih dahulu.");
  }
  if (password.length < 6) {
    throw new Error("Kata sandi minimal 6 karakter.");
  }

  isRegistering = true;
  try {
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
    const user = cred.user;

    const profileData = {
      nama: cleanNama,
      sekolah: cleanSekolah,
      divisi: cleanDivisi,
      email: user.email,
      role: "anggota",
      aktif: true
    };

    // Simpan profil di Firestore dengan role DIKUNCI ke "anggota"
    await setDoc(doc(db, "users", user.uid), {
      ...profileData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    activeProfileDeliver?.(user, normalizeProfile(user, profileData));
    return user;
  } finally {
    isRegistering = false;
  }
}

/**
 * Melengkapi profil jika akun sudah ada di Firebase Authentication
 * tetapi belum punya dokumen di koleksi Firestore "users".
 * Role tetap dikunci ke "anggota".
 */
export async function completeUserProfile({ nama, sekolah, divisi }) {
  ensureConfigured();
  const user = auth.currentUser;
  if (!user) throw new Error("Kamu belum login.");

  const cleanNama = nama.trim();
  const cleanSekolah = sekolah.trim();
  const cleanDivisi = String(divisi || "").trim();
  if (cleanNama.length < 2) throw new Error("Nama lengkap minimal 2 huruf.");
  if (cleanSekolah.length < 2) throw new Error("Asal sekolah minimal 2 huruf.");
  if (cleanDivisi.length < 2) throw new Error("Pilih divisi terlebih dahulu.");

  await setDoc(doc(db, "users", user.uid), {
    nama: cleanNama,
    sekolah: cleanSekolah,
    divisi: cleanDivisi,
    email: user.email,
    role: "anggota",
    aktif: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

/**
 * Memperbarui nama, sekolah & divisi milik sendiri.
 * TIDAK menyentuh field role, email, atau aktif (dibatasi juga oleh Firestore Rules).
 */
export async function updateOwnProfile({ nama, sekolah, divisi }) {
  ensureConfigured();
  const user = auth.currentUser;
  if (!user) throw new Error("Kamu belum login.");

  const cleanNama = nama.trim();
  const cleanSekolah = sekolah.trim();
  const cleanDivisi = String(divisi || "").trim();
  if (cleanNama.length < 2) throw new Error("Nama lengkap minimal 2 huruf.");
  if (cleanSekolah.length < 2) throw new Error("Asal sekolah minimal 2 huruf.");
  if (cleanDivisi.length < 2) throw new Error("Pilih divisi terlebih dahulu.");

  await updateDoc(doc(db, "users", user.uid), {
    nama: cleanNama,
    sekolah: cleanSekolah,
    divisi: cleanDivisi,
    updatedAt: serverTimestamp()
  });
}

/**
 * Mengirim email reset kata sandi.
 */
export async function resetPassword(email) {
  ensureConfigured();
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) throw new Error("Masukkan email terlebih dahulu.");
  await sendPasswordResetEmail(auth, cleanEmail);
}

/**
 * Logout dari akun saat ini.
 */
export async function logoutUser() {
  ensureConfigured();
  await signOut(auth);
}

/**
 * Memantau status login & perubahan dokumen profil/role di Firestore secara real-time.
 * Jadi ketika admin pertama diubah manual di Firebase Console, tampilan otomatis ikut berubah.
 */
export function subscribeAuthState(onChange) {
  if (!isFirebaseConfigured() || !auth || !db) {
    onChange({ status: "unconfigured", user: null, profile: null });
    return () => {};
  }

  let unsubscribeProfile = null;
  let profileTimeout = null;

  const clearProfileWatcher = () => {
    activeProfileDeliver = null;
    if (profileTimeout) {
      clearTimeout(profileTimeout);
      profileTimeout = null;
    }
    if (unsubscribeProfile) {
      unsubscribeProfile();
      unsubscribeProfile = null;
    }
  };

  const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
    clearProfileWatcher();

    if (!user) {
      onChange({ status: "signed-out", user: null, profile: null });
      return;
    }

    onChange({ status: "loading-profile", user, profile: null });

    let receivedFirstSnapshot = false;
    const markResolved = () => {
      receivedFirstSnapshot = true;
      if (profileTimeout) {
        clearTimeout(profileTimeout);
        profileTimeout = null;
      }
    };

    activeProfileDeliver = (deliveredUser, deliveredProfile) => {
      if (deliveredUser?.uid !== user.uid) return;
      markResolved();
      onChange({
        status: "signed-in",
        user: deliveredUser,
        profile: deliveredProfile
      });
    };

    profileTimeout = setTimeout(() => {
      if (!receivedFirstSnapshot) {
        onChange({
          status: "profile-error",
          user,
          profile: null,
          error:
            "Koneksi ke Firestore terlalu lama (>20 detik). Periksa koneksi internet kamu atau pastikan Firestore Database sudah aktif & Rules sudah di-Publish di Firebase Console."
        });
      }
    }, 20000);

    const userRef = doc(db, "users", user.uid);

    // Ambil sekali lewat getDoc agar login pertama langsung cepat tanpa menunggu stream
    if (!isRegistering) {
      getDoc(userRef)
        .then((snap) => {
          if (receivedFirstSnapshot) return;
          if (snap.exists()) {
            markResolved();
            onChange({
              status: "signed-in",
              user,
              profile: normalizeProfile(user, snap.data())
            });
          }
        })
        .catch(() => {
          // Error akan ditangani oleh listener onSnapshot di bawah
        });
    }

    unsubscribeProfile = onSnapshot(
      userRef,
      (snap) => {
        if (!snap.exists()) {
          if (isRegistering) return;
          markResolved();
          onChange({ status: "needs-profile", user, profile: null });
          return;
        }
        markResolved();
        onChange({
          status: "signed-in",
          user,
          profile: normalizeProfile(user, snap.data())
        });
      },
      (err) => {
        markResolved();
        console.error("[ROSKO] Error membaca profil Firestore:", err);
        onChange({
          status: "profile-error",
          user,
          profile: null,
          error: translateAuthError(err)
        });
      }
    );
  });

  return () => {
    clearProfileWatcher();
    unsubscribeAuth();
  };
}
