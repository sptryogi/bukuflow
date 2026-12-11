// Memuat kunci jawaban (10 soal x 101 judul) dari Excel ke database.
//   npm run db:kunci            -> muat ke database (aman diulang: menimpa)
//   npm run db:kunci -- --dry   -> hanya cek pencocokan judul
// Kolom Excel dikenali dari judulnya: Judul, Nomer Pertanyaan, Pertanyaan, Jawaban yang diharapkan (kolom lain diabaikan).
// File lain: node --env-file=.env.local scripts/load-kunci.mjs path/ke/file.xlsx
import ExcelJS from "exceljs";
import { fileURLToPath } from "node:url";
import { readdirSync, statSync } from "node:fs";

const arg = process.argv.slice(2).find((a) => a.endsWith(".xlsx"));
// Tanpa argumen: pakai file .xlsx TERBARU di scripts/kunci/ (taruh versi baru di sana lalu jalankan npm run db:kunci).
const dir = fileURLToPath(new URL("./kunci/", import.meta.url));
const latest = readdirSync(dir).filter((f) => /\.xlsx$/i.test(f) && !f.startsWith("~$")).map((f) => ({ f, t: statSync(dir + f).mtimeMs })).sort((a, b) => b.t - a.t)[0]?.f;
if (!arg && !latest) { console.error("Taruh file Excel kunci di scripts/kunci/ atau beri path: npm run db:kunci -- path.xlsx"); process.exit(1); }
const file = arg ?? dir + latest;
console.log("File kunci:", file);
const norm = (s) => String(s).toLowerCase().replace(/&/g, " dan ").replace(/[^a-z0-9]+/g, " ").trim();
const ALIAS = { "terjadinya selat bali": "legenda selat bali" }; // judul di Excel/PDF beda dengan katalog
const dry = process.argv.includes("--dry");

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(file);
const ws = wb.worksheets[0];
// Kolom dicari dari JUDUL KOLOM (urutan/kolom tambahan bebas): Judul, Nomer Pertanyaan, Pertanyaan, Jawaban yang diharapkan.
const hdr = [];
ws.getRow(1).eachCell((c, i) => hdr.push([i, String(c.value?.richText ? c.value.richText.map((t) => t.text).join("") : c.value ?? "").trim().toLowerCase()]));
const col = (test) => hdr.find(([, t]) => test(t))?.[0];
const cTitle = col((t) => t.startsWith("judul"));
const cNo = col((t) => /^no(m[eo]r)?\b/.test(t));
const cQ = col((t) => t.startsWith("pertanyaan"));
const cA = col((t) => t.startsWith("jawaban"));
if (!cTitle || !cNo || !cQ || !cA) {
  console.error(`Kolom tidak lengkap. Wajib: Judul, Nomer Pertanyaan, Pertanyaan, Jawaban yang diharapkan. Terbaca: ${hdr.map(([, t]) => t).join(" | ")}`);
  process.exit(1);
}
const rows = [];
ws.eachRow((r, i) => {
  if (i === 1) return;
  const v = (c) => { const x = r.getCell(c).value; return x && typeof x === "object" && "richText" in x ? x.richText.map((t) => t.text).join("") : x; };
  const no = Math.round(Number(v(cNo)));
  if (v(cTitle) && no >= 1 && no <= 10) rows.push({ title: String(v(cTitle)).trim(), no, question: String(v(cQ) ?? "").trim(), expected: String(v(cA) ?? "").trim() });
});

let books;
let sql;
if (dry) {
  const { readFileSync } = await import("node:fs");
  books = JSON.parse(readFileSync(new URL("./seed.json", import.meta.url), "utf8")).books.map((b, i) => ({ id: i + 1, title: b.title }));
} else {
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL belum diatur (jalankan lewat npm run db:kunci)."); process.exit(1); }
  const { neon } = await import("@neondatabase/serverless");
  sql = neon(process.env.DATABASE_URL);
  books = await sql.query("SELECT id, title FROM books");
}
const byTitle = new Map(books.map((b) => [norm(b.title), b]));
const used = new Set();
const unmatched = new Set();
let n = 0;
for (const r of rows) {
  const k = norm(r.title);
  const b = byTitle.get(ALIAS[k] ?? k);
  if (!b) { unmatched.add(r.title); continue; }
  used.add(b.id);
  if (!dry) {
    await sql.query(
      `INSERT INTO assessment_keys (book_id, no, question, expected) VALUES ($1, $2, $3, $4)
       ON CONFLICT (book_id, no) DO UPDATE SET question = EXCLUDED.question, expected = EXCLUDED.expected`,
      [b.id, r.no, r.question, r.expected],
    );
  }
  n++;
}
console.log(`${dry ? "[dry] cocok" : "Dimuat"}: ${n} dari ${rows.length} baris soal, ${used.size} judul.`);
if (unmatched.size) console.log("Judul Excel tidak ada di katalog:\n - " + [...unmatched].join("\n - "));
const none = books.filter((b) => !used.has(b.id)).map((b) => b.title);
if (none.length) console.log("Judul katalog tanpa kunci:\n - " + none.join("\n - "));
