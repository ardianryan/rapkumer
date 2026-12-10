import db from '$lib/server/db';
import {
	tableAsesmenSumatif,
	tableEraporMapelGabungCache,
	tableEraporMapMapel,
	tableKelas,
	tableMataPelajaran,
	tableMurid,
	tableNilaiAkhirMapel
} from '$lib/server/db/schema';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { getAiSettings, withAi429Retry } from '$lib/server/ai';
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

function formatGuruDeskripsi(capaianTpRaw: string | null | undefined): string {
	if (!capaianTpRaw) return 'Capaian kompetensi sesuai nilai akhir.';
	try {
		const parsed = JSON.parse(capaianTpRaw) as CapaianTpEntry[];
		if (!Array.isArray(parsed) || parsed.length === 0) {
			return 'Capaian kompetensi sesuai nilai akhir.';
		}
		const tList = parsed
			.filter((x) => x.status === 'T' && x.deskripsi)
			.map((x) => x.deskripsi!.trim());
		const rList = parsed
			.filter((x) => x.status === 'R' && x.deskripsi)
			.map((x) => x.deskripsi!.trim());
		const parts: string[] = [];
		if (tList.length > 0) parts.push(`Menguasai: ${tList.join('; ')}`);
		if (rList.length > 0) parts.push(`Perlu penguatan: ${rList.join('; ')}`);
		return parts.length > 0 ? parts.join(' | ') : 'Capaian kompetensi sesuai nilai akhir.';
	} catch {
		return 'Capaian kompetensi sesuai nilai akhir.';
	}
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
	const targetKelas = params.kelasId
		? kelasSepuluh.filter((k) => k.id === params.kelasId)
		: kelasSepuluh;
	const targetKelasIds = targetKelas.map((k) => k.id);

	if (targetKelasIds.length === 0 || !group) {
		return { group, groups, fromBridge, kelasList: kelasSepuluh, rows: [] };
	}

	const [muridRows, mapelRows, mapMapels, cachedRows] = await Promise.all([
		db.query.tableMurid.findMany({
			columns: { id: true, nama: true, nisn: true, kelasId: true },
			where: inArray(tableMurid.kelasId, targetKelasIds),
			orderBy: asc(tableMurid.nama)
		}),
		db.query.tableMataPelajaran.findMany({
			columns: { id: true, kelasId: true, nama: true },
			where: inArray(tableMataPelajaran.kelasId, targetKelasIds)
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

	// Map (kelasId, eraporAsalMapelId) -> siakad mataPelajaranId
	const siakadMapelByKelasAndEraporId = new Map<string, number>();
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
				siakadMapelByKelasAndEraporId.set(`${m.kelasId}::${asal.mata_pelajaran_id}`, m.id);
			}
		}
	}

	const lockedByKey = new Map(lockedRows.map((r) => [`${r.muridId}::${r.mataPelajaranId}`, r]));
	const sumatifByKey = new Map(sumatifRows.map((r) => [`${r.muridId}::${r.mataPelajaranId}`, r]));
	const cacheByMuridId = new Map(cachedRows.map((c) => [c.muridId, c]));
	const kelasById = new Map(targetKelas.map((k) => [k.id, k.nama]));

	const rows: StudentMapelGabungRow[] = muridRows.map((murid) => {
		const kelasNama = kelasById.get(murid.kelasId ?? 0) ?? '-';
		const mapelAsalDetails: MapelAsalDetail[] = [];
		const missingSubjects: string[] = [];
		const validScores: number[] = [];

		for (const asal of group.mapel_asal) {
			const siakadMapelId = siakadMapelByKelasAndEraporId.get(
				`${murid.kelasId}::${asal.mata_pelajaran_id}`
			);
			let nilai: number | null = null;
			let deskripsiGuru = '';

			if (siakadMapelId) {
				const locked = lockedByKey.get(`${murid.id}::${siakadMapelId}`);
				const sumatif = sumatifByKey.get(`${murid.id}::${siakadMapelId}`);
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
			}

			if (nilai === null) {
				missingSubjects.push(asal.nm_mapel);
			}

			mapelAsalDetails.push({
				mataPelajaranId: asal.mata_pelajaran_id,
				namaMapel: asal.nm_mapel,
				nilai,
				deskripsiGuru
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

	return { group, groups, fromBridge, kelasList: kelasSepuluh, rows };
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
