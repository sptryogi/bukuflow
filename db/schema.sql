-- BukuFlow v2: skema database (PostgreSQL / Neon). Aman dijalankan berulang kali.

CREATE TABLE IF NOT EXISTS institutions (
  id serial PRIMARY KEY,
  name text NOT NULL,
  name_norm text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS institutions_norm_idx ON institutions (name_norm);

CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'guru')),
  status text NOT NULL CHECK (status IN ('menunggu_email', 'menunggu_acc', 'aktif', 'ditolak')),
  institution_id int REFERENCES institutions (id) ON DELETE SET NULL,
  school_name text,
  approved_via text CHECK (approved_via IN ('email', 'admin')),
  verify_hash text,
  verify_expires timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON users (lower(email));

CREATE TABLE IF NOT EXISTS books (
  id serial PRIMARY KEY,
  title text NOT NULL UNIQUE,
  level text NOT NULL CHECK (level IN ('Pemula', 'Madya', 'Mahir')),
  price int CHECK (price IS NULL OR price >= 0),
  source text
);

CREATE TABLE IF NOT EXISTS programs (
  id serial PRIMARY KEY,
  institution_id int NOT NULL REFERENCES institutions (id) ON DELETE CASCADE,
  months int NOT NULL CHECK (months IN (3, 6, 12)),
  weeks int NOT NULL CHECK (weeks BETWEEN 1 AND 104),
  start_date date NOT NULL,
  mode text NOT NULL CHECK (mode IN ('awal_bulan', 'lanjutan')),
  continues_from int REFERENCES programs (id) ON DELETE SET NULL,
  week_offset int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'menunggu_data' CHECK (status IN ('menunggu_data', 'siap')),
  copies int NOT NULL DEFAULT 2 CHECK (copies BETWEEN 1 AND 20),
  alloc_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS programs_inst_idx ON programs (institution_id);

CREATE TABLE IF NOT EXISTS students (
  id serial PRIMARY KEY,
  institution_id int NOT NULL REFERENCES institutions (id) ON DELETE CASCADE,
  nis text NOT NULL,
  name text NOT NULL,
  level text NOT NULL CHECK (level IN ('Pemula', 'Madya', 'Mahir')),
  UNIQUE (institution_id, nis)
);

CREATE TABLE IF NOT EXISTS program_students (
  program_id int NOT NULL REFERENCES programs (id) ON DELETE CASCADE,
  student_id int NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  level text NOT NULL CHECK (level IN ('Pemula', 'Madya', 'Mahir')),
  PRIMARY KEY (program_id, student_id)
);

CREATE TABLE IF NOT EXISTS allocations (
  program_id int NOT NULL REFERENCES programs (id) ON DELETE CASCADE,
  student_id int NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  week int NOT NULL CHECK (week >= 1),
  book_id int NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
  PRIMARY KEY (program_id, student_id, week)
);

CREATE INDEX IF NOT EXISTS allocations_prog_week_idx ON allocations (program_id, week);

CREATE TABLE IF NOT EXISTS throttle (
  key text PRIMARY KEY,
  count int NOT NULL,
  window_start timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key text PRIMARY KEY,
  value text NOT NULL
);

INSERT INTO settings (key, value) VALUES ('max_students', '300') ON CONFLICT (key) DO NOTHING;

-- Asesmen membaca: template PDF per judul (1 halaman), hasil nilai per murid per minggu, log unduhan.
CREATE TABLE IF NOT EXISTS assessment_templates (
  book_id int PRIMARY KEY REFERENCES books (id) ON DELETE CASCADE,
  pdf_b64 text NOT NULL,
  rubric text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS assessment_results (
  program_id int NOT NULL REFERENCES programs (id) ON DELETE CASCADE,
  student_id int NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  week int NOT NULL CHECK (week >= 1),
  score numeric(5, 1) NOT NULL CHECK (score >= 0 AND score <= 100),
  status text NOT NULL DEFAULT 'dinilai' CHECK (status IN ('dinilai', 'perlu_cek', 'manual')),
  detail jsonb,
  uploaded_by int REFERENCES users (id) ON DELETE SET NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (program_id, student_id, week)
);

CREATE TABLE IF NOT EXISTS assessment_downloads (
  id serial PRIMARY KEY,
  program_id int NOT NULL REFERENCES programs (id) ON DELETE CASCADE,
  week int NOT NULL,
  user_id int REFERENCES users (id) ON DELETE SET NULL,
  kind text NOT NULL,
  items int NOT NULL DEFAULT 0,
  downloaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assessment_downloads_prog_idx ON assessment_downloads (program_id, downloaded_at DESC);

INSERT INTO settings (key, value) VALUES ('assess_print_day', '3') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('assess_deadline_hours', '6') ON CONFLICT (key) DO NOTHING;

-- Antrean penilaian latar belakang: foto/halaman PDF yang diunggah menunggu dibaca & dinilai AI.
CREATE TABLE IF NOT EXISTS assessment_queue (
  id serial PRIMARY KEY,
  program_id int NOT NULL REFERENCES programs (id) ON DELETE CASCADE,
  week int NOT NULL,
  student_id int,
  image_b64 text,
  media_type text NOT NULL,
  label text,
  status text NOT NULL DEFAULT 'menunggu' CHECK (status IN ('menunggu', 'diproses', 'selesai', 'perlu_cek', 'gagal')),
  attempts int NOT NULL DEFAULT 0,
  result_student int,
  score numeric(5, 1),
  note text,
  uploaded_by int REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS assessment_queue_idx ON assessment_queue (status, id);
CREATE INDEX IF NOT EXISTS assessment_queue_prog_idx ON assessment_queue (program_id, week);

-- Kunci jawaban: 10 soal per judul (pertanyaan + ekspektasi jawaban), diimpor dari Excel (npm run db:kunci).
CREATE TABLE IF NOT EXISTS assessment_keys (
  book_id int NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  no int NOT NULL CHECK (no BETWEEN 1 AND 10),
  question text NOT NULL,
  expected text NOT NULL,
  PRIMARY KEY (book_id, no)
);

-- Lembar jawaban murid per minggu: scan asli, transkrip OCR, jawaban hasil edit guru, nilai & evaluasi.
CREATE TABLE IF NOT EXISTS assessment_sheets (
  id serial PRIMARY KEY,
  program_id int NOT NULL REFERENCES programs (id) ON DELETE CASCADE,
  student_id int NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  week int NOT NULL,
  is_test boolean NOT NULL DEFAULT false,
  book_id int,
  scan_b64 text,
  scan_type text,
  ocr jsonb,
  answers jsonb,
  grade jsonb,
  status text NOT NULL DEFAULT 'dinilai' CHECK (status IN ('dinilai', 'perlu_cek', 'dikonfirmasi')),
  hold boolean NOT NULL DEFAULT false,
  note text,
  uploaded_by int REFERENCES users (id) ON DELETE SET NULL,
  edited_by int REFERENCES users (id) ON DELETE SET NULL,
  edited_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS assessment_sheets_uq ON assessment_sheets (program_id, student_id, week, is_test);

ALTER TABLE assessment_queue ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;

-- Kelas murid (1-12), mode alokasi (per murid / per kelompok), kelompok, dan izin unggah asesmen minggu lampau.
ALTER TABLE students ADD COLUMN IF NOT EXISTS kelas int CHECK (kelas BETWEEN 1 AND 12);
ALTER TABLE programs ADD COLUMN IF NOT EXISTS alloc_mode text NOT NULL DEFAULT 'murid' CHECK (alloc_mode IN ('murid', 'kelompok'));
ALTER TABLE programs ADD COLUMN IF NOT EXISTS group_size int NOT NULL DEFAULT 5 CHECK (group_size BETWEEN 2 AND 500);
ALTER TABLE programs ADD COLUMN IF NOT EXISTS assess_unlocked int[] NOT NULL DEFAULT '{}';
ALTER TABLE program_students ADD COLUMN IF NOT EXISTS grp int;

-- Sumber soal lembar asesmen per program-minggu: 'excel' (soal + kunci dari Excel) atau 'pdf' (soal dari PDF stok, dinilai tanpa kunci).
CREATE TABLE IF NOT EXISTS assessment_src (
  program_id int NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  week int NOT NULL,
  src text NOT NULL CHECK (src IN ('excel','pdf')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (program_id, week)
);
