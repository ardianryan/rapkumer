import db from '$lib/server/db';
import {
	tableAsesmenSumatif,
	tableEraporMapelGabungCache,
	tableEraporMapelGabungTemplates,
	tableEraporMapMapel,
	tableKelas,
	tableMataPelajaran,
	tableMurid,
	tableNilaiAkhirMapel,
	tableTujuanPembelajaran
} from '$lib/server/db/schema';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { getAiSettings, withAi429Retry } from '$lib/server/ai';
import { getAksesMapelUser, needsMapelFilter } from '$lib/server/mapel-access';
import {
	fetchEraporMapelGabung,
	getEraporConfig,
	type EraporMapelGabungGroup,
	type EraporMapelGabungResponse
} from '$lib/server/erapor/client';
import { and, asc, eq, inArray } from 'drizzle-orm';

export const DEFAULT_MAPEL_GABUNG_RULES: EraporMapelGabungResponse = {
	ok: true,
	groups: [
		{
			tingkat_pendidikan_id: 10,
			mata_pelajaran_id: 401100000,
			nm_mapel: 'Ilmu Pengetahuan Alam (IPA)',
			mapel_asal: [
				{ mata_pelajaran_id: 401110200, nm_mapel: 'Biologi' },
				{ mata_pelajaran_id: 401121000, nm_mapel: 'Fisika' },
				{ mata_pelajaran_id: 401130100, nm_mapel: 'Kimia' }
			]
		},
		{
			tingkat_pendidikan_id: 10,
			mata_pelajaran_id: 401200000,
			nm_mapel: 'Ilmu Pengetahuan Sosial (IPS)',
			mapel_asal: [
				{ mata_pelajaran_id: 401220000, nm_mapel: 'Geografi' },
				{ mata_pelajaran_id: 401230000, nm_mapel: 'Sejarah' },
				{ mata_pelajaran_id: 401241000, nm_mapel: 'Sosiologi' },
				{ mata_pelajaran_id: 401250100, nm_mapel: 'Ekonomi' }
			]
		}
	],
	excluded_by_tingkat: {
		'10': [401110200, 401121000, 401130100, 401220000, 401230000, 401241000, 401250100]
	}
};

export function isKelasSepuluh(kelasNama: string, fase?: string | null): boolean {
	if (fase?.trim().toUpperCase() === 'E') return true;
	const trimmed = kelasNama.trim().toUpperCase();
	return /^X(?:\b|[\s\-_.0-9])/.test(trimmed) && !/^XI/.test(trimmed);
}

export function computePredikat(nilai: number | null): string {
	if (nilai === null || !Number.isFinite(nilai)) return '';
	if (nilai >= 90) return 'A';
	if (nilai >= 80) return 'B';
	if (nilai >= 70) return 'C';
	return 'D';
}

export function clampDescription400(text: string): string {
	const cleaned = text
		.trim()
		.replace(/\s+/g, ' ')
		.replace(/^["']|["']$/g, '');
	if (cleaned.length <= 400) return cleaned;
	const slice = cleaned.slice(0, 397);
	const lastPeriod = slice.lastIndexOf('.');
	if (lastPeriod >= 200) {
		return slice.slice(0, lastPeriod + 1).trim();
	}
	const lastSpace = slice.lastIndexOf(' ');
	const cut = lastSpace >= 200 ? slice.slice(0, lastSpace) : slice;
	return `${cut.trim().replace(/[,;:\s]+$/, '')}.`;
}

export function buildFallbackDescription(groupName: string, avgScore: number): string {
	const shortGroup = groupName.includes('IPA')
		? 'IPA'
		: groupName.includes('IPS')
			? 'IPS'
			: groupName;
	return clampDescription400(
		`Menunjukkan penguasaan baik pada rumpun ${shortGroup} (rata-rata nilai ${avgScore}) mencakup pemahaman konsep utama lintas bidang serta kemampuan analisis yang perlu terus ditingkatkan secara konsisten.`
	);
}

function normName(v: string | null | undefined): string {
	return (v ?? '')
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]/g, '');
}

interface CapaianTpEntry {
	deskripsi?: string;
	status?: 'T' | 'R' | string;
}

function parseCapaianTpLists(capaianTpRaw: string | null | undefined): {
	tList: string[];
	rList: string[];
} {
	if (!capaianTpRaw) return { tList: [], rList: [] };
	try {
		const parsed = JSON.parse(capaianTpRaw) as CapaianTpEntry[];
		if (!Array.isArray(parsed) || parsed.length === 0) {
			return { tList: [], rList: [] };
		}
		const tList = parsed
			.filter((x) => x.status === 'T' && x.deskripsi)
			.map((x) => x.deskripsi!.trim())
			.filter(Boolean);
		const rList = parsed
			.filter((x) => x.status === 'R' && x.deskripsi)
			.map((x) => x.deskripsi!.trim())
			.filter(Boolean);
		return { tList, rList };
	} catch {
		return { tList: [], rList: [] };
	}
}

function formatGuruDeskripsi(capaianTpRaw: string | null | undefined): string {
	const { tList, rList } = parseCapaianTpLists(capaianTpRaw);
	const parts: string[] = [];
	if (tList.length > 0) parts.push(`Menguasai: ${tList.join('; ')}`);
	if (rList.length > 0) parts.push(`Perlu penguatan: ${rList.join('; ')}`);
	return parts.length > 0 ? parts.join(' | ') : 'Capaian kompetensi sesuai nilai akhir.';
}

export async function getMapelGabungRules(sekolahId: number): Promise<{
	rules: EraporMapelGabungResponse;
	fromBridge: boolean;
}> {
	const config = await getEraporConfig(sekolahId);
	if (config.apiUrl && config.apiKey) {
		try {
			const live = await fetchEraporMapelGabung(config);
			if (Array.isArray(live?.groups) && live.groups.length > 0) {
				return { rules: live, fromBridge: true };
			}
		} catch {
			// Fallback gracefully if bridge is unreachable during preview
		}
	}
	return { rules: DEFAULT_MAPEL_GABUNG_RULES, fromBridge: false };
}

export interface MapelAsalDetail {
	mataPelajaranId: number;
	namaMapel: string;
	nilai: number | null;
	deskripsiGuru: string;
	optimalTps?: string[];
	perluTps?: string[];
}

export interface StudentMapelGabungRow {
	muridId: number;
	nisn: string;
	nama: string;
	kelasId: number;
	kelasNama: string;
	mapelAsalDetails: MapelAsalDetail[];
	missingSubjects: string[];
	nilaiRataRata: number | null;
	predikat: string;
	deskripsi: string;
	sumber: 'ai' | 'fallback' | 'manual' | 'empty';
	lastSyncedAt: string | null;
}

