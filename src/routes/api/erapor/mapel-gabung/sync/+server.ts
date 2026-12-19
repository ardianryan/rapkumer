import { json, type RequestHandler } from '@sveltejs/kit';
import db from '$lib/server/db';
import { tableEraporMapelGabungCache } from '$lib/server/db/schema';
import { requireEraporAdmin } from '$lib/server/erapor/auth';
import {
	eraporFetch,
	getEraporConfig,
	logEraporSync,
	splitCombinedDescription
} from '$lib/server/erapor/client';
import { buildBridgeSyncContext, resolveRegulerMembership } from '$lib/server/erapor/resolve';
import {
	clampDescription400,
	composeExplicitMapelDescription,
	loadKelasSepuluhMapelGabungData,
	loadMapelGabungTemplates,
	resolveDescriptionForScore,
	summarizeUniqueTpWithAi
} from '$lib/server/erapor/mapel-gabung';
import { and, eq } from 'drizzle-orm';

function chunkArray<T>(arr: T[], size: number): T[][] {
	const chunks: T[][] = [];
	for (let i = 0; i < arr.length; i += size) {
		chunks.push(arr.slice(i, i + size));
	}
	return chunks;
}

export const POST: RequestHandler = async ({ request, locals }) => {
	const auth = requireEraporAdmin(locals);
	if (auth.error) return auth.error;

	try {
		const body = (await request.json()) as {
			eraporMapelId: number;
			semesterId?: string;
			kelasId?: number | null;
			muridIds?: number[];
		};

		const config = await getEraporConfig(auth.sekolah.id);
		if (!config.apiUrl || !config.apiKey) {
			return json({ error: 'Koneksi Bridge e-Rapor belum dikonfigurasi.' }, { status: 400 });
		}

		const semesterId = body.semesterId?.trim() || config.activeSemesterId;
		if (!semesterId) {
			return json({ error: 'Semester target e-Rapor belum disetel.' }, { status: 400 });
		}

		const { group, rows } = await loadKelasSepuluhMapelGabungData({
			sekolahId: auth.sekolah.id,
			eraporMapelId: Number(body.eraporMapelId),
			semesterId,
			kelasId: body.kelasId ?? null
		});

		if (!group) {
			return json({ error: 'Grup mapel gabungan tidak ditemukan.' }, { status: 404 });
		}

		const targetSet =
			Array.isArray(body.muridIds) && body.muridIds.length > 0 ? new Set(body.muridIds) : null;

		const readyRows = rows.filter((r) => {
			if (!r.nisn || r.nilaiRataRata === null) return false;
			if (targetSet && !targetSet.has(r.muridId)) return false;
			return true;
		});

		if (readyRows.length === 0) {
			return json(
				{ error: 'Tidak ada siswa Kelas X yang memiliki NISN dan nilai rata-rata untuk dikirim.' },
				{ status: 400 }
			);
		}

		const templates = await loadMapelGabungTemplates(
			auth.sekolah.id,
			group.mata_pelajaran_id,
			semesterId,
			group.nm_mapel
		);

		const syncCtx = await buildBridgeSyncContext(config, semesterId);

		// Untuk siswa yang cache deskripsinya kosong, siapkan ringkasan TP (1x panggil) + fallback template
		const missingCacheTps: string[] = [];
		for (const r of readyRows) {
			if (!r.deskripsi.trim()) {
				for (const d of r.mapelAsalDetails) {
					if (d.optimalTps?.length) missingCacheTps.push(d.optimalTps[0]);
					if (d.perluTps?.length) missingCacheTps.push(d.perluTps[0]);
				}
			}
		}
		const { map: tpSummaryMap } =
			missingCacheTps.length > 0
				? await summarizeUniqueTpWithAi(auth.user, missingCacheTps)
				: { map: new Map<string, string>() };

		const payloads = readyRows.map((r) => {
			let deskripsi = r.deskripsi.trim() ? clampDescription400(r.deskripsi) : '';
			if (!deskripsi) {
				deskripsi =
					composeExplicitMapelDescription(group.nm_mapel, r.mapelAsalDetails, tpSummaryMap) ??
					resolveDescriptionForScore(r.nilaiRataRata!, templates);
			}
			const split = splitCombinedDescription(deskripsi);
			const reguler = resolveRegulerMembership(syncCtx, r.nisn);
			return {
				muridId: r.muridId,
				nama: r.nama,
				payload: {
					nisn: r.nisn,
					mata_pelajaran_id: group.mata_pelajaran_id,
					semester_id: syncCtx.semesterId,
					semester: syncCtx.semesterDigit,
					...(reguler
						? {
								anggota_rombel_id: reguler.anggotaRombelId,
								rombongan_belajar_id: reguler.rombonganBelajarId
							}
						: {}),
					nilai: r.nilaiRataRata!,
					predikat_peng: r.predikat,
					rapor_ke: 1,
					is_kirim: 1,
					id_minat: '1',
					deskripsi,
					deskripsi_peng_o: '',
					deskripsi_peng_m: split.tinggi,
					deskripsi_ket_o: '',
					deskripsi_ket_m: split.rendah
				}
			};
		});

		const markCacheSynced = async (sent: (typeof payloads)[number], nowIso: string) => {
			const existing = await db.query.tableEraporMapelGabungCache.findFirst({
				where: and(
					eq(tableEraporMapelGabungCache.sekolahId, auth.sekolah.id),
					eq(tableEraporMapelGabungCache.muridId, sent.muridId),
					eq(tableEraporMapelGabungCache.eraporMapelId, group.mata_pelajaran_id),
					eq(tableEraporMapelGabungCache.semesterId, syncCtx.semesterId)
				)
			});
			if (existing) {
				await db
					.update(tableEraporMapelGabungCache)
					.set({ lastSyncedAt: nowIso, updatedAt: nowIso })
					.where(eq(tableEraporMapelGabungCache.id, existing.id));
			} else {
				await db.insert(tableEraporMapelGabungCache).values({
					sekolahId: auth.sekolah.id,
					muridId: sent.muridId,
					eraporMapelId: group.mata_pelajaran_id,
					semesterId: syncCtx.semesterId,
					nilaiRataRata: sent.payload.nilai,
					deskripsi: sent.payload.deskripsi,
					sumber: 'fallback',
					lastSyncedAt: nowIso
				});
			}
		};

		// Batch 25-50 items per request; jika 1 batch gagal, fallback kirim per siswa agar 1 error tidak memblokir siswa lain
		const chunks = chunkArray(payloads, 30);
		let totalSuccess = 0;
		let totalFailed = 0;
		const errors: string[] = [];
		const responses: unknown[] = [];
		const nowIso = new Date().toISOString();

		for (const chunk of chunks) {
			const items = chunk.map((entry) => entry.payload);
			try {
				const res = await eraporFetch<{
					ok?: boolean;
					error?: string;
					total_insert?: number;
					total_update?: number;
					mapel_asal_terisi?: number;
				}>(config, '/nilai-mapel-gabung', {
					method: 'POST',
					body: JSON.stringify({ items })
				});
				if (res.ok === false) {
					throw new Error(res.error || 'Bridge e-Rapor mengembalikan ok=false.');
				}
				responses.push(res);
				totalSuccess += chunk.length;
				for (const sent of chunk) {
					await markCacheSynced(sent, nowIso);
				}
			} catch {
				// Fallback kirim per siswa dalam batch yang gagal
				for (const entry of chunk) {
					try {
						const singleRes = await eraporFetch<{
							ok?: boolean;
							error?: string;
							total_insert?: number;
							total_update?: number;
						}>(config, '/nilai-mapel-gabung', {
							method: 'POST',
							body: JSON.stringify({ items: [entry.payload] })
						});
						if (singleRes.ok === false) {
							throw new Error(singleRes.error || 'Bridge e-Rapor mengembalikan ok=false.');
						}
						totalSuccess += 1;
						await markCacheSynced(entry, nowIso);
					} catch (singleErr: unknown) {
						totalFailed += 1;
						const msg = singleErr instanceof Error ? singleErr.message : String(singleErr);
						errors.push(`${entry.nama} (${entry.payload.nisn}): ${msg}`);
					}
				}
				if (errors.length > 0) {
					responses.push({ partialErrors: errors.slice(-chunk.length) });
				}
			}
		}

		const status: 'SUCCESS' | 'PARTIAL' | 'FAILED' =
			totalFailed === 0 ? 'SUCCESS' : totalSuccess > 0 ? 'PARTIAL' : 'FAILED';

		await logEraporSync({
			sekolahId: auth.sekolah.id,
			syncType: 'mapel_gabung',
			targetInfo: `${group.nm_mapel} (Kelas X, Semester ${semesterId})`,
			totalData: payloads.length,
			totalSuccess,
			totalFailed,
			requestPayload: {
				eraporMapelId: group.mata_pelajaran_id,
				sample: payloads.slice(0, 3).map((entry) => entry.payload),
				totalBatches: chunks.length
			},
			responseBody: responses,
			status,
			executedBy: auth.user.username || 'admin'
		});

		return json({
			ok: status !== 'FAILED',
			status,
			totalData: payloads.length,
			totalSuccess,
			totalFailed,
			errors,
			responses
		});
	} catch (err: unknown) {
		return json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
	}
};
