import {
  listAllUsers,
  adminUpdateUser,
  listAllMeetings,
  createMeeting,
  updateMeetingStatus,
  reopenMeeting,
  deleteMeetingAndData,
  createMeetingToken,
  listAttendanceByMeeting,
  listAttendanceByMonth,
  subscribeMeetingAttendance,
  adminSetAttendance,
  formatTanggalPendek,
  formatTanggalLengkap,
  formatTanggalKolom,
  formatNamaBulan,
  formatWaktuTimestamp,
  isMeetingEffectivelyClosed,
  getAutoCloseMillis,
  formatAutoCloseLabel,
  getCurrentMonthKey,
  getTodayIsoDate
} from "./data.js";
import { translateAuthError } from "./auth.js";
import { escapeHtml, getInitials, showToast, openModal, closeModal, openImageModal, loadExternalScript, bindSchoolField, bindDivisiField } from "./ui.js";

// Penyimpan timer QR, timer tutup otomatis, listener kehadiran live, & pilihan pertemuan terakhir admin
let qrCountdownTimer = null;
let adminAutoCloseTimeout = null;
let activeAttendanceUnsub = null;
let selectedMeetingId = null;

export function cleanupAdminTimers() {
  if (qrCountdownTimer) {
    clearInterval(qrCountdownTimer);
    qrCountdownTimer = null;
  }
  if (adminAutoCloseTimeout) {
    clearTimeout(adminAutoCloseTimeout);
    adminAutoCloseTimeout = null;
  }
  if (activeAttendanceUnsub) {
    activeAttendanceUnsub();
    activeAttendanceUnsub = null;
  }
}

function getBaseAppUrl() {
  return `${window.location.origin}${window.location.pathname}`;
}