export interface ClassMapelGabungMonitoring {
	kelasId: number;
	kelasNama: string;
	totalMurid: number;
	muridLengkapNilai: number;
	muridAdaNilai: number;
	muridTerkirim: number;
	persentase: number;
	status: 'complete' | 'incomplete';
	mapelAsalStats: Array<{
		mataPelajaranId: number;
		namaMapel: string;
		guruNama: string | null;
		terisi: number;
		totalMurid: number;
		persentase: number;
	}>;
}

export async function loadKelasSepuluhMapelGabungData(params: {
	sekolahId: number;
	eraporMapelId: number;
	semesterId: string;
	kelasId?: number | null;
}): Promise<{
	group: EraporMapelGabungGroup;
	groups: EraporMapelGabungGroup[];
	fromBridge: boolean;
	kelasList: Array<{ id: number; nama: string; fase: string | null }>;
	monitoring: ClassMapelGabungMonitoring[];
	rows: StudentMapelGabungRow[];
}> {
	const { rules, fromBridge } = await getMapelGabungRules(params.sekolahId);
	const groups = rules.groups.filter((g) => Number(g.tingkat_pendidikan_id) === 10);
	const group =
		groups.find((g) => Number(g.mata_pelajaran_id) === Number(params.eraporMapelId)) ?? groups[0];

	const academic = await resolveSekolahAcademicContext(params.sekolahId);
	const allKelas = await db.query.tableKelas.findMany({
		columns: { id: true, nama: true, fase: true },
		where: academic?.activeSemesterId
			? and(
					eq(tableKelas.sekolahId, params.sekolahId),
					eq(tableKelas.semesterId, academic.activeSemesterId)
				)
			: eq(tableKelas.sekolahId, params.sekolahId),
		orderBy: asc(tableKelas.nama)
	});

	const kelasSepuluh = allKelas.filter((k) => isKelasSepuluh(k.nama, k.fase));
	const allKelasXIds = kelasSepuluh.map((k) => k.id);

	if (allKelasXIds.length === 0 || !group) {
		return { group, groups, fromBridge, kelasList: kelasSepuluh, monitoring: [], rows: [] };
	}

	const [muridRowsRaw, mapelRows, mapMapels, cachedRows] = await Promise.all([
		db.query.tableMurid.findMany({
			columns: { id: true, nama: true, nisn: true, kelasId: true },
			where: inArray(tableMurid.kelasId, allKelasXIds),
			orderBy: asc(tableMurid.nama)
		}),
		db.query.tableMataPelajaran.findMany({
			columns: { id: true, kelasId: true, nama: true },
			with: { pengampu: { columns: { nama: true } } },
			where: inArray(tableMataPelajaran.kelasId, allKelasXIds)
		}),
		db.query.tableEraporMapMapel.findMany({
			where: eq(tableEraporMapMapel.sekolahId, params.sekolahId)
		}),
		db.query.tableEraporMapelGabungCache.findMany({
			where: and(
				eq(tableEraporMapelGabungCache.sekolahId, params.sekolahId),
				eq(tableEraporMapelGabungCache.eraporMapelId, group.mata_pelajaran_id),
				eq(tableEraporMapelGabungCache.semesterId, params.semesterId)
			)
		})
	]);

	const muridRows = [...muridRowsRaw].sort((a, b) =>
		a.nama.trim().localeCompare(b.nama.trim(), 'id', { sensitivity: 'base' })
	);

	const mapelIds = mapelRows.map((m) => m.id);
	const [lockedRows, sumatifRows] =
		mapelIds.length > 0
			? await Promise.all([
					db.query.tableNilaiAkhirMapel.findMany({
						where: inArray(tableNilaiAkhirMapel.mataPelajaranId, mapelIds)
					}),
					db.query.tableAsesmenSumatif.findMany({
						where: inArray(tableAsesmenSumatif.mataPelajaranId, mapelIds)
					})
				])
			: [[], []];

	const eraporIdBySiakadNama = new Map(
		mapMapels.map((m) => [normName(m.siakadMapelNama), Number(m.eraporMapelId)])
	);

	// Map (kelasId, eraporAsalMapelId) -> { id, guruNama }
	const siakadMapelByKelasAndEraporId = new Map<string, { id: number; guruNama: string | null }>();
	for (const m of mapelRows) {
		const mNorm = normName(m.nama);
		const mappedEraporId = eraporIdBySiakadNama.get(mNorm);
		for (const asal of group.mapel_asal) {
			const asalNorm = normName(asal.nm_mapel);
			if (
				mappedEraporId === asal.mata_pelajaran_id ||
				mNorm === asalNorm ||
				mNorm.includes(asalNorm)
			) {
				siakadMapelByKelasAndEraporId.set(`${m.kelasId}::${asal.mata_pelajaran_id}`, {
					id: m.id,
					guruNama: m.pengampu?.nama ?? null
				});
			}
		}
	}

	const lockedByKey = new Map(lockedRows.map((r) => [`${r.muridId}::${r.mataPelajaranId}`, r]));
	const sumatifByKey = new Map(sumatifRows.map((r) => [`${r.muridId}::${r.mataPelajaranId}`, r]));
	const cacheByMuridId = new Map(cachedRows.map((c) => [c.muridId, c]));
	const kelasById = new Map(kelasSepuluh.map((k) => [k.id, k.nama]));

	const allRows: StudentMapelGabungRow[] = muridRows.map((murid) => {
		const kelasNama = kelasById.get(murid.kelasId ?? 0) ?? '-';
		const mapelAsalDetails: MapelAsalDetail[] = [];
		const missingSubjects: string[] = [];
		const validScores: number[] = [];

		for (const asal of group.mapel_asal) {
			const matchedMapel = siakadMapelByKelasAndEraporId.get(
				`${murid.kelasId}::${asal.mata_pelajaran_id}`
			);
			let nilai: number | null = null;
			let deskripsiGuru = '';
			let optimalTps: string[] = [];
			let perluTps: string[] = [];

			if (matchedMapel) {
				const locked = lockedByKey.get(`${murid.id}::${matchedMapel.id}`);
				const sumatif = sumatifByKey.get(`${murid.id}::${matchedMapel.id}`);
				const raw =
					typeof locked?.nilaiAkhir === 'number'
						? locked.nilaiAkhir
						: typeof sumatif?.nilaiAkhir === 'number'
							? sumatif.nilaiAkhir
							: null;
				if (raw !== null && Number.isFinite(raw)) {
					nilai = Math.round(raw * 100) / 100;
					validScores.push(nilai);
				}
				deskripsiGuru = formatGuruDeskripsi(locked?.capaianTp);
				const lists = parseCapaianTpLists(locked?.capaianTp);
				optimalTps = lists.tList;
				perluTps = lists.rList;
			}

			if (nilai === null) {
				missingSubjects.push(asal.nm_mapel);
			}

			mapelAsalDetails.push({
				mataPelajaranId: asal.mata_pelajaran_id,
				namaMapel: asal.nm_mapel,
				nilai,
				deskripsiGuru,
				optimalTps,
				perluTps
			});
		}

		const nilaiRataRata =
			validScores.length > 0
				? Math.round((validScores.reduce((a, b) => a + b, 0) / validScores.length) * 100) / 100
				: null;
		const cached = cacheByMuridId.get(murid.id);

		return {
			muridId: murid.id,
			nisn: murid.nisn?.trim() ?? '',
			nama: murid.nama,
			kelasId: murid.kelasId ?? 0,
			kelasNama,
			mapelAsalDetails,
			missingSubjects,
			nilaiRataRata,
			predikat: computePredikat(nilaiRataRata),
			deskripsi: cached?.deskripsi ?? '',
			sumber: (cached?.sumber as 'ai' | 'fallback' | 'manual' | undefined) ?? 'empty',
			lastSyncedAt: cached?.lastSyncedAt ?? null
		};
	});

	// Build per-class monitoring across all Kelas X
	const rowsByKelasId = new Map<number, StudentMapelGabungRow[]>();
	for (const r of allRows) {
		const list = rowsByKelasId.get(r.kelasId) ?? [];
		list.push(r);
		rowsByKelasId.set(r.kelasId, list);
	}

	const monitoring: ClassMapelGabungMonitoring[] = kelasSepuluh.map((kelas) => {
		const classRows = rowsByKelasId.get(kelas.id) ?? [];
		const totalMurid = classRows.length;
		const muridLengkapNilai = classRows.filter((r) => r.missingSubjects.length === 0).length;
		const muridAdaNilai = classRows.filter((r) => r.nilaiRataRata !== null).length;
		const muridTerkirim = classRows.filter((r) => Boolean(r.lastSyncedAt)).length;
		const persentase = totalMurid > 0 ? Math.round((muridLengkapNilai / totalMurid) * 100) : 0;

		const mapelAsalStats = group.mapel_asal.map((asal) => {
			const matched = siakadMapelByKelasAndEraporId.get(`${kelas.id}::${asal.mata_pelajaran_id}`);
			const terisi = classRows.filter((r) =>
				r.mapelAsalDetails.some(
					(d) => d.mataPelajaranId === asal.mata_pelajaran_id && d.nilai !== null
				)
			).length;
			return {
				mataPelajaranId: asal.mata_pelajaran_id,
				namaMapel: asal.nm_mapel,
				guruNama: matched?.guruNama ?? null,
				terisi,
				totalMurid,
				persentase: totalMurid > 0 ? Math.round((terisi / totalMurid) * 100) : 0
			};
		});

		return {
			kelasId: kelas.id,
			kelasNama: kelas.nama,
			totalMurid,
			muridLengkapNilai,
			muridAdaNilai,
			muridTerkirim,
			persentase,
			status: totalMurid > 0 && muridLengkapNilai === totalMurid ? 'complete' : 'incomplete',
			mapelAsalStats
		};
	});

	const rows = params.kelasId ? allRows.filter((r) => r.kelasId === params.kelasId) : allRows;

	return { group, groups, fromBridge, kelasList: kelasSepuluh, monitoring, rows };
}

