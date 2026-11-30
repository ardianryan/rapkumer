import { ensureSchema } from './ensure-helper';

export async function ensureSimjarSchema() {
	await ensureSchema('simjar', [
		`CREATE TABLE IF NOT EXISTS simjar_settings (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			sekolah_id INTEGER NOT NULL UNIQUE REFERENCES sekolah(id) ON DELETE CASCADE,
			base_url TEXT NOT NULL DEFAULT '',
			api_token TEXT NOT NULL DEFAULT '',
			last_sync_at TEXT,
			last_jenis_ujian_id TEXT,
			created_at TEXT DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS simjar_nilai_staging (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			sekolah_id INTEGER NOT NULL REFERENCES sekolah(id) ON DELETE CASCADE,
			jenis_ujian_id TEXT NOT NULL,
			jenis_ujian_kode TEXT,
			jenis_ujian_nama TEXT,
			ujian_id TEXT,
			nama_ujian TEXT,
			peserta_id TEXT,
			nisn TEXT NOT NULL,
			no_peserta TEXT,
			username TEXT,
			nama_peserta TEXT NOT NULL,
			tingkat TEXT,
			kelas TEXT,
			sesi TEXT,
			mapel_id TEXT NOT NULL,
			kode_mapel TEXT,
			nama_mapel TEXT,
			status TEXT,
			nilai_pg REAL DEFAULT 0,
			nilai_esai REAL DEFAULT 0,
			nilai_total REAL DEFAULT 0,
			soal_benar INTEGER DEFAULT 0,
			soal_salah INTEGER DEFAULT 0,
			kosong INTEGER DEFAULT 0,
			waktu_mulai TEXT,
			waktu_selesai TEXT,
			simjar_updated_at TEXT,
			created_at TEXT DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
			UNIQUE(sekolah_id, jenis_ujian_id, nisn, mapel_id)
		)`,
		`CREATE INDEX IF NOT EXISTS simjar_staging_sekolah_kelas_idx ON simjar_nilai_staging(sekolah_id, tingkat, kelas)`,
		`CREATE INDEX IF NOT EXISTS simjar_staging_sekolah_mapel_idx ON simjar_nilai_staging(sekolah_id, kode_mapel)`
	]);
}
