import { ensureDefaultAdmin } from '$lib/server/auth';
import { ensureAcademicModulesSchema } from './ensure-academic-modules';
import { ensureAbsensiSchema } from './ensure-absensi';
import { ensureAsesmenEkstrakurikulerSchema } from './ensure-asesmen-ekstrakurikuler';
import { ensureAsesmenFormatifSchema } from './ensure-asesmen-formatif';
import { ensureAsesmenKokurikulerSchema } from './ensure-asesmen-kokurikuler';
import { ensureAsesmenSumatifSchema } from './ensure-asesmen-sumatif';
import { ensureBukuTamuSchema } from './ensure-buku-tamu';
import { ensureCatatanWaliSchema } from './ensure-catatan-wali';
import { ensureDinasLuarSchema } from './ensure-dinas-luar';
import { ensureJurnalMengajarSchema } from './ensure-jurnal-mengajar';
import { ensureKetidakhadiranHarianSchema } from './ensure-ketidakhadiran-harian';
import { ensureKetidakhadiranRaporSchema } from './ensure-ketidakhadiran-rapor';
import { ensurePresensiGuruSchema } from './ensure-presensi-guru';
import { ensureSppdSchema } from './ensure-sppd';
import { ensureKepalaSekolahAccounts } from '$lib/server/kepala-sekolah';
import { ensureAiSettingsSchema } from './ensure-ai-settings';
import { ensureUserAiSettingsSchema } from './ensure-user-ai-settings';
import { ensureBukuTamuSettingsSchema } from './ensure-buku-tamu-settings';
import { ensureCoreSchema } from './ensure-core-schema';
import { ensureDapodikSchema } from './ensure-dapodik';
import { ensureJadwalBellSchema } from './ensure-jadwal-bell';
import { ensureLoginAttemptsSchema } from './ensure-login-attempts';
import { ensurePermissionMigration } from './ensure-permission-migration';
import { ensurePresensiSettingsSchema } from './ensure-presensi-settings';
import { ensureZitadelSchema } from './ensure-zitadel';
import { ensurePembelajaranSchema } from './ensure-pembelajaran';
import { ensureNilaiAkhirMapelSchema } from './ensure-nilai-akhir-mapel';
import { ensureModulAjarSchema } from './ensure-modul-ajar';
import { ensureRaporSisipanSchema } from './ensure-rapor-sisipan';
import { ensureMenuVisibilitySchema } from './ensure-menu-visibility';
import { ensureAkasSettingsSchema } from './ensure-akas-settings';
import { ensureScholargateSettingsSchema } from './ensure-scholargate-settings';
import { ensureEraporSchema } from './ensure-erapor';
import { ensureSimjarSchema } from './ensure-simjar';
import { resetEnsuredSchemas } from './ensure-helper';

let startupEnsuresDone = false;
let startupEnsuresPromise: Promise<void> | null = null;

/**
 * Apply the startup schema/bootstrap migrations. Idempotent: runs only once per
 * process unless `resetStartupEnsures()` is called first (e.g. after importing
 * an older database file so the imported DB is migrated too).
 * Thread-safe: concurrent callers await the same in-flight promise.
 */
export async function runStartupEnsures() {
	if (startupEnsuresDone) return;
	if (startupEnsuresPromise) return startupEnsuresPromise;

	startupEnsuresPromise = (async () => {
		try {
			await ensureCoreSchema();
			await ensureAcademicModulesSchema();
			await ensureJadwalBellSchema();
			await ensurePresensiSettingsSchema();
			await ensureLoginAttemptsSchema();
			await ensureBukuTamuSettingsSchema();
			await ensureAiSettingsSchema();
			await ensureUserAiSettingsSchema();
			await ensureDapodikSchema();
			// Tabel fitur akademik yang sebelumnya hanya di-ensure per-route — daftarkan di
			// sini agar DB segar/reset selalu punya skema lengkap tanpa perlu `pnpm db:push`.
			await ensureAbsensiSchema();
			await ensureAsesmenFormatifSchema();
			await ensureAsesmenKokurikulerSchema();
			await ensureAsesmenSumatifSchema();
			await ensureAsesmenEkstrakurikulerSchema();
			await ensureBukuTamuSchema();
			await ensureCatatanWaliSchema();
			await ensureDinasLuarSchema();
			await ensureJurnalMengajarSchema();
			await ensureKetidakhadiranHarianSchema();
			await ensureKetidakhadiranRaporSchema();
			await ensurePresensiGuruSchema();
			await ensureSppdSchema();
			await ensureDefaultAdmin();
			await ensurePermissionMigration();
			await ensureKepalaSekolahAccounts();
			await ensureZitadelSchema();
			await ensurePembelajaranSchema();
			await ensureNilaiAkhirMapelSchema();
			await ensureModulAjarSchema();
			await ensureRaporSisipanSchema();
			await ensureMenuVisibilitySchema();
			await ensureAkasSettingsSchema();
			await ensureScholargateSettingsSchema();
			await ensureEraporSchema();
			await ensureSimjarSchema();
			startupEnsuresDone = true;
		} finally {
			startupEnsuresPromise = null;
		}
	})();

	return startupEnsuresPromise;
}

/** Reset the bootstrap cache so `runStartupEnsures()` re-runs against the current DB. */
export function resetStartupEnsures() {
	startupEnsuresDone = false;
	startupEnsuresPromise = null;
	resetEnsuredSchemas();
}