export interface ClassDashboardMapelGabungGroup {
	eraporMapelId: number;
	namaGrup: string;
	shortName: string;
	kelasId: number;
	kelasNama: string;
	totalMurid: number;
	muridLengkapNilai: number;
	muridAdaNilai: number;
	rataRataKelas: number | null;
	isComplete: boolean;
	mapelAsalStats: Array<{
		mataPelajaranId: number;
		namaMapel: string;
		guruNama: string | null;
		terisi: number;
		totalMurid: number;
		persentase: number;
	}>;
	students: Array<{
		muridId: number;
		nisn: string;
		nama: string;
		scores: Array<{ namaMapel: string; nilai: number | null }>;
		nilaiRataRata: number | null;
		predikat: string;
	}>;
}

export async function loadKelasAktifMapelGabungDashboard(params: {
	sekolahId: number;
	kelas: { id: number; nama: string; fase: string | null };
	user?: {
		id: number;
		type?: string;
		kelasId?: number | null;
		pegawaiId?: number | null;
		mataPelajaranId?: number | null;
	} | null;
}): Promise<ClassDashboardMapelGabungGroup[]> {
	if (!isKelasSepuluh(params.kelas.nama, params.kelas.fase)) {
		return [];
	}

	const groups = DEFAULT_MAPEL_GABUNG_RULES.groups.filter(
		(g) => Number(g.tingkat_pendidikan_id) === 10
	);
	if (groups.length === 0) return [];

	const [muridRowsRaw, mapelRows, mapMapels] = await Promise.all([
		db.query.tableMurid.findMany({
			columns: { id: true, nama: true, nisn: true },
			where: eq(tableMurid.kelasId, params.kelas.id),
			orderBy: asc(tableMurid.nama)
		}),
		db.query.tableMataPelajaran.findMany({
			columns: { id: true, kelasId: true, nama: true },
			with: { pengampu: { columns: { nama: true } } },
			where: eq(tableMataPelajaran.kelasId, params.kelas.id)
		}),
		db.query.tableEraporMapMapel.findMany({
			where: eq(tableEraporMapMapel.sekolahId, params.sekolahId)
		})
	]);

	const muridRows = [...muridRowsRaw].sort((a, b) =>
		a.nama.trim().localeCompare(b.nama.trim(), 'id', { sensitivity: 'base' })
	);

	if (mapelRows.length === 0) return [];

	const mapelIds = mapelRows.map((m) => m.id);
	const [lockedRows, sumatifRows] = await Promise.all([
		db.query.tableNilaiAkhirMapel.findMany({
			where: inArray(tableNilaiAkhirMapel.mataPelajaranId, mapelIds)
		}),
		db.query.tableAsesmenSumatif.findMany({
			where: inArray(tableAsesmenSumatif.mataPelajaranId, mapelIds)
		})
	]);

	const eraporIdBySiakadNama = new Map(
		mapMapels.map((m) => [normName(m.siakadMapelNama), Number(m.eraporMapelId)])
	);
	const lockedByKey = new Map(lockedRows.map((r) => [`${r.muridId}::${r.mataPelajaranId}`, r]));
	const sumatifByKey = new Map(sumatifRows.map((r) => [`${r.muridId}::${r.mataPelajaranId}`, r]));

	const filterMapel =
		params.user && needsMapelFilter(params.user, params.kelas.id)
			? await getAksesMapelUser(params.user, params.kelas.id)
			: null;

	const results: ClassDashboardMapelGabungGroup[] = [];

	for (const group of groups) {
		const matchedByAsalId = new Map<
			number,
			{ id: number; nama: string; guruNama: string | null }
		>();
		for (const m of mapelRows) {
			const mNorm = normName(m.nama);
			const mappedEraporId = eraporIdBySiakadNama.get(mNorm);
			for (const asal of group.mapel_asal) {
				const asalNorm = normName(asal.nm_mapel);
				if (
					mappedEraporId === asal.mata_pelajaran_id ||
					mNorm === asalNorm ||
					mNorm.includes(asalNorm)
				) {
					matchedByAsalId.set(asal.mata_pelajaran_id, {
						id: m.id,
						nama: m.nama,
						guruNama: m.pengampu?.nama ?? null
					});
				}
			}
		}

		// Jika guru mapel memiliki filter mapel, tampilkan hanya rumpun yang diampu di kelas ini
		if (filterMapel) {
			const teachesGroup = Array.from(matchedByAsalId.values()).some(
				(m) => filterMapel.ids.has(m.id) || filterMapel.names.has(normName(m.nama))
			);
			if (!teachesGroup) continue;
		}

		const students = muridRows.map((murid) => {
			const validScores: number[] = [];
			const scores = group.mapel_asal.map((asal) => {
				const matched = matchedByAsalId.get(asal.mata_pelajaran_id);
				let nilai: number | null = null;
				if (matched) {
					const locked = lockedByKey.get(`${murid.id}::${matched.id}`);
					const sumatif = sumatifByKey.get(`${murid.id}::${matched.id}`);
					const raw =
						typeof locked?.nilaiAkhir === 'number'
							? locked.nilaiAkhir
							: typeof sumatif?.nilaiAkhir === 'number'
								? sumatif.nilaiAkhir
								: null;
					if (raw !== null && Number.isFinite(raw)) {
						nilai = Math.round(raw * 100) / 100;
						validScores.push(nilai);
					}
				}
				return { namaMapel: asal.nm_mapel, nilai };
			});

			const nilaiRataRata =
				validScores.length > 0
					? Math.round((validScores.reduce((a, b) => a + b, 0) / validScores.length) * 100) / 100
					: null;

			return {
				muridId: murid.id,
				nisn: murid.nisn?.trim() ?? '',
				nama: murid.nama,
				scores,
				nilaiRataRata,
				predikat: computePredikat(nilaiRataRata)
			};
		});

		const totalMurid = students.length;
		const muridLengkapNilai = students.filter((s) =>
			s.scores.every((sc) => sc.nilai !== null)
		).length;
		const validAvgs = students.map((s) => s.nilaiRataRata).filter((n): n is number => n !== null);
		const rataRataKelas =
			validAvgs.length > 0
				? Math.round((validAvgs.reduce((a, b) => a + b, 0) / validAvgs.length) * 100) / 100
				: null;

		const mapelAsalStats = group.mapel_asal.map((asal, idx) => {
			const matched = matchedByAsalId.get(asal.mata_pelajaran_id);
			const terisi = students.filter((s) => s.scores[idx]?.nilai !== null).length;
			return {
				mataPelajaranId: asal.mata_pelajaran_id,
				namaMapel: asal.nm_mapel,
				guruNama: matched?.guruNama ?? null,
				terisi,
				totalMurid,
				persentase: totalMurid > 0 ? Math.round((terisi / totalMurid) * 100) : 0
			};
		});

		const shortName = group.nm_mapel.includes('IPA')
			? 'IPA'
			: group.nm_mapel.includes('IPS')
				? 'IPS'
				: group.nm_mapel;

		results.push({
			eraporMapelId: group.mata_pelajaran_id,
			namaGrup: group.nm_mapel,
			shortName,
			kelasId: params.kelas.id,
			kelasNama: params.kelas.nama,
			totalMurid,
			muridLengkapNilai,
			muridAdaNilai: validAvgs.length,
			rataRataKelas,
			isComplete: totalMurid > 0 && muridLengkapNilai === totalMurid,
			mapelAsalStats,
			students
		});
	}

	return results;
}

