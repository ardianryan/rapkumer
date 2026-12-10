import { ensureSchema } from './ensure-helper';

export async function ensureEraporSchema() {
	await ensureSchema('erapor', [
		`CREATE TABLE IF NOT EXISTS erapor_config (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			sekolah_id INTEGER NOT NULL UNIQUE REFERENCES sekolah(id) ON DELETE CASCADE,
			api_url TEXT NOT NULL DEFAULT '',
			api_key TEXT NOT NULL DEFAULT '',
			active_semester_id TEXT,
			timeout_ms INTEGER NOT NULL DEFAULT 30000,
			created_at TEXT DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS erapor_map_rombel (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			sekolah_id INTEGER NOT NULL REFERENCES sekolah(id) ON DELETE CASCADE,
			siakad_kelas_id INTEGER NOT NULL REFERENCES kelas(id) ON DELETE CASCADE,
			erapor_rombel_id TEXT NOT NULL,
			erapor_nm_kelas TEXT,
			semester_id TEXT NOT NULL,
			created_at TEXT DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
			UNIQUE(sekolah_id, siakad_kelas_id, semester_id)
		)`,
		`CREATE INDEX IF NOT EXISTS erapor_map_rombel_sekolah_idx ON erapor_map_rombel(sekolah_id, semester_id)`,
		`CREATE TABLE IF NOT EXISTS erapor_map_mapel (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			sekolah_id INTEGER NOT NULL REFERENCES sekolah(id) ON DELETE CASCADE,
			siakad_mapel_nama TEXT NOT NULL,
			erapor_mapel_id TEXT NOT NULL,
			erapor_nm_mapel TEXT,
			created_at TEXT DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
			UNIQUE(sekolah_id, siakad_mapel_nama)
		)`,
		`CREATE INDEX IF NOT EXISTS erapor_map_mapel_sekolah_idx ON erapor_map_mapel(sekolah_id)`,
		`CREATE TABLE IF NOT EXISTS erapor_map_kokurikuler (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			sekolah_id INTEGER NOT NULL REFERENCES sekolah(id) ON DELETE CASCADE,
			siakad_kode TEXT NOT NULL,
			erapor_kelompok_id TEXT NOT NULL DEFAULT '',
			erapor_kegiatan_id TEXT,
			erapor_kegiatan_nama TEXT,
			dimensi_map TEXT,
			semester_id TEXT NOT NULL,
			created_at TEXT DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
			UNIQUE(sekolah_id, siakad_kode, semester_id)
		)`,
		`CREATE INDEX IF NOT EXISTS erapor_map_kokurikuler_sekolah_idx ON erapor_map_kokurikuler(sekolah_id, semester_id)`,
		`CREATE TABLE IF NOT EXISTS erapor_sync_logs (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			sekolah_id INTEGER NOT NULL REFERENCES sekolah(id) ON DELETE CASCADE,
			sync_type TEXT NOT NULL,
			target_info TEXT,
			total_data INTEGER NOT NULL DEFAULT 0,
			total_success INTEGER NOT NULL DEFAULT 0,
			total_failed INTEGER NOT NULL DEFAULT 0,
			request_payload TEXT,
			response_body TEXT,
			status TEXT NOT NULL,
			executed_by TEXT,
			created_at TEXT DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE INDEX IF NOT EXISTS erapor_sync_logs_sekolah_idx ON erapor_sync_logs(sekolah_id)`,
		`CREATE TABLE IF NOT EXISTS erapor_mapel_gabung_cache (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			sekolah_id INTEGER NOT NULL REFERENCES sekolah(id) ON DELETE CASCADE,
			murid_id INTEGER NOT NULL REFERENCES murid(id) ON DELETE CASCADE,
			erapor_mapel_id INTEGER NOT NULL,
			semester_id TEXT NOT NULL,
			nilai_rata_rata REAL,
			deskripsi TEXT NOT NULL,
			sumber TEXT NOT NULL DEFAULT 'ai',
			last_synced_at TEXT,
			created_at TEXT DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
			UNIQUE(sekolah_id, murid_id, erapor_mapel_id, semester_id)
		)`,
		`CREATE INDEX IF NOT EXISTS erapor_mapel_gabung_lookup_idx ON erapor_mapel_gabung_cache(sekolah_id, semester_id, erapor_mapel_id)`,
		`CREATE TABLE IF NOT EXISTS erapor_mapel_gabung_templates (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			sekolah_id INTEGER NOT NULL REFERENCES sekolah(id) ON DELETE CASCADE,
			erapor_mapel_id INTEGER NOT NULL,
			semester_id TEXT NOT NULL,
			min_sangat_baik REAL NOT NULL DEFAULT 88,
			min_baik REAL NOT NULL DEFAULT 80,
			min_cukup REAL NOT NULL DEFAULT 70,
			template_sangat_baik TEXT NOT NULL DEFAULT '',
			template_baik TEXT NOT NULL DEFAULT '',
			template_cukup TEXT NOT NULL DEFAULT '',
			template_perlu_pendampingan TEXT NOT NULL DEFAULT '',
			created_at TEXT DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
			UNIQUE(sekolah_id, erapor_mapel_id, semester_id)
		)`
	]);
}
