import { json, type RequestHandler } from '@sveltejs/kit';
import db from '$lib/server/db';
import {
	tableEraporMapMapel,
	tableEraporMapRombel,
	tableKelas,
	tableMataPelajaran,
	tableMurid,
	tableNilaiAkhirMapel
} from '$lib/server/db/schema';
import { requireEraporAdmin } from '$lib/server/erapor/auth';
import { eraporFetch, getEraporConfig, logEraporSync } from '$lib/server/erapor/client';
import { getMapelGabungRules, isKelasSepuluh } from '$lib/server/erapor/mapel-gabung';
import { buildBridgeSyncContext, resolveMapelMembership } from '$lib/server/erapor/resolve';
import { and, eq, inArray } from 'drizzle-orm';

interface CapaianTpEntry {
	deskripsi?: string;
	status?: 'T' | 'R' | string;
}

function parseCapaianDeskripsi(raw: string | null | undefined): {
	tinggi: string;
	rendah: string;
} {
	if (!raw) return { tinggi: '', rendah: '' };
	try {
		const parsed = JSON.parse(raw) as CapaianTpEntry[];
		if (!Array.isArray(parsed)) return { tinggi: '', rendah: '' };
		const tList = parsed
			.filter((item) => item.status === 'T' && item.deskripsi)
			.map((item) => item.deskripsi!.trim());
		const rList = parsed
			.filter((item) => item.status === 'R' && item.deskripsi)
			.map((item) => item.deskripsi!.trim());
		return {
			tinggi: tList.length > 0 ? `Menunjukkan penguasaan yang baik dalam ${tList.join('; ')}.` : '',
			rendah: rList.length > 0 ? `Perlu bimbingan lebih lanjut dalam ${rList.join('; ')}.` : ''
		};
	} catch {
		return { tinggi: '', rendah: '' };
	}
}

