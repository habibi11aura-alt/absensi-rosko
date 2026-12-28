import { isFirebaseConfigured } from "./firebase-config.js";
import {
  loginUser,
  loginWithGoogle,
  registerMember,
  completeUserProfile,
  resetPassword,
  logoutUser,
  subscribeAuthState,
  translateAuthError
} from "./auth.js";
import { renderNavigation, showToast, bindSchoolField, bindDivisiField } from "./ui.js";
import {
  renderPresensiView,
  renderRiwayatView,
  renderProfilView,
  cleanupAnggotaMedia
} from "./views-anggota.js";
import {
  renderAdminPertemuanView,
  renderAdminQrView,
  renderAdminAnggotaView,
  renderAdminRekapView,
  cleanupAdminTimers
} from "./views-admin.js";

// =====================================================================
// TANGKAP PARAMETER QR/LINK PERTEMUAN DARI URL (?m=...&t=...)
// Disimpan sementara di sessionStorage agar tetap terbawa setelah login
// =====================================================================
const PENDING_QR_KEY = "rosko_pending_qr";

function captureQrFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const m = params.get("m");
  const t = params.get("t");
  if (m && t) {
    sessionStorage.setItem(PENDING_QR_KEY, JSON.stringify({ meetingId: m, token: t }));
    // Bersihkan query dari address bar tanpa reload
    const cleanUrl = `${window.location.origin}${window.location.pathname}`;
    window.history.replaceState({}, "", cleanUrl);
  }
}

function getPendingQr() {
  try {
    const raw = sessionStorage.getItem(PENDING_QR_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function clearPendingQr() {
  sessionStorage.removeItem(PENDING_QR_KEY);
}

captureQrFromUrl();

// =====================================================================
// DETEKSI BROWSER BAWAAN APLIKASI (WHATSAPP, INSTAGRAM, LINE, FB)
// Memberikan panduan otomatis sesuai jenis HP (Android vs iPhone)
// =====================================================================
function initInAppBrowserNotice() {
  const banner = document.getElementById("inapp-browser-banner");
  const msgEl = document.getElementById("inapp-banner-msg");
  if (!banner || !msgEl) return;

  const ua = navigator.userAgent || "";
  const isInApp =
    /WhatsApp|Instagram|FBAN|FBAV|FB_IAB|Line\/|TikTok|BytedanceWebview|Twitter/i.test(ua) ||
    /; wv\)/i.test(ua);

  if (!isInApp) return;

  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  msgEl.innerHTML = isIOS
    ? "Agar Login Google &amp; Kamera lancar, ketuk ikon <strong>kompas (Safari)</strong> di pojok kanan bawah untuk membuka di Safari."
    : "Agar Login Google &amp; Kamera lancar, ketuk <strong>titik tiga (⋮)</strong> di pojok kanan atas lalu pilih <strong>Buka di Chrome / Browser</strong>.";

  banner.classList.remove("hidden");

  document.getElementById("btn-inapp-copy")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast("Link berhasil disalin! Tempel di Chrome atau Safari.", "success");
    } catch {
      window.prompt("Salin link ini lalu buka di Chrome / Safari:", window.location.href);
    }
  });

  document.getElementById("btn-inapp-close")?.addEventListener("click", () => {
    banner.classList.add("hidden");
  });
}

initInAppBrowserNotice();

// =====================================================================
// REGISTRASI PWA SERVICE WORKER & PENANGKAP PROMPT INSTALL ANDROID
// =====================================================================
let deferredInstallPrompt = null;

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  window.roskoCanInstall = true;
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  window.roskoCanInstall = false;
  showToast("Aplikasi Absensi ROSKO terpasang di HP kamu!", "success");
});

window.roskoPromptInstall = async () => {
  if (!deferredInstallPrompt) return false;
  deferredInstallPrompt.prompt();
  const { outcome } = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  window.roskoCanInstall = false;
  return outcome === "accepted";
};

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // Abaikan jika browser tidak mengizinkan Service Worker
    });
  });
}

// =====================================================================
// STATE & LAYAR UTAMA
// =====================================================================
const state = {
  user: null,
  profile: null,
  activeTab: null
};

