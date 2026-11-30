import type { Metadata } from "next";
import { allBooks } from "@/lib/q";
import BukuClient from "./BukuClient";
import TemplateStock from "@/components/TemplateStock";
import { templateStatus } from "@/lib/asesmen";
import KunciImport from "@/components/KunciImport";
import { sql } from "@/lib/db";

export const metadata: Metadata = { title: "Buku" };

export default async function BukuPage() {
  const [books, stock, keyed] = await Promise.all([allBooks(), templateStatus().catch(() => []), sql().query(`SELECT count(DISTINCT book_id)::int AS n FROM assessment_keys`).then((r) => r[0].n as number).catch(() => 0)]);
  return (
    <>
      <BukuClient books={books} />
      <div style={{ marginTop: 18 }}><KunciImport keyed={keyed} total={books.length} /></div>
      <div style={{ marginTop: 18 }}><TemplateStock items={stock} /></div>
    </>
  );
}
