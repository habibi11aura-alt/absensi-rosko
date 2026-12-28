import {
  listAllMeetings,
  getMeetingById,
  listMyAttendance,
  getMyMeetingAttendance,
  submitSelfAttendance,
  submitSelfExcuse,
  subscribeOpenMeetings,
  formatTanggalLengkap,
  formatTanggalPendek,
  formatWaktuTimestamp,
  isMeetingEffectivelyClosed,
  getAutoCloseMillis,
  formatAutoCloseLabel,
  getCurrentMonthKey,
  formatNamaBulan
} from "./data.js";
import { updateOwnProfile, logoutUser, translateAuthError } from "./auth.js";
import { escapeHtml, getInitials, showToast, openModal, closeModal, openImageModal, loadExternalScript, bindSchoolField, bindDivisiField } from "./ui.js";

// Penyimpan resource kamera/scanner & listener real-time agar bersih saat pindah halaman
let activeCameraStream = null;
let activeQrScanner = null;
let activeOpenMeetingsUnsub = null;
let activeAutoCloseTimeout = null;

export async function cleanupAnggotaMedia() {
  if (activeAutoCloseTimeout) {
    clearTimeout(activeAutoCloseTimeout);
    activeAutoCloseTimeout = null;
  }
  if (activeOpenMeetingsUnsub) {
    activeOpenMeetingsUnsub();
    activeOpenMeetingsUnsub = null;
  }
  if (activeCameraStream) {
    activeCameraStream.getTracks().forEach((t) => t.stop());
    activeCameraStream = null;
  }
  if (activeQrScanner) {
    try {
      if (activeQrScanner.isScanning) {
        await activeQrScanner.stop();
      }
      activeQrScanner.clear();
    } catch {
      // Abaikan error saat menutup scanner
    }
    activeQrScanner = null;
  }
}

async function stopCamerasOnly() {
  if (activeCameraStream) {
    activeCameraStream.getTracks().forEach((t) => t.stop());
    activeCameraStream = null;
  }
  if (activeQrScanner) {
    try {
      if (activeQrScanner.isScanning) {
        await activeQrScanner.stop();
      }
      activeQrScanner.clear();
    } catch {
      // Abaikan error saat menutup scanner
    }
    activeQrScanner = null;
  }
}

const WELCOME_GREETING = "Selamat datang!";

/**
 * Mengekstrak meetingId (m) dan token (t) dari hasil scan QR (berupa URL atau format ROSKO|m|t).
 */
export function parseQrPayload(rawText) {
  if (!rawText) return null;
  const text = String(rawText).trim();

  try {
    const url = new URL(text);
    const m = url.searchParams.get("m");
    const t = url.searchParams.get("t");
    if (m && t) return { meetingId: m, token: t };
  } catch {
    // Bukan URL penuh, coba format query atau pemisah pipa
  }

  if (text.includes("m=") && text.includes("t=")) {
    const qs = text.includes("?") ? text.split("?")[1] : text;
    const params = new URLSearchParams(qs);
    const m = params.get("m");
    const t = params.get("t");
    if (m && t) return { meetingId: m, token: t };
  }

  if (text.startsWith("ROSKO|")) {
    const [, m, t] = text.split("|");
    if (m && t) return { meetingId: m, token: t };
  }

  return null;
}

/**
 * Mengambil foto persegi terkompresi (JPEG ringan ~12-25 KB) dari video kamera.
 */
