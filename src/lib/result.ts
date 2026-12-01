export type Result =
  | { ok: true; message?: string; warnings?: string[] }
  | { ok: false; error: string; details?: string[] };

export type Preview =
  | {
      ok: true;
      total: number;
      counts: { Pemula: number; Madya: number; Mahir: number };
      sample: { nis: string; name: string; kelas?: number; level: string }[];
      errors: string[];
    }
  | { ok: false; error: string };

export type SyncAlert = { kind: "merah" | "kuning"; text: string };
export type SyncChange = { sid: number; nis: string; name: string; level: string; from: string | null; to: string; alerts: SyncAlert[] };
export type SyncPreview =
  | { ok: true; week: number; changes: SyncChange[]; unchanged: number; skipped: number; errors: string[]; applied: boolean; message?: string }
  | { ok: false; error: string };
