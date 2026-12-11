"use server";

import { sql } from "@/lib/db";
import { actor } from "@/lib/session";
import { allBooks, getProgram, programCells, programRoster, readHistory } from "@/lib/q";
import { persistProgram } from "@/lib/build";
import { parseWeekAlloc } from "@/lib/excel";
import { findBook, closestBooks, matchStudentLoose } from "@/lib/match";
import { LEVELS, type Level } from "@/lib/engine";
import { releasedWeeks } from "@/lib/schedule";
import { fail, ok, refresh, run, toInt } from "@/lib/act";
import type { Result, SyncAlert, SyncChange, SyncPreview } from "@/lib/result";
import type { Program } from "@/lib/types";

const asAdmin = (fn: Parameters<typeof run>[0]) => run(fn, "admin");

async function prog(id: unknown): Promise<Program> {
  const p = await getProgram(Number(id));
  if (!p) throw new Error("Program tidak ditemukan.");
  if (p.status !== "siap") throw new Error("Program belum punya alokasi.");
  return p;
}

/** Ubah data murid dalam program (nama, NIS, kelas, level). Mode kelompok: level tidak dapat diubah per murid. */
export async function updateStudent(fd: FormData): Promise<Result> {
  return asAdmin(async () => {
    const p = await getProgram(Number(fd.get("program_id")));
    const sid = toInt(fd.get("student_id"), 1, 2_000_000_000);
    if (!p || !sid) return fail("Data tidak valid.");
    const name = String(fd.get("name") ?? "").trim();
    const nis = String(fd.get("nis") ?? "").trim();
    const kelas = toInt(fd.get("kelas"), 1, 12);
    const level = LEVELS.find((l) => l === String(fd.get("level"))) as Level | undefined;
    if (name.length < 2 || name.length > 150) return fail("Nama wajib diisi (2-150 karakter).");
    if (!nis || nis.length > 40) return fail("NIS wajib diisi.");
    if (!kelas) return fail("Kelas harus 1 sampai 12.");
    if (!level) return fail("Level tidak valid.");
    const cur = (await programRoster(p.id)).find((r) => r.id === sid);
    if (!cur) return fail("Murid tidak ada di program ini.");
    if (p.alloc_mode === "kelompok" && cur.level !== level) return fail("Mode kelompok: level murid tidak dapat diubah satuan karena satu kelompok harus satu level. Ubah lewat unggah ulang data murid.");
    await sql().transaction([
      sql()`UPDATE students SET nis = ${nis}, name = ${name}, kelas = ${kelas}, level = ${level} WHERE id = ${sid} AND institution_id = ${p.institution_id}`,
      sql()`UPDATE program_students SET level = ${level} WHERE program_id = ${p.id} AND student_id = ${sid}`,
    ]);
    refresh();
    return ok(`Data ${name} disimpan.${cur.level !== level ? " Alokasi minggu yang belum dirilis tidak berubah otomatis; gunakan “Buat ulang minggu belum dirilis” bila perlu." : ""}`);
  });
}

/** Ganti judul satu murid pada satu minggu (mode kelompok: seluruh anggota kelompok). Peringatan bila judul pernah diterima. */
export async function setAllocation(programId: number, studentId: number, week: number, bookId: number): Promise<Result> {
  return asAdmin(async () => {
    const p = await prog(programId);
    if (!Number.isInteger(week) || week < 1 || week > p.weeks) return fail("Minggu tidak valid.");
    const [roster, books, cells] = await Promise.all([programRoster(p.id), allBooks(), programCells(p.id)]);
    const me = roster.find((r) => r.id === studentId);
    const book = books.find((b) => b.id === bookId);
    if (!me || !book) return fail("Murid atau buku tidak ditemukan.");
    const ids = p.alloc_mode === "kelompok" && me.grp != null ? roster.filter((r) => r.grp === me.grp).map((r) => r.id) : [me.id];
    const warn: string[] = [];
    for (const sid of ids) {
      const dup = cells.find((c) => c.student_id === sid && c.book_id === bookId && c.week !== week);
      if (dup) warn.push(`${roster.find((r) => r.id === sid)!.name} sudah menerima judul ini di minggu ke-${p.week_offset + dup.week}.`);
    }
    await sql().query(
      `INSERT INTO allocations (program_id, student_id, week, book_id) SELECT $1::int, x, $2::int, $3::int FROM unnest($4::int[]) AS x
       ON CONFLICT (program_id, student_id, week) DO UPDATE SET book_id = EXCLUDED.book_id`,
      [p.id, week, bookId, ids],
    );
    refresh();
    return ok(`Minggu ke-${p.week_offset + week}: ${book.title}${ids.length > 1 ? ` (untuk ${ids.length} anggota kelompok)` : ""}.`, warn);
  });
}