function captureSelfieFromVideo(videoEl) {
  const vw = videoEl.videoWidth || 480;
  const vh = videoEl.videoHeight || 480;
  const side = Math.min(vw, vh);
  const sx = (vw - side) / 2;
  const sy = (vh - side) / 2;

  const size = 320;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  // Balik horizontal agar sesuai pratinjau cermin selfie
  ctx.translate(size, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(videoEl, sx, sy, side, side, 0, 0, size, size);

  return canvas.toDataURL("image/jpeg", 0.68);
}

/**
 * Menghitung ringkasan kehadiran bulan berjalan untuk kartu bawah (sesuai Gambar 3).
 */
function computeMonthlySummary(meetings, myRecords) {
  const monthKey = getCurrentMonthKey();
  const monthMeetings = meetings.filter(
    (m) => (m.monthKey || (m.tanggal || "").slice(0, 7)) === monthKey
  );
  const recordMap = new Map(myRecords.map((r) => [r.meetingId, r]));

  let hadir = 0;
  let izin = 0;
  let sakit = 0;
  let alpa = 0;
  let sisa = 0;

  for (const m of monthMeetings) {
    const rec = recordMap.get(m.id);
    if (rec?.status === "H") hadir++;
    else if (rec?.status === "I") izin++;
    else if (rec?.status === "S") sakit++;
    else if (rec?.status === "A" || isMeetingEffectivelyClosed(m)) alpa++;
    else sisa++;
  }

  const total = monthMeetings.length;
  const pct = total > 0 ? Math.round((hadir / total) * 100) : 0;

  return { monthKey, total, hadir, izin, sakit, alpa, sisa, pct };
}

function renderMonthlyProgressCard(summary) {
  const detailParts = [`${summary.hadir} Sesi Hadir`];
  if (summary.sisa > 0) detailParts.push(`${summary.sisa} Sesi Berjalan`);
  if (summary.izin > 0) detailParts.push(`${summary.izin} Izin`);
  if (summary.sakit > 0) detailParts.push(`${summary.sakit} Sakit`);
  if (summary.alpa > 0) detailParts.push(`${summary.alpa} Alpa`);

  return `
    <div class="progress-card">
      <div class="progress-card-top">
        <span class="progress-label">Kehadiran bulan ini</span>
        <span class="progress-stat">${summary.hadir} dari ${summary.total} (${summary.pct}%)</span>
      </div>
      <div class="progress-track">
        <div class="progress-fill" style="width: ${summary.pct}%"></div>
      </div>
      <div class="progress-sub">${detailParts.join(" • ")}</div>
    </div>
  `;
}

// =====================================================================
// HALAMAN PRESENSI (ANGGOTA & MENU ABSEN ADMIN — SESUAI MOCKUP GAMBAR 3)
// =====================================================================
export async function renderPresensiView(container, profile, pendingQr, onClearPendingQr) {
  await cleanupAnggotaMedia();

  const firstName = escapeHtml(profile.nama.split(/\s+/)[0]);
  const initials = getInitials(profile.nama);
  const greeting = WELCOME_GREETING;
  const needsSchool =
    !profile.sekolah || profile.sekolah.trim().toLowerCase() === "belum diisi";
  const needsDivisi =
    !profile.divisi || profile.divisi.trim().toLowerCase() === "belum diisi";

  // Jika anggota baru masuk via Google atau belum melengkapi Sekolah & Divisi, minta lengkapi sekali dulu
  if (needsSchool || needsDivisi) {
    container.innerHTML = `
      <div class="presensi-wrap">
        <div class="presensi-greeting">
          <div>
            <h1 class="presensi-hello">Halo, ${firstName}</h1>
            <p class="presensi-sub">${greeting} Lengkapi data sekolah dan divisi dulu sebelum presensi.</p>
          </div>
          <div class="avatar-ring">${escapeHtml(initials)}</div>
        </div>

        <form id="form-quick-school" class="card card-accent-left" novalidate>
          <h2 class="card-title">Lengkapi Data Anggota</h2>
          <p class="card-desc" style="margin-bottom: 16px;">
            Cukup diisi sekali agar nama, sekolah, dan divisimu muncul rapi di rekap absensi ROSKO.
          </p>
          <div id="quick-school-alert" class="alert alert-error hidden" role="alert"></div>
          <div class="form-group">
            <label for="quick-nama">Nama Lengkap</label>
            <div class="input-wrap">
              <input id="quick-nama" type="text" value="${escapeHtml(profile.nama)}" required />
            </div>
          </div>
          <div class="form-group">
            <label for="quick-sekolah-select">Asal Sekolah</label>
            <div class="input-wrap">
              <select id="quick-sekolah-select" class="form-select" required></select>
            </div>
            <div id="quick-sekolah-custom-wrap" class="school-custom-wrap hidden">
              <div class="input-wrap">
                <input
                  id="quick-sekolah-custom"
                  type="text"
                  placeholder="Ketik nama sekolah (contoh: SMA ... Semarang)"
                />
              </div>
            </div>
          </div>
          <div class="form-group">
            <label for="quick-divisi-select">Divisi</label>
            <div class="input-wrap">
              <select id="quick-divisi-select" class="form-select" required></select>
            </div>
          </div>
          <button type="submit" id="btn-quick-school" class="btn btn-primary btn-block">
            Simpan &amp; Lanjut Presensi
          </button>
        </form>
      </div>
    `;

    const quickSchoolField = bindSchoolField({
      selectId: "quick-sekolah-select",
      customWrapId: "quick-sekolah-custom-wrap",
      customInputId: "quick-sekolah-custom",
      initialValue: needsSchool ? "" : profile.sekolah
    });
    const quickDivisiField = bindDivisiField({
      selectId: "quick-divisi-select",
      initialValue: needsDivisi ? "" : profile.divisi
    });

    document.getElementById("form-quick-school")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const nama = document.getElementById("quick-nama").value.trim();
      const sekolah = quickSchoolField.getValue();
      const divisi = quickDivisiField.getValue();
      const btn = document.getElementById("btn-quick-school");
      const alertEl = document.getElementById("quick-school-alert");

      const showErr = (msg) => {
        if (alertEl) {
          alertEl.textContent = msg;
          alertEl.classList.remove("hidden");
        }
        showToast(msg, "error");
      };

      if (alertEl) alertEl.classList.add("hidden");
      if (nama.length < 2) {
        showErr("Nama lengkap minimal 2 huruf.");
        return;
      }
      if (sekolah.length < 2) {
        showErr("Pilih atau ketik asal sekolah terlebih dahulu.");
        return;
      }
      if (!divisi) {
        showErr("Pilih divisi terlebih dahulu.");
        return;
      }

      btn.disabled = true;
      btn.textContent = "Menyimpan...";
      try {
        await updateOwnProfile({ nama, sekolah, divisi });
        profile.nama = nama;
        profile.sekolah = sekolah;
        profile.divisi = divisi;
        showToast("Data profil tersimpan!", "success");
        // Langsung lanjut ke halaman Presensi tanpa menunggu polling onSnapshot
        await renderPresensiView(container, profile, pendingQr, onClearPendingQr);
      } catch (err) {
        console.error("[ROSKO] Error simpan profil:", err);
        showErr(translateAuthError(err));
        btn.disabled = false;
        btn.textContent = "Simpan & Lanjut Presensi";
      }
    });
    return;
  }

  container.innerHTML = `
    <div class="loading-inline">
      <div class="spinner"></div>
      <p>Memuat jadwal presensi...</p>
    </div>
  `;

  let meetings = [];
  let myRecords = [];
  try {
    [meetings, myRecords] = await Promise.all([
      listAllMeetings(),
      listMyAttendance(profile.uid)
    ]);
  } catch (err) {
    container.innerHTML = `
      <div class="card">
        <div class="alert alert-error">${escapeHtml(translateAuthError(err))}</div>
      </div>
    `;
    return;
  }

  const summary = computeMonthlySummary(meetings, myRecords);

  // State lokal untuk sesi presensi saat ini
  let scannedMeeting = null;
  let scannedToken = null;
  let existingRecord = null;
  let qrErrorMsg = "";

  // Jika pengguna datang dari scan QR / link pertemuan (?m=...&t=...)
  if (pendingQr?.meetingId && pendingQr?.token) {
    const found =
      meetings.find((m) => m.id === pendingQr.meetingId) ||
      (await getMeetingById(pendingQr.meetingId));

    if (!found) {
      qrErrorMsg = "Pertemuan dari QR/link tersebut tidak ditemukan.";
      onClearPendingQr?.();
    } else {
      scannedMeeting = found;
      scannedToken = pendingQr.token;
      existingRecord = await getMyMeetingAttendance(found.id, profile.uid);
      if (isMeetingEffectivelyClosed(found) && !existingRecord) {
        qrErrorMsg = "Waktu absensi pertemuan ini sudah berakhir / ditutup.";
      }
    }
  }

  // Pertemuan terbuka terbaru (belum ditutup manual maupun otomatis)
  const openMeeting = meetings.find((m) => !isMeetingEffectivelyClosed(m)) || null;

  // Jika belum scan QR tapi sudah pernah absen di pertemuan terbuka hari ini, langsung tampilkan status selesai
  if (!scannedMeeting && openMeeting) {
    const alreadyOpen = await getMyMeetingAttendance(openMeeting.id, profile.uid);
    if (alreadyOpen) {
      scannedMeeting = openMeeting;
      existingRecord = alreadyOpen;
    }
  }

  async function renderState() {
    await stopCamerasOnly();

    const activeMeeting = scannedMeeting || openMeeting;
    const activeClosed = activeMeeting ? isMeetingEffectivelyClosed(activeMeeting) : true;
    const isQrReady = Boolean(
      scannedMeeting && scannedToken && !isMeetingEffectivelyClosed(scannedMeeting) && !existingRecord
    );

    const subText = existingRecord
      ? "Terima kasih! Kehadiran kamu sudah tercatat."
      : isQrReady
        ? `${greeting} Silakan ambil foto untuk presensi.`
        : `${greeting} Scan QR pertemuan untuk melakukan presensi.`;

    let meetingCardHtml = "";
    if (activeMeeting) {
      const autoCloseLabel = formatAutoCloseLabel(activeMeeting);
      meetingCardHtml = `
        <div class="meeting-hero-card">
          <div class="meeting-hero-title">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
            </svg>
            <span>${escapeHtml(activeMeeting.judul)}</span>
          </div>
          <div class="meeting-meta-line">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>
            </svg>
            <span>${escapeHtml(formatTanggalLengkap(activeMeeting.tanggal))} • ${escapeHtml(activeMeeting.waktu || "08.00 WIB")}${
              autoCloseLabel ? ` (Batas ${escapeHtml(autoCloseLabel)})` : ""
            }</span>
          </div>
          <div class="meeting-meta-line">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>
            </svg>
            <span>${escapeHtml(activeMeeting.lokasi || "ROSKO")}</span>
          </div>
          ${existingRecord
          ? `<div class="qr-status-pill pill-ok">✓ Sudah tercatat (${existingRecord.status === "H" ? "Hadir" : existingRecord.status === "I" ? "Izin" : existingRecord.status === "S" ? "Sakit" : "Alpa"})</div>`
          : isQrReady
            ? `<div class="qr-status-pill pill-ok">✓ QR berhasil dipindai</div>`
            : !activeClosed
              ? `<div class="qr-status-pill pill-wait">Menunggu scan QR pertemuan</div>`
              : `<div class="qr-status-pill pill-closed">Waktu absensi sudah berakhir / ditutup</div>`
        }
        </div>
      `;
    } else {
      meetingCardHtml = `
        <div class="meeting-hero-card">
          <div class="meeting-hero-title">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
            </svg>
            <span>Belum Ada Pertemuan Aktif</span>
          </div>
          <p class="card-desc" style="margin-top: 6px;">
            Tunggu admin membuka pertemuan atau scan QR / buka link yang dibagikan admin.
          </p>
        </div>
      `;
    }

    let actionAreaHtml = "";
    if (existingRecord) {
      const statusLabel =
        existingRecord.status === "H"
          ? "Hadir"
          : existingRecord.status === "I"
            ? "Izin"
            : existingRecord.status === "S"
              ? "Sakit"
              : "Alpa";

      actionAreaHtml = `
        <div class="attended-done-card">
          <div class="done-check-circle">✓</div>
          <h2>Presensi Terkonfirmasi!</h2>
          <p>
            Status kamu pada <strong>${escapeHtml(scannedMeeting.judul)}</strong> sudah otomatis tercatat sebagai
            <strong>${statusLabel}</strong>${existingRecord.createdAt ? ` pada ${escapeHtml(formatWaktuTimestamp(existingRecord.createdAt))}` : ""
        }.
          </p>
          ${existingRecord.keterangan
          ? `<p class="done-note">Keterangan: ${escapeHtml(existingRecord.keterangan)}</p>`
          : ""
        }
          ${existingRecord.selfieData
          ? `<img src="${existingRecord.selfieData}" alt="Foto Selfie Presensi" class="done-selfie-thumb" id="img-done-selfie" />`
          : ""
        }
          <p style="margin-top: 12px; font-size: 0.82rem; color: var(--text-muted);">
            Data kamu sudah langsung masuk ke daftar kehadiran Admin ROSKO.
          </p>
        </div>
      `;
    } else if (isQrReady) {
      // Tampilan persis Gambar 3: Verifikasi Kehadiran + Bingkai Wajah + Ambil foto & Hadir
      actionAreaHtml = `
        <section class="verify-section">
          <h2 class="verify-title">Verifikasi Kehadiran</h2>
          <p class="verify-sub">Posisikan wajah &amp; latar lokasi acara di dalam bingkai, lalu tekan Hadir</p>

          <div class="selfie-frame-wrap">
            <div class="selfie-box">
              <video id="selfie-video" autoplay playsinline muted></video>
              <div class="selfie-corner tl"></div>
              <div class="selfie-corner tr"></div>
              <div class="selfie-corner bl"></div>
              <div class="selfie-corner br"></div>
              <div class="selfie-oval"></div>
              <div id="selfie-fallback" class="selfie-fallback hidden">
                <p id="selfie-fallback-text">Mengaktifkan kamera depan...</p>
                <button type="button" id="btn-retry-camera" class="btn btn-secondary btn-sm">Aktifkan Kamera</button>
              </div>
            </div>
            <div id="camera-status-pill" class="camera-pill">Menyalakan kamera...</div>
          </div>

          <div id="selfie-submit-error" class="alert alert-error hidden" role="alert"></div>

          <button type="button" id="btn-take-hadir" class="btn btn-primary btn-block btn-hadir" disabled>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" width="21" height="21">
              <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/>
              <circle cx="12" cy="13" r="3"/>
            </svg>
            <span>Ambil foto &amp; Hadir</span>
          </button>

          <div style="display:flex; gap:8px; margin-top:8px;">
            <button type="button" id="btn-rescan-qr" class="btn btn-ghost btn-sm" style="flex:1;">
              Scan Ulang QR
            </button>
            <button type="button" id="btn-self-excuse" class="btn btn-secondary btn-sm" style="flex:1;">
              Ajukan Izin / Sakit
            </button>
          </div>
        </section>
      `;
    } else {
      // Belum scan QR -> tombol Scan QR untuk Hadir + tombol Ajukan Izin/Sakit jika berhalangan
      actionAreaHtml = `
        <section class="verify-section">
          <h2 class="verify-title">Presensi Pertemuan</h2>
          <p class="verify-sub">Scan QR dari admin untuk hadir, atau ajukan Izin/Sakit jika berhalangan</p>

          <div id="qr-reader-container" class="qr-reader-box hidden">
            <div id="qr-reader"></div>
            <button type="button" id="btn-stop-qr" class="btn btn-secondary btn-sm btn-block" style="margin-top: 10px;">
              Tutup Kamera Scanner
            </button>
          </div>

          <div id="qr-start-box">
            <button type="button" id="btn-start-qr" class="btn btn-primary btn-block btn-hadir">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" width="21" height="21">
                <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
                <rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v3h-3M14 20h7"/>
              </svg>
              <span>Scan QR (Kamera)</span>
            </button>

            <input id="qr-gallery-input" type="file" accept="image/*" class="hidden" />
            <div id="qr-file-scanner" class="hidden"></div>
            <button type="button" id="btn-scan-qr-gallery" class="btn btn-secondary btn-block" style="margin-top: 10px;">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="19" height="19">
                <rect x="3" y="3" width="18" height="18" rx="2.5"/>
                <circle cx="8.5" cy="8.5" r="1.5"/>
                <path d="m21 15-5-5L5 21"/>
              </svg>
              <span>Scan QR dari Galeri / Gambar</span>
            </button>

            ${openMeeting
          ? `<button type="button" id="btn-self-excuse" class="btn btn-secondary btn-block" style="margin-top: 10px;">
                    Berhalangan? Ajukan Izin / Sakit
                  </button>`
          : ""
        }
            ${profile.role === "admin" && openMeeting
          ? `<button type="button" id="btn-admin-self-absen" class="btn btn-ghost btn-block" style="margin-top: 6px;">
                    Ambil Selfie &amp; Hadir Langsung (Admin)
                  </button>`
          : ""
        }
          </div>
        </section>
      `;
    }

    container.innerHTML = `
      <div class="presensi-wrap">
        <div class="presensi-greeting">
          <div>
            <h1 class="presensi-hello">Halo, ${firstName}</h1>
            <p class="presensi-sub">${escapeHtml(subText)}</p>
          </div>
          <div class="avatar-ring">${escapeHtml(initials)}</div>
        </div>

        ${qrErrorMsg ? `<div class="alert alert-error">${escapeHtml(qrErrorMsg)}</div>` : ""}

        ${meetingCardHtml}
        ${actionAreaHtml}
        ${renderMonthlyProgressCard(summary)}
      </div>
    `;

    // Bind klik selfie preview jika sudah hadir
    document.getElementById("img-done-selfie")?.addEventListener("click", (e) => {
      openImageModal(e.currentTarget.src, `Selfie — ${profile.nama}`);
    });

    // Helper buka modal Ajukan Izin / Sakit (bisa dipakai dari layar utama maupun setelah scan QR)
    const bindExcuseButton = (targetMeeting) => {
      document.getElementById("btn-self-excuse")?.addEventListener("click", () => {
        if (!targetMeeting) return;
        openModal({
          title: `Ajukan Izin / Sakit — ${targetMeeting.judul}`,
          bodyHtml: `
            <form id="form-self-excuse" novalidate>
              <div class="form-group">
                <label for="excuse-status">Pilih Status</label>
                <div class="input-wrap">
                  <select id="excuse-status" class="status-select status-select-I" style="width:100%; height:46px;">
                    <option value="I">[I] Izin</option>
                    <option value="S">[S] Sakit</option>
                  </select>
                </div>
              </div>
              <div class="form-group">
                <label for="excuse-note" id="excuse-note-label">Izin ke mana / apa alasannya?</label>
                <div class="input-wrap">
                  <input
                    id="excuse-note"
                    type="text"
                    placeholder="Contoh: Acara keluarga, Lomba sekolah, dll."
                    required
                  />
                </div>
              </div>
              <div id="excuse-alert" class="alert alert-error hidden" role="alert"></div>
              <button type="submit" id="btn-excuse-submit" class="btn btn-primary btn-block">
                Kirim Keterangan
              </button>
            </form>
          `
        });

        const selStatus = document.getElementById("excuse-status");
        const noteLabel = document.getElementById("excuse-note-label");
        const noteInput = document.getElementById("excuse-note");
        selStatus?.addEventListener("change", () => {
          const isSakit = selStatus.value === "S";
          selStatus.className = `status-select ${isSakit ? "status-select-S" : "status-select-I"}`;
          if (noteLabel) {
            noteLabel.textContent = isSakit ? "Sakit apa?" : "Izin ke mana / apa alasannya?";
          }
          if (noteInput) {
            noteInput.placeholder = isSakit
              ? "Contoh: Demam, Flu, Pusing, dll."
              : "Contoh: Acara keluarga, Lomba sekolah, dll.";
          }
        });

        document.getElementById("form-self-excuse")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const status = selStatus.value;
          const keterangan = noteInput.value.trim();
          const btnSubmit = document.getElementById("btn-excuse-submit");
          const alertBox = document.getElementById("excuse-alert");
          alertBox?.classList.add("hidden");

          if (keterangan.length < 3) {
            if (alertBox) {
              alertBox.textContent = "Isi keterangan minimal 3 huruf ya.";
              alertBox.classList.remove("hidden");
            }
            return;
          }

          btnSubmit.disabled = true;
          btnSubmit.textContent = "Mengirim...";
          try {
            await submitSelfExcuse({
              meeting: targetMeeting,
              profile,
              status,
              keterangan
            });
            await stopCamerasOnly();
            onClearPendingQr?.();
            closeModal();
            scannedMeeting = targetMeeting;
            existingRecord = {
              meetingId: targetMeeting.id,
              status,
              keterangan,
              selfieData: "",
              createdAt: new Date()
            };
            myRecords = await listMyAttendance(profile.uid);
            Object.assign(summary, computeMonthlySummary(meetings, myRecords));
            showToast(
              `Keterangan ${status === "I" ? "Izin" : "Sakit"} berhasil dikirim!`,
              "success"
            );
            await renderState();
          } catch (err) {
            const msg = translateAuthError(err);
            if (alertBox) {
              alertBox.textContent = msg;
              alertBox.classList.remove("hidden");
            }
            btnSubmit.disabled = false;
            btnSubmit.textContent = "Kirim Keterangan";
          }
        });
      });
    };

    // Jika QR sudah dipindai -> nyalakan kamera depan selfie otomatis!
    if (isQrReady) {
      bindExcuseButton(scannedMeeting);
      await startSelfieCamera();

      document.getElementById("btn-retry-camera")?.addEventListener("click", () => {
        startSelfieCamera();
      });

      document.getElementById("btn-rescan-qr")?.addEventListener("click", async () => {
        scannedMeeting = null;
        scannedToken = null;
        qrErrorMsg = "";
        onClearPendingQr?.();
        await renderState();
      });

      document.getElementById("btn-take-hadir")?.addEventListener("click", async () => {
        const videoEl = document.getElementById("selfie-video");
        const btn = document.getElementById("btn-take-hadir");
        if (!videoEl || !activeCameraStream) {
          showToast("Aktifkan kamera terlebih dahulu.", "error");
          return;
        }

        btn.disabled = true;
        btn.innerHTML = `<span>Menyimpan kehadiran...</span>`;

        try {
          const selfieData = captureSelfieFromVideo(videoEl);
          await submitSelfAttendance({
            meeting: scannedMeeting,
            profile,
            scannedToken,
            selfieData
          });

          await cleanupAnggotaMedia();
          onClearPendingQr?.();

          // Muat ulang ringkasan & catatan kehadiran
          existingRecord = {
            meetingId: scannedMeeting.id,
            status: "H",
            selfieData,
            createdAt: new Date()
          };
          myRecords = await listMyAttendance(profile.uid);
          Object.assign(summary, computeMonthlySummary(meetings, myRecords));
          showToast("Alhamdulillah! Kehadiran kamu berhasil dicatat.", "success");
          await renderState();
        } catch (err) {
          let msg = translateAuthError(err);
          if (err?.code === "permission-denied") {
            msg =
              "QR sudah kedaluwarsa (>60 detik) atau pertemuan sudah ditutup. Silakan scan ulang QR terbaru dari admin.";
          }
          const errBox = document.getElementById("selfie-submit-error");
          if (errBox) {
            errBox.textContent = msg;
            errBox.classList.remove("hidden");
          }
          showToast(msg, "error");
          qrErrorMsg = msg;
          btn.disabled = false;
          btn.innerHTML = `<span>Ambil foto &amp; Hadir</span>`;
        }
      });
    } else if (!existingRecord) {
      // Bind tombol Scan QR (Kamera)
      document.getElementById("btn-start-qr")?.addEventListener("click", () => {
        startQrScanner();
      });

      // Bind tombol Scan QR dari Galeri / Gambar (seperti Google Lens)
      const galleryInput = document.getElementById("qr-gallery-input");
      document.getElementById("btn-scan-qr-gallery")?.addEventListener("click", () => {
        galleryInput?.click();
      });
      galleryInput?.addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        await scanQrFromGalleryFile(file);
      });

      // Bind tombol Ajukan Izin / Sakit oleh Anggota sendiri
      bindExcuseButton(openMeeting);

      document.getElementById("btn-admin-self-absen")?.addEventListener("click", async () => {
        if (!openMeeting) return;
        scannedMeeting = openMeeting;
        scannedToken = "ADMIN_DIRECT";
        qrErrorMsg = "";
        await renderState();
      });
      document.getElementById("btn-stop-qr")?.addEventListener("click", async () => {
        await cleanupAnggotaMedia();
        document.getElementById("qr-reader-container")?.classList.add("hidden");
        document.getElementById("qr-start-box")?.classList.remove("hidden");
      });
    }
  }

  async function startSelfieCamera() {
    const videoEl = document.getElementById("selfie-video");
    const statusPill = document.getElementById("camera-status-pill");
    const fallbackEl = document.getElementById("selfie-fallback");
    const fallbackText = document.getElementById("selfie-fallback-text");
    const submitBtn = document.getElementById("btn-take-hadir");

    if (!videoEl) return;

    try {
      if (activeCameraStream) {
        activeCameraStream.getTracks().forEach((t) => t.stop());
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Browser ini tidak mendukung akses kamera.");
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 480 }, height: { ideal: 480 } },
        audio: false
      });
      activeCameraStream = stream;
      videoEl.srcObject = stream;
      await videoEl.play();

      fallbackEl?.classList.add("hidden");
      if (statusPill) {
        statusPill.textContent = "Kamera aktif";
        statusPill.classList.remove("pill-warn");
      }
      if (submitBtn) submitBtn.disabled = false;
    } catch (err) {
      if (fallbackEl) fallbackEl.classList.remove("hidden");
      if (fallbackText) {
        fallbackText.textContent =
          "Izin kamera diperlukan untuk mengambil foto selfie presensi.";
      }
      if (statusPill) {
        statusPill.textContent = "Kamera belum aktif";
        statusPill.classList.add("pill-warn");
      }
      if (submitBtn) submitBtn.disabled = true;
    }
  }

  async function handleDecodedQrText(decodedText) {
    const parsed = parseQrPayload(decodedText);
    if (!parsed) {
      showToast("QR bukan kode presensi ROSKO.", "error");
      return false;
    }

    await stopCamerasOnly();
    const found =
      meetings.find((m) => m.id === parsed.meetingId) ||
      (await getMeetingById(parsed.meetingId));

    if (!found) {
      qrErrorMsg = "Pertemuan tidak ditemukan.";
      await renderState();
      return true;
    }

    scannedMeeting = found;
    scannedToken = parsed.token;
    qrErrorMsg = isMeetingEffectivelyClosed(found)
      ? "Waktu absensi pertemuan ini sudah berakhir / ditutup."
      : "";
    existingRecord = await getMyMeetingAttendance(found.id, profile.uid);
    showToast("QR berhasil dipindai!", "success");
    await renderState();
    return true;
  }

  async function ensureQrLibraryLoaded() {
    if (typeof window.Html5Qrcode !== "undefined") return true;
    try {
      await loadExternalScript("https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js");
      return typeof window.Html5Qrcode !== "undefined";
    } catch {
      return false;
    }
  }

  async function scanQrFromGalleryFile(file) {
    const btn = document.getElementById("btn-scan-qr-gallery");
    const originalHtml = btn?.innerHTML;
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Membaca QR dari gambar...";
    }

    try {
      const ok = await ensureQrLibraryLoaded();
      if (!ok) {
        showToast("Library QR Scanner gagal dimuat. Periksa koneksi internet.", "error");
        return;
      }

      const fileScanner = new window.Html5Qrcode("qr-file-scanner");
      try {
        const decodedText = await fileScanner.scanFile(file, false);
        await handleDecodedQrText(decodedText);
      } finally {
        try {
          fileScanner.clear();
        } catch {
          // Abaikan error saat membersihkan instance sementara
        }
      }
    } catch {
      showToast(
        "QR tidak terbaca di gambar tersebut. Pastikan gambar QR jelas dan tidak terpotong.",
        "error"
      );
    } finally {
      if (btn && originalHtml) {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
      }
    }
  }

  async function startQrScanner() {
    const readerBox = document.getElementById("qr-reader-container");
    const startBox = document.getElementById("qr-start-box");
    const startBtn = document.getElementById("btn-start-qr");

    if (typeof window.Html5Qrcode === "undefined") {
      if (startBtn) {
        startBtn.disabled = true;
        startBtn.innerHTML = `<span>Menyiapkan kamera scanner...</span>`;
      }
      const ok = await ensureQrLibraryLoaded();
      if (startBtn) {
        startBtn.disabled = false;
        startBtn.innerHTML = `<span>Scan QR (Kamera)</span>`;
      }
      if (!ok) {
        showToast("Library QR Scanner gagal dimuat. Periksa koneksi internet.", "error");
        return;
      }
    }

    readerBox?.classList.remove("hidden");
    startBox?.classList.add("hidden");

    try {
      activeQrScanner = new window.Html5Qrcode("qr-reader");
      await activeQrScanner.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        async (decodedText) => {
          await handleDecodedQrText(decodedText);
        },
        () => { }
      );
    } catch (err) {
      await stopCamerasOnly();
      readerBox?.classList.add("hidden");
      startBox?.classList.remove("hidden");
      showToast(
        "Kamera belakang tidak bisa dibuka. Kamu tetap bisa pakai tombol 'Scan QR dari Galeri / Gambar'.",
        "error"
      );
    }
  }

  await renderState();

  // Jika pertemuan aktif memiliki batas waktu tutup otomatis, jadwalkan refresh otomatis tepat saat waktunya habis
  const closeMs = getAutoCloseMillis(scannedMeeting || openMeeting);
  if (closeMs && closeMs > Date.now() && !existingRecord) {
    const delay = Math.min(closeMs - Date.now() + 500, 2147483000);
    activeAutoCloseTimeout = setTimeout(() => {
      renderPresensiView(container, profile, pendingQr, onClearPendingQr);
    }, delay);
  }

  // Pantau pertemuan terbuka secara real-time:
  // Jika admin baru saja membuat, menutup, atau membuka ulang pertemuan, layar anggota otomatis ikut berubah
  let currentOpenSignature = openMeeting
    ? `${openMeeting.id}_${getAutoCloseMillis(openMeeting) || 0}`
    : null;
  let firstOpenEvent = true;
  activeOpenMeetingsUnsub = subscribeOpenMeetings((openList) => {
    const activeOnly = openList.filter((m) => !isMeetingEffectivelyClosed(m));
    const newest = activeOnly[0] || null;
    const newestSig = newest ? `${newest.id}_${getAutoCloseMillis(newest) || 0}` : null;
    if (firstOpenEvent) {
      firstOpenEvent = false;
      currentOpenSignature = newestSig;
      return;
    }
    if (newestSig !== currentOpenSignature) {
      currentOpenSignature = newestSig;
      // Jangan ganggu jika kamera selfie/QR sedang aktif
      if (!activeCameraStream && !activeQrScanner) {
        renderPresensiView(container, profile, pendingQr, onClearPendingQr);
      }
    }
  });
}

