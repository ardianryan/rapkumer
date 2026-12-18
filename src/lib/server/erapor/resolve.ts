import {
	eraporFetch,
	extractSemesterDigit,
	fetchEraporAnggotaKelas,
	fetchEraporPembelajaran,
	fetchEraporRombels,
	type EraporConfig,
	type EraporRombel,
	type EraporSemester
} from '$lib/server/erapor/client';

export interface ResolvedAnggotaRombel {
	anggotaRombelId: string;
	rombonganBelajarId: string;
	jenisRombel: number;
}

export interface BridgeSyncContext {
	semesterId: string;
	semesterDigit: '1' | '2';
	rombelById: Map<string, EraporRombel>;
	pembelajaranRombelsByMapel: Map<number, Set<string>>;
	anggotaByNisn: Map<string, ResolvedAnggotaRombel[]>;
}

/**
 * Mengambil dan meng-cache data health, rombel, pembelajaran, dan anggota-kelas
 * dari e-Rapor Bridge dalam satu sesi sinkronisasi.
 */
export async function buildBridgeSyncContext(
	config: EraporConfig,
	requestedSemesterId?: string
): Promise<BridgeSyncContext> {
	const health = await eraporFetch<{
		ok?: boolean;
		active_semester?: EraporSemester;
	}>(config, '/health');

	if (health.ok === false) {
		throw new Error('Health check e-Rapor Bridge mengembalikan status tidak sehat.');
	}

	const semesterId =
		requestedSemesterId?.trim() ||
		config.activeSemesterId?.trim() ||
		health.active_semester?.semester_id?.trim() ||
		'';

	if (!semesterId) {
		throw new Error('Semester target e-Rapor belum tersedia.');
	}

	const semesterDigit = extractSemesterDigit(semesterId);

	const [rombels, pembelajaranRows, anggotaRows] = await Promise.all([
		fetchEraporRombels(config, semesterId),
		fetchEraporPembelajaran(config, semesterId),
		fetchEraporAnggotaKelas(config, semesterId)
	]);

	const rombelById = new Map<string, EraporRombel>();
	for (const r of rombels) {
		if (r.rombongan_belajar_id) {
			rombelById.set(String(r.rombongan_belajar_id).trim(), r);
		}
	}

	const pembelajaranRombelsByMapel = new Map<number, Set<string>>();
	for (const p of pembelajaranRows) {
		const mapelId = Number(p.mata_pelajaran_id);
		const rombelId = String(p.rombongan_belajar_id ?? '').trim();
		if (!Number.isFinite(mapelId) || !rombelId) continue;
		let set = pembelajaranRombelsByMapel.get(mapelId);
		if (!set) {
			set = new Set<string>();
			pembelajaranRombelsByMapel.set(mapelId, set);
		}
		set.add(rombelId);
	}

	const anggotaByNisn = new Map<string, ResolvedAnggotaRombel[]>();
	for (const a of anggotaRows) {
		const nisn = String(a.nisn ?? '').trim();
		const anggotaRombelId = String(a.anggota_rombel_id ?? '').trim();
		const rombonganBelajarId = String(a.rombongan_belajar_id ?? '').trim();
		if (!nisn || !anggotaRombelId || !rombonganBelajarId) continue;

		const rombel = rombelById.get(rombonganBelajarId);
		const jenisRombel = Number(a.jenis_rombel ?? rombel?.jenis_rombel ?? 1);

		let list = anggotaByNisn.get(nisn);
		if (!list) {
			list = [];
			anggotaByNisn.set(nisn, list);
		}
		list.push({ anggotaRombelId, rombonganBelajarId, jenisRombel });
	}

	return {
		semesterId,
		semesterDigit,
		rombelById,
		pembelajaranRombelsByMapel,
		anggotaByNisn
	};
}

/**
 * Menentukan anggota_rombel_id & rombongan_belajar_id untuk mapel tertentu
 * dengan memprioritaskan rombel pembelajaran yang sesuai (termasuk jenis_rombel = 16 / moving-class).
 */
export function resolveMapelMembership(
	ctx: BridgeSyncContext,
	nisn: string,
	eraporMapelId: number,
	preferredRegulerRombelId?: string | null
): ResolvedAnggotaRombel | null {
	const memberships = ctx.anggotaByNisn.get(nisn.trim());
	if (!memberships?.length) return null;

	const validRombelIds = ctx.pembelajaranRombelsByMapel.get(Number(eraporMapelId));
	if (!validRombelIds?.size) return null;

	const matched = memberships.filter((m) => validRombelIds.has(m.rombonganBelajarId));
	if (matched.length === 0) return null;

	// Prioritaskan rombel mapel pilihan (jenis_rombel = 16), lalu rombel reguler yang dipetakan
	const movingClass = matched.find((m) => m.jenisRombel === 16);
	if (movingClass) return movingClass;

	if (preferredRegulerRombelId) {
		const exactReguler = matched.find(
			(m) => m.rombonganBelajarId === preferredRegulerRombelId.trim()
		);
		if (exactReguler) return exactReguler;
	}

	return matched[0];
}

/**
 * Menentukan anggota_rombel_id & rombongan_belajar_id dari rombel reguler (jenis_rombel = 1)
 * untuk pengiriman kehadiran & catatan wali kelas.
 */
export function resolveRegulerMembership(
	ctx: BridgeSyncContext,
	nisn: string,
	preferredRegulerRombelId?: string | null
): ResolvedAnggotaRombel | null {
	const memberships = ctx.anggotaByNisn.get(nisn.trim());
	if (!memberships?.length) return null;

	const regulers = memberships.filter((m) => m.jenisRombel === 1);
	if (regulers.length === 0) return null;

	if (preferredRegulerRombelId) {
		const exact = regulers.find((m) => m.rombonganBelajarId === preferredRegulerRombelId.trim());
		if (exact) return exact;
	}

	return regulers[0];
}
