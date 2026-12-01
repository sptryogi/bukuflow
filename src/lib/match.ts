// Pencocokan longgar (murni): nama murid dari hasil OCR/Excel dan judul buku. Tahan salah ketik 1 huruf dan beda format header.
export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, " dan ").replace(/[^a-z0-9]+/g, " ").trim();
const toks = (s: string) => fold(s).split(" ").filter((t) => t.length >= 2);

/** Dua kata dianggap sama bila identik, atau (kata >= 5 huruf) berbeda paling banyak satu huruf (salah baca OCR). */
export function tokenEq(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1); // satu huruf beda
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  return s.slice(i) === l.slice(i + 1); // satu huruf sisip/hilang
}

/** Skor 0..1: porsi kata nama yang cocok (dua arah, ambil yang terkecil agar nama tambahan tidak menang mudah). */
export function nameScore(read: string, registered: string): number {
  const a = toks(read);
  const b = toks(registered);
  if (!a.length || !b.length) return 0;
  const used = new Set<number>();
  let hit = 0;
  for (const x of a) {
    const j = b.findIndex((y, k) => !used.has(k) && tokenEq(x, y));
    if (j >= 0) { used.add(j); hit++; }
  }
  return hit / Math.max(a.length, b.length);
}

const alnum = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * Cocokkan murid dari NAMA (+ LEVEL bila terbaca); NIS hanya cadangan karena header template lama berbeda-beda.
 * Mengembalikan null bila tidak ada kandidat yang cukup mirip atau ada dua kandidat setara (ambigu).
 */
export function matchStudentLoose<T extends { id: number; nis: string; name: string; level?: string }>(cands: T[], nis: string, nama: string, level?: string): T | null {
  const lv = fold(level ?? "");
  const scored = cands
    .map((c) => ({ c, s: nameScore(nama, c.name) + (lv && c.level && fold(c.level) === lv ? 0.2 : 0) }))
    .filter((x) => x.s >= 0.6)
    .sort((a, b) => b.s - a.s);
  if (scored.length && (scored.length === 1 || scored[0].s - scored[1].s >= 0.15)) return scored[0].c;
  const n = alnum(nis).replace(/^0+/, "");
  if (n.length >= 3) {
    const hit = cands.filter((c) => alnum(c.nis).replace(/^0+/, "") === n);
    if (hit.length === 1) return hit[0];
  }
  return null;
}

/** Cari buku dari teks judul (Excel/OCR): sama persis dulu, lalu paling mirip (>= 0.6 dan jelas unggul). */
export function findBook<T extends { id: number; title: string }>(books: T[], text: string): T | null {
  const f = fold(text);
  if (!f) return null;
  const exact = books.filter((b) => fold(b.title) === f);
  if (exact.length === 1) return exact[0];
  const a = f.split(" ").filter((t) => t.length >= 3);
  if (!a.length) return null;
  const scored = books
    .map((b) => {
      const t = fold(b.title).split(" ").filter((x) => x.length >= 3);
      const hit = a.filter((x) => t.some((y) => tokenEq(x, y))).length;
      if (!t.length) return { b, s: 0 };
      const base = hit / Math.max(a.length, t.length);
      // judul di Excel lebih panjang/pendek dari katalog (mis. ada subjudul/keterangan): semua kata sisi yang pendek ada di sisi panjang
      const inside = Math.min(a.length, t.length) >= 2 && hit === Math.min(a.length, t.length);
      return { b, s: inside ? Math.max(base, 0.6 + 0.3 * base) : base };
    })
    .filter((x) => x.s >= 0.6)
    .sort((x, y) => y.s - x.s);
  return scored.length && (scored.length === 1 || scored[0].s - scored[1].s >= 0.15) ? scored[0].b : null;
}
