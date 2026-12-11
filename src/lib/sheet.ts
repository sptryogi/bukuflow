// Membuat lembar asesmen per murid dari template 1 halaman: isi NIS, Nama, Kelas, Level, Tanggal; hapus penghitung halaman.
// Hanya bergantung pada pdf-lib (bisa diuji tanpa Next). Koordinat mengikuti PDF stok asesmen (A4, 595.28 x 841.89 pt).
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

const clean = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7E]/g, "?");

function fitSize(font: PDFFont, text: string, size: number, max: number, min = 6.5): number {
  let s = size;
  while (s > min && font.widthOfTextAtSize(text, s) > max) s -= 0.25;
  return s;
}

export type QItem = { no: number; question: string };
export type SheetFields = { nis: string; name: string; date: string; level?: string; kelas?: number | null };

export async function openTemplate(b64: string): Promise<PDFDocument> {
  return PDFDocument.load(Buffer.from(b64, "base64"));
}

export async function stampSheet(src: PDFDocument, f: SheetFields, qs?: QItem[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const [pg] = await out.copyPages(src, [0]);
  out.addPage(pg);
  const font = await out.embedFont(StandardFonts.Helvetica);
  const H = pg.getSize().height;
  const white = rgb(1, 1, 1);

  // Hapus penghitung "n / N" di pojok kanan bawah.
  pg.drawRectangle({ x: 520, y: H - 824, width: 36, height: 15, color: white, borderWidth: 0 });

  const ink = rgb(0.05, 0.1, 0.35);
  const put = (text: string, x: number, baseTop: number, maxW: number, size: number) => {
    const t = clean(text);
    pg.drawText(t, { x, y: H - baseTop, size: fitSize(font, t, size, maxW), font, color: ink });
  };
  put(f.name, 86, 88.4, 458, 11);          // garis Nama: x 84-547
  put(f.nis, 75.5, 111.4, 68, 10);
  if (f.kelas) put(String(f.kelas), 197, 111.4, 66, 10); // garis Kelas: x 195-266          // garis NIS: x 73-146
  if (f.level) put(f.level, 315, 111.4, 59, 10); // garis Level: x 313-376
  put(f.date, 437.5, 111.4, 108, 10);       // garis Tanggal: x 436-547
  if (qs) drawQuestions(pg, font, qs); // versi soal dari Excel: header, judul, footer tetap dari template; hanya blok soal diganti
  return out.save();
}

const ascii = (s: string) => clean(s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "..."));

function wrap(font: PDFFont, text: string, size: number, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const w of ascii(text).replace(/\s+/g, " ").trim().split(" ")) {
    const t = line ? `${line} ${w}` : w;
    if (line && font.widthOfTextAtSize(t, size) > max) { out.push(line); line = w; } else line = t;
  }
  if (line) out.push(line);
  return out;
}

/** Blok 10 soal dengan gaya dan koordinat yang sama dengan PDF stok (nomor x 48, teks x 66, 4 garis jawaban biru, jarak 65 pt). Soal 1 baris persis seperti stok; soal panjang dibungkus. */
function drawQuestions(pg: PDFPage, font: PDFFont, qs: QItem[]) {
  pg.drawRectangle({ x: 40, y: 72, width: 520, height: 640, color: rgb(1, 1, 1), borderWidth: 0 }); // hapus soal lama (header di atas y 716 dan footer di bawah y 72 tidak tersentuh)
  const black = rgb(0, 0, 0), dark = rgb(0.3, 0.66, 0.86), light = rgb(0.56, 0.77, 0.9);
  qs.slice(0, 10).forEach((k, i) => {
    const b = 697 - i * 65;
    pg.drawText(`${k.no}.`, { x: 48, y: b, size: 10.75, font, color: black });
    let size = 10.75;
    let lines = wrap(font, k.question, size, 481);
    if (lines.length > 2) { size = 9.75; lines = wrap(font, k.question, size, 481); }
    if (lines.length > 3) {
      lines = lines.slice(0, 3);
      let t = lines[2];
      while (t.length > 3 && font.widthOfTextAtSize(t + "...", size) > 481) t = t.replace(/\s*\S+$/, "");
      lines[2] = t + "...";
    }
    const lead = size + 2.5;
    lines.forEach((l, j) => pg.drawText(l, { x: 66, y: b - j * lead, size, font, color: black }));
    const off = (lines.length - 1) * lead;
    const ys = lines.length >= 3 ? [8, 16, 24] : [9, 17, 25, 33];
    ys.forEach((d, j) => {
      const edge = j === 0 || j === ys.length - 1;
      pg.drawLine({ start: { x: 66, y: b - off - d }, end: { x: 547, y: b - off - d }, thickness: edge ? 0.56 : 0.38, color: edge ? dark : light });
    });
  });
}

/** Cadangan bila template PDF stok judul itu belum ada: halaman dengan header/isian/garis yang sama dengan stok (tanpa kode footer). */
export async function questionSheet(f: SheetFields & { title: string }, qs: QItem[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const pg = doc.addPage([595.28, 841.89]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const H = 841.89;
  const black = rgb(0, 0, 0), ink = rgb(0.05, 0.1, 0.35);
  const centered = (t: string, size: number, y: number) => pg.drawText(t, { x: (595.28 - bold.widthOfTextAtSize(t, size)) / 2, y, size, font: bold, color: black });
  centered("ASESMEN MEMBACA", 17, 804);
  const title = ascii(f.title);
  centered(title, fitSize(bold, title, 15, 500), 780);
  const label = (t: string, x: number, y: number) => pg.drawText(t, { x, y, size: 10.5, font, color: black });
  const line = (x1: number, x2: number, y: number) => pg.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: 0.5, color: black });
  label("Nama:", 48, 753); line(83.9, 547, 751);
  label("NIS:", 48, 730); line(73.4, 146, 728);
  label("Kelas:", 161, 730); line(194.8, 266, 728);
  label("Level:", 281, 730); line(313.4, 376, 728);
  label("Tanggal:", 391, 730); line(435.6, 547, 728);
  const put = (text: string, x: number, y: number, maxW: number, size: number) => {
    const t = ascii(text);
    if (t) pg.drawText(t, { x, y, size: fitSize(font, t, size, maxW), font, color: ink });
  };
  put(f.name, 86, H - 88.4, 458, 11);
  put(f.nis, 75.5, H - 111.4, 68, 10);
  put(f.kelas ? String(f.kelas) : "", 197, H - 111.4, 66, 10);
  put(f.level ?? "", 315, H - 111.4, 59, 10);
  put(f.date, 437.5, H - 111.4, 108, 10);
  drawQuestions(pg, font, qs);
  return doc.save();
}