export const POST: RequestHandler = async ({ request, locals }) => {
	const auth = requireEraporAdmin(locals);
	if (auth.error) return auth.error;

	try {
		const body = (await request.json().catch(() => ({}))) as { semesterId?: string };
		const config = await getEraporConfig(auth.sekolah.id);
		const semesterId = body.semesterId?.trim() || config.activeSemesterId;
		if (!semesterId) {
			return json({ error: 'Semester target e-Rapor belum disetel.' }, { status: 400 });
		}
		if (!config.apiUrl || !config.apiKey) {
			return json({ error: 'Koneksi Bridge e-Rapor belum dikonfigurasi.' }, { status: 400 });
		}

		const [syncCtx, { rules }, mapRombels, mapMapels] = await Promise.all([
			buildBridgeSyncContext(config, semesterId),
			getMapelGabungRules(auth.sekolah.id),
			db.query.tableEraporMapRombel.findMany({
				where: and(
					eq(tableEraporMapRombel.sekolahId, auth.sekolah.id),
					eq(tableEraporMapRombel.semesterId, semesterId)
				)
			}),
			db.query.tableEraporMapMapel.findMany({
				where: eq(tableEraporMapMapel.sekolahId, auth.sekolah.id)
			})
		]);

		const excluded10 = new Set((rules.excluded_by_tingkat?.['10'] ?? []).map(Number));
		const rombelByKelasId = new Map(mapRombels.map((r) => [r.siakadKelasId, r.eraporRombelId]));
		const mapelIdByNama = new Map(
			mapMapels.map((m) => [m.siakadMapelNama.trim().toLowerCase(), Number(m.eraporMapelId)])
		);

		const mappedKelasIds = Array.from(rombelByKelasId.keys());
		if (mappedKelasIds.length === 0 || mapelIdByNama.size === 0) {
			return json(
				{ error: 'Belum ada pemetaan kelas atau mata pelajaran ke e-Rapor.' },
				{ status: 400 }
			);
		}

		const [kelasRows, mapelRows, muridRows] = await Promise.all([
			db.query.tableKelas.findMany({
				columns: { id: true, nama: true, fase: true },
				where: and(
					eq(tableKelas.sekolahId, auth.sekolah.id),
					inArray(tableKelas.id, mappedKelasIds)
				)
			}),
			db.query.tableMataPelajaran.findMany({
				columns: { id: true, kelasId: true, nama: true },
				where: inArray(tableMataPelajaran.kelasId, mappedKelasIds)
			}),
			db.query.tableMurid.findMany({
				columns: { id: true, nama: true, nisn: true, kelasId: true },
				where: inArray(tableMurid.kelasId, mappedKelasIds)
			})
		]);

		const kelasById = new Map(kelasRows.map((k) => [k.id, k]));
		const mapelIds = mapelRows.map((m) => m.id);
		const lockedRows =
			mapelIds.length > 0
				? await db.query.tableNilaiAkhirMapel.findMany({
						where: inArray(tableNilaiAkhirMapel.mataPelajaranId, mapelIds)
					})
				: [];

		const lockedByKey = new Map(lockedRows.map((r) => [`${r.muridId}::${r.mataPelajaranId}`, r]));
		const muridsByKelasId = new Map<number, typeof muridRows>();
		for (const m of muridRows) {
			if (!m.kelasId) continue;
			const list = muridsByKelasId.get(m.kelasId) ?? [];
			list.push(m);
			muridsByKelasId.set(m.kelasId, list);
		}

		let totalData = 0;
		let totalSuccess = 0;
		let totalFailed = 0;
		const errors: string[] = [];

		for (const mapel of mapelRows) {
			const kelas = kelasById.get(mapel.kelasId);
			if (!kelas) continue;

			const eraporMapelId = mapelIdByNama.get(mapel.nama.trim().toLowerCase());
			if (!eraporMapelId) continue;

			// Mapel asal IPA/IPS Kelas X ditangani via /nilai-mapel-gabung, bukan /deskripsi
			if (isKelasSepuluh(kelas.nama, kelas.fase) && excluded10.has(eraporMapelId)) {
				continue;
			}

			const preferredRombelId = rombelByKelasId.get(kelas.id) ?? null;
			const students = muridsByKelasId.get(kelas.id) ?? [];

			for (const student of students) {
				const nisn = student.nisn?.trim() ?? '';
				if (!nisn) continue;

				const locked = lockedByKey.get(`${student.id}::${mapel.id}`);
				const { tinggi, rendah } = parseCapaianDeskripsi(locked?.capaianTp);
				if (!tinggi && !rendah) continue;

				totalData += 1;
				try {
					const resolved = resolveMapelMembership(syncCtx, nisn, eraporMapelId, preferredRombelId);
					if (!resolved || !resolved.anggotaRombelId || !resolved.rombonganBelajarId) {
						throw new Error('Belum terdaftar di anggota-kelas / pembelajaran e-Rapor.');
					}

					const idMinat = resolved.jenisRombel === 16 ? '16' : '1';

					const deskRes = await eraporFetch<{
						ok?: boolean;
						error?: string;
						data?: {
							deskripsi_peng_m?: string | null;
							deskripsi_ket_m?: string | null;
							id_minat?: string | number | null;
						};
					}>(config, '/deskripsi', {
						method: 'POST',
						body: JSON.stringify({
							nisn,
							mata_pelajaran_id: eraporMapelId,
							semester_id: syncCtx.semesterId,
							semester: syncCtx.semesterDigit,
							anggota_rombel_id: resolved.anggotaRombelId,
							rombongan_belajar_id: resolved.rombonganBelajarId,
							id_minat: idMinat,
							deskripsi_peng_o: '',
							deskripsi_peng_m: tinggi,
							deskripsi_ket_o: '',
							deskripsi_ket_m: rendah
						})
					});
					if (deskRes.ok === false) {
						throw new Error(deskRes.error || 'Gagal menyimpan deskripsi di e-Rapor.');
					}
					if (deskRes.data && deskRes.data.id_minat == null) {
						throw new Error(
							'Post-send check gagal: data.id_minat bernilai null pada respons deskripsi e-Rapor.'
						);
					}
					totalSuccess += 1;
				} catch (err: unknown) {
					totalFailed += 1;
					const msg = err instanceof Error ? err.message : String(err);
					errors.push(`${kelas.nama} / ${mapel.nama} / ${student.nama} (${nisn}): ${msg}`);
				}
			}
		}

		const status: 'SUCCESS' | 'PARTIAL' | 'FAILED' =
			totalFailed === 0 ? 'SUCCESS' : totalSuccess > 0 ? 'PARTIAL' : 'FAILED';

		await logEraporSync({
			sekolahId: auth.sekolah.id,
			syncType: 'resync_deskripsi',
			targetInfo: `Semua Mapel Non-Gabungan (Semester ${syncCtx.semesterId})`,
			totalData,
			totalSuccess,
			totalFailed,
			requestPayload: { mappedKelasCount: mappedKelasIds.length, semesterId: syncCtx.semesterId },
			responseBody: errors.length > 0 ? { errors: errors.slice(0, 30) } : { ok: true },
			status,
			executedBy: auth.user.username || 'admin'
		});

		return json({
			ok: status !== 'FAILED',
			status,
			totalData,
			totalSuccess,
			totalFailed,
			errors: errors.slice(0, 30)
		});
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		return json({ error: msg }, { status: 500 });
	}
};
