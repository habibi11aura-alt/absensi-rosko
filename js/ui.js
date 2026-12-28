// =====================================================================
// UI HELPERS, NAVIGASI, MODAL & TOAST — ABSENSI ROSKO
// =====================================================================

export const ICONS = {
  calendar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
  qr: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v3h-3M14 20h7"/></svg>`,
  presensi: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M9 3h6v3H9z"/><path d="m9 13 2 2 4-4"/></svg>`,
  camera: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/><circle cx="12" cy="13" r="3"/></svg>`,
  users: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  recap: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h8M10 9H8"/></svg>`,
  history: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>`,
  user: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/></svg>`
};

export function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;

  const toast = document.createElement("div");
  toast.className = `toast ${type === "success" ? "toast-success" : type === "error" ? "toast-error" : ""}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transition = "opacity 0.25s ease";
    setTimeout(() => toast.remove(), 260);
  }, 3200);
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function getInitials(name) {
  const parts = String(name || "U").trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

// =====================================================================
// DAFTAR BAKU SEKOLAH KOTA SEMARANG (SMA / SMK / MA) + OPSI LAINNYA
// =====================================================================
export const SCHOOL_OTHER_VALUE = "__OTHER__";

export const SEMARANG_SCHOOL_GROUPS = [
  {
    label: "SMA Negeri Kota Semarang",
    items: Array.from({ length: 16 }, (_, i) => `SMAN ${i + 1} Semarang`)
  },
  {
    label: "SMK Negeri Kota Semarang",
    items: [
      ...Array.from({ length: 11 }, (_, i) => `SMKN ${i + 1} Semarang`),
      "SMKN Jawa Tengah"
    ]
  },
  {
    label: "Madrasah Aliyah Negeri (MAN)",
    items: ["MAN 1 Kota Semarang", "MAN 2 Kota Semarang"]
  },
  {
    label: "SMA / SMK / MA Swasta Semarang",
    items: [
      "SMA Islam Sultan Agung 1 Semarang",
      "SMA Islam Sultan Agung 3 Semarang",
      "SMA Islam Hidayatullah Semarang",
      "SMA Kesatrian 1 Semarang",
      "SMA Kesatrian 2 Semarang",
      "SMA Muhammadiyah 1 Semarang",
      "SMA Nasima Semarang",
      "SMA Teuku Umar Semarang",
      "SMA Institut Indonesia Semarang",
      "SMK Muhammadiyah 1 Semarang",
      "SMK Hidayah Semarang",
      "MA Al-Asror Semarang",
      "MA Al-Khoiriyyah Semarang",
      "MA Nurul Huda Semarang"
    ]
  }
];

const ALL_KNOWN_SCHOOLS = new Set(SEMARANG_SCHOOL_GROUPS.flatMap((g) => g.items));

/**
 * Mengembalikan HTML <option> lengkap untuk dropdown sekolah + "Lainnya".
 */
export function buildSchoolOptionsHtml(currentValue = "") {
  const clean = String(currentValue || "").trim();
  const isEmptyOrPlaceholder = !clean || clean.toLowerCase() === "belum diisi";
  const isKnown = !isEmptyOrPlaceholder && ALL_KNOWN_SCHOOLS.has(clean);
  const isCustom = !isEmptyOrPlaceholder && !isKnown;

  const groupsHtml = SEMARANG_SCHOOL_GROUPS.map(
    (g) => `
      <optgroup label="${escapeHtml(g.label)}">
        ${g.items
          .map(
            (name) =>
              `<option value="${escapeHtml(name)}" ${clean === name ? "selected" : ""}>${escapeHtml(name)}</option>`
          )
          .join("")}
      </optgroup>
    `
  ).join("");

  return `
    <option value="" ${isEmptyOrPlaceholder ? "selected" : ""}>-- Pilih Asal Sekolah --</option>
    ${groupsHtml}
    <option value="${SCHOOL_OTHER_VALUE}" ${isCustom ? "selected" : ""}>Lainnya (Ketik Nama Sekolah)</option>
  `;
}

/**
 * Menghubungkan dropdown sekolah dengan kotak ketik manual "Lainnya".
 * Mengembalikan helper { getValue(), reset() }.
 */
export function bindSchoolField({ selectId, customWrapId, customInputId, initialValue = "" }) {
  const sel = document.getElementById(selectId);
  const wrap = document.getElementById(customWrapId);
  const input = document.getElementById(customInputId);
  if (!sel || !wrap || !input) {
    return { getValue: () => "", reset: () => {} };
  }

  const cleanInit = String(initialValue || "").trim();
  const isEmptyOrPlaceholder = !cleanInit || cleanInit.toLowerCase() === "belum diisi";
  const isCustomInit = !isEmptyOrPlaceholder && !ALL_KNOWN_SCHOOLS.has(cleanInit);

  sel.innerHTML = buildSchoolOptionsHtml(cleanInit);
  input.value = isCustomInit ? cleanInit : "";

  const syncVisibility = () => {
    const showCustom = sel.value === SCHOOL_OTHER_VALUE;
    wrap.classList.toggle("hidden", !showCustom);
    input.required = showCustom;
    if (showCustom) {
      input.focus();
    }
  };

  // Sinkronisasi awal tanpa mencuri fokus
  const showCustomStart = sel.value === SCHOOL_OTHER_VALUE;
  wrap.classList.toggle("hidden", !showCustomStart);
  input.required = showCustomStart;

  sel.addEventListener("change", syncVisibility);

  return {
    getValue() {
      if (sel.value === SCHOOL_OTHER_VALUE) {
        return input.value.trim().replace(/\s+/g, " ");
      }
      return sel.value.trim();
    },
    reset() {
      sel.value = "";
      input.value = "";
      wrap.classList.add("hidden");
      input.required = false;
    }
  };
}

// =====================================================================
// DAFTAR DIVISI ROSKO PC. KOTA SEMARANG
// =====================================================================
export const ROSKO_DIVISI_LIST = [
  "BPH",
  "Kaderisasi",
  "Humas",
  "Media Iptek dan Jurnalistik",
  "Sapras dan Evaluasi",
  "Dakwah dan Dai",
  "Enterpreneur"
];

export function buildDivisiOptionsHtml(currentValue = "") {
  const clean = String(currentValue || "").trim();
  const isEmpty = !clean || clean.toLowerCase() === "belum diisi";
  return `
    <option value="" ${isEmpty ? "selected" : ""}>-- Pilih Divisi --</option>
    ${ROSKO_DIVISI_LIST.map(
      (d) => `<option value="${escapeHtml(d)}" ${clean === d ? "selected" : ""}>${escapeHtml(d)}</option>`
    ).join("")}
  `;
}

export function bindDivisiField({ selectId, initialValue = "" }) {
  const sel = document.getElementById(selectId);
  if (!sel) return { getValue: () => "", reset: () => {} };

  sel.innerHTML = buildDivisiOptionsHtml(initialValue);

  return {
    getValue() {
      return sel.value.trim();
    },
    reset() {
      sel.value = "";
    }
  };
}

// =====================================================================
// LAZY LOADER SCRIPT EKSTERNAL (AGAR LOADING AWAL DI HP SUPER CEPAT)
// =====================================================================
const loadedScriptPromises = new Map();

export function loadExternalScript(url) {
  if (loadedScriptPromises.has(url)) {
    return loadedScriptPromises.get(url);
  }
  const p = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loadedScriptPromises.delete(url);
      reject(new Error(`Gagal memuat library dari ${url}`));
    };
    document.head.appendChild(script);
  });
  loadedScriptPromises.set(url, p);
  return p;
}

// =====================================================================
// MODAL DIALOG & PENAMPIL FOTO SELFIE
// =====================================================================
let activeModalOnClose = null;

export function openModal({ title, bodyHtml, onClose = null }) {
  const backdrop = document.getElementById("app-modal-backdrop");
  const titleEl = document.getElementById("app-modal-title");
  const bodyEl = document.getElementById("app-modal-body");
  if (!backdrop || !titleEl || !bodyEl) return;

  activeModalOnClose = onClose;
  titleEl.textContent = title || "";
  bodyEl.innerHTML = bodyHtml || "";
  backdrop.classList.remove("hidden");
}

export function closeModal(triggerCancel = false) {
  const backdrop = document.getElementById("app-modal-backdrop");
  if (backdrop) backdrop.classList.add("hidden");
  const cb = activeModalOnClose;
  activeModalOnClose = null;
  if (triggerCancel && typeof cb === "function") {
    cb();
  }
}

export function openImageModal(src, title = "Foto Selfie") {
  openModal({
    title,
    bodyHtml: `
      <div style="text-align: center;">
        <img src="${src}" alt="${escapeHtml(title)}" style="width: 100%; max-width: 340px; border-radius: 16px; display:block; margin: 0 auto;" />
      </div>
    `
  });
}

// Bind penutupan modal sekali saja saat modul dimuat
document.getElementById("app-modal-close")?.addEventListener("click", () => closeModal(true));
document.getElementById("app-modal-backdrop")?.addEventListener("click", (e) => {
  if (e.target.id === "app-modal-backdrop") closeModal(true);
});

// =====================================================================
// NAVIGASI PERAN (ADMIN VS ANGGOTA — SESUAI MOCKUP GAMBAR 2 & 3)
// =====================================================================
export function getNavItemsForRole(role) {
  if (role === "admin") {
    return {
      sidebar: [
        { id: "pertemuan", label: "Pertemuan", icon: ICONS.calendar },
        { id: "qr", label: "Tampilkan QR", icon: ICONS.qr },
        { id: "anggota", label: "Anggota", icon: ICONS.users },
        { id: "rekap", label: "Rekap & Excel", icon: ICONS.recap },
        { id: "absen", label: "Absen Saya", icon: ICONS.presensi },
        { id: "riwayat", label: "Riwayat Saya", icon: ICONS.history },
        { id: "profil", label: "Profil", icon: ICONS.user }
      ],
      bottom: [
        { id: "pertemuan", label: "Pertemuan", icon: ICONS.calendar },
        { id: "absen", label: "Absen", icon: ICONS.presensi },
        { id: "qr", label: "Tampilkan QR", icon: ICONS.qr, fab: true },
        { id: "anggota", label: "Anggota", icon: ICONS.users },
        { id: "rekap", label: "Rekap", icon: ICONS.recap }
      ]
    };
  }

  // Anggota: super bersih — langsung Presensi, Riwayat, Profil (tanpa menu yang tidak perlu)
  return {
    sidebar: [
      { id: "absen", label: "Presensi", icon: ICONS.presensi },
      { id: "riwayat", label: "Riwayat", icon: ICONS.history },
      { id: "profil", label: "Profil", icon: ICONS.user }
    ],
    bottom: [
      { id: "absen", label: "Presensi", icon: ICONS.presensi },
      { id: "riwayat", label: "Riwayat", icon: ICONS.history },
      { id: "profil", label: "Profil", icon: ICONS.user }
    ]
  };
}

export function renderNavigation(profile, activeTab, onSelectTab) {
  const isAdmin = profile.role === "admin";
  const initials = getInitials(profile.nama);

  const brandText = isAdmin ? "ROSKO Admin" : "ABSENSI ROSKO";
  document.getElementById("sidebar-brand-title").textContent = brandText;
  document.getElementById("topbar-title").textContent = brandText;
  document.getElementById("topbar-subtitle").textContent = isAdmin
    ? "Pengurus PC. Kota Semarang"
    : "Rohis Indonesia PC. Kota Semarang";

  // Gunakan logo resmi ROSKO PC. Kota Semarang
  const logoImgHtml = `<img src="./assets/logo-rosko.jpg" alt="Logo ROSKO" class="nav-logo-img" />`;
  const sidebarLogo = document.getElementById("sidebar-logo-mark");
  const topbarLogo = document.getElementById("topbar-logo-mark");
  sidebarLogo.className = "app-logo-photo";
  topbarLogo.className = "app-logo-photo app-logo-photo-sm mobile-only";
  sidebarLogo.innerHTML = logoImgHtml;
  topbarLogo.innerHTML = logoImgHtml;

  document.getElementById("sidebar-avatar").textContent = initials;
  document.getElementById("topbar-avatar").textContent = initials;
  document.getElementById("sidebar-user-name").textContent = profile.nama;
  document.getElementById("sidebar-user-school").textContent = profile.sekolah;

  const roleText = isAdmin ? "Admin" : "Anggota";
  const roleClass = `role-badge ${isAdmin ? "role-admin" : "role-anggota"}`;
  const sidebarRoleBadge = document.getElementById("sidebar-role-badge");
  const topbarRoleBadge = document.getElementById("topbar-role-badge");
  sidebarRoleBadge.textContent = roleText;
  sidebarRoleBadge.className = roleClass;
  topbarRoleBadge.textContent = roleText;
  topbarRoleBadge.className = roleClass;

  const navConfig = getNavItemsForRole(profile.role);

  const sidebarNav = document.getElementById("sidebar-nav");
  sidebarNav.innerHTML = navConfig.sidebar
    .map(
      (item) => `
      <button type="button" class="sidebar-nav-item ${activeTab === item.id ? "active" : ""}" data-tab="${item.id}">
        ${item.icon}
        <span>${item.label}</span>
      </button>
    `
    )
    .join("");

  sidebarNav.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => onSelectTab(btn.dataset.tab));
  });

  const bottomNav = document.getElementById("bottom-nav");
  bottomNav.innerHTML = navConfig.bottom
    .map(
      (item) => `
      <button type="button" class="bottom-nav-item ${item.fab ? "nav-fab" : ""} ${activeTab === item.id ? "active" : ""}" data-tab="${item.id}">
        ${item.icon}
        <span>${item.label}</span>
      </button>
    `
    )
    .join("");

  bottomNav.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => onSelectTab(btn.dataset.tab));
  });
}