const SYSTEM_PROMPT = `Anda adalah asisten kurikulum SMA untuk penyusunan narasi capaian rapor Kurikulum Merdeka.
Tugas Anda adalah merangkum deskripsi capaian belajar beberapa mata pelajaran serumpun untuk 1 siswa Kelas X menjadi SATU paragraf ringkas yang natural, objektif, dan sesuai untuk cetak rapor.

ATURAN WAJIB:
1. Panjang teks HARUS antara 220 hingga maksimal 380 karakter (termasuk spasi dan tanda baca). DILARANG KERAS melebihi 400 karakter.
2. Tulis dalam tepat 2 kalimat utuh menggunakan Bahasa Indonesia baku dan sudut pandang guru ("Menunjukkan penguasaan...", "Perlu penguatan..."):
   - Kalimat 1: Rangkum kompetensi/materi unggulan yang sudah dikuasai baik oleh siswa lintas mata pelajaran di rumpun tersebut.
   - Kalimat 2: Rangkum aspek yang masih perlu ditingkatkan atau didampingi (jika tidak ada catatan kurang, tulis dorongan penguatan konsistensi belajar).
3. Jangan membuat daftar bullet/angka, jangan menyebut nama siswa atau nama guru, jangan mengulang-ulang frasa yang sama, dan pastikan kalimat terakhir diakhiri tanda titik secara utuh.
4. Outputkan HANYA teks deskripsi jadinya saja (tanpa tanda kutip, tanpa label, tanpa pembuka/penutup).`;

export interface TierTemplatesData {
	minSangatBaik: number;
	minBaik: number;
	minCukup: number;
	sangatBaik: string;
	baik: string;
	cukup: string;
	perluPendampingan: string;
	isStored: boolean;
}

