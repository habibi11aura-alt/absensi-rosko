import {
  db,
  collection,
  doc,
  addDoc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  serverTimestamp,
  Timestamp
} from "./firebase-app.js";

// =====================================================================
// HELPER TANGGAL INDONESIA
// =====================================================================
const HARI_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const BULAN_ID = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];
const BULAN_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
  "Jul", "Agu", "Sep", "Okt", "Nov", "Des"
];

export function formatTanggalLengkap(isoDate) {
  if (!isoDate) return "-";
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(y, m - 1, d);
  return `${HARI_ID[dt.getDay()]}, ${d} ${BULAN_ID[m - 1]} ${y}`;
}

export function formatTanggalPendek(isoDate) {
  if (!isoDate) return "-";
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(y, m - 1, d);
  return `${HARI_ID[dt.getDay()]}, ${d} ${BULAN_SHORT[m - 1]} ${y}`;
}

export function formatTanggalKolom(isoDate) {
  if (!isoDate) return "-";
  const [, m, d] = isoDate.split("-");
  return `${d}/${m}`;
}

export function formatNamaBulan(monthKey) {
  if (!monthKey) return "-";
  const [y, m] = monthKey.split("-").map(Number);
  if (!y || !m) return monthKey;
  return `${BULAN_ID[m - 1]} ${y}`;
}

export function getCurrentMonthKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function getTodayIsoDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatWaktuTimestamp(ts) {
  if (!ts) return "-";
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) + " WIB";
}

/**
 * Mengecek apakah pertemuan sudah tertutup (baik ditutup manual oleh Admin
 * maupun sudah melewati batas waktu autoCloseAt).
 */
export function isMeetingEffectivelyClosed(meeting) {
  if (!meeting) return true;
  if (meeting.status === "closed") return true;
  if (meeting.autoCloseAt) {
    const ms =
      typeof meeting.autoCloseAt.toMillis === "function"
        ? meeting.autoCloseAt.toMillis()
        : new Date(meeting.autoCloseAt).getTime();
    if (!Number.isNaN(ms) && Date.now() >= ms) {
      return true;
    }
  }
  return false;
}

export function getAutoCloseMillis(meeting) {
  if (!meeting?.autoCloseAt) return null;
  const ms =
    typeof meeting.autoCloseAt.toMillis === "function"
      ? meeting.autoCloseAt.toMillis()
      : new Date(meeting.autoCloseAt).getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function formatAutoCloseLabel(meeting) {
  const ms = getAutoCloseMillis(meeting);
  if (!ms) return "";
  const d = new Date(ms);
  return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) + " WIB";
}

// =====================================================================
// USERS (KHUSUS ADMIN)
// =====================================================================
export async function listAllUsers() {
  const snap = await getDocs(collection(db, "users"));
  const users = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  return users.sort((a, b) => (a.nama || "").localeCompare(b.nama || "", "id"));
}

export async function adminUpdateUser(uid, { nama, sekolah, divisi, role, aktif }) {
  const payload = { updatedAt: serverTimestamp() };
  if (typeof nama === "string") payload.nama = nama.trim();
  if (typeof sekolah === "string") payload.sekolah = sekolah.trim();
  if (typeof divisi === "string") payload.divisi = divisi.trim();
  if (role === "admin" || role === "anggota") payload.role = role;
  if (typeof aktif === "boolean") payload.aktif = aktif;
  await updateDoc(doc(db, "users", uid), payload);
}

// =====================================================================
// MEETINGS (PERTEMUAN)
// =====================================================================
export async function listAllMeetings() {
  const snap = await getDocs(collection(db, "meetings"));
  const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  // Urutkan terbaru dulu berdasarkan tanggal lalu waktu dibuat
  return list.sort((a, b) => {
    const cmp = (b.tanggal || "").localeCompare(a.tanggal || "");
    if (cmp !== 0) return cmp;
    const ta = a.createdAt?.seconds || 0;
    const tb = b.createdAt?.seconds || 0;
    return tb - ta;
  });
}

