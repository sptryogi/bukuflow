import ExcelJS from "exceljs";
import { LEVELS, type Level } from "./engine";

const LEVEL_LIST = LEVELS.join(",");
export const normLevel = (v: unknown): Level | null => {
  const s = String(v ?? "").trim().toLowerCase();
  return LEVELS.find((l) => l.toLowerCase() === s) ?? null;
};

const toBuffer = async (wb: ExcelJS.Workbook): Promise<Buffer> => Buffer.from((await wb.xlsx.writeBuffer()) as unknown as ArrayBuffer);

/** Template murid: Instansi, NIS, Nama Murid, Kelas (1-12), Level (dropdown). */
export async function buildTemplate(institutionName: string, rows = 300): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Murid", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { header: "Instansi", key: "inst", width: 34 },
    { header: "NIS", key: "nis", width: 18 },
    { header: "Nama Murid", key: "name", width: 34 },
    { header: "Kelas", key: "kelas", width: 10 },
    { header: "Level", key: "level", width: 14 },
  ];
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F766E" } };
  for (let r = 2; r <= rows + 1; r++) {
    ws.getCell(`A${r}`).value = institutionName;
    ws.getCell(`B${r}`).numFmt = "@";
    ws.getCell(`D${r}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ['"1,2,3,4,5,6,7,8,9,10,11,12"'],
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Kelas tidak valid",
      error: "Pilih kelas 1 sampai 12.",
    };
    ws.getCell(`E${r}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: [`"${LEVEL_LIST}"`],
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Level tidak valid",
      error: "Pilih salah satu: Pemula, Madya, atau Mahir.",
    };
  }
  const help = wb.addWorksheet("Petunjuk");
  help.columns = [{ width: 100 }];
  [
    "PETUNJUK PENGISIAN",
    "1. Isi kolom NIS, Nama Murid, Kelas (1-12), dan Level mulai baris 2 pada sheet 'Murid'. Kolom Instansi sudah terisi.",
    "2. NIS harus unik untuk setiap murid dan tidak boleh kosong (kolom NIS berformat teks agar angka 0 di depan tidak hilang).",
    "3. Kelas dipilih dari dropdown 1 sampai 12 (wajib). Level dipilih dari dropdown: Pemula, Madya, atau Mahir.",
    "4. Jangan mengubah judul kolom. Baris kosong akan diabaikan.",
    "5. Simpan sebagai .xlsx lalu unggah di halaman program.",
  ].forEach((t, i) => {
    help.getCell(`A${i + 1}`).value = t;
    if (i === 0) help.getCell("A1").font = { bold: true, size: 13 };
  });
  return toBuffer(wb);
}

export type ParsedRow = { line: number; nis: string; name: string; kelas: number; level: Level };

export async function parseRoster(buf: Buffer, maxStudents = 300): Promise<{ rows: ParsedRow[]; errors: string[] }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as never);
  } catch {
    return { rows: [], errors: ["File tidak dapat dibaca. Gunakan file .xlsx dari template."] };
  }
  const ws = wb.worksheets[0];
  if (!ws) return { rows: [], errors: ["File tidak berisi sheet."] };

  const find = (names: string[]) => {
    for (let c = 1; c <= Math.max(ws.columnCount, 8); c++) {
      const t = ws.getRow(1).getCell(c).text.trim().toLowerCase();
      if (names.some((n) => t === n || t.startsWith(n))) return c;
    }
    return 0;
  };
  const cNis = find(["nis"]);
  const cName = find(["nama"]);
  const cLevel = find(["level"]);
  const cKelas = find(["kelas"]);
  const missing = [!cNis && "NIS", !cName && "Nama Murid", !cKelas && "Kelas", !cLevel && "Level"].filter(Boolean);
  if (missing.length) return { rows: [], errors: [`Kolom tidak ditemukan: ${missing.join(", ")}. Gunakan template yang disediakan.`] };

  const rows: ParsedRow[] = [];
  const errors: string[] = [];
  const seen = new Map<string, number>();
  const last = Math.min(ws.rowCount, Math.max(3000, maxStudents * 2 + 100));
  for (let r = 2; r <= last; r++) {
    const row = ws.getRow(r);
    const nis = row.getCell(cNis).text.trim();
    const name = row.getCell(cName).text.trim();
    const levelRaw = row.getCell(cLevel).text.trim();
    const kelasRaw = row.getCell(cKelas).text.trim();
    if (!nis && !name && !levelRaw && !kelasRaw) continue;
    const kelas = /^\d{1,2}$/.test(kelasRaw) && Number(kelasRaw) >= 1 && Number(kelasRaw) <= 12 ? Number(kelasRaw) : null;
    const level = normLevel(levelRaw);
    const bad: string[] = [];
    if (!nis) bad.push("NIS kosong");
    else if (seen.has(nis)) bad.push(`NIS ${nis} ganda dengan baris ${seen.get(nis)}`);
    if (!name) bad.push("Nama kosong");
    if (!kelas) bad.push(kelasRaw ? `Kelas "${kelasRaw}" tidak valid (harus 1-12)` : "Kelas kosong");
    if (!level) bad.push(levelRaw ? `Level "${levelRaw}" tidak valid` : "Level kosong");
    if (bad.length) {
      errors.push(`Baris ${r}: ${bad.join(", ")}.`);
      continue;
    }
    seen.set(nis, r);
    rows.push({ line: r, nis, name, kelas: kelas!, level: level! });
  }
  if (!rows.length && !errors.length) errors.push("Tidak ada data murid di file.");
  if (rows.length > maxStudents) errors.push(`Maksimal ${maxStudents} murid per program (batas diatur admin di menu Ringkasan → Pengaturan).`);
  return { rows, errors };
}