const screens = {
  loading: document.getElementById("screen-loading"),
  auth: document.getElementById("screen-auth"),
  complete: document.getElementById("screen-complete-profile"),
  app: document.getElementById("screen-app")
};

let loadingCancelTimer = null;

function showScreen(name) {
  Object.entries(screens).forEach(([key, el]) => {
    el.classList.toggle("hidden", key !== name);
  });

  const cancelBtn = document.getElementById("btn-loading-cancel");
  if (loadingCancelTimer) {
    clearTimeout(loadingCancelTimer);
    loadingCancelTimer = null;
  }
  if (cancelBtn) {
    cancelBtn.classList.add("hidden");
    if (name === "loading") {
      loadingCancelTimer = setTimeout(() => {
        cancelBtn.classList.remove("hidden");
      }, 4500);
    }
  }
}

document.getElementById("btn-loading-cancel")?.addEventListener("click", async () => {
  try {
    await logoutUser();
  } catch {
    // Abaikan jika belum login
  }
  showScreen("auth");
  showAuthView("login");
});

// =====================================================================
// AUTH VIEWS (LOGIN / DAFTAR / LUPA KATA SANDI)
// =====================================================================
const authViews = {
  login: document.getElementById("auth-view-login"),
  register: document.getElementById("auth-view-register"),
  reset: document.getElementById("auth-view-reset")
};

const authAlertEl = document.getElementById("auth-alert");

function setAuthAlert(message, type = "error") {
  if (!message) {
    authAlertEl.classList.add("hidden");
    authAlertEl.textContent = "";
    return;
  }
  authAlertEl.className = `alert alert-${type}`;
  authAlertEl.textContent = message;
  authAlertEl.classList.remove("hidden");
}

function showAuthView(viewName) {
  setAuthAlert(null);
  Object.entries(authViews).forEach(([key, el]) => {
    el.classList.toggle("hidden", key !== viewName);
  });
}

document.querySelectorAll(".input-toggle-pw").forEach((btn) => {
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.target);
    if (!input) return;
    input.type = input.type === "password" ? "text" : "password";
  });
});

document.getElementById("btn-goto-register")?.addEventListener("click", () => showAuthView("register"));
document.getElementById("btn-goto-reset")?.addEventListener("click", () => showAuthView("reset"));
document.getElementById("btn-goto-login-from-reg")?.addEventListener("click", () => showAuthView("login"));
document.getElementById("btn-goto-login-from-reset")?.addEventListener("click", () => showAuthView("login"));

// Form Login Email
document.getElementById("form-login")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  setAuthAlert(null);

  const email = document.getElementById("login-email").value;
  const password = document.getElementById("login-password").value;
  const btn = document.getElementById("btn-login-submit");

  if (!email.trim() || !password) {
    setAuthAlert("Isi email dan kata sandi terlebih dahulu.");
    return;
  }

  btn.disabled = true;
  btn.textContent = "Memproses...";
  try {
    await loginUser(email, password);
    showToast("Berhasil masuk!", "success");
  } catch (err) {
    setAuthAlert(translateAuthError(err), "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Masuk";
  }
});

// Login / Daftar Google (pilih akun lalu langsung masuk)
async function handleGoogleAuth(btn) {
  setAuthAlert(null);
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = "Menghubungkan ke Google...";
  try {
    await loginWithGoogle();
    showToast("Berhasil masuk dengan Google!", "success");
  } catch (err) {
    console.error("[ROSKO] Error login Google:", err);
    showScreen("auth");
    setAuthAlert(translateAuthError(err), "error");
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalHtml;
  }
}

document.getElementById("btn-google-login")?.addEventListener("click", (e) => {
  handleGoogleAuth(e.currentTarget);
});
document.getElementById("btn-google-register")?.addEventListener("click", (e) => {
  handleGoogleAuth(e.currentTarget);
});

// Inisialisasi dropdown sekolah & divisi pada Form Daftar & Form Lengkapi Profil
const registerSchoolField = bindSchoolField({
  selectId: "reg-sekolah-select",
  customWrapId: "reg-sekolah-custom-wrap",
  customInputId: "reg-sekolah-custom"
});
const registerDivisiField = bindDivisiField({
  selectId: "reg-divisi-select"
});