// =====================================================================
// 1. HALAMAN PERTEMUAN ADMIN (SESUAI MOCKUP GAMBAR 2 — BUKU ABSEN)
// =====================================================================
export async function renderAdminPertemuanView(container, profile, onSwitchTab) {
  cleanupAdminTimers();

  container.innerHTML = `
    <div class="loading-inline">
      <div class="spinner"></div>
      <p>Memuat data pertemuan...</p>
    </div>
  `;

  let meetings = [];
  let users = [];
  try {
    [meetings, users] = await Promise.all([listAllMeetings(), listAllUsers()]);
  } catch (err) {
    container.innerHTML = `<div class="card"><div class="alert alert-error">${escapeHtml(translateAuthError(err))}</div></div>`;
    return;
  }

  const activeUsers = users.filter((u) => u.aktif !== false);

  // Pilih pertemuan yang aktif atau terbaru
  if (!selectedMeetingId || !meetings.some((m) => m.id === selectedMeetingId)) {
    const openFirst = meetings.find((m) => !isMeetingEffectivelyClosed(m));
    selectedMeetingId = openFirst ? openFirst.id : meetings[0]?.id || null;
  }

  let statusFilter = "ALL";
  let searchQuery = "";
  let attendanceMap = new Map();

  async function loadMeetingAttendance() {
    if (activeAttendanceUnsub) {
      activeAttendanceUnsub();
      activeAttendanceUnsub = null;
    }
    attendanceMap = new Map();
    if (!selectedMeetingId) return;

    const records = await listAttendanceByMeeting(selectedMeetingId);
    for (const r of records) {
      attendanceMap.set(r.uid, r);
    }

    // Pantau kehadiran secara real-time agar setiap anggota yang absen/izin/sakit langsung muncul
    let firstSnap = true;
    const watchingId = selectedMeetingId;
    activeAttendanceUnsub = subscribeMeetingAttendance(watchingId, (liveRecords) => {
      if (firstSnap) {
        firstSnap = false;
        return;
      }
      if (selectedMeetingId !== watchingId) return;
      attendanceMap = new Map(liveRecords.map((r) => [r.uid, r]));
      // Jangan ganggu jika sedang mengetik di kotak pencarian atau modal terbuka
      const modalOpen = !document
        .getElementById("app-modal-backdrop")
        ?.classList.contains("hidden");
      const searching = document.activeElement?.id === "search-member-input";
      if (!modalOpen && !searching) {
        renderBody();
      }
    });
  }

  async function renderBody() {
    const currentIdx = meetings.findIndex((m) => m.id === selectedMeetingId);
    const meeting = currentIdx >= 0 ? meetings[currentIdx] : null;

    if (!meeting) {
      container.innerHTML = `
        <div class="admin-wrap">
          <div class="card placeholder-box">
            <h2 class="card-title">Belum Ada Pertemuan</h2>
            <p class="card-desc" style="margin-bottom: 18px;">
              Buat pertemuan pertama untuk mulai mencatat kehadiran dan menampilkan QR Code.
            </p>
            <button type="button" id="btn-create-meeting-empty" class="btn btn-primary">
              + Buat Pertemuan Baru
            </button>
          </div>
        </div>
      `;
      document.getElementById("btn-create-meeting-empty")?.addEventListener("click", () => {
        openCreateMeetingModal(profile.uid, async (newId) => {
          selectedMeetingId = newId;
          meetings = await listAllMeetings();
          await loadMeetingAttendance();
          await renderBody();
        });
      });
      return;
    }

    if (adminAutoCloseTimeout) {
      clearTimeout(adminAutoCloseTimeout);
      adminAutoCloseTimeout = null;
    }

    const isClosed = isMeetingEffectivelyClosed(meeting);
    const isAutoExpired = meeting.status !== "closed" && isClosed;
    const autoCloseLabel = formatAutoCloseLabel(meeting);

    // Jika pertemuan punya batas waktu tutup otomatis di masa depan, jadwalkan update otomatis tepat saat habis
    if (!isClosed) {
      const closeMs = getAutoCloseMillis(meeting);
      if (closeMs && closeMs > Date.now()) {
        const delay = Math.min(closeMs - Date.now() + 500, 2147483000);
        adminAutoCloseTimeout = setTimeout(() => {
          showToast(`Waktu absensi "${meeting.judul}" habis — pertemuan otomatis ditutup.`, "info");
          renderBody();
        }, delay);
      }
    }

    // Hitung ringkasan H / I / S / A
    let countH = 0;
    let countI = 0;
    let countS = 0;
    let countA = 0;

    const memberRows = activeUsers.map((member) => {
      const rec = attendanceMap.get(member.uid);
      const effectiveStatus = rec?.status || (isClosed ? "A" : "NONE");
      if (effectiveStatus === "H") countH++;
      else if (effectiveStatus === "I") countI++;
      else if (effectiveStatus === "S") countS++;
      else countA++; // Alpa atau belum hadir dihitung di chip Alpa

      return { member, rec, effectiveStatus };
    });

    // Filter berdasarkan pencarian & chip status
    const q = searchQuery.trim().toLowerCase();
    const filteredRows = memberRows.filter(({ member, effectiveStatus }) => {
      if (statusFilter === "H" && effectiveStatus !== "H") return false;
      if (statusFilter === "I" && effectiveStatus !== "I") return false;
      if (statusFilter === "S" && effectiveStatus !== "S") return false;
      if (statusFilter === "A" && effectiveStatus !== "A" && effectiveStatus !== "NONE") {
        return false;
      }
      if (q) {
        const hay = `${member.nama || ""} ${member.sekolah || ""} ${member.divisi || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const hasPrev = currentIdx < meetings.length - 1;
    const hasNext = currentIdx > 0;

    const meetingOptionsHtml = meetings
      .map(
        (m) =>
          `<option value="${m.id}" ${m.id === meeting.id ? "selected" : ""}>${escapeHtml(m.judul)}${
            isMeetingEffectivelyClosed(m) ? " (Tutup)" : ""
          }</option>`
      )
      .join("");

    const listHtml = filteredRows
      .map(({ member, rec, effectiveStatus }) => {
        const isUserVerified = Boolean(rec && rec.recordedBy === member.uid);
        const selectClass =
          effectiveStatus === "H"
            ? "status-select-H"
            : effectiveStatus === "I"
            ? "status-select-I"
            : effectiveStatus === "S"
            ? "status-select-S"
            : effectiveStatus === "A"
            ? "status-select-A"
            : "status-select-NONE";

        const statusTextMap = {
          H: "[H] Hadir",
          I: "[I] Izin",
          S: "[S] Sakit",
          A: "[A] Alpa"
        };

        let noteHtml = "";
        if (effectiveStatus === "I" || effectiveStatus === "S") {
          const prefix = effectiveStatus === "I" ? "Izin" : "Sakit";
          if (isUserVerified) {
            noteHtml = rec?.keterangan
              ? `<div class="member-note-static">${prefix}: ${escapeHtml(rec.keterangan)}</div>`
              : "";
          } else {
            noteHtml = rec?.keterangan
              ? `<button type="button" class="member-note-btn" data-edit-note="${member.uid}">
                   ${prefix}: ${escapeHtml(rec.keterangan)}
                 </button>`
              : `<button type="button" class="member-note-btn note-empty" data-edit-note="${member.uid}">
                   + Tambah keterangan ${prefix.toLowerCase()}
                 </button>`;
          }
        }

        const rightControlHtml = isUserVerified
          ? `<span
               class="status-locked ${selectClass}"
               title="Diisi & terverifikasi langsung oleh anggota${effectiveStatus === "H" ? " (hanya bisa ditolak lewat menu Cek Selfie)" : ""}"
             >
               <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" width="13" height="13" aria-hidden="true">
                 <rect x="5" y="11" width="14" height="10" rx="2"/>
                 <path d="M8 11V7a4 4 0 0 1 8 0v4"/>
               </svg>
               <span>${statusTextMap[effectiveStatus] || effectiveStatus}</span>
             </span>`
          : `<select
               class="status-select ${selectClass}"
               data-status-uid="${member.uid}"
               aria-label="Status kehadiran ${escapeHtml(member.nama)}"
             >
               ${
                 effectiveStatus === "NONE"
                   ? `<option value="NONE" selected>Belum</option>`
                   : ""
               }
               <option value="H" ${effectiveStatus === "H" ? "selected" : ""}>[H] Hadir</option>
               <option value="I" ${effectiveStatus === "I" ? "selected" : ""}>[I] Izin</option>
               <option value="S" ${effectiveStatus === "S" ? "selected" : ""}>[S] Sakit</option>
               <option value="A" ${effectiveStatus === "A" ? "selected" : ""}>[A] Alpa</option>
             </select>`;

        return `
          <div class="member-row">
            <div class="member-row-left">
              ${
                rec?.selfieData
                  ? `<div class="member-avatar-wrap" data-view-selfie="${rec.selfieData}" data-selfie-name="${escapeHtml(member.nama)}" title="Klik untuk lihat foto selfie">
                      <img src="${rec.selfieData}" alt="Selfie" class="member-avatar-img" />
                      <span class="avatar-cam-dot" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" width="10" height="10">
                          <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/>
                          <circle cx="12" cy="13" r="3"/>
                        </svg>
                      </span>
                    </div>`
                  : `<div class="member-avatar-letter">${escapeHtml(getInitials(member.nama))}</div>`
              }
              <div class="member-info">
                <div class="member-name">${escapeHtml(member.nama)}</div>
                <div class="member-meta">${escapeHtml(member.sekolah || "-")}${
                  effectiveStatus === "H" && rec?.createdAt
                    ? ` • ${escapeHtml(formatWaktuTimestamp(rec.createdAt))}`
                    : ""
                }</div>
                ${
                  (member.divisi && member.divisi !== "Belum diisi") || member.role === "admin"
                    ? `<div style="margin-top: 5px; display:flex; gap:6px; flex-wrap:wrap;">
                        ${
                          member.role === "admin"
                            ? `<span class="role-badge role-admin">Admin</span>`
                            : ""
                        }
                        ${
                          member.divisi && member.divisi !== "Belum diisi"
                            ? `<span class="role-badge role-divisi">${escapeHtml(member.divisi)}</span>`
                            : ""
                        }
                      </div>`
                    : ""
                }
                ${noteHtml}
              </div>
            </div>

            ${rightControlHtml}
          </div>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="admin-wrap">
        <!-- Kartu Pemilih Pertemuan (sesuai Gambar 2) -->
        <div class="meeting-selector-card">
          <div class="meeting-selector-top">
            <div class="meeting-selector-title-col">
              <select id="select-meeting" class="meeting-title-select" aria-label="Pilih pertemuan">
                ${meetingOptionsHtml}
              </select>
              <div class="meeting-selector-meta">
                ${escapeHtml(meeting.waktu || "08.00 WIB")} • ${escapeHtml(meeting.lokasi || "ROSKO")}
              </div>
            </div>

            <div class="date-stepper">
              <button type="button" id="btn-prev-meeting" class="stepper-btn" ${!hasPrev ? "disabled" : ""} aria-label="Pertemuan sebelumnya">&lsaquo;</button>
              <span class="stepper-date">${escapeHtml(formatTanggalPendek(meeting.tanggal))}</span>
              <button type="button" id="btn-next-meeting" class="stepper-btn" ${!hasNext ? "disabled" : ""} aria-label="Pertemuan berikutnya">&rsaquo;</button>
            </div>
          </div>

          <div class="meeting-action-bar">
            <span class="meeting-status-pill ${isClosed ? "ms-closed" : "ms-open"}">
              ${
                isClosed
                  ? isAutoExpired
                    ? `Ditutup otomatis (${escapeHtml(autoCloseLabel)})`
                    : "Ditutup"
                  : autoCloseLabel
                  ? `Aktif • Tutup ${escapeHtml(autoCloseLabel)}`
                  : "Aktif"
              }
            </span>
            <div class="meeting-action-btns">
              <button type="button" id="btn-new-meeting" class="btn btn-secondary btn-xs">+ Baru</button>
              <button type="button" id="btn-verify-selfies" class="btn btn-secondary btn-xs">Cek Selfie (${countH})</button>
              ${
                !isClosed
                  ? `<button type="button" id="btn-open-qr-quick" class="btn btn-primary btn-xs">QR Code</button>
                     <button type="button" id="btn-toggle-meeting-status" class="btn btn-secondary btn-xs">Tutup</button>`
                  : `<button type="button" id="btn-toggle-meeting-status" class="btn btn-secondary btn-xs">Buka Lagi</button>`
              }
              <button type="button" id="btn-delete-meeting" class="btn btn-outline-danger btn-xs">Hapus</button>
            </div>
          </div>
        </div>

        <!-- 4 Chip Ringkasan (sesuai Gambar 2) -->
        <div class="summary-chips">
          <button type="button" class="chip chip-hadir ${statusFilter === "H" ? "chip-active" : ""}" data-filter="H">
            Hadir: ${countH}
          </button>
          <button type="button" class="chip chip-izin ${statusFilter === "I" ? "chip-active" : ""}" data-filter="I">
            Izin: ${countI}
          </button>
          <button type="button" class="chip chip-sakit ${statusFilter === "S" ? "chip-active" : ""}" data-filter="S">
            Sakit: ${countS}
          </button>
          <button type="button" class="chip chip-alpa ${statusFilter === "A" ? "chip-active" : ""}" data-filter="A">
            ${isClosed ? "Alpa" : "Belum/Alpa"}: ${countA}
          </button>
        </div>

        <!-- Kotak Pencarian (sesuai Gambar 2) -->
        <div class="search-bar-row">
          <div class="search-input-wrap">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>
            </svg>
            <input
              id="search-member-input"
              type="search"
              placeholder="Cari nama, sekolah, atau divisi..."
              value="${escapeHtml(searchQuery)}"
            />
          </div>
          ${
            statusFilter !== "ALL"
              ? `<button type="button" id="btn-reset-filter" class="btn btn-secondary btn-sm">Semua</button>`
              : ""
          }
        </div>

        <!-- Daftar Absen Anggota -->
        <div class="member-list-card">
          ${
            listHtml ||
            `<div class="empty-state"><p>Tidak ada anggota yang cocok dengan pencarian.</p></div>`
          }
        </div>
      </div>
    `;

    // Event: ganti pertemuan lewat dropdown
    document.getElementById("select-meeting")?.addEventListener("change", async (e) => {
      selectedMeetingId = e.target.value;
      statusFilter = "ALL";
      await loadMeetingAttendance();
      await renderBody();
    });

    // Event: tombol < dan >
    document.getElementById("btn-prev-meeting")?.addEventListener("click", async () => {
      if (!hasPrev) return;
      selectedMeetingId = meetings[currentIdx + 1].id;
      statusFilter = "ALL";
      await loadMeetingAttendance();
      await renderBody();
    });
    document.getElementById("btn-next-meeting")?.addEventListener("click", async () => {
      if (!hasNext) return;
      selectedMeetingId = meetings[currentIdx - 1].id;
      statusFilter = "ALL";
      await loadMeetingAttendance();
      await renderBody();
    });

    // Event: Buat pertemuan baru
    document.getElementById("btn-new-meeting")?.addEventListener("click", () => {
      openCreateMeetingModal(profile.uid, async (newId) => {
        selectedMeetingId = newId;
        meetings = await listAllMeetings();
        await loadMeetingAttendance();
        await renderBody();
      });
    });

    // Event: Galeri Cek Selfie Cepat (untuk mendeteksi foto curang / bukan di lokasi)
    document.getElementById("btn-verify-selfies")?.addEventListener("click", () => {
      const hadirRows = memberRows.filter((r) => r.effectiveStatus === "H");
      if (hadirRows.length === 0) {
        showToast("Belum ada anggota berstatus Hadir pada pertemuan ini.", "info");
        return;
      }

      const cardsHtml = hadirRows
        .map(({ member, rec }) => {
          const thumb = rec?.selfieData
            ? `<img src="${rec.selfieData}" alt="Selfie ${escapeHtml(member.nama)}" class="selfie-gallery-img" />`
            : `<div class="selfie-gallery-empty">Tanpa foto (dicatat manual)</div>`;

          return `
            <div class="selfie-gallery-card" data-gallery-card="${member.uid}">
              ${thumb}
              <div class="selfie-gallery-meta">
                <div class="selfie-gallery-name">${escapeHtml(member.nama)}</div>
                <div class="selfie-gallery-school">${escapeHtml(member.sekolah || "-")}</div>
                ${
                  rec?.createdAt
                    ? `<div class="selfie-gallery-school" style="color: var(--emerald-700); font-weight: 600; margin-top: 2px;">${escapeHtml(formatWaktuTimestamp(rec.createdAt))}</div>`
                    : ""
                }
                <button type="button" class="btn btn-outline-danger btn-xs btn-block" style="margin-top:8px;" data-reject-uid="${member.uid}">
                  Tolak → Alpa
                </button>
              </div>
            </div>
          `;
        })
        .join("");

      openModal({
        title: `Verifikasi Selfie Hadir (${hadirRows.length})`,
        bodyHtml: `
          <p class="card-desc" style="margin-bottom: 12px;">
            Periksa cepat wajah &amp; latar belakang lokasi. Jika foto gelap, bukan orangnya, atau tidak di lokasi acara, klik <strong>Tolak → Alpa</strong>.
          </p>
          <div class="selfie-gallery-grid">${cardsHtml}</div>
        `
      });

      document.querySelectorAll("[data-reject-uid]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const uid = btn.dataset.rejectUid;
          const member = activeUsers.find((u) => u.uid === uid);
          if (!member) return;
          if (
            !window.confirm(
              `Ubah status ${member.nama} dari Hadir menjadi Alpa (A) karena foto selfie tidak valid?`
            )
          ) {
            return;
          }
          btn.disabled = true;
          btn.textContent = "Mengubah...";
          try {
            await adminSetAttendance({
              meeting,
              member,
              status: "A",
              keterangan: "",
              adminUid: profile.uid
            });
            document.querySelector(`[data-gallery-card="${uid}"]`)?.remove();
            showToast(`${member.nama} diubah menjadi Alpa (A).`, "success");
            await loadMeetingAttendance();
            await renderBody();
          } catch (err) {
            showToast(translateAuthError(err), "error");
            btn.disabled = false;
            btn.textContent = "Tolak → Alpa";
          }
        });
      });
    });

    // Event: Shortcut Tampilkan QR
    document.getElementById("btn-open-qr-quick")?.addEventListener("click", () => {
      onSwitchTab?.("qr");
    });

    // Event: Tutup / Buka kembali pertemuan
    document.getElementById("btn-toggle-meeting-status")?.addEventListener("click", async () => {
      if (!isClosed) {
        const ok = window.confirm(
          `Tutup pertemuan "${meeting.judul}" sekarang? Anggota yang belum hadir akan dihitung Alpa (A) dan QR tidak lagi berlaku.`
        );
        if (!ok) return;
        try {
          await updateMeetingStatus(meeting.id, "closed");
          meeting.status = "closed";
          showToast(
            "Pertemuan ditutup. Anggota yang belum hadir otomatis terhitung Alpa.",
            "success"
          );
          await renderBody();
        } catch (err) {
          showToast(translateAuthError(err), "error");
        }
        return;
      }

      // Buka Lagi (dengan opsi durasi tutup otomatis baru atau buka manual)
      openReopenMeetingModal(meeting, async () => {
        meetings = await listAllMeetings();
        await renderBody();
      });
    });

    // Event: Hapus pertemuan beserta data absensinya
    document.getElementById("btn-delete-meeting")?.addEventListener("click", async () => {
      const ok = window.confirm(
        `Hapus pertemuan "${meeting.judul}" (${formatTanggalPendek(meeting.tanggal)})?\n\nSemua catatan kehadiran (H/I/S/A) pada pertemuan ini juga akan ikut terhapus permanen.`
      );
      if (!ok) return;

      const btn = document.getElementById("btn-delete-meeting");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Menghapus...";
      }

      try {
        await deleteMeetingAndData(meeting.id);
        showToast(`Pertemuan "${meeting.judul}" berhasil dihapus.`, "success");
        meetings = await listAllMeetings();
        selectedMeetingId = meetings[0]?.id || null;
        await loadMeetingAttendance();
        await renderBody();
      } catch (err) {
        showToast(translateAuthError(err), "error");
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Hapus";
        }
      }
    });

    // Event: klik chip filter H/I/S/A
    container.querySelectorAll("[data-filter]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const f = chip.dataset.filter;
        statusFilter = statusFilter === f ? "ALL" : f;
        renderBody();
      });
    });
    document.getElementById("btn-reset-filter")?.addEventListener("click", () => {
      statusFilter = "ALL";
      renderBody();
    });

    // Event: pencarian real-time
    const searchInput = document.getElementById("search-member-input");
    searchInput?.addEventListener("input", (e) => {
      searchQuery = e.target.value;
      const pos = e.target.selectionStart;
      renderBody().then(() => {
        const nextInput = document.getElementById("search-member-input");
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(pos, pos);
        }
      });
    });

    // Event: lihat foto selfie anggota
    container.querySelectorAll("[data-view-selfie]").forEach((img) => {
      img.addEventListener("click", () => {
        openImageModal(img.dataset.viewSelfie, `Selfie — ${img.dataset.selfieName}`);
      });
    });

    // Event: ubah status H/I/S/A lewat dropdown
    container.querySelectorAll("[data-status-uid]").forEach((sel) => {
      sel.addEventListener("change", async (e) => {
        const uid = sel.dataset.statusUid;
        const newStatus = e.target.value;
        const member = activeUsers.find((u) => u.uid === uid);
        if (!member || newStatus === "NONE") return;

        const existingRec = attendanceMap.get(uid);

        if (newStatus === "I" || newStatus === "S") {
          openReasonModal({
            member,
            status: newStatus,
            initialNote: existingRec?.keterangan || "",
            onCancel: () => renderBody(),
            onSave: async (keterangan) => {
              await adminSetAttendance({
                meeting,
                member,
                status: newStatus,
                keterangan,
                adminUid: profile.uid
              });
              await loadMeetingAttendance();
              showToast(
                `${member.nama} dicatat ${newStatus === "I" ? "Izin" : "Sakit"}.`,
                "success"
              );
              await renderBody();
            }
          });
        } else {
          try {
            await adminSetAttendance({
              meeting,
              member,
              status: newStatus,
              keterangan: "",
              adminUid: profile.uid
            });
            await loadMeetingAttendance();
            showToast(
              `${member.nama} diubah ke ${newStatus === "H" ? "Hadir" : "Alpa"}.`,
              "success"
            );
            await renderBody();
          } catch (err) {
            showToast(translateAuthError(err), "error");
            await renderBody();
          }
        }
      });
    });

    // Event: edit keterangan Izin / Sakit dengan klik catatannya
    container.querySelectorAll("[data-edit-note]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = btn.dataset.editNote;
        const member = activeUsers.find((u) => u.uid === uid);
        const rec = attendanceMap.get(uid);
        if (!member || !rec) return;

        openReasonModal({
          member,
          status: rec.status,
          initialNote: rec.keterangan || "",
          onCancel: () => {},
          onSave: async (keterangan) => {
            await adminSetAttendance({
              meeting,
              member,
              status: rec.status,
              keterangan,
              adminUid: profile.uid
            });
            await loadMeetingAttendance();
            showToast("Keterangan berhasil diperbarui.", "success");
            await renderBody();
          }
        });
      });
    });
  }

  await loadMeetingAttendance();
  await renderBody();
}

function openCreateMeetingModal(adminUid, onCreated) {
  openModal({
    title: "Buat Pertemuan Baru",
    bodyHtml: `
      <form id="form-new-meeting" novalidate>
        <div class="form-group">
          <label for="m-judul">Nama Pertemuan</label>
          <div class="input-wrap">
            <input id="m-judul" type="text" placeholder="Contoh: Kajian Rutin" required />
          </div>
        </div>
        <div class="form-group">
          <label for="m-tanggal">Tanggal</label>
          <div class="input-wrap">
            <input id="m-tanggal" type="date" value="${getTodayIsoDate()}" required />
          </div>
        </div>
        <div class="form-group">
          <label for="m-waktu">Jam Mulai</label>
          <div class="input-wrap">
            <input id="m-waktu" type="text" value="08.00 WIB" placeholder="Contoh: 08.00 WIB" />
          </div>
        </div>
        <div class="form-group">
          <label for="m-jam-tutup">Jam Tutup Otomatis (Opsional)</label>
          <div class="input-wrap">
            <input id="m-jam-tutup" type="time" />
          </div>
          <p class="card-desc" style="font-size: 0.78rem; margin-top: 4px;">
            Isi jam batas absen (misal 09:30) agar otomatis tertutup sendiri. Kosongkan jika ingin ditutup manual.
          </p>
        </div>
        <div class="form-group">
          <label for="m-lokasi">Lokasi</label>
          <div class="input-wrap">
            <input id="m-lokasi" type="text" placeholder="Contoh: Masjid & Aula Utama ROSKO" />
          </div>
        </div>
        <button type="submit" id="btn-submit-meeting" class="btn btn-primary btn-block">
          Simpan &amp; Buka Pertemuan
        </button>
      </form>
    `
  });

  document.getElementById("form-new-meeting")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const judul = document.getElementById("m-judul").value;
    const tanggal = document.getElementById("m-tanggal").value;
    const waktu = document.getElementById("m-waktu").value;
    const jamTutup = document.getElementById("m-jam-tutup").value;
    const lokasi = document.getElementById("m-lokasi").value;
    const btn = document.getElementById("btn-submit-meeting");

    if (judul.trim().length < 2) {
      showToast("Isi nama pertemuan terlebih dahulu.", "error");
      return;
    }

    btn.disabled = true;
    btn.textContent = "Menyimpan...";
    try {
      const newId = await createMeeting({
        judul,
        tanggal,
        waktu,
        lokasi,
        jamTutup,
        createdBy: adminUid
      });
      closeModal();
      showToast(
        jamTutup
          ? `Pertemuan dibuka! Akan otomatis tutup pukul ${jamTutup} WIB.`
          : "Pertemuan baru berhasil dibuka!",
        "success"
      );
      await onCreated(newId);
    } catch (err) {
      showToast(translateAuthError(err), "error");
      btn.disabled = false;
      btn.textContent = "Simpan & Buka Pertemuan";
    }
  });
}

function openReopenMeetingModal(meeting, onReopened) {
  openModal({
    title: `Buka Lagi — ${meeting.judul}`,
    bodyHtml: `
      <p class="card-desc" style="margin-bottom: 14px;">
        Pilih berapa lama pertemuan ini ingin dibuka kembali (misalnya untuk anggota yang terkendala HP atau belum sempat absen):
      </p>
      <form id="form-reopen-meeting" novalidate>
        <div class="form-group">
          <label for="reopen-mode">Batas Waktu Tutup Otomatis</label>
          <div class="input-wrap">
            <select id="reopen-mode" class="form-select">
              <option value="15">Perpanjang 15 menit (lalu tutup otomatis)</option>
              <option value="30" selected>Perpanjang 30 menit (lalu tutup otomatis)</option>
              <option value="60">Perpanjang 60 menit (lalu tutup otomatis)</option>
              <option value="0">Buka Manual (tutup sendiri nanti)</option>
            </select>
          </div>
        </div>
        <button type="submit" id="btn-reopen-submit" class="btn btn-primary btn-block">
          Buka Kembali Pertemuan
        </button>
      </form>
    `
  });

  document.getElementById("form-reopen-meeting")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const minutes = Number(document.getElementById("reopen-mode").value) || 0;
    const btn = document.getElementById("btn-reopen-submit");
    btn.disabled = true;
    btn.textContent = "Membuka...";
    try {
      await reopenMeeting(meeting.id, { extraMinutes: minutes });
      closeModal();
      showToast(
        minutes > 0
          ? `Pertemuan dibuka kembali selama ${minutes} menit!`
          : "Pertemuan dibuka kembali secara manual!",
        "success"
      );
      await onReopened();
    } catch (err) {
      showToast(translateAuthError(err), "error");
      btn.disabled = false;
      btn.textContent = "Buka Kembali Pertemuan";
    }
  });
}

function openReasonModal({ member, status, initialNote, onSave, onCancel }) {
  const isIzin = status === "I";
  const label = isIzin ? "Izin ke mana / apa alasannya?" : "Sakit apa?";
  const placeholder = isIzin
    ? "Contoh: Acara keluarga, Lomba sekolah, dll."
    : "Contoh: Demam, Flu, Pusing, dll.";

  openModal({
    title: isIzin ? `Keterangan Izin — ${member.nama}` : `Keterangan Sakit — ${member.nama}`,
    onClose: onCancel,
    bodyHtml: `
      <form id="form-reason" novalidate>
        <div class="form-group">
          <label for="reason-text">${label}</label>
          <div class="input-wrap">
            <input
              id="reason-text"
              type="text"
              value="${escapeHtml(initialNote)}"
              placeholder="${placeholder}"
              autofocus
            />
          </div>
        </div>
        <div style="display:flex; gap:10px;">
          <button type="button" id="btn-reason-cancel" class="btn btn-secondary" style="flex:1;">Batal</button>
          <button type="submit" id="btn-reason-save" class="btn btn-primary" style="flex:2;">Simpan</button>
        </div>
      </form>
    `
  });

  document.getElementById("btn-reason-cancel")?.addEventListener("click", () => {
    closeModal(true);
  });

  document.getElementById("form-reason")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const note = document.getElementById("reason-text").value;
    const btn = document.getElementById("btn-reason-save");
    btn.disabled = true;
    btn.textContent = "Menyimpan...";
    try {
      closeModal(false);
      await onSave(note);
    } catch (err) {
      showToast(translateAuthError(err), "error");
    }
  });
}

// =====================================================================
// 2. HALAMAN TAMPILKAN QR 60 DETIK + SALIN LINK (ADMIN)
// =====================================================================
export async function renderAdminQrView(container, profile, onSwitchTab) {
  cleanupAdminTimers();

  container.innerHTML = `
    <div class="loading-inline">
      <div class="spinner"></div>
      <p>Menyiapkan QR Code...</p>
    </div>
  `;

  let meetings = [];
  try {
    meetings = await listAllMeetings();
  } catch (err) {
    container.innerHTML = `<div class="card"><div class="alert alert-error">${escapeHtml(translateAuthError(err))}</div></div>`;
    return;
  }

  const openMeetings = meetings.filter((m) => !isMeetingEffectivelyClosed(m));
  if (openMeetings.length === 0) {
    container.innerHTML = `
      <div class="admin-wrap">
        <div class="card placeholder-box">
          <h2 class="card-title">Tidak Ada Pertemuan Aktif</h2>
          <p class="card-desc" style="margin-bottom: 18px;">
            Buat pertemuan baru terlebih dahulu untuk menampilkan QR Code presensi.
          </p>
          <button type="button" id="btn-qr-goto-pertemuan" class="btn btn-primary">
            Ke Halaman Pertemuan
          </button>
        </div>
      </div>
    `;
    document.getElementById("btn-qr-goto-pertemuan")?.addEventListener("click", () => {
      onSwitchTab?.("pertemuan");
    });
    return;
  }

  let currentMeeting =
    openMeetings.find((m) => m.id === selectedMeetingId) || openMeetings[0];
  selectedMeetingId = currentMeeting.id;

  let currentUrl = "";
  let qrIntervalSeconds = 60;
  let secondsLeft = qrIntervalSeconds;

  container.innerHTML = `
    <div class="admin-wrap">
      <div class="card qr-display-card">
        <div class="qr-top-controls">
          <div class="qr-top-select">
            <label for="qr-meeting-select">Pertemuan Aktif</label>
            <select id="qr-meeting-select" class="meeting-title-select">
              ${openMeetings
                .map(
                  (m) =>
                    `<option value="${m.id}" ${m.id === currentMeeting.id ? "selected" : ""}>${escapeHtml(m.judul)} — ${escapeHtml(formatTanggalPendek(m.tanggal))}</option>`
                )
                .join("")}
            </select>
          </div>
          <div class="qr-duration-wrap">
            <label for="qr-duration-select">Ganti QR Tiap</label>
            <select id="qr-duration-select" class="month-input" style="height: 36px; font-size: 0.82rem;">
              <option value="30">30 detik (Ketat)</option>
              <option value="60" selected>60 detik (Standar)</option>
              <option value="120">2 menit</option>
              <option value="300">5 menit</option>
              <option value="900">15 menit (Share WA)</option>
              <option value="1800">30 menit (Share WA)</option>
            </select>
          </div>
        </div>

        <h2 class="qr-meeting-heading" id="qr-meeting-title">${escapeHtml(currentMeeting.judul)}</h2>
        <p class="qr-meeting-sub" id="qr-meeting-meta">
          ${escapeHtml(formatTanggalLengkap(currentMeeting.tanggal))} • ${escapeHtml(currentMeeting.lokasi || "ROSKO")}
        </p>

        <div class="qr-canvas-frame">
          <div id="qr-code-box"></div>
        </div>

        <div class="qr-timer-wrap">
          <div class="qr-timer-text">
            QR berganti otomatis dalam <strong id="qr-seconds-text">60</strong> detik
          </div>
          <div class="progress-track">
            <div id="qr-timer-bar" class="progress-fill" style="width: 100%"></div>
          </div>
        </div>

        <div class="qr-btn-row" style="flex-wrap: wrap;">
          <button type="button" id="btn-share-qr-wa" class="btn btn-primary" style="flex: 1 1 100%;">
            Bagikan Gambar QR ke WA
          </button>
          <button type="button" id="btn-copy-qr-link" class="btn btn-secondary" style="flex: 1;">
            Salin Link
          </button>
          <button type="button" id="btn-refresh-qr" class="btn btn-secondary" style="flex: 1;">
            Ganti QR
          </button>
        </div>

        <p class="qr-hint">
          Bisa ditampilkan di layar/proyektor atau dibagikan gambarnya ke WA. Anggota dapat scan langsung lewat kamera maupun pilih gambar dari galeri.
        </p>
      </div>
    </div>
  `;

  async function rotateQrNow() {
    const qrBox = document.getElementById("qr-code-box");
    if (!qrBox) return;

    try {
      if (typeof window.QRCode === "undefined") {
        qrBox.innerHTML = `<div class="loading-inline" style="padding:40px 10px;"><div class="spinner"></div><p>Menyiapkan QR...</p></div>`;
        await loadExternalScript("https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js");
      }

      // Masa berlaku server = durasi tampilan + 35 detik toleransi untuk menyelesaikan foto selfie
      const { token } = await createMeetingToken(currentMeeting.id, qrIntervalSeconds + 35);
      currentUrl = `${getBaseAppUrl()}?m=${encodeURIComponent(currentMeeting.id)}&t=${encodeURIComponent(token)}`;

      qrBox.innerHTML = "";
      if (typeof window.QRCode !== "undefined") {
        new window.QRCode(qrBox, {
          text: currentUrl,
          width: 240,
          height: 240,
          colorDark: "#064e3b",
          colorLight: "#ffffff",
          correctLevel: window.QRCode.CorrectLevel.M
        });
      } else {
        qrBox.innerHTML = `<div class="alert alert-error">Library QR Code gagal dimuat.</div>`;
      }
      secondsLeft = qrIntervalSeconds;
      updateTimerUi();
    } catch (err) {
      showToast(translateAuthError(err), "error");
    }
  }

  function updateTimerUi() {
    const secEl = document.getElementById("qr-seconds-text");
    const barEl = document.getElementById("qr-timer-bar");
    if (secEl) {
      if (secondsLeft >= 60) {
        const mins = Math.floor(secondsLeft / 60);
        const rem = secondsLeft % 60;
        secEl.textContent = `${mins}m ${String(rem).padStart(2, "0")}d`;
      } else {
        secEl.textContent = `${secondsLeft}`;
      }
    }
    if (barEl) barEl.style.width = `${Math.max(0, (secondsLeft / qrIntervalSeconds) * 100)}%`;
  }

  /**
   * Membuat file gambar PNG QR Code yang rapi (ada bingkai putih + judul pertemuan)
   * supaya mudah dibagikan ke WhatsApp dan mudah terbaca saat di-scan dari galeri.
   */
  async function buildQrPngBlob() {
    const qrBox = document.getElementById("qr-code-box");
    const qrCanvas = qrBox?.querySelector("canvas");
    const qrImg = qrBox?.querySelector("img");
    const source = qrCanvas || qrImg;
    if (!source) throw new Error("Gambar QR belum siap.");

    const width = 440;
    const height = 520;
    const outCanvas = document.createElement("canvas");
    outCanvas.width = width;
    outCanvas.height = height;
    const ctx = outCanvas.getContext("2d");

    // Latar belakang putih bersih
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    // Garis aksen hijau atas
    ctx.fillStyle = "#0f6b47";
    ctx.fillRect(0, 0, width, 10);

    // Judul & keterangan pertemuan
    ctx.fillStyle = "#0f6b47";
    ctx.font = "bold 18px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("ABSENSI ROSKO — PC. KOTA SEMARANG", width / 2, 46);

    ctx.fillStyle = "#141816";
    ctx.font = "bold 20px sans-serif";
    const titleText =
      currentMeeting.judul.length > 30
        ? currentMeeting.judul.slice(0, 29) + "…"
        : currentMeeting.judul;
    ctx.fillText(titleText, width / 2, 76);

    ctx.fillStyle = "#4b5550";
    ctx.font = "14px sans-serif";
    ctx.fillText(
      `${formatTanggalPendek(currentMeeting.tanggal)} • ${currentMeeting.waktu || "08.00 WIB"}`,
      width / 2,
      100
    );

    // Gambar QR besar di tengah dengan ruang putih (quiet zone) agar 100% terbaca
    const qrSize = 310;
    const qrX = (width - qrSize) / 2;
    const qrY = 122;
    ctx.drawImage(source, qrX, qrY, qrSize, qrSize);

    // Petunjuk singkat di bawah
    ctx.fillStyle = "#6e7873";
    ctx.font = "13px sans-serif";
    ctx.fillText("Scan lewat kamera atau pilih dari galeri di Web Absensi ROSKO", width / 2, 470);

    return new Promise((resolve, reject) => {
      outCanvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Gagal membuat file gambar QR."));
      }, "image/png");
    });
  }

  await rotateQrNow();

  qrCountdownTimer = setInterval(() => {
    secondsLeft--;
    if (secondsLeft <= 0) {
      rotateQrNow();
    } else {
      updateTimerUi();
    }
  }, 1000);

  document.getElementById("qr-duration-select")?.addEventListener("change", async (e) => {
    const val = Number(e.target.value);
    if (!val || val < 15) return;
    qrIntervalSeconds = val;
    showToast(`Durasi ganti QR diatur ke ${val >= 60 ? `${val / 60} menit` : `${val} detik`}.`, "success");
    await rotateQrNow();
  });

  document.getElementById("qr-meeting-select")?.addEventListener("change", async (e) => {
    const found = openMeetings.find((m) => m.id === e.target.value);
    if (!found) return;
    currentMeeting = found;
    selectedMeetingId = found.id;
    document.getElementById("qr-meeting-title").textContent = found.judul;
    document.getElementById("qr-meeting-meta").textContent = `${formatTanggalLengkap(found.tanggal)} • ${found.lokasi || "ROSKO"}`;
    await rotateQrNow();
  });

  document.getElementById("btn-share-qr-wa")?.addEventListener("click", async () => {
    const btn = document.getElementById("btn-share-qr-wa");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Menyiapkan gambar QR...";
    }
    try {
      const blob = await buildQrPngBlob();
      const safeSlug = (currentMeeting.judul || "pertemuan")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
      const fileName = `QR_ROSKO_${safeSlug || "absensi"}.png`;
      const file = new File([blob], fileName, { type: "image/png" });
      const durasiLabel =
        qrIntervalSeconds >= 60 ? `${qrIntervalSeconds / 60} menit` : `${qrIntervalSeconds} detik`;
      const caption =
        `QR Presensi ROSKO — ${currentMeeting.judul}\n` +
        `${formatTanggalPendek(currentMeeting.tanggal)} • ${currentMeeting.waktu || "08.00 WIB"}\n` +
        `Simpan gambar ini lalu buka ${getBaseAppUrl()} → pilih "Scan QR dari Galeri" (berlaku ±${durasiLabel}).`;

      // 1. Di HP (Android/iOS): langsung buka menu Share dengan file gambar QR (pilih WhatsApp)
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `QR Absensi ROSKO — ${currentMeeting.judul}`,
          text: caption
        });
        showToast("Gambar QR siap dibagikan ke WhatsApp!", "success");
        return;
      }

      // 2. Di Laptop / browser yang belum mendukung share file: unduh gambar PNG + buka WhatsApp Web
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);

      window.open(`https://wa.me/?text=${encodeURIComponent(caption)}`, "_blank", "noopener");
      showToast("Gambar QR diunduh & WhatsApp dibuka. Tinggal lampirkan file QR-nya!", "success");
    } catch (err) {
      if (err?.name !== "AbortError") {
        showToast(err?.message || "Gagal membagikan gambar QR.", "error");
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Bagikan Gambar QR ke WA";
      }
    }
  });

  document.getElementById("btn-refresh-qr")?.addEventListener("click", () => {
    rotateQrNow();
    showToast("QR Code diperbarui.", "success");
  });

  document.getElementById("btn-copy-qr-link")?.addEventListener("click", async () => {
    if (!currentUrl) return;
    try {
      await navigator.clipboard.writeText(currentUrl);
      const durasiLabel =
        qrIntervalSeconds >= 60 ? `${qrIntervalSeconds / 60} menit` : `${qrIntervalSeconds} detik`;
      showToast(`Link absen disalin! (Berlaku ±${durasiLabel})`, "success");
    } catch {
      window.prompt("Salin link absen berikut:", currentUrl);
    }
  });
}

// =====================================================================
// 3. HALAMAN KELOLA ANGGOTA (ADMIN — EDIT & UBAH ROLE ADMIN <-> ANGGOTA)
// =====================================================================
export async function renderAdminAnggotaView(container, profile) {
  cleanupAdminTimers();

  container.innerHTML = `
    <div class="loading-inline">
      <div class="spinner"></div>
      <p>Memuat daftar anggota...</p>
    </div>
  `;

  let users = [];
  let search = "";

  async function refresh() {
    try {
      users = await listAllUsers();
      renderList();
    } catch (err) {
      container.innerHTML = `<div class="card"><div class="alert alert-error">${escapeHtml(translateAuthError(err))}</div></div>`;
    }
  }

  function renderList() {
    const q = search.trim().toLowerCase();
    const filtered = users.filter((u) => {
      if (!q) return true;
      return `${u.nama || ""} ${u.sekolah || ""} ${u.divisi || ""} ${u.email || ""}`.toLowerCase().includes(q);
    });

    const totalAdmin = users.filter((u) => u.role === "admin").length;
    const totalAnggota = users.length - totalAdmin;

    const rowsHtml = filtered
      .map((u) => {
        const isSelf = u.uid === profile.uid;
        const isAdminUser = u.role === "admin";
        const isActive = u.aktif !== false;

        return `
          <div class="anggota-item ${!isActive ? "anggota-inactive" : ""}">
            <div class="member-row-left">
              <div class="member-avatar-letter">${escapeHtml(getInitials(u.nama))}</div>
              <div class="member-info">
                <div class="member-name">
                  ${escapeHtml(u.nama)}
                  ${isSelf ? `<span class="self-tag">(Kamu)</span>` : ""}
                </div>
                <div class="member-meta">${escapeHtml(u.sekolah || "-")}</div>
                <div style="margin-top: 5px; display:flex; gap:6px; flex-wrap:wrap;">
                  <span class="role-badge ${isAdminUser ? "role-admin" : "role-anggota"}">
                    ${isAdminUser ? "Admin" : "Anggota"}
                  </span>
                  ${
                    u.divisi && u.divisi !== "Belum diisi"
                      ? `<span class="role-badge role-divisi">${escapeHtml(u.divisi)}</span>`
                      : ""
                  }
                  ${!isActive ? `<span class="role-badge role-off">Nonaktif</span>` : ""}
                </div>
              </div>
            </div>

            <div class="anggota-actions">
              <button type="button" class="btn btn-secondary btn-xs" data-edit-user="${u.uid}">
                Edit
              </button>
              <button
                type="button"
                class="btn ${isAdminUser ? "btn-secondary" : "btn-primary"} btn-xs"
                data-toggle-role="${u.uid}"
                ${isSelf ? "disabled" : ""}
                title="${isSelf ? "Tidak bisa mengubah peran akun sendiri" : ""}"
              >
                ${isAdminUser ? "Jadikan Anggota" : "Jadikan Admin"}
              </button>
              <button
                type="button"
                class="btn btn-outline-danger btn-xs"
                data-toggle-active="${u.uid}"
                ${isSelf ? "disabled" : ""}
              >
                ${isActive ? "Nonaktifkan" : "Aktifkan"}
              </button>
            </div>
          </div>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="admin-wrap">
        <div class="section-header-clean">
          <h1>Kelola Anggota</h1>
          <p>${users.length} Terdaftar (${totalAdmin} Admin • ${totalAnggota} Anggota)</p>
        </div>

        <div class="search-bar-row">
          <div class="search-input-wrap">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>
            </svg>
            <input
              id="search-anggota-input"
              type="search"
              placeholder="Cari nama, sekolah, atau divisi..."
              value="${escapeHtml(search)}"
            />
          </div>
        </div>

        <div class="member-list-card">
          ${rowsHtml || `<div class="empty-state"><p>Tidak ada anggota ditemukan.</p></div>`}
        </div>
      </div>
    `;

    const input = document.getElementById("search-anggota-input");
    input?.addEventListener("input", (e) => {
      search = e.target.value;
      const pos = e.target.selectionStart;
      renderList();
      const next = document.getElementById("search-anggota-input");
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });

    container.querySelectorAll("[data-edit-user]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const u = users.find((x) => x.uid === btn.dataset.editUser);
        if (!u) return;
        openModal({
          title: `Edit Data — ${u.nama}`,
          bodyHtml: `
            <form id="form-admin-edit-user" novalidate>
              <div class="form-group">
                <label for="eu-nama">Nama Lengkap</label>
                <div class="input-wrap"><input id="eu-nama" type="text" value="${escapeHtml(u.nama)}" required /></div>
              </div>
              <div class="form-group">
                <label for="eu-sekolah-select">Asal Sekolah</label>
                <div class="input-wrap">
                  <select id="eu-sekolah-select" class="form-select" required></select>
                </div>
                <div id="eu-sekolah-custom-wrap" class="school-custom-wrap hidden">
                  <div class="input-wrap">
                    <input id="eu-sekolah-custom" type="text" placeholder="Ketik nama sekolah" />
                  </div>
                </div>
              </div>
              <div class="form-group">
                <label for="eu-divisi-select">Divisi</label>
                <div class="input-wrap">
                  <select id="eu-divisi-select" class="form-select" required></select>
                </div>
              </div>
              <button type="submit" id="btn-eu-save" class="btn btn-primary btn-block">Simpan</button>
            </form>
          `
        });

        const adminEditSchoolField = bindSchoolField({
          selectId: "eu-sekolah-select",
          customWrapId: "eu-sekolah-custom-wrap",
          customInputId: "eu-sekolah-custom",
          initialValue: u.sekolah || ""
        });
        const adminEditDivisiField = bindDivisiField({
          selectId: "eu-divisi-select",
          initialValue: u.divisi || ""
        });

        document.getElementById("form-admin-edit-user")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const nama = document.getElementById("eu-nama").value;
          const sekolah = adminEditSchoolField.getValue();
          const divisi = adminEditDivisiField.getValue();
          if (sekolah.length < 2) {
            showToast("Pilih atau ketik asal sekolah terlebih dahulu.", "error");
            return;
          }
          if (!divisi) {
            showToast("Pilih divisi terlebih dahulu.", "error");
            return;
          }
          try {
            await adminUpdateUser(u.uid, { nama, sekolah, divisi });
            closeModal();
            showToast("Data anggota diperbarui.", "success");
            await refresh();
          } catch (err) {
            showToast(translateAuthError(err), "error");
          }
        });
      });
    });

    container.querySelectorAll("[data-toggle-role]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const u = users.find((x) => x.uid === btn.dataset.toggleRole);
        if (!u) return;
        const nextRole = u.role === "admin" ? "anggota" : "admin";
        if (
          !window.confirm(
            `Ubah peran ${u.nama} menjadi ${nextRole === "admin" ? "Admin" : "Anggota"}?`
          )
        ) {
          return;
        }
        try {
          await adminUpdateUser(u.uid, { role: nextRole });
          showToast(`Peran ${u.nama} diubah menjadi ${nextRole}.`, "success");
          await refresh();
        } catch (err) {
          showToast(translateAuthError(err), "error");
        }
      });
    });

    container.querySelectorAll("[data-toggle-active]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const u = users.find((x) => x.uid === btn.dataset.toggleActive);
        if (!u) return;
        const nextActive = u.aktif === false;
        if (
          !window.confirm(
            nextActive ? `Aktifkan kembali akun ${u.nama}?` : `Nonaktifkan akun ${u.nama}?`
          )
        ) {
          return;
        }
        try {
          await adminUpdateUser(u.uid, { aktif: nextActive });
          showToast(
            nextActive ? `Akun ${u.nama} diaktifkan.` : `Akun ${u.nama} dinonaktifkan.`,
            "success"
          );
          await refresh();
        } catch (err) {
          showToast(translateAuthError(err), "error");
        }
      });
    });
  }

  await refresh();
}

