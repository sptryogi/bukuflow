"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { regenerateFuture, setAllocation, setAssessUnlocked, syncWeekExcel, updateStudent } from "@/app/actions/kelola";
import { Badge } from "@/components/ui";
import { LEVELS, type Level } from "@/lib/engine";
import type { Result, SyncPreview } from "@/lib/result";
import type { PanelProps } from "@/components/ProgramPanel";

type Book = { id: number; title: string; level: Level };
type Stu = PanelProps["roster"][number];

const ADJ: Record<Level, Level[]> = { Pemula: ["Madya"], Madya: ["Pemula", "Mahir"], Mahir: ["Madya"] };

export default function KelolaTab({ program, roster: r0, cells: c0, books, released }: { program: PanelProps["program"]; roster: Stu[]; cells: PanelProps["cells"]; books: Book[]; released: number }) {
  const [roster, setRoster] = useState(r0);
  const [cells, setCells] = useState(c0);
  const [week, setWeek] = useState(Math.min(Math.max(released, 1), program.weeks));
  const [xWeek, setXWeek] = useState(week); // minggu tujuan untuk Excel (bisa dipilih terpisah)
  const [sec, setSec] = useState<"alokasi" | "excel" | "murid" | "izin">("alokasi");
  const [q, setQ] = useState("");
  const [level, setLevel] = useState<Level | "Semua">("Semua");
  const [msg, setMsg] = useState<{ ok: boolean; text: string; warn?: string[] } | null>(null);
  const [pending, start] = useTransition();
  const kelompok = program.alloc_mode === "kelompok";
  const g = (w: number) => program.week_offset + w;
  const bookOf = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);
  const cellOf = useMemo(() => new Map(cells.map((c) => [`${c.student_id}:${c.week}`, c.book_id])), [cells]);

  const show = (r: Result, okText?: string) => setMsg(r.ok ? { ok: true, text: r.message ?? okText ?? "Tersimpan.", warn: r.warnings } : { ok: false, text: r.error, warn: r.details });

  // ---- A. data murid ----
  const [edit, setEdit] = useState<number | null>(null);
  const rows = roster.filter((s) => (level === "Semua" || s.level === level) && (!q.trim() || s.name.toLowerCase().includes(q.trim().toLowerCase()) || s.nis.toLowerCase().includes(q.trim().toLowerCase())));
  function saveStudent(e: React.FormEvent<HTMLFormElement>, s: Stu) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("program_id", String(program.id));
    fd.set("student_id", String(s.id));
    start(async () => {
      const r = await updateStudent(fd);
      show(r);
      if (r.ok) {
        setRoster((rs) => rs.map((x) => (x.id === s.id ? { ...x, nis: String(fd.get("nis")).trim(), name: String(fd.get("name")).trim(), kelas: Number(fd.get("kelas")), level: String(fd.get("level")) as Level } : x)));
        setEdit(null);
      }
    });
  }

  // ---- B. alokasi per minggu ----
  function options(s: Stu): { own: Book[]; other: Book[] } {
    const have = new Set(cells.filter((c) => c.student_id === s.id && c.week !== week).map((c) => c.book_id));
    const cur = cellOf.get(`${s.id}:${week}`);
    const free = (lv: Level) => books.filter((b) => b.level === lv && !have.has(b.id));
    const own = free(s.level);
    // Stok judul level sendiri yang belum dibaca habis: boleh satu tingkat di atas / di bawah.
    const other = own.filter((b) => b.id !== cur).length === 0 ? ADJ[s.level].flatMap(free) : [];
    const extra = cur && !own.some((b) => b.id === cur) && !other.some((b) => b.id === cur) && bookOf.get(cur) ? [bookOf.get(cur)!] : [];
    return { own: [...own, ...extra.filter((b) => b.level === s.level)], other: [...other, ...extra.filter((b) => b.level !== s.level)] };
  }
  function pick(s: Stu, bookId: number) {
    start(async () => {
      const r = await setAllocation(program.id, s.id, week, bookId);
      show(r);
      if (r.ok) {
        const ids = kelompok && s.grp != null ? roster.filter((x) => x.grp === s.grp).map((x) => x.id) : [s.id];
        setCells((cs) => [...cs.filter((c) => !(c.week === week && ids.includes(c.student_id))), ...ids.map((id) => ({ student_id: id, week, book_id: bookId }))]);
      }
    });
  }

  // ---- C. sinkron Excel ----
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [prev, setPrev] = useState<SyncPreview | null>(null);
  const syncFd = (apply: boolean) => {
    const fd = new FormData();
    fd.set("program_id", String(program.id));
    fd.set("week", String(xWeek));
    fd.set("apply", apply ? "1" : "0");
    fd.set("file", file!);
    return fd;
  };
  const red = prev && prev.ok ? prev.changes.filter((c) => c.alerts.some((a) => a.kind === "merah")).length : 0;

  // ---- D. izin unggah ----
  const [unl, setUnl] = useState<number[]>(program.assess_unlocked ?? []);
  const relWeeks = Array.from({ length: Math.max(released, 0) }, (_, i) => i + 1);

  return (
    <>
      {msg && (
        <div className={`notice ${msg.ok ? (msg.warn?.length ? "warn" : "ok") : "err"}`} style={{ marginBottom: 12 }}>
          {msg.text}
          {msg.warn && msg.warn.length > 0 && <ul style={{ margin: "6px 0 0" }}>{msg.warn.slice(0, 8).map((w, i) => <li key={i} style={{ color: msg.ok ? "var(--danger, #b91c1c)" : undefined }}>{w}</li>)}</ul>}
        </div>
      )}

      <div className="chips" style={{ marginBottom: 10 }} role="tablist">
        {([["alokasi", "Alokasi per minggu"], ["excel", "Sinkron Excel"], ["murid", "Data murid"], ["izin", "Izin unggah"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={sec === k} className={`chip ${sec === k ? "on" : ""}`} onClick={() => setSec(k)}>{l}</button>
        ))}
      </div>

      <div className="card" style={sec === "alokasi" ? undefined : { display: "none" }}>
        <h2>Alokasi per minggu</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Pilih minggu, lalu ganti judul lewat dropdown{kelompok ? " (mode kelompok: berlaku untuk seluruh anggota kelompok)" : ""}. Pilihan berisi judul level murid yang belum pernah diterimanya; bila semuanya sudah habis, judul satu level di atas/bawah ikut tersedia. Minggu lampau juga bisa diubah.
        </p>
        <div className="chips" style={{ marginBottom: 10 }}>
          {Array.from({ length: program.weeks }, (_, i) => i + 1).map((w) => (
            <button key={w} className={`chip ${w === week ? "on" : ""}`} onClick={() => { setWeek(w); setXWeek(w); setPrev(null); }}>{g(w)}{w > released ? "·" : ""}</button>
          ))}
        </div>
        <div className="row" style={{ marginBottom: 10 }}>
          <input className="input grow" style={{ minWidth: 180 }} placeholder="Cari nama / NIS…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="chips">{(["Semua", ...LEVELS] as const).map((l) => <button key={l} className={`chip ${level === l ? "on" : ""}`} onClick={() => setLevel(l)}>{l}</button>)}</div>
        </div>
        <div className="tablewrap" style={{ maxHeight: 460, overflowY: "auto" }}>
          <table className="rtable">
            <thead><tr><th>Nama Murid</th><th>Level</th>{kelompok && <th>Kelompok</th>}<th>Buku Minggu ke-{g(week)}</th></tr></thead>
            <tbody>
              {rows.map((s) => {
                const o = options(s);
                const cur = cellOf.get(`${s.id}:${week}`) ?? 0;
                return (
                  <tr key={s.id}>
                    <td data-label="Nama"><strong>{s.name}</strong> <span className="muted small">{s.nis}</span></td>
                    <td data-label="Level"><Badge level={s.level} /></td>
                    {kelompok && <td data-label="Kelompok">{s.grp ?? "-"}</td>}
                    <td data-label="Buku">
                      <select className="input" style={{ minWidth: 220, width: "100%" }} disabled={pending} value={cur} onChange={(e) => pick(s, Number(e.target.value))} aria-label={`Buku ${s.name} minggu ${g(week)}`}>
                        {!cur && <option value={0}>- pilih judul -</option>}
                        <optgroup label={`Level ${s.level}`}>{o.own.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}</optgroup>
                        {o.other.length > 0 && <optgroup label="Level lain (stok level sendiri habis)">{o.other.map((b) => <option key={b.id} value={b.id}>[{b.level}] {b.title}</option>)}</optgroup>}
                      </select>
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && <tr><td colSpan={4} className="muted">Tidak ada murid.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card" style={sec === "excel" ? undefined : { display: "none" }}>
        <h2>Sinkron alokasi lewat Excel</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          1) Pilih minggu tujuan. 2) Unduh template (NIS, Nama Murid, Level, Judul Buku sudah terisi) dan ubah <strong>Judul Buku</strong> saja; kosongkan atau isi “-” bagi murid yang tidak menerima buku. 3) Unggah, periksa pratinjau, lalu simpan. Judul yang pernah diterima murid diberi <strong style={{ color: "#b91c1c" }}>peringatan merah</strong>, tetapi tetap bisa disimpan. Lembar asesmen yang diunggah guru akan dinilai sesuai alokasi ini.
        </p>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <label className="small"><strong>Minggu tujuan</strong>{" "}
            <select className="input" style={{ width: "auto", display: "inline-block" }} value={xWeek} onChange={(e) => { setXWeek(Number(e.target.value)); setPrev(null); }}>
              {Array.from({ length: program.weeks }, (_, i) => i + 1).map((w) => <option key={w} value={w}>Minggu ke-{g(w)}{w > released ? " (belum dirilis)" : ""}</option>)}
            </select>
          </label>
          <a className="btn" href={`/download/alokasi-minggu/${program.id}?week=${xWeek}`}>Unduh template minggu ke-{g(xWeek)}</a>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
          <input ref={fileRef} type="file" accept=".xlsx" onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setFile(f);
            setPrev(null);
            // nama file hasil unduhan memuat nomor minggu ("Alokasi_Minggu12_…"): pilih otomatis
            const m = f && /minggu\s*_?(\d+)/i.exec(f.name);
            const lw = m ? Number(m[1]) - program.week_offset : 0;
            if (lw >= 1 && lw <= program.weeks) setXWeek(lw);
          }} />
          <button className="btn primary" disabled={!file || pending} onClick={() => start(async () => setPrev(await syncWeekExcel(syncFd(false))))}>{pending ? "Memeriksa…" : "Periksa file"}</button>
        </div>
        <p className="small muted" style={{ margin: "6px 0 0" }}>File akan diterapkan ke <strong>minggu ke-{g(xWeek)}</strong>; lembar asesmen minggu itu otomatis mengikuti judul yang baru.</p>
        {prev && !prev.ok && <div className="notice err" style={{ marginTop: 10 }}>{prev.error}</div>}
        {prev && prev.ok && (
          <div style={{ marginTop: 10 }}>
            {prev.applied ? <div className="notice ok">{prev.message}</div> : (
              <p className="small" style={{ margin: "0 0 6px" }}>
                <strong>{prev.changes.length}</strong> perubahan, {prev.unchanged} tidak berubah{prev.skipped > 0 && <>, {prev.skipped} baris kosong/“-” dilewati</>}{red > 0 && <> · <strong style={{ color: "#b91c1c" }}>{red} peringatan merah</strong></>}.
              </p>
            )}
            {prev.errors.length > 0 && <div className="notice err"><ul style={{ margin: 0 }}>{prev.errors.slice(0, 10).map((e, i) => <li key={i}>{e}</li>)}</ul>Perbaiki baris di atas sebelum menyimpan.</div>}
            {prev.changes.length > 0 && (
              <div className="tablewrap" style={{ maxHeight: 340 }}>
                <table>
                  <thead><tr><th>Murid</th><th>Dari</th><th>Menjadi</th><th>Peringatan</th></tr></thead>
                  <tbody>
                    {prev.changes.map((c) => {
                      const bad = c.alerts.some((a) => a.kind === "merah");
                      return (
                        <tr key={c.sid} style={bad ? { background: "#fef2f2" } : undefined}>
                          <td>{c.name} <span className="muted small">· {c.level}</span></td><td>{c.from ?? "-"}</td><td><strong>{c.to}</strong></td>
                          <td>{c.alerts.length === 0 ? <span className="muted">-</span> : c.alerts.map((a, i) => <div key={i} className="small" style={{ color: a.kind === "merah" ? "#b91c1c" : "#a16207", fontWeight: a.kind === "merah" ? 700 : 400 }}>{a.kind === "merah" ? "⚠ " : "• "}{a.text}</div>)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {!prev.applied && (
              <button
                className="btn primary"
                style={{ marginTop: 8 }}
                disabled={pending || prev.errors.length > 0 || prev.changes.length === 0}
                onClick={() => {
                  if (red > 0 && !confirm(`Ada ${red} peringatan merah (judul pernah diterima). Tetap simpan dan sinkronkan?`)) return;
                  start(async () => { const r = await syncWeekExcel(syncFd(true)); setPrev(r); if (r.ok && r.applied) { setCells((cs) => { const m = new Map(cs.map((c) => [`${c.student_id}:${c.week}`, c])); r.changes.forEach((c) => { const b = books.find((x) => x.title === c.to); if (b) m.set(`${c.sid}:${r.week}`, { student_id: c.sid, week: r.week, book_id: b.id }); }); return [...m.values()]; }); setFile(null); if (fileRef.current) fileRef.current.value = ""; } });
                }}
              >
                {pending ? "Menyimpan…" : red > 0 ? "Simpan & sync (abaikan peringatan merah)" : "Simpan & sync"}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="card" style={sec === "izin" ? undefined : { display: "none" }}>
        <h2>Izin unggah asesmen (minggu lampau)</h2>
        <p className="muted small" style={{ marginTop: 0 }}>Untuk program yang sudah berjalan dan lembarnya sudah diisi sekolah: buka minggu tertentu agar guru bisa mengunggah PDF/foto hasilnya walau jadwal normal sudah lewat. Sebaiknya sinkronkan alokasi minggu itu dulu.</p>
        {relWeeks.length === 0 ? <p className="muted small" style={{ margin: 0 }}>Belum ada minggu yang dirilis.</p> : (
          <>
            <div className="chips" style={{ marginBottom: 8 }}>
              {relWeeks.map((w) => <button key={w} className={`chip ${unl.includes(w) ? "on" : ""}`} onClick={() => setUnl((u) => (u.includes(w) ? u.filter((x) => x !== w) : [...u, w]))}>Minggu {g(w)}</button>)}
            </div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button className="btn sm" onClick={() => setUnl(relWeeks)}>Pilih semua</button>
              <button className="btn sm" onClick={() => setUnl([])}>Kosongkan</button>
              <button className="btn primary sm" disabled={pending} onClick={() => start(async () => show(await setAssessUnlocked(program.id, unl)))}>Simpan izin</button>
            </div>
          </>
        )}
      </div>

      <div className="card" style={sec === "murid" ? undefined : { display: "none" }}>
        <h2>Data murid</h2>
        <p className="muted small" style={{ marginTop: 0 }}>Ubah nama, NIS, kelas, atau level. {kelompok ? "Mode kelompok: level tidak bisa diubah satuan." : "Perubahan level tidak mengubah alokasi otomatis; pakai tombol di bawah bila ingin minggu yang belum dirilis dihitung ulang."}</p>
        <div className="tablewrap" style={{ maxHeight: 460, overflowY: "auto" }}>
          <table className="rtable">
            <thead><tr><th>NIS</th><th>Nama Murid</th><th>Kelas</th><th>Level</th>{kelompok && <th>Kelompok</th>}<th></th></tr></thead>
            <tbody>
              {rows.map((s) => edit === s.id ? (
                <tr key={s.id}>
                  <td colSpan={kelompok ? 6 : 5}>
                    <form onSubmit={(e) => saveStudent(e, s)} className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <input name="nis" className="input" style={{ width: 120 }} defaultValue={s.nis} aria-label="NIS" required />
                      <input name="name" className="input grow" style={{ minWidth: 180 }} defaultValue={s.name} aria-label="Nama" required />
                      <select name="kelas" className="input" style={{ width: 80 }} defaultValue={s.kelas ?? ""} aria-label="Kelas" required><option value="" disabled>Kelas</option>{Array.from({ length: 12 }, (_, i) => i + 1).map((k) => <option key={k} value={k}>{k}</option>)}</select>
                      <select name="level" className="input" style={{ width: 110 }} defaultValue={s.level} disabled={kelompok} aria-label="Level">{LEVELS.map((l) => <option key={l}>{l}</option>)}</select>
                      {kelompok && <input type="hidden" name="level" value={s.level} />}
                      <button className="btn primary sm" disabled={pending}>Simpan</button>
                      <button type="button" className="btn sm" onClick={() => setEdit(null)}>Batal</button>
                    </form>
                  </td>
                </tr>
              ) : (
                <tr key={s.id}>
                  <td data-label="NIS">{s.nis}</td><td data-label="Nama"><strong>{s.name}</strong></td><td data-label="Kelas">{s.kelas ?? "-"}</td><td data-label="Level"><Badge level={s.level} /></td>
                  {kelompok && <td data-label="Kelompok">{s.grp ?? "-"}</td>}
                  <td><button className="btn sm" onClick={() => setEdit(s.id)}>Ubah</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {released < program.weeks && (
          <button className="btn" style={{ marginTop: 10 }} disabled={pending} onClick={() => { if (confirm("Buat ulang alokasi SEMUA minggu yang belum dirilis? Perubahan manual pada minggu-minggu itu akan hilang. Minggu yang sudah dirilis tidak berubah.")) start(async () => show(await regenerateFuture(program.id))); }}>
            Buat ulang minggu yang belum dirilis
          </button>
        )}
      </div>
    </>
  );
}