export function buildDefaultTierTemplates(groupName: string): Omit<TierTemplatesData, 'isStored'> {
	const shortGroup = groupName.includes('IPA')
		? 'IPA'
		: groupName.includes('IPS')
			? 'IPS'
			: groupName;
	const bidang =
		shortGroup === 'IPA'
			? 'Biologi, Fisika, dan Kimia'
			: shortGroup === 'IPS'
				? 'Geografi, Sejarah, Sosiologi, dan Ekonomi'
				: groupName;

	return {
		minSangatBaik: 88,
		minBaik: 80,
		minCukup: 70,
		sangatBaik: clampDescription400(
			`Menunjukkan penguasaan yang sangat baik dalam memahami konsep esensial, menganalisis fenomena, serta menerapkan prinsip keilmuan lintas bidang ${bidang}. Pertahankan ketekunan belajar dan terus kembangkan daya nalar kritis pada pemecahan masalah kompleks.`
		),
		baik: clampDescription400(
			`Menunjukkan penguasaan yang baik terhadap konsep dasar dan penerapan materi pada rumpun ${shortGroup} (${bidang}). Perlu penguatan pada ketelitian analisis data serta pendalaman konsep untuk mencapai hasil yang lebih optimal.`
		),
		cukup: clampDescription400(
			`Menunjukkan penguasaan yang cukup dalam memahami konsep fundamental pada rumpun ${shortGroup} (${bidang}). Perlu peningkatan konsistensi belajar serta pendampingan dalam menghubungkan teori dengan studi kasus.`
		),
		perluPendampingan: clampDescription400(
			`Memerlukan pendampingan lebih lanjut dalam memahami konsep-konsep dasar lintas mata pelajaran ${bidang}. Disarankan untuk memperbanyak latihan terstruktur dan konsultasi rutin bersama guru pengampu.`
		)
	};
}

export function resolveTierKey(
	nilai: number,
	thresholds: Pick<TierTemplatesData, 'minSangatBaik' | 'minBaik' | 'minCukup'>
): 'sangatBaik' | 'baik' | 'cukup' | 'perluPendampingan' {
	if (nilai >= thresholds.minSangatBaik) return 'sangatBaik';
	if (nilai >= thresholds.minBaik) return 'baik';
	if (nilai >= thresholds.minCukup) return 'cukup';
	return 'perluPendampingan';
}

export function resolveDescriptionForScore(nilai: number, templates: TierTemplatesData): string {
	const key = resolveTierKey(nilai, templates);
	return clampDescription400(templates[key]);
}

export async function loadMapelGabungTemplates(
	sekolahId: number,
	eraporMapelId: number,
	semesterId: string,
	groupName: string
): Promise<TierTemplatesData> {
	const defaults = buildDefaultTierTemplates(groupName);
	const row = await db.query.tableEraporMapelGabungTemplates.findFirst({
		where: and(
			eq(tableEraporMapelGabungTemplates.sekolahId, sekolahId),
			eq(tableEraporMapelGabungTemplates.eraporMapelId, eraporMapelId),
			eq(tableEraporMapelGabungTemplates.semesterId, semesterId)
		)
	});

	if (!row) {
		return { ...defaults, isStored: false };
	}

	return {
		minSangatBaik: Number(row.minSangatBaik ?? defaults.minSangatBaik),
		minBaik: Number(row.minBaik ?? defaults.minBaik),
		minCukup: Number(row.minCukup ?? defaults.minCukup),
		sangatBaik: row.templateSangatBaik?.trim() || defaults.sangatBaik,
		baik: row.templateBaik?.trim() || defaults.baik,
		cukup: row.templateCukup?.trim() || defaults.cukup,
		perluPendampingan: row.templatePerluPendampingan?.trim() || defaults.perluPendampingan,
		isStored: true
	};
}

export async function saveMapelGabungTemplates(
	sekolahId: number,
	eraporMapelId: number,
	semesterId: string,
	input: Omit<TierTemplatesData, 'isStored'>
): Promise<TierTemplatesData> {
	const payload = {
		minSangatBaik: Number(input.minSangatBaik) || 88,
		minBaik: Number(input.minBaik) || 80,
		minCukup: Number(input.minCukup) || 70,
		templateSangatBaik: clampDescription400(input.sangatBaik),
		templateBaik: clampDescription400(input.baik),
		templateCukup: clampDescription400(input.cukup),
		templatePerluPendampingan: clampDescription400(input.perluPendampingan),
		updatedAt: new Date().toISOString()
	};

	const existing = await db.query.tableEraporMapelGabungTemplates.findFirst({
		where: and(
			eq(tableEraporMapelGabungTemplates.sekolahId, sekolahId),
			eq(tableEraporMapelGabungTemplates.eraporMapelId, eraporMapelId),
			eq(tableEraporMapelGabungTemplates.semesterId, semesterId)
		)
	});

	if (existing) {
		await db
			.update(tableEraporMapelGabungTemplates)
			.set(payload)
			.where(eq(tableEraporMapelGabungTemplates.id, existing.id));
	} else {
		await db.insert(tableEraporMapelGabungTemplates).values({
			sekolahId,
			eraporMapelId,
			semesterId,
			...payload
		});
	}

	return {
		minSangatBaik: payload.minSangatBaik,
		minBaik: payload.minBaik,
		minCukup: payload.minCukup,
		sangatBaik: payload.templateSangatBaik,
		baik: payload.templateBaik,
		cukup: payload.templateCukup,
		perluPendampingan: payload.templatePerluPendampingan,
		isStored: true
	};
}

