import { json, type RequestHandler } from '@sveltejs/kit';
import db from '$lib/server/db';
import {
	tableAsesmenSumatif,
	tableEraporMapMapel,
	tableEraporMapRombel,
	tableKelas,
	tableMataPelajaran,
	tableMurid,
	tableNilaiAkhirMapel
} from '$lib/server/db/schema';
import { requireEraporAdmin } from '$lib/server/erapor/auth';
import {
	computePredikatPeng,
	eraporFetch,
	getEraporConfig,
	logEraporSync
} from '$lib/server/erapor/client';
import { getMapelGabungRules, isKelasSepuluh } from '$lib/server/erapor/mapel-gabung';
import { buildBridgeSyncContext, resolveMapelMembership } from '$lib/server/erapor/resolve';
import { and, eq } from 'drizzle-orm';

interface CapaianTpEntry {
	kode?: string;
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
		const body = (await request.json()) as {
			mode: 'dry-run' | 'push';
			type: 'nilai' | 'deskripsi' | 'both';
			kelasId: number;
			mataPelajaranId: number;
			semesterId?: string;
		};

		if (!body.kelasId || !body.mataPelajaranId) {
			return json({ error: 'Kelas dan mata pelajaran wajib dipilih.' }, { status: 400 });
		}

		const config = await getEraporConfig(auth.sekolah.id);
		const semesterId = body.semesterId?.trim() || config.activeSemesterId;
		if (!semesterId) {
			return json({ error: 'Semester target e-Rapor belum disetel.' }, { status: 400 });
		}

		const [kelas, mapel] = await Promise.all([
			db.query.tableKelas.findFirst({
				where: and(eq(tableKelas.id, body.kelasId), eq(tableKelas.sekolahId, auth.sekolah.id))
			}),
			db.query.tableMataPelajaran.findFirst({
				where: and(
					eq(tableMataPelajaran.id, body.mataPelajaranId),
					eq(tableMataPelajaran.kelasId, body.kelasId)
				)
			})
		]);

		if (!kelas || !mapel) {
			return json({ error: 'Kelas atau mata pelajaran tidak ditemukan.' }, { status: 404 });
		}

		const [mapRombel, mapMapel] = await Promise.all([
			db.query.tableEraporMapRombel.findFirst({
				where: and(
					eq(tableEraporMapRombel.sekolahId, auth.sekolah.id),
					eq(tableEraporMapRombel.siakadKelasId, kelas.id),
					eq(tableEraporMapRombel.semesterId, semesterId)
				)
			}),
			db.query.tableEraporMapMapel.findFirst({
				where: and(
					eq(tableEraporMapMapel.sekolahId, auth.sekolah.id),
					eq(tableEraporMapMapel.siakadMapelNama, mapel.nama.trim())
				)
			})
		]);

		const [muridRows, lockedRows, sumatifRows] = await Promise.all([
			db.query.tableMurid.findMany({
				columns: { id: true, nama: true, nisn: true },
				where: eq(tableMurid.kelasId, kelas.id)
			}),
			db.query.tableNilaiAkhirMapel.findMany({
				where: eq(tableNilaiAkhirMapel.mataPelajaranId, mapel.id)
			}),
			db.query.tableAsesmenSumatif.findMany({
				where: eq(tableAsesmenSumatif.mataPelajaranId, mapel.id)
			})
		]);

		const lockedByMurid = new Map(lockedRows.map((r) => [r.muridId, r]));
		const sumatifByMurid = new Map(sumatifRows.map((r) => [r.muridId, r]));

		const previewItems: Array<{
			muridId: number;
			nama: string;
			nisn: string;
			nilaiRapor: number | null;
			deskripsiTinggi: string;
			deskripsiRendah: string;
			skipReason: string | null;
		}> = [];