// =====================================================================
// 4. HALAMAN REKAP BULANAN & DOWNLOAD MICROSOFT EXCEL (.xlsx)
// =====================================================================
export async function renderAdminRekapView(container) {
  cleanupAdminTimers();

  let selectedMonth = getCurrentMonthKey();

  async function renderMonth() {
    container.innerHTML = `
      <div class="loading-inline">
        <div class="spinner"></div>
        <p>Menyusun rekap ${escapeHtml(formatNamaBulan(selectedMonth))}...</p>
      </div>
    `;

    let allMeetings = [];
    let allUsers = [];
    let monthAttendance = [];
    try {
      [allMeetings, allUsers, monthAttendance] = await Promise.all([
        listAllMeetings(),
        listAllUsers(),
        listAttendanceByMonth(selectedMonth)
      ]);
    } catch (err) {
      container.innerHTML = `<div class="card"><div class="alert alert-error">${escapeHtml(translateAuthError(err))}</div></div>`;
      return;
    }

    // Pertemuan di bulan terpilih, diurutkan dari tanggal awal -> akhir
    const monthMeetings = allMeetings
      .filter((m) => (m.monthKey || (m.tanggal || "").slice(0, 7)) === selectedMonth)
      .sort((a, b) => (a.tanggal || "").localeCompare(b.tanggal || ""));

    const members = allUsers.filter((u) => u.aktif !== false);

    // Peta cepat: `${meetingId}_${uid}` -> record
    const attMap = new Map(monthAttendance.map((r) => [`${r.meetingId}_${r.uid}`, r]));

    // Susun baris rekap seperti buku absen kelas
    const matrixRows = members.map((member, index) => {
      let countH = 0;
      let countI = 0;
      let countS = 0;
      let countA = 0;

      const cells = monthMeetings.map((m) => {
        const rec = attMap.get(`${m.id}_${member.uid}`);
        const closed = isMeetingEffectivelyClosed(m);
        let status = rec?.status || (closed ? "A" : "-");
        if (status === "H") countH++;
        else if (status === "I") countI++;
        else if (status === "S") countS++;
        else if (status === "A") countA++;

        return {
          meeting: m,
          status,
          keterangan: rec?.keterangan || ""
        };
      });

      const totalPertemuan = monthMeetings.length;
      const pctNum = totalPertemuan > 0 ? Math.round((countH / totalPertemuan) * 100) : 0;

      return {
        no: index + 1,
        member,
        cells,
        countH,
        countI,
        countS,
        countA,
        pctNum
      };
    });

    // Kumpulkan semua catatan Izin & Sakit pada bulan ini
    const notesList = [];
    for (const row of matrixRows) {
      for (const c of row.cells) {
        if (c.status === "I" || c.status === "S") {
          notesList.push({
            tanggal: c.meeting.tanggal,
            pertemuan: c.meeting.judul,
            nama: row.member.nama,
            sekolah: row.member.sekolah || "-",
            divisi: row.member.divisi && row.member.divisi !== "Belum diisi" ? row.member.divisi : "-",
            status: c.status === "I" ? "Izin" : "Sakit",
            keterangan: c.keterangan || "-"
          });
        }
      }
    }

    const avgPct =
      matrixRows.length > 0 && monthMeetings.length > 0
        ? Math.round(matrixRows.reduce((acc, r) => acc + r.pctNum, 0) / matrixRows.length)
        : 0;

    const grandH = matrixRows.reduce((acc, r) => acc + r.countH, 0);
    const grandI = matrixRows.reduce((acc, r) => acc + r.countI, 0);
    const grandS = matrixRows.reduce((acc, r) => acc + r.countS, 0);
    const grandA = matrixRows.reduce((acc, r) => acc + r.countA, 0);

    // Ringkasan per pertemuan (untuk Sheet 3 di Excel)
    const meetingSummaries = monthMeetings.map((m, idx) => {
      let mh = 0;
      let mi = 0;
      let ms = 0;
      let ma = 0;
      for (const row of matrixRows) {
        const st = row.cells[idx]?.status;
        if (st === "H") mh++;
        else if (st === "I") mi++;
        else if (st === "S") ms++;
        else if (st === "A") ma++;
      }
      return { no: idx + 1, meeting: m, h: mh, i: mi, s: ms, a: ma };
    });

    const headerDatesHtml = monthMeetings
      .map(
        (m) =>
          `<th class="col-center" title="${escapeHtml(m.judul)} (${escapeHtml(m.tanggal)})">
            <div>${escapeHtml(formatTanggalKolom(m.tanggal))}</div>
            <div class="th-sub">${escapeHtml(m.judul.length > 10 ? m.judul.slice(0, 10) + "…" : m.judul)}</div>
          </th>`
      )
      .join("");

    const bodyRowsHtml = matrixRows
      .map((row) => {
        const pctClass =
          row.pctNum >= 75 ? "pct-high" : row.pctNum >= 50 ? "pct-mid" : "pct-low";
        return `
        <tr>
          <td class="col-center col-sticky-no">${row.no}</td>
          <td class="col-sticky-name">${escapeHtml(row.member.nama)}</td>
          <td>${escapeHtml(row.member.sekolah || "-")}</td>
          <td>${escapeHtml(row.member.divisi && row.member.divisi !== "Belum diisi" ? row.member.divisi : "-")}</td>
          ${row.cells
            .map((c) => {
              const cls =
                c.status === "H"
                  ? "cell-H"
                  : c.status === "I"
                  ? "cell-I"
                  : c.status === "S"
                  ? "cell-S"
                  : c.status === "A"
                  ? "cell-A"
                  : "cell-dash";
              const clickable =
                (c.status === "I" || c.status === "S") && c.keterangan
                  ? `data-cell-note="${escapeHtml(`${row.member.nama} (${c.status === "I" ? "Izin" : "Sakit"}): ${c.keterangan}`)}" style="cursor:pointer;"`
                  : "";
              const titleAttr = c.keterangan
                ? `title="${escapeHtml(c.status === "I" ? "Izin" : "Sakit")}: ${escapeHtml(c.keterangan)}"`
                : "";
              return `<td class="col-center ${cls}" ${titleAttr} ${clickable}>${c.status}</td>`;
            })
            .join("")}
          <td class="col-center col-bold">${row.countH}</td>
          <td class="col-center">${row.countI}</td>
          <td class="col-center">${row.countS}</td>
          <td class="col-center">${row.countA}</td>
          <td class="col-center"><span class="pct-pill ${pctClass}">${row.pctNum}%</span></td>
        </tr>
      `;
      })
      .join("");

    const notesRowsHtml = notesList
      .map(
        (n) => `
        <tr>
          <td>${escapeHtml(formatTanggalPendek(n.tanggal))}</td>
          <td class="col-bold-dark">${escapeHtml(n.nama)}</td>
          <td>${escapeHtml(n.sekolah)}</td>
          <td>${escapeHtml(n.divisi || "-")}</td>
          <td><span class="pill ${n.status === "Izin" ? "pill-izin" : "pill-sakit"}">${n.status}</span></td>
          <td class="col-wrap">${escapeHtml(n.keterangan)}</td>
        </tr>
      `
      )
      .join("");

    container.innerHTML = `
      <div class="admin-wrap">
        <div class="rekap-header-bar">
          <div>
            <h1 class="rekap-title">Rekap Absensi Bulanan</h1>
            <p class="rekap-sub">${escapeHtml(formatNamaBulan(selectedMonth))} — format buku absen siap ekspor Excel</p>
          </div>
          <div class="rekap-controls">
            <input id="rekap-month-picker" type="month" value="${selectedMonth}" class="month-input" />
            <button
              type="button"
              id="btn-download-excel"
              class="btn btn-primary btn-sm"
              ${monthMeetings.length === 0 ? "disabled" : ""}
            >
              Download Excel (.xlsx)
            </button>
          </div>
        </div>

        <!-- Ringkasan Statistik Bulanan -->
        <div class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">Pertemuan</span>
            <strong class="kpi-value">${monthMeetings.length}</strong>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Anggota Aktif</span>
            <strong class="kpi-value">${members.length}</strong>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Rata-rata Hadir</span>
            <strong class="kpi-value kpi-emerald">${avgPct}%</strong>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Izin / Sakit</span>
            <strong class="kpi-value">${grandI + grandS}</strong>
          </div>
        </div>

        <div class="card" style="padding: 0; overflow: hidden;">
          ${
            monthMeetings.length === 0
              ? `<div class="empty-state"><p>Belum ada pertemuan pada ${escapeHtml(formatNamaBulan(selectedMonth))}.</p></div>`
              : `
            <div class="table-scroll">
              <table class="rekap-table">
                <thead>
                  <tr>
                    <th class="col-center col-sticky-no">No</th>
                    <th class="col-sticky-name">Nama</th>
                    <th>Sekolah</th>
                    <th>Divisi</th>
                    ${headerDatesHtml}
                    <th class="col-center">H</th>
                    <th class="col-center">I</th>
                    <th class="col-center">S</th>
                    <th class="col-center">A</th>
                    <th class="col-center">% Hadir</th>
                  </tr>
                </thead>
                <tbody>
                  ${bodyRowsHtml}
                </tbody>
                <tfoot>
                  <tr class="rekap-total-row">
                    <td colspan="${4 + monthMeetings.length}" class="col-bold-dark">Total / Rata-rata Bulan Ini</td>
                    <td class="col-center col-bold">${grandH}</td>
                    <td class="col-center">${grandI}</td>
                    <td class="col-center">${grandS}</td>
                    <td class="col-center">${grandA}</td>
                    <td class="col-center col-bold">${avgPct}%</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <div class="rekap-legend">
              <span><strong>H</strong> = Hadir</span>
              <span><strong>I</strong> = Izin</span>
              <span><strong>S</strong> = Sakit</span>
              <span><strong>A</strong> = Alpa</span>
              <span><em>Klik sel I/S untuk melihat keterangan</em></span>
            </div>
          `
          }
        </div>

        ${
          notesList.length > 0
            ? `
        <div class="card" style="padding: 16px 0 0; overflow: hidden;">
          <h3 class="card-title" style="padding: 0 18px 12px;">Catatan Keterangan Izin &amp; Sakit</h3>
          <div class="table-scroll">
            <table class="rekap-table">
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Nama</th>
                  <th>Sekolah</th>
                  <th>Divisi</th>
                  <th>Status</th>
                  <th>Keterangan (Ke mana / Sakit apa)</th>
                </tr>
              </thead>
              <tbody>
                ${notesRowsHtml}
              </tbody>
            </table>
          </div>
        </div>`
            : ""
        }
      </div>
    `;

    container.querySelectorAll("[data-cell-note]").forEach((td) => {
      td.addEventListener("click", () => {
        showToast(td.dataset.cellNote, "info");
      });
    });

    document.getElementById("rekap-month-picker")?.addEventListener("change", (e) => {
      if (!e.target.value) return;
      selectedMonth = e.target.value;
      renderMonth();
    });

    document.getElementById("btn-download-excel")?.addEventListener("click", async () => {
      const btn = document.getElementById("btn-download-excel");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Menyiapkan Excel...";
      }
      try {
        await exportRekapToExcel({
          monthKey: selectedMonth,
          monthMeetings,
          matrixRows,
          notesList,
          meetingSummaries,
          avgPct,
          grandTotals: { h: grandH, i: grandI, s: grandS, a: grandA }
        });
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Download Excel (.xlsx)";
        }
      }
    });
  }

  await renderMonth();
}

