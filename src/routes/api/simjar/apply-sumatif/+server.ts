import { json, type RequestHandler } from '@sveltejs/kit';
import db from '$lib/server/db';
import {
	tableAsesmenSumatif,
	tableMataPelajaran,
	tableMurid,
	tableSimjarNilaiStaging
} from '$lib/server/db/schema';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { bolehAksesMapel, needsMapelFilter } from '$lib/server/mapel-access';
import { and, eq } from 'drizzle-orm';

export const POST: RequestHandler = async ({ request, locals }) => {
	const user = locals.user;
	if (!user) return json({ error: 'Tidak terotentikasi.' }, { status: 401 });
	const sekolah = locals.sekolah;
	if (!sekolah?.id) return json({ error: 'Sekolah aktif tidak ditemukan.' }, { status: 400 });

	try {
		const body = (await request.json()) as {
			kelasId: number;
			mataPelajaranId: number;
			jenisUjianId: string;
			simjarMapelKey: string;
		};

		if (!body.kelasId || !body.mataPelajaranId || !body.jenisUjianId || !body.simjarMapelKey) {
			return json(
				{ error: 'Parameter kelas, mapel, dan jenis ujian wajib diisi.' },
				{ status: 400 }
			);
		}

		if (!(await canAccessKelas(user, sekolah.id, body.kelasId))) {
			return json({ error: 'Anda tidak memiliki akses ke kelas ini.' }, { status: 403 });
		}

		const mapel = await db.query.tableMataPelajaran.findFirst({
			where: and(
				eq(tableMataPelajaran.id, body.mataPelajaranId),
				eq(tableMataPelajaran.kelasId, body.kelasId)
			)
		});
		if (!mapel) {
			return json({ error: 'Mata pelajaran tidak ditemukan di kelas ini.' }, { status: 404 });
		}

		if (needsMapelFilter(user, body.kelasId)) {
			if (!(await bolehAksesMapel(user, mapel))) {
				return json(
					{ error: 'Anda tidak mengampu mata pelajaran ini di kelas tersebut.' },
					{ status: 403 }
				);
			}
		}

		const [muridRows, stagingRows, existingSumatif] = await Promise.all([
			db.query.tableMurid.findMany({
				columns: { id: true, nisn: true, nama: true },
				where: and(eq(tableMurid.sekolahId, sekolah.id), eq(tableMurid.kelasId, body.kelasId))
			}),
			db.query.tableSimjarNilaiStaging.findMany({
				where: and(
					eq(tableSimjarNilaiStaging.sekolahId, sekolah.id),
					eq(tableSimjarNilaiStaging.jenisUjianId, body.jenisUjianId),
					eq(tableSimjarNilaiStaging.mapelId, body.simjarMapelKey)
				)
			}),
			db.query.tableAsesmenSumatif.findMany({
				where: eq(tableAsesmenSumatif.mataPelajaranId, mapel.id)
			})
		]);

		const stagingByNisn = new Map(stagingRows.map((s) => [s.nisn.trim(), s]));
		const existingByMuridId = new Map(existingSumatif.map((s) => [s.muridId, s]));

		let updatedCount = 0;
		const nowIso = new Date().toISOString();

		for (const murid of muridRows) {
			const nisn = murid.nisn?.trim() ?? '';
			if (!nisn) continue;
			const simjar = stagingByNisn.get(nisn);
			if (!simjar || simjar.nilaiTotal == null) continue;

			const score = Math.round(Number(simjar.nilaiTotal) * 100) / 100;
			const existing = existingByMuridId.get(murid.id);

			if (existing) {
				await db
					.update(tableAsesmenSumatif)
					.set({
						sasTes: score,
						sas: score,
						updatedAt: nowIso
					})
					.where(eq(tableAsesmenSumatif.id, existing.id));
			} else {
				await db.insert(tableAsesmenSumatif).values({
					muridId: murid.id,
					mataPelajaranId: mapel.id,
					sasTes: score,
					sas: score
				});
			}
			updatedCount += 1;
		}

		return json({
			success: true,
			message: `${updatedCount} nilai SAS berhasil diterapkan ke Asesmen Sumatif (${mapel.nama}).`,
			updatedCount
		});
	} catch (err: unknown) {
		return json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
	}
};