		for (const murid of muridRows) {
			const nisn = murid.nisn?.trim() ?? '';
			const locked = lockedByMurid.get(murid.id);
			const sumatif = sumatifByMurid.get(murid.id);
			const rawScore =
				typeof locked?.nilaiAkhir === 'number'
					? locked.nilaiAkhir
					: typeof sumatif?.nilaiAkhir === 'number'
						? sumatif.nilaiAkhir
						: null;

			const nilaiRapor = rawScore !== null ? Math.round(rawScore) : null;
			const { tinggi, rendah } = parseCapaianDeskripsi(locked?.capaianTp);

			let skipReason: string | null = null;
			if (!nisn) skipReason = 'NISN kosong';
			else if (nilaiRapor === null) skipReason = 'Belum ada nilai akhir';

			previewItems.push({
				muridId: murid.id,
				nama: murid.nama,
				nisn,
				nilaiRapor,
				deskripsiTinggi: tinggi,
				deskripsiRendah: rendah,
				skipReason
			});
		}

		const readyItems = previewItems.filter((item) => item.skipReason === null);

		// LANGKAH 2: Cek apakah kelas ini Kelas X (tingkat 10) dan mapel termasuk excluded_by_tingkat
		let isExcludedByMapelGabung = false;
		if (isKelasSepuluh(kelas.nama, kelas.fase) && mapMapel?.eraporMapelId) {
			const { rules } = await getMapelGabungRules(auth.sekolah.id);
			const excluded10 = rules.excluded_by_tingkat?.['10'] ?? [];
			if (excluded10.includes(Number(mapMapel.eraporMapelId))) {
				isExcludedByMapelGabung = true;
			}
		}

		if (body.mode === 'dry-run') {
			return json({
				ok: true,
				mode: 'dry-run',
				mappingReady: Boolean(mapRombel?.eraporRombelId && mapMapel?.eraporMapelId),
				isExcludedByMapelGabung,
				eraporRombelId: mapRombel?.eraporRombelId ?? null,
				eraporMapelId: mapMapel?.eraporMapelId ?? null,
				summary: {
					totalMurid: previewItems.length,
					readyCount: readyItems.length,
					skippedCount: previewItems.length - readyItems.length
				},
				items: previewItems
			});
		}

		if (isExcludedByMapelGabung) {
			return json(
				{
					error: `Mata pelajaran '${mapel.nama}' pada Kelas X (${kelas.nama}) termasuk Mapel Gabungan (IPA/IPS). Kirim melalui menu Mapel Gabungan (Kelas X) agar nilai gabungan tidak tertimpa.`
				},
				{ status: 400 }
			);
		}

		if (!mapRombel?.eraporRombelId || !mapMapel?.eraporMapelId) {
			return json(
				{
					error:
						'Rombel atau Mata Pelajaran belum dipetakan ke e-Rapor. Lengkapi di menu Pemetaan Data.'
				},
				{ status: 400 }
			);
		}
		if (!config.apiUrl || !config.apiKey) {
			return json({ error: 'Koneksi Bridge e-Rapor belum dikonfigurasi.' }, { status: 400 });
		}

		// Cek awal health, pembelajaran, dan anggota-kelas (di-cache selama proses sync)
		const syncCtx = await buildBridgeSyncContext(config, semesterId);
		const eraporMapelIdNum = Number(mapMapel.eraporMapelId);

		let totalSuccess = 0;
		let totalFailed = 0;
		const errors: string[] = [];

