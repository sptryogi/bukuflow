"use client";

import { useRef, useState, useTransition } from "react";
import { importKunci } from "@/app/actions/asesmen";
import type { Result } from "@/lib/result";

export default function KunciImport({ keyed, total }: { keyed: number; total: number }) {
  const [res, setRes] = useState<Result | null>(null);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="card">
      <h2>Kunci jawaban asesmen</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        {keyed} dari {total} judul punya kunci. Unggah Excel dengan kolom <strong>Judul, Nomer Pertanyaan, Pertanyaan, Jawaban yang diharapkan</strong> (kolom lain diabaikan; urutan bebas). Judul yang sudah ada ditimpa, judul lain tidak berubah, jadi boleh mengunggah sebagian saja.
      </p>
      <form
        className="row"
        style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}
        onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); start(async () => { setRes(await importKunci(fd)); if (ref.current) ref.current.value = ""; }); }}
      >
        <input ref={ref} type="file" name="file" accept=".xlsx" required />
        <button className="btn primary" disabled={pending}>{pending ? "Memuat…" : "Impor / perbarui kunci"}</button>
      </form>
      {res && (
        <div className={`notice ${res.ok ? (res.warnings?.length ? "warn" : "ok") : "err"}`} style={{ marginTop: 10 }}>
          {res.ok ? res.message : res.error}
          {res.ok && res.warnings && res.warnings.length > 0 && <ul style={{ margin: "6px 0 0" }}>{res.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}
