import db from '$lib/server/db';
import { ensureSimjarSchema } from '$lib/server/db/ensure-simjar';
import { tableSimjarNilaiStaging, tableSimjarSettings } from '$lib/server/db/schema';
import { eq } from 'drizzle-orm';

export interface SimjarConfig {
	baseUrl: string;
	apiToken: string;
	lastSyncAt: string | null;
	lastJenisUjianId: string | null;
}

export interface SimjarMasterData {
	jenis_ujian: Array<{ id: string; kode?: string; nama: string }>;
	tingkat: Array<{ id: string; nama: string }>;
	kelas: Array<{ id: string; nama: string }>;
	mapel: Array<{ id: string; kode?: string; nama: string }>;
	ujian: Array<{
		id: string;
		nama_ujian: string;
		kode_ujian?: string;
		jenis_ujian_id: string;
		jenis_ujian?: string;
		mapel_id: string;
		kode_mapel?: string;
		nama_mapel?: string;
		waktu_mulai?: string;
		waktu_selesai?: string;
	}>;
}

export interface SimjarRekapRow {
	hasil_id?: string;
	peserta_id?: string;
	nisn?: string;
	no_peserta?: string;
	username?: string;
	nama_peserta: string;
	tingkat_id?: string;
	tingkat?: string;
	kelas_id?: string;
	kelas?: string;
	sesi?: string;
	jenis_ujian_id: string;
	jenis_ujian?: string;
	mapel_id: string;
	kode_mapel?: string;
	nama_mapel?: string;
	ujian_id?: string;
	nama_ujian?: string;
	status?: string;
	nilai_pg?: number;
	nilai_esai?: number;
	nilai_total?: number;
	soal_benar?: number;
	soal_salah?: number;
	kosong?: number;
	waktu_mulai?: string;
	waktu_selesai?: string;
	updated_at?: string;
}

export function normalizeSimjarBaseUrl(rawUrl: string): string {
	const cleaned = rawUrl.trim().replace(/\/+$/, '');
	if (!cleaned) return '';
	if (cleaned.endsWith('/api/siakad')) return cleaned;
	return `${cleaned}/api/siakad`;
}

export function maskSimjarToken(token: string): string {
	const trimmed = token.trim();
	if (!trimmed) return '';
	if (trimmed.length <= 10) return '••••••••';
	return `${trimmed.slice(0, 5)}••••••••${trimmed.slice(-4)}`;
}

export async function getSimjarConfig(sekolahId: number): Promise<SimjarConfig> {
	await ensureSimjarSchema();
	const row = await db.query.tableSimjarSettings.findFirst({
		where: eq(tableSimjarSettings.sekolahId, sekolahId)
	});

	const rawUrl = row?.baseUrl?.trim() || process.env.SIMJAR_BASE_URL?.trim() || '';
	const apiToken = row?.apiToken?.trim() || process.env.SIMJAR_API_TOKEN?.trim() || '';

	return {
		baseUrl: normalizeSimjarBaseUrl(rawUrl),
		apiToken,
		lastSyncAt: row?.lastSyncAt ?? null,
		lastJenisUjianId: row?.lastJenisUjianId ?? null
	};
}

async function simjarFetch<T>(
	baseUrl: string,
	apiToken: string,
	endpointPath: string,
	timeoutMs = 25000
): Promise<T> {
	const normalized = normalizeSimjarBaseUrl(baseUrl);
	if (!normalized) {
		throw new Error('URL Server SIMJAR belum dikonfigurasi.');
	}
	if (!apiToken.trim()) {
		throw new Error('API Token SIMJAR belum dikonfigurasi.');
	}

	const path = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
	const res = await fetch(`${normalized}${path}`, {
		method: 'GET',
		headers: {
			Accept: 'application/json',
			Authorization: `Bearer ${apiToken.trim()}`
		},
		signal: AbortSignal.timeout(timeoutMs)
	});

	const rawText = await res.text();
	if (!res.ok) {
		if (res.status === 401) {
			throw new Error(
				'Token Sinkronisasi SIMJAR tidak valid atau belum terdaftar (HTTP 401 Unauthorized).'
			);
		}
		throw new Error(
			`SIMJAR API error (HTTP ${res.status} ${res.statusText}): ${rawText.slice(0, 200)}`
		);
	}

	return JSON.parse(rawText) as T;
}

