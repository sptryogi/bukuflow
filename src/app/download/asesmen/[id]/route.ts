import { Zip, ZipPassThrough } from "fflate";
import { actor } from "@/lib/session";
import { logDownload, programFor, templateB64s, weekRows, windowOf } from "@/lib/asesmen";
import { openTemplate, questionSheet, stampSheet } from "@/lib/sheet";
import { keysOf, setSrc, srcOf, type Src } from "@/lib/sheets";
import { getInstitution } from "@/lib/q";
import { dayName, fmtDate, sheetDate } from "@/lib/schedule";
import type { PDFDocument } from "pdf-lib";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const safe = (s: string, n = 40) => s.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, n) || "x";

/** GET ?week=N[&student=ID]: ZIP berisi 1 PDF per murid (atau 1 PDF bila student diisi). Guru: mulai hari buka cetak; admin kapan saja. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await actor();
  } catch {
    return new Response("Unauthorized", { status: 401 });
  }
  const got = await programFor(user, Number((await ctx.params).id));
  if ("error" in got) return new Response(got.error, { status: got.status });
  const { p } = got;

  const url = new URL(req.url);
  const week = Number(url.searchParams.get("week"));
  if (!Number.isInteger(week) || week < 1 || week > p.weeks) return new Response("Minggu tidak valid", { status: 400 });
  const w = await windowOf(p, week);
  if (user.role === "guru" && Date.now() < w.opens) {
    const d = new Date(w.opens + 7 * 3_600_000).toISOString().slice(0, 10);
    return new Response(`Asesmen minggu ini baru bisa dicetak ${dayName(d)} ${fmtDate(d)} pukul 02.00 WIB.`, { status: 403 });
  }

  // Sumber soal: ?src=excel (soal dari Excel kunci jawaban) | pdf (soal dari PDF stok). Pilihan disimpan per minggu dan menentukan cara penilaian.
  const qsrc = url.searchParams.get("src");
  const src: Src = qsrc === "excel" || qsrc === "pdf" ? qsrc : await srcOf(p.id, week);
  if (qsrc === "excel" || qsrc === "pdf") await setSrc(p.id, week, src);
  const only = Number(url.searchParams.get("student")) || null;
  const rows = (await weekRows(p.id, week)).filter((r) => (only ? r.student_id === only : true));
  const tpls = await templateB64s([...new Set(rows.map((r) => r.book_id).filter((x): x is number => !!x))]);
  const keyCache = new Map<number, Awaited<ReturnType<typeof keysOf>>>();
  const docs = new Map<number, PDFDocument>();
  const date = sheetDate(Date.now());
  const inst = await getInstitution(p.institution_id);
  const gw = p.week_offset + week;
  const base = `BukuFlow_Asesmen_${safe(inst?.name ?? "program")}_Minggu${gw}`;

  const missing: string[] = [];
  const files: { name: string; data: Uint8Array }[] = [];
  for (const r of rows) {
    const fname = `${safe(r.nis, 20)}_${safe(r.name)}_Minggu${gw}.pdf`;
    if (src === "excel") {
      if (!r.book_id) { missing.push(`${r.nis} - ${r.name}: (belum ada buku)`); continue; }
      if (!keyCache.has(r.book_id)) keyCache.set(r.book_id, await keysOf(r.book_id));
      const ks = keyCache.get(r.book_id)!;
      if (ks.length < 10) { missing.push(`${r.nis} - ${r.name}: ${r.title} (soal/kunci Excel belum ada)`); continue; }
      // Format sama dengan PDF stok (header, judul, footer); hanya soal yang diganti dengan soal dari Excel.
      const b64x = tpls.get(r.book_id);
      const fields = { nis: r.nis, name: r.name, level: r.level, kelas: r.kelas, date };
      if (b64x) {
        let tp = docs.get(r.book_id);
        if (!tp) docs.set(r.book_id, (tp = await openTemplate(b64x)));
        files.push({ name: fname, data: await stampSheet(tp, fields, ks) });
      } else files.push({ name: fname, data: await questionSheet({ ...fields, title: r.title ?? "" }, ks) });
      continue;
    }
    const b64 = r.book_id ? tpls.get(r.book_id) : undefined;
    if (!b64) {
      missing.push(`${r.nis} - ${r.name}: ${r.title ?? "(belum ada buku)"}`);
      continue;
    }
    let tp = docs.get(r.book_id!);
    if (!tp) docs.set(r.book_id!, (tp = await openTemplate(b64)));
    files.push({ name: fname, data: await stampSheet(tp, { nis: r.nis, name: r.name, level: r.level, kelas: r.kelas, date }) });
  }
  if (!files.length) return new Response(only ? (src === "excel" ? "Soal/kunci Excel untuk judul murid ini belum ada." : "Template PDF stok untuk judul murid ini belum tersedia.") : (src === "excel" ? "Belum ada soal/kunci Excel untuk judul minggu ini." : "Belum ada template PDF stok untuk judul minggu ini."), { status: 404 });

  await logDownload(p.id, week, user.id, only ? "satu" : "zip", files.length);

  if (only) return new Response(new Uint8Array(files[0].data), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${files[0].name}"` } });

  if (missing.length) files.push({ name: "CATATAN_tanpa_template.txt", data: new TextEncoder().encode("Murid berikut belum bisa dibuatkan lembar karena soal/template judulnya belum tersedia:\n\n" + missing.join("\n") + "\n") });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const zip = new Zip((err, chunk, final) => {
        if (err) return controller.error(err);
        controller.enqueue(chunk);
        if (final) controller.close();
      });
      for (const f of files) {
        const e = new ZipPassThrough(f.name);
        zip.add(e);
        e.push(f.data, true);
      }
      zip.end();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${base}.zip"`, "Cache-Control": "no-store" } });
}