const completeSchoolField = bindSchoolField({
  selectId: "complete-sekolah-select",
  customWrapId: "complete-sekolah-custom-wrap",
  customInputId: "complete-sekolah-custom"
});
const completeDivisiField = bindDivisiField({
  selectId: "complete-divisi-select"
});

// Form Daftar Anggota
document.getElementById("form-register")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  setAuthAlert(null);

  const nama = document.getElementById("reg-nama").value;
  const sekolah = registerSchoolField.getValue();
  const divisi = registerDivisiField.getValue();
  const email = document.getElementById("reg-email").value;
  const password = document.getElementById("reg-password").value;
  const confirmPw = document.getElementById("reg-password-confirm").value;
  const btn = document.getElementById("btn-register-submit");

  if (!nama.trim() || !sekolah || !divisi || !email.trim() || !password) {
    setAuthAlert("Semua kolom wajib diisi (termasuk Asal Sekolah dan Divisi).");
    return;
  }
  if (password !== confirmPw) {
    setAuthAlert("Konfirmasi kata sandi tidak cocok.");
    return;
  }

  btn.disabled = true;
  btn.textContent = "Mendaftarkan...";
  try {
    await registerMember({ nama, sekolah, divisi, email, password });
    showToast("Pendaftaran berhasil! Selamat datang di ROSKO.", "success");
    e.target.reset();
    registerSchoolField.reset();
    registerDivisiField.reset();
  } catch (err) {
    console.error("[ROSKO] Error pendaftaran:", err);
    showScreen("auth");
    setAuthAlert(translateAuthError(err), "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Daftar Sekarang";
  }
});

// Form Reset Kata Sandi
document.getElementById("form-reset")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  setAuthAlert(null);

  const email = document.getElementById("reset-email").value;
  const btn = document.getElementById("btn-reset-submit");

  btn.disabled = true;
  btn.textContent = "Mengirim...";
  try {
    await resetPassword(email);
    setAuthAlert(
      "Tautan reset kata sandi sudah dikirim. Cek kotak masuk atau folder Spam di email kamu.",
      "success"
    );
  } catch (err) {
    setAuthAlert(translateAuthError(err), "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Kirim Tautan Reset";
  }
});

// Form Lengkapi Profil
document.getElementById("form-complete-profile")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const alertEl = document.getElementById("complete-alert");
  alertEl.classList.add("hidden");

  const nama = document.getElementById("complete-nama").value;
  const sekolah = completeSchoolField.getValue();
  const divisi = completeDivisiField.getValue();
  const btn = document.getElementById("btn-complete-submit");

  if (!sekolah || sekolah.length < 2) {
    alertEl.className = "alert alert-error";
    alertEl.textContent = "Pilih atau ketik asal sekolah terlebih dahulu.";
    alertEl.classList.remove("hidden");
    return;
  }
  if (!divisi) {
    alertEl.className = "alert alert-error";
    alertEl.textContent = "Pilih divisi terlebih dahulu.";
    alertEl.classList.remove("hidden");
    return;
  }

  btn.disabled = true;
  btn.textContent = "Menyimpan...";
  try {
    await completeUserProfile({ nama, sekolah, divisi });
    showToast("Profil berhasil disimpan!", "success");
  } catch (err) {
    alertEl.className = "alert alert-error";
    alertEl.textContent = translateAuthError(err);
    alertEl.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Simpan Profil";
  }
});

document.getElementById("btn-complete-logout")?.addEventListener("click", () => logoutUser());
document.getElementById("btn-sidebar-logout")?.addEventListener("click", async () => {
  await cleanupAnggotaMedia();
  cleanupAdminTimers();
  await logoutUser();
  showToast("Kamu sudah keluar.", "info");
});
document.getElementById("btn-topbar-profile")?.addEventListener("click", () => {
  selectTab("profil");
});

// =====================================================================
// ROUTING HALAMAN AKTIF
// =====================================================================
function getDefaultTab(role) {
  // Jika pengguna membuka dari scan QR/link pertemuan, langsung arahkan ke Presensi/Absen
  if (getPendingQr()) return "absen";
  return role === "admin" ? "pertemuan" : "absen";
}