export type GridInput = {
  weeks: number[]; // nomor minggu global yang ditampilkan
  students: { id: number; nis: string; name: string; level: string }[];
  title: (studentId: number, globalWeek: number) => string;
  avg?: (studentId: number) => string; // bila ada: kolom "Rata-rata" (rekap akhir)
};

export async function buildResultXlsx(g: GridInput, opt: { sheet?: string; numeric?: boolean; weekWidth?: number } = {}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(opt.sheet ?? "Alokasi", { views: [{ state: "frozen", xSplit: 3, ySplit: 1 }] });
  ws.columns = [
    { header: "NIS", key: "nis", width: 16 },
    { header: "Nama Murid", key: "name", width: 30 },
    { header: "Level", key: "level", width: 12 },
    ...(g.avg ? [{ header: "Rata-rata", key: "avg", width: 12 }] : []),
    ...g.weeks.map((w) => ({ header: `Minggu ke-${w}`, key: `w${w}`, width: opt.weekWidth ?? 34 })),
  ];
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F766E" } };
  for (const s of g.students) {
    const row: Record<string, string | number> = { nis: s.nis, name: s.name, level: s.level };
    if (g.avg) { const a = g.avg(s.id); row.avg = a === "" ? "" : Number(a); }
    for (const w of g.weeks) {
      const t = g.title(s.id, w);
      row[`w${w}`] = opt.numeric && t !== "" ? Number(t) : t;
    }
    ws.addRow(row);
  }
  ws.getColumn(1).numFmt = "@";
  return toBuffer(wb);
}

// ---------- Alokasi per minggu (admin): unduh, ubah Judul Buku, unggah, sinkron ----------
export type WeekAllocRow = { nis: string; name: string; level: string; title: string };

export async function buildWeekAllocXlsx(rows: WeekAllocRow[], books: { title: string; level: string }[], weekLabel: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Alokasi", { views: [{ state: "frozen", xSplit: 2, ySplit: 1 }] });
  ws.columns = [
    { header: "NIS", key: "nis", width: 16 },
    { header: "Nama Murid", key: "name", width: 32 },
    { header: "Level", key: "level", width: 12 },
    { header: "Judul Buku", key: "title", width: 46 },
  ];
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F766E" } };
  const list = wb.addWorksheet("Daftar Buku");
  list.columns = [{ header: "Judul", key: "t", width: 50 }, { header: "Level", key: "l", width: 12 }];
  books.forEach((b) => list.addRow({ t: b.title, l: b.level }));
  rows.forEach((r, i) => {
    ws.addRow(r);
    ws.getCell(`D${i + 2}`).dataValidation = { type: "list", allowBlank: false, formulae: [`'Daftar Buku'!$A$2:$A$${books.length + 1}`], showErrorMessage: true, errorTitle: "Judul tidak dikenal", error: "Pilih judul dari daftar buku." };
  });
  ws.getColumn(1).numFmt = "@";
  const help = wb.addWorksheet("Petunjuk");
  help.columns = [{ width: 100 }];
  ["ALOKASI " + weekLabel.toUpperCase(), "Ubah hanya kolom Judul Buku (pilih dari dropdown). NIS, Nama, Level dipakai untuk mengenali murid; jangan diubah.", "Setelah diunggah, sistem menampilkan pratinjau perubahan dan peringatan (mis. judul pernah diterima murid) sebelum disimpan."].forEach((t, i) => (help.getCell(`A${i + 1}`).value = t));
  return toBuffer(wb);
}

export async function parseWeekAlloc(buf: Buffer): Promise<{ rows: (WeekAllocRow & { line: number })[]; errors: string[] }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as never);
  } catch {
    return { rows: [], errors: ["File tidak dapat dibaca. Gunakan file .xlsx hasil unduhan alokasi minggu."] };
  }
  const ws = wb.worksheets[0];
  if (!ws) return { rows: [], errors: ["File tidak berisi sheet."] };
  const find = (names: string[]) => {
    for (let c = 1; c <= Math.max(ws.columnCount, 8); c++) {
      const t = ws.getRow(1).getCell(c).text.trim().toLowerCase();
      if (names.some((n) => t === n || t.startsWith(n))) return c;
    }
    return 0;
  };
  const cNis = find(["nis"]), cName = find(["nama"]), cLevel = find(["level"]), cTitle = find(["judul"]);
  if (!cTitle || (!cNis && !cName)) return { rows: [], errors: ["Kolom tidak ditemukan. Wajib ada: NIS atau Nama Murid, dan Judul Buku."] };
  const rows: (WeekAllocRow & { line: number })[] = [];
  const last = Math.min(ws.rowCount, 6000);
  for (let r = 2; r <= last; r++) {
    const row = ws.getRow(r);
    const t = row.getCell(cTitle).text.trim();
    const nis = cNis ? row.getCell(cNis).text.trim() : "";
    const name = cName ? row.getCell(cName).text.trim() : "";
    if (!nis && !name && !t) continue;
    rows.push({ line: r, nis, name, level: cLevel ? row.getCell(cLevel).text.trim() : "", title: t });
  }
  return { rows, errors: rows.length ? [] : ["Tidak ada baris data."] };
}