export async function generateTierTemplatesWithAi(params: {
	user: { id: number; type: string };
	sekolahId: number;
	eraporMapelId: number;
	semesterId: string;
	group: EraporMapelGabungGroup;
	thresholds?: Pick<TierTemplatesData, 'minSangatBaik' | 'minBaik' | 'minCukup'>;
}): Promise<{ templates: TierTemplatesData; sumber: 'ai' | 'fallback' }> {
	const thresholds = params.thresholds ?? {
		minSangatBaik: 88,
		minBaik: 80,
		minCukup: 70
	};
	const defaults = buildDefaultTierTemplates(params.group.nm_mapel);

	// Gather concise unique TP topics from Kelas X mapel_asal as material context
	const academic = await resolveSekolahAcademicContext(params.sekolahId);
	const allKelas = await db.query.tableKelas.findMany({
		columns: { id: true, nama: true, fase: true },
		where: academic?.activeSemesterId
			? and(
					eq(tableKelas.sekolahId, params.sekolahId),
					eq(tableKelas.semesterId, academic.activeSemesterId)
				)
			: eq(tableKelas.sekolahId, params.sekolahId)
	});
	const kelasXIds = allKelas.filter((k) => isKelasSepuluh(k.nama, k.fase)).map((k) => k.id);

	const topicsByAsal = new Map<string, string[]>();
	if (kelasXIds.length > 0) {
		const mapelRows = await db.query.tableMataPelajaran.findMany({
			columns: { id: true, nama: true },
			where: inArray(tableMataPelajaran.kelasId, kelasXIds)
		});
		const matchedIdsByAsal = new Map<string, number[]>();
		for (const asal of params.group.mapel_asal) {
			const asalNorm = normName(asal.nm_mapel);
			const ids = mapelRows
				.filter((m) => {
					const mn = normName(m.nama);
					return mn === asalNorm || mn.includes(asalNorm);
				})
				.map((m) => m.id);
			if (ids.length > 0) matchedIdsByAsal.set(asal.nm_mapel, ids);
		}
		const allMatchedIds = Array.from(matchedIdsByAsal.values()).flat();
		if (allMatchedIds.length > 0) {
			const tpRows = await db.query.tableTujuanPembelajaran.findMany({
				columns: { mataPelajaranId: true, deskripsi: true },
				where: inArray(tableTujuanPembelajaran.mataPelajaranId, allMatchedIds)
			});
			for (const [asalName, ids] of matchedIdsByAsal.entries()) {
				const idSet = new Set(ids);
				const uniqueTps = Array.from(
					new Set(
						tpRows
							.filter((tp) => idSet.has(tp.mataPelajaranId))
							.map((tp) => tp.deskripsi.trim())
							.filter(Boolean)
					)
				).slice(0, 5);
				if (uniqueTps.length > 0) topicsByAsal.set(asalName, uniqueTps);
			}
		}
	}

	const aiSettings = await getAiSettings(params.user);
	if (!aiSettings) {
		const saved = await saveMapelGabungTemplates(
			params.sekolahId,
			params.eraporMapelId,
			params.semesterId,
			{ ...defaults, ...thresholds }
		);
		return { templates: saved, sumber: 'fallback' };
	}

	const topicContext =
		topicsByAsal.size > 0
			? Array.from(topicsByAsal.entries())
					.map(([name, tps]) => `- ${name}: ${tps.join('; ')}`)
					.join('\n')
			: params.group.mapel_asal.map((a) => `- ${a.nm_mapel}`).join('\n');

	const systemInstruction = `Anda adalah asisten kurikulum SMA penyusun narasi rapor Kurikulum Merdeka yang ringkas, akademis, dan objektif.
Buatlah 4 template deskripsi rapor seragam berdasarkan rentang nilai untuk rumpun mapel Kelas X.
ATURAN WAJIB:
1. Setiap template HARUS 220–380 karakter (DILARANG melebihi 400 karakter).
2. Tulis 2 kalimat utuh Bahasa Indonesia baku sudut pandang guru ("Menunjukkan penguasaan...", "Perlu penguatan..." / "Memerlukan pendampingan..."), tanpa menyebut nama siswa/guru, tanpa bullet/angka.
3. Jawab HANYA JSON valid dengan format persis:
{"sangat_baik":"...","baik":"...","cukup":"...","perlu_pendampingan":"..."}`;

	const userPrompt = `Rumpun Mapel: ${params.group.nm_mapel}
Konteks materi/TP sekolah:
${topicContext}

Rentang nilai:
- sangat_baik: >= ${thresholds.minSangatBaik}
- baik: ${thresholds.minBaik} - ${thresholds.minSangatBaik - 0.01}
- cukup: ${thresholds.minCukup} - ${thresholds.minBaik - 0.01}
- perlu_pendampingan: < ${thresholds.minCukup}`;

	const base = (aiSettings.baseUrl || 'https://generativelanguage.googleapis.com').replace(
		/\/+$/,
		''
	);
	const isGeminiNative = base.includes('generativelanguage.googleapis.com');

	try {
		const rawText = await withAi429Retry(async () => {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), 30_000);
			try {
				const res = isGeminiNative
					? await fetch(`${base}/v1beta/models/${aiSettings.model}:generateContent`, {
							method: 'POST',
							headers: {
								'Content-Type': 'application/json',
								'x-goog-api-key': aiSettings.apiKey
							},
							signal: controller.signal,
							body: JSON.stringify({
								systemInstruction: { parts: [{ text: systemInstruction }] },
								contents: [{ parts: [{ text: userPrompt }] }],
								generationConfig: { responseMimeType: 'application/json' }
							})
						})
					: await fetch(`${base}/chat/completions`, {
							method: 'POST',
							headers: {
								'Content-Type': 'application/json',
								Authorization: `Bearer ${aiSettings.apiKey}`
							},
							signal: controller.signal,
							body: JSON.stringify({
								model: aiSettings.model,
								messages: [
									{ role: 'system', content: systemInstruction },
									{ role: 'user', content: userPrompt }
								]
							})
						});

				if (!res.ok) {
					const err = new Error(`AI HTTP ${res.status}`) as Error & { status?: number };
					err.status = res.status;
					throw err;
				}
				const json = (await res.json()) as {
					candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
					choices?: Array<{ message?: { content?: string } }>;
				};
				const text = isGeminiNative
					? json.candidates?.[0]?.content?.parts?.[0]?.text
					: json.choices?.[0]?.message?.content;
				if (!text?.trim()) throw new Error('Empty AI response');
				return text.trim();
			} finally {
				clearTimeout(timer);
			}
		});

		const cleaned = rawText
			.replace(/^```(?:json)?/i, '')
			.replace(/```$/, '')
			.trim();
		const parsed = JSON.parse(cleaned) as Record<string, string>;

		const saved = await saveMapelGabungTemplates(
			params.sekolahId,
			params.eraporMapelId,
			params.semesterId,
			{
				...thresholds,
				sangatBaik: parsed.sangat_baik?.trim() || defaults.sangatBaik,
				baik: parsed.baik?.trim() || defaults.baik,
				cukup: parsed.cukup?.trim() || defaults.cukup,
				perluPendampingan: parsed.perlu_pendampingan?.trim() || defaults.perluPendampingan
			}
		);
		return { templates: saved, sumber: 'ai' };
	} catch {
		const saved = await saveMapelGabungTemplates(
			params.sekolahId,
			params.eraporMapelId,
			params.semesterId,
			{ ...defaults, ...thresholds }
		);
		return { templates: saved, sumber: 'fallback' };
	}
}

export function deterministicTpShortPhrase(tpText: string, maxWords = 5): string {
	let cleaned = tpText
		.trim()
		.replace(/\s+/g, ' ')
		.replace(/[.!?;:]+$/, '');
	const prefixes = [
		/^peserta didik (?:dapat |mampu |diharapkan dapat )?/i,
		/^siswa (?:dapat |mampu )?/i,
		/^(?:memahami|menganalisis|menjelaskan|mengidentifikasi|mendeskripsikan|menerapkan|mengklasifikasikan|mengevaluasi|merancang|memecahkan|menunjukkan|menguasai|membedakan)\s+/i
	];
	for (const rx of prefixes) {
		cleaned = cleaned.replace(rx, '').trim();
	}
	const words = cleaned.split(/\s+/).filter(Boolean);
	const slice = words
		.slice(0, maxWords)
		.join(' ')
		.replace(/[,;:\s]+$/, '');
	if (!slice) return 'materi utama';
	return slice.charAt(0).toLowerCase() + slice.slice(1);
}

