import db from '$lib/server/db';
import { ensureSimjarSchema } from '$lib/server/db/ensure-simjar';
import { tableMataPelajaran, tableMurid, tableSimjarNilaiStaging } from '$lib/server/db/schema';
import { getAksesMapelUser, needsMapelFilter } from '$lib/server/mapel-access';
import { getSimjarConfig, maskSimjarToken } from '$lib/server/simjar/client';
import { redirect } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';
import type { PageServerLoad } from './$types';

function norm(v: string | null | undefined) {
	return (v ?? '')
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]/g, '');
}

export const load: PageServerLoad = async ({ parent, url, locals }) => {
	const user = locals.user;
	if (!user) throw redirect(302, '/login');
	const sekolah = locals.sekolah;
	if (!sekolah?.id) throw redirect(302, '/sekolah');

	await ensureSimjarSchema();
	const { kelasAktif, daftarKelas } = await parent();

	const accessibleKelas = (daftarKelas ?? []) as Array<{
		id: number;
		nama: string;
		fase?: string | null;
	}>;

	const requestedKelasId = Number(url.searchParams.get('kelasId') ?? '');
	const selectedKelasId =
		(Number.isInteger(requestedKelasId) && accessibleKelas.some((k) => k.id === requestedKelasId)
			? requestedKelasId
			: null) ??
		(kelasAktif?.id && accessibleKelas.some((k) => k.id === kelasAktif.id)
			? kelasAktif.id
			: (accessibleKelas[0]?.id ?? null));

	// Load mapel for selectedKelasId, filtered strictly by teacher assignment
	let mapelList: Array<{ id: number; nama: string; kode: string | null }> = [];
	if (selectedKelasId) {
		const rawMapels = await db.query.tableMataPelajaran.findMany({
			columns: { id: true, kelasId: true, nama: true, kode: true },
			where: eq(tableMataPelajaran.kelasId, selectedKelasId),
			orderBy: asc(tableMataPelajaran.nama)
		});

		if (needsMapelFilter(user, selectedKelasId)) {
			const akses = await getAksesMapelUser(user, selectedKelasId);
			mapelList = rawMapels.filter(
				(m) => akses.ids.has(m.id) || akses.names.has((m.nama ?? '').trim().toLowerCase())
			);
		} else {
			mapelList = rawMapels;
		}
	}

	const requestedMapelId = Number(url.searchParams.get('mapelId') ?? '');
	const selectedMapelId =
		(Number.isInteger(requestedMapelId) && mapelList.some((m) => m.id === requestedMapelId)
			? requestedMapelId
			: null) ??
		mapelList[0]?.id ??
		null;
	const selectedMapel = mapelList.find((m) => m.id === selectedMapelId) ?? null;

	// Load staging data & config
	const isAdmin = user.type === 'admin' || user.type === 'kepala_sekolah';
	const config = await getSimjarConfig(sekolah.id);

	const allStaging = await db.query.tableSimjarNilaiStaging.findMany({
		where: eq(tableSimjarNilaiStaging.sekolahId, sekolah.id)
	});

	const jenisUjianMap = new Map<string, string>();
	const simjarMapelMap = new Map<
		string,
		{ mapelId: string; kodeMapel: string | null; namaMapel: string }
	>();

	for (const row of allStaging) {
		if (row.jenisUjianId && !jenisUjianMap.has(row.jenisUjianId)) {
			jenisUjianMap.set(row.jenisUjianId, row.jenisUjianNama || row.jenisUjianId);
		}
		if (row.mapelId && !simjarMapelMap.has(row.mapelId)) {
			simjarMapelMap.set(row.mapelId, {
				mapelId: row.mapelId,
				kodeMapel: row.kodeMapel ?? null,
				namaMapel: row.namaMapel || row.kodeMapel || row.mapelId
			});
		}
	}

	const jenisUjianList = Array.from(jenisUjianMap.entries()).map(([id, nama]) => ({ id, nama }));
	const simjarMapelList = Array.from(simjarMapelMap.values()).sort((a, b) =>
		a.namaMapel.localeCompare(b.namaMapel, 'id')
	);

	const requestedJenisId = url.searchParams.get('jenisUjianId')?.trim() || '';
	const selectedJenisUjianId =
		(requestedJenisId && jenisUjianMap.has(requestedJenisId) ? requestedJenisId : '') ||
		(config.lastJenisUjianId && jenisUjianMap.has(config.lastJenisUjianId)
			? config.lastJenisUjianId
			: '') ||
		(jenisUjianList[0]?.id ?? '');

	// Auto-match SIMJAR mapel key from selectedMapel
	const requestedSimjarMapelId = url.searchParams.get('simjarMapelId')?.trim() || '';
	let selectedSimjarMapelId =
		requestedSimjarMapelId && simjarMapelMap.has(requestedSimjarMapelId)
			? requestedSimjarMapelId
			: '';

	if (!selectedSimjarMapelId && selectedMapel) {
		const targetKode = norm(selectedMapel.kode);
		const targetNama = norm(selectedMapel.nama);
		const matched = simjarMapelList.find(
			(sm) =>
				(targetKode && norm(sm.kodeMapel) === targetKode) ||
				(targetNama && norm(sm.namaMapel) === targetNama) ||
				(targetNama && norm(sm.namaMapel).includes(targetNama))
		);
		if (matched) selectedSimjarMapelId = matched.mapelId;
	}

	// Load murid for selectedKelasId and join with matching staging rows
	const muridRows = selectedKelasId
		? await db.query.tableMurid.findMany({
				columns: { id: true, nama: true, nisn: true },
				where: and(eq(tableMurid.sekolahId, sekolah.id), eq(tableMurid.kelasId, selectedKelasId)),
				orderBy: asc(tableMurid.nama)
			})
		: [];

	const stagingByNisn = new Map<string, (typeof allStaging)[number]>();
	if (selectedJenisUjianId && selectedSimjarMapelId) {
		for (const row of allStaging) {
			if (row.jenisUjianId !== selectedJenisUjianId || row.mapelId !== selectedSimjarMapelId) {
				continue;
			}
			stagingByNisn.set(row.nisn.trim(), row);
			if (row.username) stagingByNisn.set(row.username.trim(), row);
		}
	}

	const rows = muridRows.map((m, idx) => {
		const nisn = m.nisn?.trim() ?? '';
		const match = nisn ? stagingByNisn.get(nisn) : undefined;
		return {
			no: idx + 1,
			muridId: m.id,
			nama: m.nama,
			nisn,
			sesi: match?.sesi ?? null,
			status: match?.status ?? null,
			nilaiPg: match?.nilaiPg ?? null,
			nilaiEsai: match?.nilaiEsai ?? null,
			nilaiTotal: match?.nilaiTotal ?? null,
			soalBenar: match?.soalBenar ?? null,
			soalSalah: match?.soalSalah ?? null,
			kosong: match?.kosong ?? null,
			waktuSelesai: match?.waktuSelesai ?? null
		};
	});

	// Build pivot matrix across accessible mapels for the selected class (Section 4C)
	const matchedSimjarByMapelId = new Map<number, string>();
	for (const m of mapelList) {
		const mKode = norm(m.kode);
		const mNama = norm(m.nama);
		const found = simjarMapelList.find(
			(sm) =>
				(mKode && norm(sm.kodeMapel) === mKode) ||
				(mNama && norm(sm.namaMapel) === mNama) ||
				(mNama && norm(sm.namaMapel).includes(mNama))
		);
		if (found) matchedSimjarByMapelId.set(m.id, found.mapelId);
	}

	const stagingByMapelAndNisn = new Map<string, (typeof allStaging)[number]>();
	if (selectedJenisUjianId) {
		for (const row of allStaging) {
			if (row.jenisUjianId !== selectedJenisUjianId) continue;
			stagingByMapelAndNisn.set(`${row.mapelId}::${row.nisn.trim()}`, row);
			if (row.username) {
				stagingByMapelAndNisn.set(`${row.mapelId}::${row.username.trim()}`, row);
			}
		}
	}

	const matrixColumns = mapelList.map((m) => ({
		id: m.id,
		kode: m.kode,
		nama: m.nama,
		simjarMapelId: matchedSimjarByMapelId.get(m.id) ?? null
	}));

	const matrixRows = muridRows.map((m, idx) => {
		const nisn = m.nisn?.trim() ?? '';
		const scores: Record<number, number | null> = {};
		for (const col of matrixColumns) {
			if (!col.simjarMapelId || !nisn) {
				scores[col.id] = null;
				continue;
			}
			const st = stagingByMapelAndNisn.get(`${col.simjarMapelId}::${nisn}`);
			scores[col.id] = st && st.status === 'selesai' ? (st.nilaiTotal ?? null) : null;
		}
		return {
			no: idx + 1,
			muridId: m.id,
			nama: m.nama,
			nisn,
			scores
		};
	});

	return {
		isAdmin,
		kelasList: accessibleKelas,
		selectedKelasId,
		mapelList,
		selectedMapelId,
		jenisUjianList,
		selectedJenisUjianId,
		simjarMapelList,
		selectedSimjarMapelId,
		rows,
		matrixColumns,
		matrixRows,
		totalStagingRows: allStaging.length,
		simjarConfig: {
			configured: Boolean(config.baseUrl && config.apiToken),
			baseUrl: isAdmin ? config.baseUrl : '',
			maskedToken: isAdmin && config.apiToken ? maskSimjarToken(config.apiToken) : '',
			tokenSet: Boolean(config.apiToken),
			lastSyncAt: config.lastSyncAt
		}
	};
};
