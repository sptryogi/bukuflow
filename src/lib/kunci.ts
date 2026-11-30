// Impor kunci jawaban dari Excel (dipakai tombol di Admin -> Buku). Kolom dikenali dari judulnya.
import ExcelJS from "exceljs";
import { findBook } from "./match";

export type KunciRow = { title: string; no: number; question: string; expected: string };

export async function parseKunci(buf: Buffer): Promise<{ rows: KunciRow[]; error?: string }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as never);
  } catch {
    return { rows: [], error: "File tidak dapat dibaca. Gunakan file .xlsx." };
  }
  const ws = wb.worksheets[0];
  if (!ws) return { rows: [], error: "File tidak berisi sheet." };
  const hdr: [number, string][] = [];
  ws.getRow(1).eachCell((c, i) => hdr.push([i, c.text.trim().toLowerCase()]));
  const col = (t: (s: string) => boolean) => hdr.find(([, s]) => t(s))?.[0];
  const cTitle = col((s) => s.startsWith("judul"));
  const cNo = col((s) => /^no(m[eo]r)?\b/.test(s));
  const cQ = col((s) => s.startsWith("pertanyaan"));
  const cA = col((s) => s.startsWith("jawaban"));
  if (!cTitle || !cNo || !cQ || !cA) return { rows: [], error: `Kolom wajib: Judul, Nomer Pertanyaan, Pertanyaan, Jawaban yang diharapkan. Terbaca: ${hdr.map(([, s]) => s).join(" | ")}` };
  const rows: KunciRow[] = [];
  for (let r = 2; r <= Math.min(ws.rowCount, 5000); r++) {
    const row = ws.getRow(r);
    const no = Math.round(Number(row.getCell(cNo).text));
    const title = row.getCell(cTitle).text.trim();
    if (title && no >= 1 && no <= 10) rows.push({ title, no, question: row.getCell(cQ).text.trim(), expected: row.getCell(cA).text.trim() });
  }
  return { rows, error: rows.length ? undefined : "Tidak ada baris soal (nomor 1-10) di file." };
}

export const matchTitles = <T extends { id: number; title: string }>(books: T[], rows: KunciRow[]) => {
  const byTitle = new Map<string, T | null>();
  for (const r of rows) if (!byTitle.has(r.title)) byTitle.set(r.title, findBook(books, r.title));
  return byTitle;
};