function joinIndonesianList(items: string[]): string {
	if (items.length === 0) return '';
	if (items.length === 1) return items[0];
	if (items.length === 2) return `${items[0]} dan ${items[1]}`;
	return `${items.slice(0, -1).join(', ')}, dan ${items[items.length - 1]}`;
}

export async function summarizeUniqueTpWithAi(
	user: { id: number; type: string } | null | undefined,
	uniqueTps: string[]
): Promise<{ map: Map<string, string>; usedAi: boolean }> {
	const map = new Map<string, string>();
	const deduped = Array.from(new Set(uniqueTps.map((t) => t.trim()).filter(Boolean)));
	for (const tp of deduped) {
		map.set(tp, deterministicTpShortPhrase(tp, 5));
	}
	if (deduped.length === 0 || !user) {
		return { map, usedAi: false };
	}

	const aiSettings = await getAiSettings(user);
	if (!aiSettings) {
		return { map, usedAi: false };
	}

	const numberedList = deduped.map((tp, idx) => `${idx + 1}. ${tp}`).join('\n');
	const prompt = `Ringkas setiap Tujuan Pembelajaran (TP) berikut menjadi frasa topik inti yang sangat singkat (3-5 kata, huruf kecil di awal, tanpa kata kerja pembuka seperti "memahami/menganalisis", tanpa tanda titik).
Kembalikan HANYA JSON object dengan key nomor ("1", "2", ...):
{"1": "frasa singkat", ...}

Daftar TP:
${numberedList}`;

	const base = (aiSettings.baseUrl || 'https://generativelanguage.googleapis.com').replace(
		/\/+$/,
		''
	);
	const isGeminiNative = base.includes('generativelanguage.googleapis.com');

	try {
		const rawText = await withAi429Retry(async () => {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), 30_000);
			try {
				let res: Response;
				if (isGeminiNative) {
					res = await fetch(`${base}/v1beta/models/${aiSettings.model}:generateContent`, {
						method: 'POST',
						headers: {
							'Content-Type': 'application/json',
							'x-goog-api-key': aiSettings.apiKey
						},
						signal: controller.signal,
						body: JSON.stringify({
							contents: [{ parts: [{ text: prompt }] }]
						})
					});
				} else {
					res = await fetch(`${base}/v1/chat/completions`, {
						method: 'POST',
						headers: {
							'Content-Type': 'application/json',
							Authorization: `Bearer ${aiSettings.apiKey}`
						},
						signal: controller.signal,
						body: JSON.stringify({
							model: aiSettings.model,
							messages: [{ role: 'user', content: prompt }],
							temperature: 0.2
						})
					});
				}
				if (!res.ok) {
					const errText = await res.text().catch(() => '');
					const err = new Error(`AI error ${res.status}: ${errText}`) as Error & {
						status?: number;
					};
					err.status = res.status;
					throw err;
				}
				const json = (await res.json()) as Record<string, unknown>;
				if (isGeminiNative) {
					const candidates = json.candidates as
						Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined;
					return candidates?.[0]?.content?.parts?.[0]?.text ?? '';
				}
				const choices = json.choices as Array<{ message?: { content?: string } }> | undefined;
				return choices?.[0]?.message?.content ?? '';
			} finally {
				clearTimeout(timer);
			}
		});

		const jsonMatch = rawText.match(/\{[\s\S]*\}/);
		if (!jsonMatch) return { map, usedAi: false };
		const parsed = JSON.parse(jsonMatch[0]) as Record<string, string>;
		for (let i = 0; i < deduped.length; i++) {
			const val = parsed[String(i + 1)]?.trim();
			if (val) {
				const cleanPhrase = val.replace(/[.!?;:"']+$/, '').trim();
				if (cleanPhrase) {
					map.set(deduped[i], cleanPhrase.charAt(0).toLowerCase() + cleanPhrase.slice(1));
				}
			}
		}
		return { map, usedAi: true };
	} catch {
		return { map, usedAi: false };
	}
}

function truncateWords(text: string, maxWords: number): string {
	const words = text.trim().split(/\s+/).filter(Boolean);
	return words
		.slice(0, maxWords)
		.join(' ')
		.replace(/[,;:\s]+$/, '');
}

export function composeExplicitMapelDescription(
	groupName: string,
	details: MapelAsalDetail[],
	tpSummaryMap: Map<string, string>
): string | null {
	const optimalSubjects = details
		.filter((d) => (d.optimalTps?.length ?? 0) > 0)
		.map((d) => ({
			namaMapel: d.namaMapel,
			phrase: tpSummaryMap.get(d.optimalTps![0]) || deterministicTpShortPhrase(d.optimalTps![0], 5)
		}));

	const perluSubjects = details
		.filter((d) => (d.perluTps?.length ?? 0) > 0)
		.map((d) => ({
			namaMapel: d.namaMapel,
			phrase: tpSummaryMap.get(d.perluTps![0]) || deterministicTpShortPhrase(d.perluTps![0], 5)
		}));

	if (optimalSubjects.length === 0 && perluSubjects.length === 0) {
		return null;
	}

	const shortGroup = groupName.includes('IPA')
		? 'IPA'
		: groupName.includes('IPS')
			? 'IPS'
			: groupName;

	for (const maxWords of [5, 4, 3, 2]) {
		const s1List = optimalSubjects.map(
			(s) => `${s.namaMapel} (${truncateWords(s.phrase, maxWords)})`
		);
		const s2List = perluSubjects.map(
			(s) => `${s.namaMapel} (${truncateWords(s.phrase, maxWords)})`
		);

		const s1 =
			s1List.length > 0
				? `Menunjukkan penguasaan baik pada ${joinIndonesianList(s1List)}.`
				: `Menunjukkan penguasaan baik pada kompetensi inti rumpun ${shortGroup}.`;
		const s2 =
			s2List.length > 0
				? `Perlu penguatan pada ${joinIndonesianList(s2List)}.`
				: `Terus tingkatkan konsistensi belajar lintas materi pada rumpun ${shortGroup}.`;

		const combined = `${s1} ${s2}`;
		if (combined.length <= 400) {
			return combined;
		}
	}

	// Fallback terakhir jika jumlah mapel sangat banyak: sebut nama mapel secara eksplisit
	const s1Names = optimalSubjects.map((s) => s.namaMapel);
	const s2Names = perluSubjects.map((s) => s.namaMapel);
	const s1 =
		s1Names.length > 0
			? `Menunjukkan penguasaan baik pada ${joinIndonesianList(s1Names)}.`
			: `Menunjukkan penguasaan baik pada kompetensi inti rumpun ${shortGroup}.`;
	const s2 =
		s2Names.length > 0
			? `Perlu penguatan pada ${joinIndonesianList(s2Names)}.`
			: `Terus tingkatkan konsistensi belajar pada rumpun ${shortGroup}.`;
	return clampDescription400(`${s1} ${s2}`);
}