export async function testSimjarConnection(rawUrl: string, apiToken: string) {
	const baseUrl = normalizeSimjarBaseUrl(rawUrl);
	const cleanToken = apiToken.trim();

	if (!baseUrl) {
		return { success: false, message: 'URL Server SIMJAR tidak boleh kosong.' };
	}
	if (!cleanToken) {
		return { success: false, message: 'API Token SIMJAR tidak boleh kosong.' };
	}

	try {
		const res = await simjarFetch<{
			status?: boolean;
			server_time?: string;
			data?: SimjarMasterData;
		}>(baseUrl, cleanToken, '/master', 15000);

		const master = res.data;
		const jenisCount = master?.jenis_ujian?.length ?? 0;
		const mapelCount = master?.mapel?.length ?? 0;
		const ujianCount = master?.ujian?.length ?? 0;

		return {
			success: true,
			message: `Terhubung ke SIMJAR! (${jenisCount} jenis ujian, ${mapelCount} mapel, ${ujianCount} jadwal ujian)`,
			serverTime: res.server_time ?? null,
			master: master ?? null
		};
	} catch (err: unknown) {
		return {
			success: false,
			message: err instanceof Error ? err.message : String(err)
		};
	}
}

export async function fetchSimjarMaster(config: SimjarConfig) {
	const res = await simjarFetch<{
		status?: boolean;
		server_time?: string;
		data?: SimjarMasterData;
	}>(config.baseUrl, config.apiToken, '/master', 20000);
	return res.data ?? null;
}