		for (const item of readyItems) {
			try {
				// Pre-send check: pastikan anggota_rombel_id & rombongan_belajar_id cocok dengan pembelajaran
				const resolved = resolveMapelMembership(
					syncCtx,
					item.nisn,
					eraporMapelIdNum,
					mapRombel.eraporRombelId
				);
				if (!resolved || !resolved.anggotaRombelId || !resolved.rombonganBelajarId) {
					throw new Error(
						'Siswa belum terdaftar di anggota-kelas / pembelajaran e-Rapor untuk mata pelajaran ini.'
					);
				}

				const idMinat = resolved.jenisRombel === 16 ? '16' : '1';

				if (body.type === 'nilai' || body.type === 'both') {
					const nilaiRes = await eraporFetch<{
						ok?: boolean;
						error?: string;
						data?: {
							anggota_rombel_id?: string | null;
							semester?: string | null;
							id_minat?: string | number | null;
						};
					}>(config, '/nilai-rapor', {
						method: 'POST',
						body: JSON.stringify({
							nisn: item.nisn,
							mata_pelajaran_id: eraporMapelIdNum,
							semester_id: syncCtx.semesterId,
							semester: syncCtx.semesterDigit,
							anggota_rombel_id: resolved.anggotaRombelId,
							rombongan_belajar_id: resolved.rombonganBelajarId,
							nilai_peng: item.nilaiRapor!,
							predikat_peng: computePredikatPeng(item.nilaiRapor!),
							rapor_ke: 1,
							is_kirim: 1,
							id_minat: idMinat
						})
					});

					if (nilaiRes.ok === false) {
						throw new Error(nilaiRes.error || 'Bridge e-Rapor mengembalikan ok=false.');
					}
					if (
						nilaiRes.data &&
						(nilaiRes.data.anggota_rombel_id == null ||
							nilaiRes.data.semester == null ||
							nilaiRes.data.id_minat == null)
					) {
						throw new Error(
							'Post-send check gagal: anggota_rombel_id, semester, atau id_minat bernilai null di respons e-Rapor.'
						);
					}
				}

				if (
					(body.type === 'deskripsi' || body.type === 'both') &&
					(item.deskripsiTinggi || item.deskripsiRendah)
				) {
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
							nisn: item.nisn,
							mata_pelajaran_id: eraporMapelIdNum,
							semester_id: syncCtx.semesterId,
							semester: syncCtx.semesterDigit,
							anggota_rombel_id: resolved.anggotaRombelId,
							rombongan_belajar_id: resolved.rombonganBelajarId,
							id_minat: idMinat,
							deskripsi_peng_o: '',
							deskripsi_peng_m: item.deskripsiTinggi,
							deskripsi_ket_o: '',
							deskripsi_ket_m: item.deskripsiRendah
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
					if (deskRes.data && item.deskripsiTinggi && !deskRes.data.deskripsi_peng_m?.trim()) {
						throw new Error(
							'Post-send check gagal: data.deskripsi_peng_m kosong pada respons e-Rapor.'
						);
					}
					if (deskRes.data && item.deskripsiRendah && !deskRes.data.deskripsi_ket_m?.trim()) {
						throw new Error(
							'Post-send check gagal: data.deskripsi_ket_m kosong pada respons e-Rapor.'
						);
					}
				}
				totalSuccess += 1;
			} catch (err: unknown) {
				totalFailed += 1;
				const msg = err instanceof Error ? err.message : String(err);
				errors.push(`${item.nama} (${item.nisn}): ${msg}`);
			}
		}

		const status: 'SUCCESS' | 'PARTIAL' | 'FAILED' =
			totalFailed === 0 ? 'SUCCESS' : totalSuccess > 0 ? 'PARTIAL' : 'FAILED';

		await logEraporSync({
			sekolahId: auth.sekolah.id,
			syncType: body.type === 'deskripsi' ? 'deskripsi' : 'nilai_rapor',
			targetInfo: `${kelas.nama} — ${mapel.nama} (Semester ${semesterId})`,
			totalData: readyItems.length,
			totalSuccess,
			totalFailed,
			requestPayload: {
				kelas: kelas.nama,
				mapel: mapel.nama,
				type: body.type,
				count: readyItems.length
			},
			responseBody: errors.length > 0 ? { errors: errors.slice(0, 20) } : { ok: true },
			status,
			executedBy: auth.user.username || 'admin'
		});

		return json({
			ok: status !== 'FAILED',
			mode: 'push',
			status,
			totalData: readyItems.length,
			totalSuccess,
			totalFailed,
			errors: errors.slice(0, 20)
		});
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		return json({ error: msg }, { status: 500 });
	}
};