export async function applyTemplatesToStudents(params: {
	user?: { id: number; type: string } | null;
	sekolahId: number;
	eraporMapelId: number;
	semesterId: string;
	kelasId?: number | null;
	preserveManual?: boolean;
}): Promise<{
	applied: number;
	skippedManual: number;
	tpApplied: number;
	fallbackApplied: number;
	usedAi: boolean;
}> {
	const { group, rows } = await loadKelasSepuluhMapelGabungData({
		sekolahId: params.sekolahId,
		eraporMapelId: params.eraporMapelId,
		semesterId: params.semesterId,
		kelasId: params.kelasId ?? null
	});
	if (!group) {
		return { applied: 0, skippedManual: 0, tpApplied: 0, fallbackApplied: 0, usedAi: false };
	}

	const templates = await loadMapelGabungTemplates(
		params.sekolahId,
		group.mata_pelajaran_id,
		params.semesterId,
		group.nm_mapel
	);

	// Kumpulkan seluruh TP unik untuk diringkas 1× oleh AI (atau fallback deterministik)
	const uniqueTps: string[] = [];
	for (const r of rows) {
		if (r.nilaiRataRata === null) continue;
		if (params.preserveManual !== false && r.sumber === 'manual') continue;
		for (const d of r.mapelAsalDetails) {
			if (d.optimalTps?.length) uniqueTps.push(d.optimalTps[0]);
			if (d.perluTps?.length) uniqueTps.push(d.perluTps[0]);
		}
	}

	const { map: tpSummaryMap, usedAi } = await summarizeUniqueTpWithAi(params.user, uniqueTps);

	const nowIso = new Date().toISOString();
	let applied = 0;
	let skippedManual = 0;
	let tpApplied = 0;
	let fallbackApplied = 0;

	for (const r of rows) {
		if (r.nilaiRataRata === null) continue;
		if (params.preserveManual !== false && r.sumber === 'manual') {
			skippedManual += 1;
			continue;
		}

		const explicitDesc = composeExplicitMapelDescription(
			group.nm_mapel,
			r.mapelAsalDetails,
			tpSummaryMap
		);
		const deskripsi = explicitDesc ?? resolveDescriptionForScore(r.nilaiRataRata, templates);
		const sumberValue: 'ai' | 'fallback' = explicitDesc
			? usedAi
				? 'ai'
				: 'fallback'
			: templates.isStored
				? 'ai'
				: 'fallback';

		if (explicitDesc) {
			tpApplied += 1;
		} else {
			fallbackApplied += 1;
		}

		const existing = await db.query.tableEraporMapelGabungCache.findFirst({
			where: and(
				eq(tableEraporMapelGabungCache.sekolahId, params.sekolahId),
				eq(tableEraporMapelGabungCache.muridId, r.muridId),
				eq(tableEraporMapelGabungCache.eraporMapelId, group.mata_pelajaran_id),
				eq(tableEraporMapelGabungCache.semesterId, params.semesterId)
			)
		});
		if (existing) {
			await db
				.update(tableEraporMapelGabungCache)
				.set({
					nilaiRataRata: r.nilaiRataRata,
					deskripsi,
					sumber: sumberValue,
					updatedAt: nowIso
				})
				.where(eq(tableEraporMapelGabungCache.id, existing.id));
		} else {
			await db.insert(tableEraporMapelGabungCache).values({
				sekolahId: params.sekolahId,
				muridId: r.muridId,
				eraporMapelId: group.mata_pelajaran_id,
				semesterId: params.semesterId,
				nilaiRataRata: r.nilaiRataRata,
				deskripsi,
				sumber: sumberValue
			});
		}
		applied += 1;
	}

	return { applied, skippedManual, tpApplied, fallbackApplied, usedAi };
}

export async function generateMapelGabungDescription(params: {
	user: { id: number; type: string };
	groupName: string;
	avgScore: number;
	details: MapelAsalDetail[];
}): Promise<{ deskripsi: string; sumber: 'ai' | 'fallback' }> {
	const aiSettings = await getAiSettings(params.user);
	if (!aiSettings) {
		return {
			deskripsi: buildFallbackDescription(params.groupName, params.avgScore),
			sumber: 'fallback'
		};
	}

	const validDetails = params.details.filter((d) => d.nilai !== null);
	const lines = validDetails
		.map((d) => `* ${d.namaMapel} (Nilai: ${d.nilai}): ${d.deskripsiGuru}`)
		.join('\n');

	const userPrompt = `Buat ringkasan deskripsi rapor Kelas X (maksimal 380 karakter):
- Rumpun Mapel: ${params.groupName}
- Nilai Rata-rata: ${params.avgScore}
- Rincian per mata pelajaran asal:
${lines}`;

	const base = (aiSettings.baseUrl || 'https://generativelanguage.googleapis.com').replace(
		/\/+$/,
		''
	);
	const isGeminiNative = base.includes('generativelanguage.googleapis.com');

	try {
		const rawText = await withAi429Retry(async () => {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), 30_000);
			try {
				let res: Response;
				if (isGeminiNative) {
					res = await fetch(`${base}/v1beta/models/${aiSettings.model}:generateContent`, {
						method: 'POST',
						headers: {
							'Content-Type': 'application/json',
							'x-goog-api-key': aiSettings.apiKey
						},
						signal: controller.signal,
						body: JSON.stringify({
							systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
							contents: [{ parts: [{ text: userPrompt }] }]
						})
					});
				} else {
					res = await fetch(`${base}/chat/completions`, {
						method: 'POST',
						headers: {
							'Content-Type': 'application/json',
							Authorization: `Bearer ${aiSettings.apiKey}`
						},
						signal: controller.signal,
						body: JSON.stringify({
							model: aiSettings.model,
							messages: [
								{ role: 'system', content: SYSTEM_PROMPT },
								{ role: 'user', content: userPrompt }
							]
						})
					});
				}

				if (!res.ok) {
					const err = new Error(`AI HTTP ${res.status}`) as Error & { status?: number };
					err.status = res.status;
					throw err;
				}
				const json = (await res.json()) as {
					candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
					choices?: Array<{ message?: { content?: string } }>;
				};
				const text = isGeminiNative
					? json.candidates?.[0]?.content?.parts?.[0]?.text
					: json.choices?.[0]?.message?.content;
				if (!text?.trim()) throw new Error('Empty AI response');
				return text.trim();
			} finally {
				clearTimeout(timer);
			}
		});

		return {
			deskripsi: clampDescription400(rawText),
			sumber: 'ai'
		};
	} catch {
		return {
			deskripsi: buildFallbackDescription(params.groupName, params.avgScore),
			sumber: 'fallback'
		};
	}
}