export async function syncSimjarNilai(params: {
	sekolahId: number;
	jenisUjianId?: string;
	tingkat?: string;
	status?: string;
	fullSync?: boolean;
}) {
	await ensureSimjarSchema();
	const config = await getSimjarConfig(params.sekolahId);
	if (!config.baseUrl || !config.apiToken) {
		throw new Error('Koneksi SIMJAR belum dikonfigurasi oleh Admin.');
	}

	const queryBase: Record<string, string> = {
		per_page: '1000'
	};
	if (params.jenisUjianId?.trim()) queryBase.jenis_ujian_id = params.jenisUjianId.trim();
	if (params.tingkat?.trim()) queryBase.tingkat = params.tingkat.trim();
	if (params.status?.trim()) queryBase.status = params.status.trim();
	else queryBase.status = 'selesai';

	if (!params.fullSync && config.lastSyncAt) {
		queryBase.updated_since = config.lastSyncAt;
	}

	// Merge rule (Section 4B):
	// 1. 'selesai' always beats non-'selesai'
	// 2. If status is equal, newer updated_at wins
	const shouldReplace = (
		prevStatus: string | null | undefined,
		prevUpdatedAt: string | null | undefined,
		nextStatus: string | null | undefined,
		nextUpdatedAt: string | null | undefined
	) => {
		const prevDone = prevStatus === 'selesai';
		const nextDone = nextStatus === 'selesai';
		if (nextDone && !prevDone) return true;
		if (prevDone && !nextDone) return false;
		return (nextUpdatedAt ?? '') >= (prevUpdatedAt ?? '');
	};

	// Deduplicate in-memory by (jenis_ujian_id, nisn, mapel_id)
	const merged = new Map<string, SimjarRekapRow>();
	let page = 1;
	let serverTime: string | null = null;
	let totalFetched = 0;

	while (page <= 50) {
		const qs = new URLSearchParams({ ...queryBase, page: String(page) });
		const res = await simjarFetch<{
			status?: boolean;
			server_time?: string;
			meta?: { has_more?: boolean; total?: number };
			data?: SimjarRekapRow[];
		}>(config.baseUrl, config.apiToken, `/rekap-nilai?${qs.toString()}`, 30000);

		serverTime = res.server_time ?? serverTime;
		const rows = Array.isArray(res.data) ? res.data : [];
		totalFetched += rows.length;

		for (const row of rows) {
			const nisn = (row.nisn || row.username || '').trim();
			const mapelId = String(row.mapel_id || row.kode_mapel || '').trim();
			const jenisId = String(row.jenis_ujian_id || 'default').trim();
			if (!nisn || !mapelId) continue;

			const key = `${jenisId}::${nisn}::${mapelId}`;
			const prev = merged.get(key);
			if (!prev || shouldReplace(prev.status, prev.updated_at, row.status, row.updated_at)) {
				merged.set(key, { ...row, nisn, mapel_id: mapelId, jenis_ujian_id: jenisId });
			}
		}

		if (!res.meta?.has_more) break;
		page += 1;
	}

	const existingRows = await db.query.tableSimjarNilaiStaging.findMany({
		columns: {
			id: true,
			jenisUjianId: true,
			nisn: true,
			mapelId: true,
			status: true,
			simjarUpdatedAt: true
		},
		where: eq(tableSimjarNilaiStaging.sekolahId, params.sekolahId)
	});
	const existingByKey = new Map(
		existingRows.map((r) => [`${r.jenisUjianId}::${r.nisn}::${r.mapelId}`, r])
	);

	const nowIso = new Date().toISOString();
	let upserted = 0;

	for (const row of merged.values()) {
		const nisn = (row.nisn || row.username || '').trim();
		const mapelId = String(row.mapel_id).trim();
		const jenisUjianId = String(row.jenis_ujian_id).trim();
		const existing = existingByKey.get(`${jenisUjianId}::${nisn}::${mapelId}`);

		if (
			existing &&
			!shouldReplace(existing.status, existing.simjarUpdatedAt, row.status, row.updated_at)
		) {
			continue;
		}

		const values = {
			sekolahId: params.sekolahId,
			jenisUjianId,
			jenisUjianKode: null as string | null,
			jenisUjianNama: row.jenis_ujian ?? null,
			ujianId: row.ujian_id ?? null,
			namaUjian: row.nama_ujian ?? null,
			pesertaId: row.peserta_id ?? null,
			nisn,
			noPeserta: row.no_peserta ?? null,
			username: row.username ?? null,
			namaPeserta: row.nama_peserta,
			tingkat: row.tingkat ?? null,
			kelas: row.kelas ?? null,
			sesi: row.sesi ?? null,
			mapelId,
			kodeMapel: row.kode_mapel ?? null,
			namaMapel: row.nama_mapel ?? null,
			status: row.status ?? 'selesai',
			nilaiPg: Number(row.nilai_pg ?? 0),
			nilaiEsai: Number(row.nilai_esai ?? 0),
			nilaiTotal: Number(row.nilai_total ?? 0),
			soalBenar: Number(row.soal_benar ?? 0),
			soalSalah: Number(row.soal_salah ?? 0),
			kosong: Number(row.kosong ?? 0),
			waktuMulai: row.waktu_mulai ?? null,
			waktuSelesai: row.waktu_selesai ?? null,
			simjarUpdatedAt: row.updated_at ?? null,
			updatedAt: nowIso
		};

		await db
			.insert(tableSimjarNilaiStaging)
			.values(values)
			.onConflictDoUpdate({
				target: [
					tableSimjarNilaiStaging.sekolahId,
					tableSimjarNilaiStaging.jenisUjianId,
					tableSimjarNilaiStaging.nisn,
					tableSimjarNilaiStaging.mapelId
				],
				set: values
			});
		upserted += 1;
	}

	if (serverTime || params.jenisUjianId) {
		const existingSetting = await db.query.tableSimjarSettings.findFirst({
			where: eq(tableSimjarSettings.sekolahId, params.sekolahId)
		});
		if (existingSetting) {
			await db
				.update(tableSimjarSettings)
				.set({
					...(serverTime ? { lastSyncAt: serverTime } : {}),
					...(params.jenisUjianId ? { lastJenisUjianId: params.jenisUjianId } : {}),
					updatedAt: nowIso
				})
				.where(eq(tableSimjarSettings.id, existingSetting.id));
		}
	}

	return {
		totalFetched,
		totalMerged: upserted,
		serverTime,
		incremental: Boolean(!params.fullSync && config.lastSyncAt)
	};
}
