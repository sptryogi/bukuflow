import { actor } from "@/lib/session";
import { programFor } from "@/lib/asesmen";
import { setSrc } from "@/lib/sheets";

export const dynamic = "force-dynamic";

/** Tetapkan sumber soal minggu itu (excel | pdf). Menentukan cara penilaian lembar yang diunggah. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await actor();
  } catch {
    return new Response("Unauthorized", { status: 401 });
  }
  const got = await programFor(user, Number((await ctx.params).id));
  if ("error" in got) return new Response(got.error, { status: got.status });
  const b = (await req.json().catch(() => ({}))) as { week?: unknown; src?: unknown };
  const week = Number(b.week);
  if (!Number.isInteger(week) || week < 1 || week > got.p.weeks || (b.src !== "excel" && b.src !== "pdf")) return Response.json({ ok: false, error: "Data tidak valid." }, { status: 400 });
  await setSrc(got.p.id, week, b.src);
  return Response.json({ ok: true });
}