export async function getMeetingById(meetingId) {
  const snap = await getDoc(doc(db, "meetings", meetingId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() };
}

export async function createMeeting({
  judul,
  tanggal,
  waktu,
  lokasi,
  jamTutup = "",
  createdBy
}) {
  const cleanJudul = judul.trim();
  const cleanLokasi = lokasi.trim();
  const cleanWaktu = waktu.trim();
  if (cleanJudul.length < 2) throw new Error("Judul pertemuan minimal 2 karakter.");
  if (!tanggal) throw new Error("Tanggal pertemuan wajib diisi.");

  let autoCloseAt = null;
  const cleanJamTutup = String(jamTutup || "").trim();
  if (cleanJamTutup) {
    const [y, m, d] = tanggal.split("-").map(Number);
    const [hh, mm] = cleanJamTutup.split(":").map(Number);
    if (y && m && d && !Number.isNaN(hh) && !Number.isNaN(mm)) {
      const closeDate = new Date(y, m - 1, d, hh, mm, 0, 0);
      autoCloseAt = Timestamp.fromDate(closeDate);
    }
  }

  const monthKey = tanggal.slice(0, 7);
  const ref = await addDoc(collection(db, "meetings"), {
    judul: cleanJudul,
    tanggal,
    monthKey,
    waktu: cleanWaktu || "08.00 WIB",
    lokasi: cleanLokasi || "ROSKO",
    status: "open",
    jamTutup: cleanJamTutup,
    autoCloseAt,
    createdBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  return ref.id;
}

export async function updateMeetingStatus(meetingId, status) {
  await updateDoc(doc(db, "meetings", meetingId), {
    status,
    updatedAt: serverTimestamp()
  });
}

/**
 * Membuka kembali pertemuan (misal untuk anggota yang tadi terkendala HP / belum sempat absen),
 * baik secara manual (tanpa batas waktu) maupun dengan batas tutup otomatis baru.
 */
export async function reopenMeeting(meetingId, { extraMinutes = 0, jamTutup = "", tanggal = "" } = {}) {
  let autoCloseAt = null;
  let cleanJamTutup = "";

  if (extraMinutes > 0) {
    const target = new Date(Date.now() + extraMinutes * 60 * 1000);
    autoCloseAt = Timestamp.fromDate(target);
    cleanJamTutup = `${String(target.getHours()).padStart(2, "0")}:${String(target.getMinutes()).padStart(2, "0")}`;
  } else if (jamTutup && tanggal) {
    const [y, m, d] = tanggal.split("-").map(Number);
    const [hh, mm] = jamTutup.split(":").map(Number);
    if (y && m && d && !Number.isNaN(hh) && !Number.isNaN(mm)) {
      const closeDate = new Date(y, m - 1, d, hh, mm, 0, 0);
      autoCloseAt = Timestamp.fromDate(closeDate);
      cleanJamTutup = jamTutup;
    }
  }

  await updateDoc(doc(db, "meetings", meetingId), {
    status: "open",
    autoCloseAt,
    jamTutup: cleanJamTutup,
    updatedAt: serverTimestamp()
  });
}

/**
 * Menghapus pertemuan beserta seluruh data kehadiran & token QR terkait
 * agar tidak menyisakan data yatim di riwayat maupun rekap bulanan.
 */
export async function deleteMeetingAndData(meetingId) {
  // 1. Hapus semua catatan kehadiran pertemuan ini
  const attSnap = await getDocs(
    query(collection(db, "attendance"), where("meetingId", "==", meetingId))
  );
  await Promise.all(attSnap.docs.map((d) => deleteDoc(d.ref)));

  // 2. Hapus semua token QR subkoleksi pertemuan ini
  const tokenSnap = await getDocs(collection(db, "meetings", meetingId, "tokens"));
  await Promise.all(tokenSnap.docs.map((d) => deleteDoc(d.ref)));

  // 3. Hapus dokumen pertemuan
  await deleteDoc(doc(db, "meetings", meetingId));
}

/**
 * Memantau pertemuan berstatus 'open' secara real-time.
 * Begitu admin membuat atau menutup pertemuan, layar anggota otomatis ikut berubah.
 */
export function subscribeOpenMeetings(onUpdate) {
  const q = query(collection(db, "meetings"), where("status", "==", "open"));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => {
          const cmp = (b.tanggal || "").localeCompare(a.tanggal || "");
          if (cmp !== 0) return cmp;
          return (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0);
        });
      onUpdate(list);
    },
    () => {}
  );
}

/**
 * Memantau kehadiran suatu pertemuan secara real-time untuk halaman Admin.
 * Begitu anggota selfie Hadir atau kirim Izin/Sakit, daftar Admin langsung ter-update.
 */
export function subscribeMeetingAttendance(meetingId, onUpdate) {
  const q = query(collection(db, "attendance"), where("meetingId", "==", meetingId));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      onUpdate(list);
    },
    () => {}
  );
}

// =====================================================================
// TOKEN QR DINAMIS (BERGANTI TIAP 60 DETIK)
// =====================================================================
function generateRandomToken(length = 18) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

/**
 * Membuat token QR baru untuk pertemuan.
 * QR berganti di layar setiap 60 detik, dan token diberi masa berlaku 95 detik
 * agar anggota yang memindai di detik akhir tetap sempat mengambil selfie.
 */
export async function createMeetingToken(meetingId, ttlSeconds = 95) {
  const token = generateRandomToken(18);
  const expiresAt = Timestamp.fromMillis(Date.now() + ttlSeconds * 1000);
  await setDoc(doc(db, "meetings", meetingId, "tokens", token), {
    createdAt: serverTimestamp(),
    expiresAt
  });
  return { token, expiresAt };
}

