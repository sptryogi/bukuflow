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

const lev = (a: string, b: string): number => {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length];
};
/** Kemiripan huruf 0..1 antara dua judul (abaikan spasi, titik, huruf besar, aksen). */
export const titleSim = (a: string, b: string): number => {
  const x = alnum(fold(a)), y = alnum(fold(b));
  if (!x || !y) return 0;
  return 1 - lev(x, y) / Math.max(x.length, y.length);
};

/** Daftar judul paling mirip (untuk saran saat tidak ditemukan). */
export function closestBooks<T extends { title: string }>(books: T[], text: string, n = 2): T[] {
  return books.map((b) => ({ b, s: titleSim(b.title, text) })).sort((p, q) => q.s - p.s).slice(0, n).map((x) => x.b);
}

/** Cari buku dari teks judul (Excel/OCR): sama persis, lalu paling mirip menurut kata ATAU huruf (salah/kurang 1 huruf, titik, spasi), dan unggul jelas dari kandidat kedua. */
export function findBook<T extends { id: number; title: string }>(books: T[], text: string): T | null {
  const f = fold(text);
  if (!f) return null;
  const exact = books.filter((b) => fold(b.title) === f);
  if (exact.length === 1) return exact[0];
  const a = f.split(" ").filter((t) => t.length >= 3);
  const scored = books
    .map((b) => {
      const t = fold(b.title).split(" ").filter((x) => x.length >= 3);
      let w = 0;
      if (a.length && t.length) {
        const hit = a.filter((x) => t.some((y) => tokenEq(x, y))).length;
        const base = hit / Math.max(a.length, t.length);
        const inside = Math.min(a.length, t.length) >= 2 && hit === Math.min(a.length, t.length);
        w = inside ? Math.max(base, 0.6 + 0.3 * base) : base;
      }
      return { b, s: Math.max(w, titleSim(b.title, text)) };
    })
    .filter((x) => x.s >= 0.7)
    .sort((x, y) => y.s - x.s);
  return scored.length && (scored.length === 1 || scored[0].s - scored[1].s >= 0.03) ? scored[0].b : null;
}