/** Sinkron alokasi satu minggu dari Excel. apply=0: pratinjau + peringatan; apply=1: simpan. Peringatan merah tidak memblokir. */
export async function syncWeekExcel(fd: FormData): Promise<SyncPreview> {
  try {
    await actor("admin");
    const p = await prog(fd.get("program_id"));
    const week = toInt(fd.get("week"), 1, p.weeks);
    if (!week) return { ok: false, error: "Minggu tidak valid." };
    const f = fd.get("file");
    if (!(f instanceof File) || f.size === 0) return { ok: false, error: "Pilih file Excel (.xlsx) hasil unduhan alokasi minggu." };
    if (f.size > 3 * 1024 * 1024) return { ok: false, error: "Ukuran file maksimal 3 MB." };
    const parsed = await parseWeekAlloc(Buffer.from(await f.arrayBuffer()));
    if (parsed.errors.length) return { ok: false, error: parsed.errors[0] };

    const [roster, books, cells, hist] = await Promise.all([programRoster(p.id), allBooks(), programCells(p.id), readHistory(p.id, p.institution_id)]);
    const bookTitle = new Map(books.map((b) => [b.id, b.title]));
    const cur = new Map(cells.filter((c) => c.week === week).map((c) => [c.student_id, c.book_id]));
    const errors: string[] = [];
    const picked = new Map<number, { row: number; book: (typeof books)[number] }>();
    let skipped = 0;
    for (const r of parsed.rows) {
      // judul kosong atau "-": murid tidak menerima buku minggu ini / tidak diubah
      if (!r.title || /^[\s\-–—_.\/]+$/.test(r.title) || /^(tidak ada|n\/?a|kosong)$/i.test(r.title.trim())) { skipped++; continue; }
      let st = r.nis ? roster.find((x) => x.nis === r.nis) : undefined;
      if (!st) {
        const hit = matchStudentLoose(roster.map((x) => ({ id: x.id, nis: x.nis, name: x.name, level: x.level })), r.nis, r.name, r.level);
        st = hit ? roster.find((x) => x.id === hit.id) : undefined;
      }
      if (!st) { errors.push(`Baris ${r.line}: murid tidak ditemukan (${r.nis || r.name}).`); continue; }
      const b = findBook(books, r.title);
      if (!b) { errors.push(`Baris ${r.line} (${st.name}): judul "${r.title}" tidak dikenali. Mungkin maksud: ${closestBooks(books, r.title).map((x) => `"${x.title}"`).join(" atau ")}.`); continue; }
      picked.set(st.id, { row: r.line, book: b });
    }

    const finalBook = new Map(cur);
    for (const [sid, v] of picked) finalBook.set(sid, v.book.id);
    const changes: SyncChange[] = [];
    let unchanged = 0;
    for (const [sid, v] of picked) {
      if (cur.get(sid) === v.book.id) { unchanged++; continue; }
      const st = roster.find((x) => x.id === sid)!;
      const alerts: SyncAlert[] = [];
      const dup = cells.find((c) => c.student_id === sid && c.book_id === v.book.id && c.week !== week);
      if (dup) alerts.push({ kind: "merah", text: `Sudah pernah diterima di minggu ke-${p.week_offset + dup.week}.` });
      else if (hist.hard.get(sid)?.has(v.book.id)) alerts.push({ kind: "merah", text: "Sudah pernah diterima di program sebelumnya." });
      if (v.book.level !== st.level) alerts.push({ kind: "kuning", text: `Judul level ${v.book.level}, murid level ${st.level}.` });
      if (p.alloc_mode === "kelompok" && st.grp != null) {
        const diff = roster.filter((x) => x.grp === st.grp && x.id !== sid && finalBook.get(x.id) !== v.book.id);
        if (diff.length) alerts.push({ kind: "kuning", text: `Anggota kelompok ${st.grp} lain memakai judul berbeda (${diff.length} murid).` });
      }
      changes.push({ sid, nis: st.nis, name: st.name, level: st.level, from: cur.get(sid) ? (bookTitle.get(cur.get(sid)!) ?? null) : null, to: v.book.title, alerts });
    }

    const apply = String(fd.get("apply")) === "1";
    if (!apply) return { ok: true, week, changes, unchanged, skipped, errors, applied: false };
    if (errors.length) return { ok: false, error: "Masih ada baris yang tidak dikenali. Perbaiki file lalu periksa ulang." };
    if (changes.length) {
      await sql().query(
        `INSERT INTO allocations (program_id, student_id, week, book_id) SELECT $1::int, x, $2::int, y FROM unnest($3::int[], $4::int[]) AS t(x, y)
         ON CONFLICT (program_id, student_id, week) DO UPDATE SET book_id = EXCLUDED.book_id`,
        [p.id, week, changes.map((c) => c.sid), changes.map((c) => picked.get(c.sid)!.book.id)],
      );
      refresh();
    }
    return { ok: true, week, changes, unchanged, skipped, errors, applied: true, message: `${changes.length} alokasi minggu ke-${p.week_offset + week} disinkronkan${changes.some((c) => c.alerts.some((a) => a.kind === "merah")) ? " (ada peringatan merah yang Anda setujui)" : ""}.` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Terjadi kesalahan." };
  }
}

/** Izinkan guru mengunggah asesmen untuk minggu-minggu tertentu (mis. minggu lampau yang sudah diisi manual). */
export async function setAssessUnlocked(programId: number, weeks: number[]): Promise<Result> {
  return asAdmin(async () => {
    const p = await prog(programId);
    const rel = releasedWeeks(p.start_date, p.weeks, Date.now());
    const ok_ = [...new Set(weeks.filter((w) => Number.isInteger(w) && w >= 1 && w <= Math.max(rel, 1)))].sort((a, b) => a - b);
    await sql().query(`UPDATE programs SET assess_unlocked = $2::int[] WHERE id = $1`, [p.id, ok_]);
    refresh();
    return ok(ok_.length ? `Unggah asesmen dibuka untuk minggu ke-${ok_.map((w) => p.week_offset + w).join(", ")}.` : "Semua izin khusus ditutup; jadwal normal berlaku.");
  });
}

/** Buat ulang alokasi minggu yang belum dirilis (mis. setelah level murid berubah). Minggu yang sudah dirilis tidak disentuh. */
export async function regenerateFuture(programId: number): Promise<Result> {
  return asAdmin(async () => {
    const p = await prog(programId);
    const from = releasedWeeks(p.start_date, p.weeks, Date.now()) + 1;
    if (from > p.weeks) return fail("Semua minggu sudah dirilis.");
    const r = await persistProgram(p, await programRoster(p.id), from, false);
    if (r.ok) refresh();
    return r;
  });
}