// =====================================================================
// ATTENDANCE (KEHADIRAN — ID DOKUMEN: {meetingId}_{uid})
// =====================================================================
export async function listAttendanceByMeeting(meetingId) {
  const q = query(collection(db, "attendance"), where("meetingId", "==", meetingId));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function listAttendanceByMonth(monthKey) {
  const q = query(collection(db, "attendance"), where("monthKey", "==", monthKey));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function listMyAttendance(uid) {
  const q = query(collection(db, "attendance"), where("uid", "==", uid));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function getMyMeetingAttendance(meetingId, uid) {
  const docId = `${meetingId}_${uid}`;
  const snap = await getDoc(doc(db, "attendance", docId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() };
}

/**
 * Pengiriman presensi mandiri oleh Anggota (atau Admin melalui menu Absen).
 * ID dokumen selalu {meetingId}_{uid}.
 * Firestore Security Rules menolak jika pertemuan tutup, token QR salah/kedaluwarsa,
 * foto selfie kosong, atau anggota sudah pernah absen di pertemuan ini.
 */
export async function submitSelfAttendance({
  meeting,
  profile,
  scannedToken,
  selfieData
}) {
  const docId = `${meeting.id}_${profile.uid}`;
  const existing = await getDoc(doc(db, "attendance", docId));
  if (existing.exists()) {
    throw new Error("Kamu sudah tercatat absen pada pertemuan ini.");
  }

  await setDoc(doc(db, "attendance", docId), {
    meetingId: meeting.id,
    monthKey: meeting.monthKey || (meeting.tanggal || "").slice(0, 7),
    meetingTitle: meeting.judul || "Pertemuan",
    meetingDate: meeting.tanggal || getTodayIsoDate(),
    uid: profile.uid,
    nama: profile.nama,
    sekolah: profile.sekolah,
    status: "H",
    keterangan: "",
    selfieData,
    scannedToken,
    recordedBy: profile.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

/**
 * Pengajuan Izin ('I') atau Sakit ('S') mandiri oleh Anggota pada pertemuan yang sedang aktif.
 * Wajib menyertakan keterangan (izin ke mana / sakit apa). Tetap maksimal 1 kali per pertemuan.
 */
export async function submitSelfExcuse({
  meeting,
  profile,
  status,
  keterangan
}) {
  if (status !== "I" && status !== "S") {
    throw new Error("Status hanya boleh Izin (I) atau Sakit (S).");
  }
  const cleanNote = String(keterangan || "").trim();
  if (cleanNote.length < 3) {
    throw new Error("Isi keterangan minimal 3 huruf (misalnya izin ke mana atau sakit apa).");
  }

  const docId = `${meeting.id}_${profile.uid}`;
  const existing = await getDoc(doc(db, "attendance", docId));
  if (existing.exists()) {
    throw new Error("Kamu sudah tercatat absen pada pertemuan ini.");
  }

  await setDoc(doc(db, "attendance", docId), {
    meetingId: meeting.id,
    monthKey: meeting.monthKey || (meeting.tanggal || "").slice(0, 7),
    meetingTitle: meeting.judul || "Pertemuan",
    meetingDate: meeting.tanggal || getTodayIsoDate(),
    uid: profile.uid,
    nama: profile.nama,
    sekolah: profile.sekolah,
    status,
    keterangan: cleanNote,
    selfieData: "",
    scannedToken: "",
    recordedBy: profile.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

/**
 * Admin mencatat atau mengubah status kehadiran (H / I / S / A) beserta keterangan
 * (misalnya izin ke mana, atau sakit apa).
 */
export async function adminSetAttendance({
  meeting,
  member,
  status,
  keterangan = "",
  adminUid
}) {
  const docId = `${meeting.id}_${member.uid}`;
  const ref = doc(db, "attendance", docId);
  const existing = await getDoc(ref);
  const existingData = existing.exists() ? existing.data() : {};

  await setDoc(
    ref,
    {
      meetingId: meeting.id,
      monthKey: meeting.monthKey || (meeting.tanggal || "").slice(0, 7),
      meetingTitle: meeting.judul || "Pertemuan",
      meetingDate: meeting.tanggal || getTodayIsoDate(),
      uid: member.uid,
      nama: member.nama || existingData.nama || "Anggota",
      sekolah: member.sekolah || existingData.sekolah || "-",
      status,
      keterangan: status === "I" || status === "S" ? keterangan.trim() : "",
      selfieData: existingData.selfieData || "",
      scannedToken: existingData.scannedToken || "",
      recordedBy: adminUid,
      createdAt: existingData.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );
}