/**
 * Mengekspor rekap bulanan ke file Microsoft Excel (.xlsx) yang tertata rapi,
 * berwarna, berbingkai (border), siap cetak Landscape A4, berisi 3 sheet:
 * 1. Rekap Absensi (Nama, Sekolah, tanggal tiap pertemuan H/I/S/A, H, I, S, A, % Hadir + Total)
 * 2. Keterangan Izin & Sakit (izin ke mana / sakit apa)
 * 3. Daftar Pertemuan (rincian tiap pertemuan di bulan tersebut)
 */
async function exportRekapToExcel({
  monthKey,
  monthMeetings,
  matrixRows,
  notesList,
  meetingSummaries,
  avgPct,
  grandTotals
}) {
  const fileName = `Rekap_Absensi_ROSKO_${monthKey}.xlsx`;
  const bulanJudul = formatNamaBulan(monthKey).toUpperCase();

  // Muat library ExcelJS hanya saat tombol Download Excel diklik (hemat ~1 MB di HP)
  if (typeof window.ExcelJS === "undefined") {
    try {
      await loadExternalScript("https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js");
    } catch {
      // Akan lanjut mencoba SheetJS fallback di bawah
    }
  }

  // Utamakan ExcelJS agar hasil Excel memiliki warna header, border rapi, perataan, dan siap cetak
  if (typeof window.ExcelJS !== "undefined") {
    const wb = new window.ExcelJS.Workbook();
    wb.creator = "Absensi ROSKO";
    wb.created = new Date();

    const thinBorder = {
      top: { style: "thin", color: { argb: "FFCBD5E1" } },
      left: { style: "thin", color: { argb: "FFCBD5E1" } },
      bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
      right: { style: "thin", color: { argb: "FFCBD5E1" } }
    };

    const statusStyleMap = {
      H: { fill: "FFD1FAE5", font: "FF065F46" },
      I: { fill: "FFDBEAFE", font: "FF1E40AF" },
      S: { fill: "FFFEF3C7", font: "FF92400E" },
      A: { fill: "FFFEE2E2", font: "FF991B1B" },
      "-": { fill: "FFF8FAFC", font: "FF94A3B8" }
    };

    // ===================== SHEET 1: REKAP ABSENSI =====================
    const ws1 = wb.addWorksheet("Rekap Absensi", {
      views: [{ state: "frozen", xSplit: 4, ySplit: 4 }],
      pageSetup: {
        orientation: "landscape",
        paperSize: 9,
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0
      }
    });

    const totalCols = 4 + monthMeetings.length + 5;

    // Baris 1: Banner Judul
    ws1.mergeCells(1, 1, 1, totalCols);
    const titleCell = ws1.getCell(1, 1);
    titleCell.value = `REKAPITULASI ABSENSI ROSKO (ROHIS INDONESIA PC. KOTA SEMARANG) — ${bulanJudul}`;
    titleCell.font = { name: "Calibri", size: 13, bold: true, color: { argb: "FFFFFFFF" } };
    titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF047857" } };
    titleCell.alignment = { vertical: "middle", horizontal: "center" };
    ws1.getRow(1).height = 30;

    // Baris 2: Info Ringkasan
    ws1.mergeCells(2, 1, 2, totalCols);
    const infoCell = ws1.getCell(2, 1);
    const tglCetak = new Date().toLocaleDateString("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric"
    });
    infoCell.value = `Bulan: ${formatNamaBulan(monthKey)}   |   Jumlah Pertemuan: ${monthMeetings.length}   |   Anggota Aktif: ${matrixRows.length}   |   Rata-rata Hadir: ${avgPct}%   |   Dicetak: ${tglCetak}`;
    infoCell.font = { name: "Calibri", size: 10, italic: true, color: { argb: "FF065F46" } };
    infoCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFECFDF5" } };
    infoCell.alignment = { vertical: "middle", horizontal: "center" };
    ws1.getRow(2).height = 22;

    ws1.getRow(3).height = 8;

    // Baris 4: Header Tabel
    const headerValues = [
      "No",
      "Nama Lengkap",
      "Asal Sekolah",
      "Divisi",
      ...monthMeetings.map((m) => `${formatTanggalKolom(m.tanggal)}\n${m.judul}`),
      "H",
      "I",
      "S",
      "A",
      "% Hadir"
    ];
    const headerRow = ws1.getRow(4);
    headerValues.forEach((val, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = val;
      cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF059669" } };
      cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      cell.border = thinBorder;
    });
    headerRow.height = 32;

    // Baris Data Anggota
    matrixRows.forEach((row, idx) => {
      const excelRow = ws1.getRow(5 + idx);
      const isAlt = idx % 2 === 1;
      const baseFill = isAlt ? "FFF8FAFC" : "FFFFFFFF";
      const divisiText =
        row.member.divisi && row.member.divisi !== "Belum diisi" ? row.member.divisi : "-";

      const values = [
        row.no,
        row.member.nama,
        row.member.sekolah || "-",
        divisiText,
        ...row.cells.map((c) => c.status),
        row.countH,
        row.countI,
        row.countS,
        row.countA,
        row.pctNum / 100
      ];

      values.forEach((val, colIdx) => {
        const cell = excelRow.getCell(colIdx + 1);
        cell.value = val;
        cell.border = thinBorder;
        cell.font = { name: "Calibri", size: 10, color: { argb: "FF0F172A" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: baseFill } };

        if (colIdx === 0) {
          cell.alignment = { vertical: "middle", horizontal: "center" };
        } else if (colIdx === 1 || colIdx === 2 || colIdx === 3) {
          cell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
          if (colIdx === 1) cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF0F172A" } };
        } else if (colIdx >= 4 && colIdx < 4 + monthMeetings.length) {
          // Kolom tanggal H/I/S/A berwarna
          const st = statusStyleMap[val] || statusStyleMap["-"];
          cell.alignment = { vertical: "middle", horizontal: "center" };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: st.fill } };
          cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: st.font } };
        } else if (colIdx === totalCols - 1) {
          // Kolom % Hadir
          cell.numFmt = "0%";
          cell.alignment = { vertical: "middle", horizontal: "center" };
          const pctColor =
            row.pctNum >= 75 ? "FF065F46" : row.pctNum >= 50 ? "FF92400E" : "FF991B1B";
          cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: pctColor } };
        } else {
          // Kolom jumlah H / I / S / A
          cell.alignment = { vertical: "middle", horizontal: "center" };
          if (colIdx === 4 + monthMeetings.length) {
            cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF065F46" } };
          }
        }
      });

      excelRow.height = 22;
    });

    // Baris Total / Rata-rata
    const totalRowIdx = 5 + matrixRows.length;
    ws1.mergeCells(totalRowIdx, 1, totalRowIdx, 4 + monthMeetings.length);
    const totalRow = ws1.getRow(totalRowIdx);
    const totalLabel = totalRow.getCell(1);
    totalLabel.value = "TOTAL / RATA-RATA BULAN INI";
    totalLabel.alignment = { vertical: "middle", horizontal: "right" };

    const summaryNums = [
      grandTotals.h,
      grandTotals.i,
      grandTotals.s,
      grandTotals.a,
      avgPct / 100
    ];
    summaryNums.forEach((v, i) => {
      const c = totalRow.getCell(4 + monthMeetings.length + 1 + i);
      c.value = v;
      c.alignment = { vertical: "middle", horizontal: "center" };
      if (i === 4) c.numFmt = "0%";
    });

    for (let col = 1; col <= totalCols; col++) {
      const c = totalRow.getCell(col);
      c.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF065F46" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFECFDF5" } };
      c.border = thinBorder;
    }
    totalRow.height = 25;

    // Baris Keterangan Singkatan
    const legendIdx = totalRowIdx + 2;
    ws1.mergeCells(legendIdx, 1, legendIdx, totalCols);
    const legendCell = ws1.getCell(legendIdx, 1);
    legendCell.value = "Keterangan:   H = Hadir   |   I = Izin   |   S = Sakit   |   A = Alpa   |   % Hadir = (Jumlah Hadir ÷ Jumlah Pertemuan) × 100%";
    legendCell.font = { name: "Calibri", size: 9, italic: true, color: { argb: "FF475569" } };

    // Lebar kolom otomatis rapi
    ws1.getColumn(1).width = 6;
    ws1.getColumn(2).width = Math.max(24, ...matrixRows.map((r) => (r.member.nama || "").length + 4));
    ws1.getColumn(3).width = Math.max(20, ...matrixRows.map((r) => (r.member.sekolah || "").length + 4));
    ws1.getColumn(4).width = Math.max(18, ...matrixRows.map((r) => (r.member.divisi || "").length + 4));
    for (let i = 0; i < monthMeetings.length; i++) {
      ws1.getColumn(5 + i).width = 13;
    }
    ws1.getColumn(5 + monthMeetings.length).width = 7;
    ws1.getColumn(6 + monthMeetings.length).width = 7;
    ws1.getColumn(7 + monthMeetings.length).width = 7;
    ws1.getColumn(8 + monthMeetings.length).width = 7;
    ws1.getColumn(9 + monthMeetings.length).width = 11;

    // ===================== SHEET 2: KETERANGAN IZIN & SAKIT =====================
    const ws2 = wb.addWorksheet("Keterangan Izin & Sakit", {
      views: [{ state: "frozen", ySplit: 3 }],
      pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });

    ws2.mergeCells(1, 1, 1, 8);
    const s2Title = ws2.getCell(1, 1);
    s2Title.value = `CATATAN KETERANGAN IZIN & SAKIT — ${bulanJudul}`;
    s2Title.font = { name: "Calibri", size: 12, bold: true, color: { argb: "FFFFFFFF" } };
    s2Title.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF047857" } };
    s2Title.alignment = { vertical: "middle", horizontal: "center" };
    ws2.getRow(1).height = 28;
    ws2.getRow(2).height = 8;

    const s2Header = ws2.getRow(3);
    ["No", "Tanggal", "Pertemuan", "Nama Lengkap", "Asal Sekolah", "Divisi", "Status", "Keterangan (Ke mana / Sakit apa)"].forEach(
      (h, i) => {
        const c = s2Header.getCell(i + 1);
        c.value = h;
        c.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF059669" } };
        c.alignment = { vertical: "middle", horizontal: "center" };
        c.border = thinBorder;
      }
    );
    s2Header.height = 24;

    if (notesList.length === 0) {
      ws2.mergeCells(4, 1, 4, 8);
      const emptyC = ws2.getCell(4, 1);
      emptyC.value = "Tidak ada catatan izin atau sakit pada bulan ini.";
      emptyC.alignment = { vertical: "middle", horizontal: "center" };
      emptyC.font = { name: "Calibri", size: 10, italic: true, color: { argb: "FF64748B" } };
      ws2.getRow(4).height = 24;
    } else {
      notesList.forEach((n, idx) => {
        const r = ws2.getRow(4 + idx);
        const vals = [idx + 1, formatTanggalPendek(n.tanggal), n.pertemuan, n.nama, n.sekolah, n.divisi || "-", n.status, n.keterangan];
        vals.forEach((v, i) => {
          const c = r.getCell(i + 1);
          c.value = v;
          c.border = thinBorder;
          c.font = { name: "Calibri", size: 10, color: { argb: "FF0F172A" } };
          c.alignment = {
            vertical: "middle",
            horizontal: i === 0 || i === 6 ? "center" : "left",
            wrapText: i === 7
          };
          if (i === 6) {
            const isIzin = v === "Izin";
            c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: isIzin ? "FFDBEAFE" : "FFFEF3C7" } };
            c.font = { name: "Calibri", size: 10, bold: true, color: { argb: isIzin ? "FF1E40AF" : "FF92400E" } };
          }
        });
        r.height = 22;
      });
    }

    ws2.columns = [
      { width: 6 },
      { width: 20 },
      { width: 22 },
      { width: 24 },
      { width: 22 },
      { width: 22 },
      { width: 11 },
      { width: 38 }
    ];

    // ===================== SHEET 3: DAFTAR PERTEMUAN =====================
    const ws3 = wb.addWorksheet("Daftar Pertemuan", {
      views: [{ state: "frozen", ySplit: 3 }],
      pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });

    ws3.mergeCells(1, 1, 1, 10);
    const s3Title = ws3.getCell(1, 1);
    s3Title.value = `DAFTAR PERTEMUAN ROSKO — ${bulanJudul}`;
    s3Title.font = { name: "Calibri", size: 12, bold: true, color: { argb: "FFFFFFFF" } };
    s3Title.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF047857" } };
    s3Title.alignment = { vertical: "middle", horizontal: "center" };
    ws3.getRow(1).height = 28;
    ws3.getRow(2).height = 8;

    const s3Header = ws3.getRow(3);
    ["No", "Tanggal", "Nama Pertemuan", "Waktu", "Lokasi", "Status", "Hadir", "Izin", "Sakit", "Alpa"].forEach(
      (h, i) => {
        const c = s3Header.getCell(i + 1);
        c.value = h;
        c.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF059669" } };
        c.alignment = { vertical: "middle", horizontal: "center" };
        c.border = thinBorder;
      }
    );
    s3Header.height = 24;

    meetingSummaries.forEach((ms, idx) => {
      const r = ws3.getRow(4 + idx);
      const vals = [
        ms.no,
        formatTanggalPendek(ms.meeting.tanggal),
        ms.meeting.judul,
        ms.meeting.waktu || "-",
        ms.meeting.lokasi || "-",
        isMeetingEffectivelyClosed(ms.meeting) ? "Ditutup" : "Aktif",
        ms.h,
        ms.i,
        ms.s,
        ms.a
      ];
      vals.forEach((v, i) => {
        const c = r.getCell(i + 1);
        c.value = v;
        c.border = thinBorder;
        c.font = { name: "Calibri", size: 10, color: { argb: "FF0F172A" } };
        c.alignment = {
          vertical: "middle",
          horizontal: i === 0 || i >= 5 ? "center" : "left"
        };
      });
      r.height = 22;
    });

    ws3.columns = [
      { width: 6 },
      { width: 20 },
      { width: 24 },
      { width: 13 },
      { width: 26 },
      { width: 11 },
      { width: 9 },
      { width: 8 },
      { width: 8 },
      { width: 8 }
    ];

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);

    showToast(`File ${fileName} berhasil diunduh!`, "success");
    return;
  }

  // Fallback jika ExcelJS tidak termuat -> muat SheetJS saat dibutuhkan saja
  if (typeof window.XLSX === "undefined") {
    try {
      await loadExternalScript("https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js");
    } catch {
      showToast("Library Excel gagal dimuat. Periksa koneksi internet.", "error");
      return;
    }
  }
  if (typeof window.XLSX === "undefined") {
    showToast("Library Excel gagal dimuat. Periksa koneksi internet.", "error");
    return;
  }

  const XLSX = window.XLSX;
  const wb = XLSX.utils.book_new();
  const header = [
    "No",
    "Nama",
    "Sekolah",
    "Divisi",
    ...monthMeetings.map((m) => `${formatTanggalKolom(m.tanggal)} (${m.judul})`),
    "Hadir (H)",
    "Izin (I)",
    "Sakit (S)",
    "Alpa (A)",
    "% Hadir"
  ];
  const sheet1Data = [
    [`REKAP ABSENSI ROSKO — ${bulanJudul}`],
    [`Jumlah Pertemuan: ${monthMeetings.length}`],
    [],
    header,
    ...matrixRows.map((row) => [
      row.no,
      row.member.nama,
      row.member.sekolah || "-",
      row.member.divisi && row.member.divisi !== "Belum diisi" ? row.member.divisi : "-",
      ...row.cells.map((c) => c.status),
      row.countH,
      row.countI,
      row.countS,
      row.countA,
      `${row.pctNum}%`
    ])
  ];
  const ws1 = XLSX.utils.aoa_to_sheet(sheet1Data);
  XLSX.utils.book_append_sheet(wb, ws1, "Rekap Absensi");
  XLSX.writeFile(wb, fileName);
  showToast(`File ${fileName} berhasil diunduh!`, "success");
}

