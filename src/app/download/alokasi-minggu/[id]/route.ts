import { actor } from "@/lib/session";
import { allBooks, getInstitution, getProgram, programCells, programRoster } from "@/lib/q";
import { buildWeekAllocXlsx } from "@/lib/excel";

export const dynamic = "force-dynamic";

/** Template alokasi satu minggu (admin): NIS, Nama Murid, Level, Judul Buku sudah terisi; admin tinggal mengubah Judul Buku lalu mengunggah. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await actor();
  } catch {
    return new Response("Unauthorized", { status: 401 });
  }
  if (user.role !== "admin") return new Response("Forbidden", { status: 403 });
  const p = await getProgram(Number((await ctx.params).id));
  if (!p || p.status !== "siap") return new Response("Program belum punya alokasi", { status: 404 });
  const week = Number(new URL(req.url).searchParams.get("week"));
  if (!Number.isInteger(week) || week < 1 || week > p.weeks) return new Response("Minggu tidak valid", { status: 400 });
  const [roster, books, cells, inst] = await Promise.all([programRoster(p.id), allBooks(), programCells(p.id), getInstitution(p.institution_id)]);
  const title = new Map(books.map((b) => [b.id, b.title]));
  const cur = new Map(cells.filter((c) => c.week === week).map((c) => [c.student_id, c.book_id]));
  const buf = await buildWeekAllocXlsx(
    roster.map((r) => ({ nis: r.nis, name: r.name, level: r.level, title: title.get(cur.get(r.id) ?? -1) ?? "" })),
    books.map((b) => ({ title: b.title, level: b.level })),
    `Minggu ke-${p.week_offset + week}`,
  );
  const slug = (inst?.name ?? "program").replace(/[^A-Za-z0-9]+/g, "_").slice(0, 30);
  return new Response(new Uint8Array(buf), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="Alokasi_Minggu${p.week_offset + week}_${slug}.xlsx"` } });
}