function getAllowedTabs(role) {
  if (role === "admin") {
    return ["pertemuan", "qr", "anggota", "rekap", "absen", "riwayat", "profil"];
  }
  return ["absen", "riwayat", "profil"];
}

async function selectTab(tabId) {
  if (!state.profile) return;
  await cleanupAnggotaMedia();
  cleanupAdminTimers();

  const allowed = getAllowedTabs(state.profile.role);
  state.activeTab = allowed.includes(tabId) ? tabId : getDefaultTab(state.profile.role);

  renderNavigation(state.profile, state.activeTab, selectTab);
  const container = document.getElementById("app-content");

  switch (state.activeTab) {
    case "pertemuan":
      await renderAdminPertemuanView(container, state.profile, selectTab);
      break;
    case "qr":
      await renderAdminQrView(container, state.profile, selectTab);
      break;
    case "anggota":
      await renderAdminAnggotaView(container, state.profile);
      break;
    case "rekap":
      await renderAdminRekapView(container);
      break;
    case "absen":
      await renderPresensiView(container, state.profile, getPendingQr(), clearPendingQr);
      break;
    case "riwayat":
      await renderRiwayatView(container, state.profile);
      break;
    case "profil":
      await renderProfilView(container, state.profile);
      break;
  }

  window.scrollTo({ top: 0, behavior: "smooth" });
}

// =====================================================================
// INISIALISASI AUTH & ROLE REAL-TIME
// =====================================================================
if (!isFirebaseConfigured()) {
  document.getElementById("config-warning")?.classList.remove("hidden");
}

subscribeAuthState(async (authState) => {
  switch (authState.status) {
    case "unconfigured":
      state.user = null;
      state.profile = null;
      showScreen("auth");
      showAuthView("login");
      break;

    case "signed-out":
      await cleanupAnggotaMedia();
      cleanupAdminTimers();
      state.user = null;
      state.profile = null;
      state.activeTab = null;
      showScreen("auth");
      showAuthView("login");
      break;

    case "loading-profile":
      document.getElementById("loading-text").textContent = "Memeriksa akun...";
      showScreen("loading");
      break;

    case "needs-profile": {
      state.user = authState.user;
      state.profile = null;
      const nameInput = document.getElementById("complete-nama");
      if (nameInput) nameInput.value = authState.user?.displayName || "";
      completeSchoolField.reset();
      completeDivisiField.reset();
      showScreen("complete");
      break;
    }

    case "profile-error":
      state.user = authState.user;
      state.profile = null;
      showScreen("auth");
      showAuthView("login");
      setAuthAlert(authState.error || "Gagal membaca profil dari Firestore.", "error");
      break;

    case "signed-in": {
      const prevRole = state.profile?.role;
      const prevSchool = state.profile?.sekolah;
      const prevDivisi = state.profile?.divisi;
      state.user = authState.user;
      state.profile = authState.profile;

      if (!state.profile.aktif) {
        await logoutUser();
        showScreen("auth");
        showAuthView("login");
        setAuthAlert("Akun kamu sedang dinonaktifkan oleh admin ROSKO.", "error");
        return;
      }

      showScreen("app");

      if (!state.activeTab || prevRole !== state.profile.role) {
        if (prevRole && prevRole !== state.profile.role) {
          showToast(
            `Peran akun diperbarui menjadi ${state.profile.role === "admin" ? "Admin" : "Anggota"}!`,
            "success"
          );
        }
        await selectTab(getDefaultTab(state.profile.role));
      } else if (
        (prevSchool !== state.profile.sekolah || prevDivisi !== state.profile.divisi) &&
        state.activeTab === "absen"
      ) {
        // Setelah anggota selesai isi Asal Sekolah & Divisi, langsung masuk tampilan Presensi
        await selectTab("absen");
      } else {
        // Perbarui header/sidebar tanpa mengganggu kamera/timer aktif
        renderNavigation(state.profile, state.activeTab, selectTab);
      }
      break;
    }
  }
});