// =====================================================================
// HALAMAN RIWAYAT KEHADIRAN SENDIRI
// =====================================================================
export async function renderRiwayatView(container, profile) {
  await cleanupAnggotaMedia();

  container.innerHTML = `
    <div class="loading-inline">
      <div class="spinner"></div>
      <p>Memuat riwayat kehadiran...</p>
    </div>
  `;

  try {
    const [meetings, myRecords] = await Promise.all([
      listAllMeetings(),
      listMyAttendance(profile.uid)
    ]);

    const summary = computeMonthlySummary(meetings, myRecords);
    const recordMap = new Map(myRecords.map((r) => [r.meetingId, r]));

    const rowsHtml = meetings
      .map((m) => {
        const rec = recordMap.get(m.id);
        let status = rec?.status || (isMeetingEffectivelyClosed(m) ? "A" : null);
        if (!status) return ""; // Pertemuan masih buka dan belum absen

        const mapBadge = {
          H: { cls: "pill-hadir", label: "[H] Hadir" },
          I: { cls: "pill-izin", label: "[I] Izin" },
          S: { cls: "pill-sakit", label: "[S] Sakit" },
          A: { cls: "pill-alpa", label: "[A] Alpa" }
        };
        const b = mapBadge[status] || mapBadge.A;

        return `
          <div class="history-item">
            <div class="history-left">
              ${rec?.selfieData
            ? `<img src="${rec.selfieData}" alt="Selfie" class="history-thumb" data-selfie="${rec.selfieData}" data-title="${escapeHtml(m.judul)}" />`
            : `<div class="history-icon-circle">${status}</div>`
          }
              <div>
                <div class="history-title">${escapeHtml(m.judul)}</div>
                <div class="history-date">${escapeHtml(formatTanggalPendek(m.tanggal))}${rec?.createdAt && status === "H" ? ` • ${escapeHtml(formatWaktuTimestamp(rec.createdAt))}` : ""
          }</div>
                ${rec?.keterangan
            ? `<div class="history-note">${status === "I" ? "Izin" : "Sakit"}: ${escapeHtml(rec.keterangan)}</div>`
            : ""
          }
              </div>
            </div>
            <span class="pill ${b.cls}">${b.label}</span>
          </div>
        `;
      })
      .filter(Boolean)
      .join("");

    container.innerHTML = `
      <div class="presensi-wrap">
        <div class="section-header-clean">
          <h1>Riwayat Kehadiran</h1>
          <p>${escapeHtml(formatNamaBulan(summary.monthKey))}</p>
        </div>

        ${renderMonthlyProgressCard(summary)}

        <div class="card" style="padding: 8px 16px;">
          ${rowsHtml ||
      `<div class="empty-state">
              <p>Belum ada riwayat kehadiran tercatat.</p>
            </div>`
      }
        </div>
      </div>
    `;

    container.querySelectorAll("[data-selfie]").forEach((img) => {
      img.addEventListener("click", () => {
        openImageModal(img.dataset.selfie, `${img.dataset.title} — ${profile.nama}`);
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="card"><div class="alert alert-error">${escapeHtml(translateAuthError(err))}</div></div>`;
  }
}

// =====================================================================
// HALAMAN PROFIL (BERSIH & MINIMALIS)
// =====================================================================
export async function renderProfilView(container, profile) {
  await cleanupAnggotaMedia();
  const isAdmin = profile.role === "admin";
  const initials = getInitials(profile.nama);

  container.innerHTML = `
    <div class="presensi-wrap">
      <div class="profile-hero-card">
        <div class="avatar-ring avatar-ring-lg">${escapeHtml(initials)}</div>
        <h2 class="profile-name">${escapeHtml(profile.nama)}</h2>
        <p class="profile-school">${escapeHtml(profile.sekolah)}${
          profile.divisi && profile.divisi !== "Belum diisi"
            ? ` • ${escapeHtml(profile.divisi)}`
            : ""
        }</p>
        <span class="role-badge ${isAdmin ? "role-admin" : "role-anggota"}">
          ${isAdmin ? "Admin ROSKO" : "Anggota ROSKO"}
        </span>
      </div>

      <form id="form-edit-profile" class="card" novalidate>
        <h3 class="card-title" style="margin-bottom: 14px;">Edit Data Diri</h3>
        <div class="form-group">
          <label for="prof-nama">Nama Lengkap</label>
          <div class="input-wrap">
            <input id="prof-nama" type="text" value="${escapeHtml(profile.nama)}" required />
          </div>
        </div>
        <div class="form-group">
          <label for="prof-sekolah-select">Asal Sekolah</label>
          <div class="input-wrap">
            <select id="prof-sekolah-select" class="form-select" required></select>
          </div>
          <div id="prof-sekolah-custom-wrap" class="school-custom-wrap hidden">
            <div class="input-wrap">
              <input
                id="prof-sekolah-custom"
                type="text"
                placeholder="Ketik nama sekolah (contoh: SMA ... Semarang)"
              />
            </div>
          </div>
        </div>
        <div class="form-group">
          <label for="prof-divisi-select">Divisi</label>
          <div class="input-wrap">
            <select id="prof-divisi-select" class="form-select" required></select>
          </div>
        </div>
        <div class="form-group">
          <label for="prof-email">Email</label>
          <div class="input-wrap">
            <input id="prof-email" type="email" value="${escapeHtml(profile.email)}" readonly />
          </div>
        </div>
        <button type="submit" id="btn-save-profile" class="btn btn-primary btn-block">
          Simpan Perubahan
        </button>
      </form>

      ${
        window.roskoCanInstall
          ? `<button type="button" id="btn-install-pwa" class="btn btn-secondary btn-block" style="margin-bottom: 10px;">
              Pasang Aplikasi ke Layar Utama HP
            </button>`
          : ""
      }

      <button type="button" id="btn-profile-logout" class="btn btn-outline-danger btn-block">
        Keluar dari Akun
      </button>
    </div>
  `;

  document.getElementById("btn-install-pwa")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const accepted = await window.roskoPromptInstall?.();
    if (accepted) {
      btn.remove();
    }
  });

  const profSchoolField = bindSchoolField({
    selectId: "prof-sekolah-select",
    customWrapId: "prof-sekolah-custom-wrap",
    customInputId: "prof-sekolah-custom",
    initialValue: profile.sekolah
  });
  const profDivisiField = bindDivisiField({
    selectId: "prof-divisi-select",
    initialValue: profile.divisi
  });

  document.getElementById("form-edit-profile")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nama = document.getElementById("prof-nama").value;
    const sekolah = profSchoolField.getValue();
    const divisi = profDivisiField.getValue();
    const btn = document.getElementById("btn-save-profile");
    if (sekolah.length < 2) {
      showToast("Pilih atau ketik asal sekolah terlebih dahulu.", "error");
      return;
    }
    if (!divisi) {
      showToast("Pilih divisi terlebih dahulu.", "error");
      return;
    }
    btn.disabled = true;
    btn.textContent = "Menyimpan...";
    try {
      await updateOwnProfile({ nama, sekolah, divisi });
      showToast("Data diri berhasil disimpan!", "success");
    } catch (err) {
      showToast(translateAuthError(err), "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Simpan Perubahan";
    }
  });

  document.getElementById("btn-profile-logout")?.addEventListener("click", async () => {
    await logoutUser();
    showToast("Kamu sudah keluar.", "info");
  });
}
