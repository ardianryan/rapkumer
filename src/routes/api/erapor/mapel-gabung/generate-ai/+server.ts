import { json, type RequestHandler } from '@sveltejs/kit';
import db from '$lib/server/db';
import { ensureEraporSchema } from '$lib/server/db/ensure-erapor';
import { tableEraporMapelGabungCache } from '$lib/server/db/schema';
import { requireEraporAdmin } from '$lib/server/erapor/auth';
import { getEraporConfig } from '$lib/server/erapor/client';
import {
	generateMapelGabungDescription,
	loadKelasSepuluhMapelGabungData
} from '$lib/server/erapor/mapel-gabung';
import { and, eq } from 'drizzle-orm';

export const POST: RequestHandler = async ({ request, locals }) => {
	const auth = requireEraporAdmin(locals);
	if (auth.error) return auth.error;

	try {
		await ensureEraporSchema();
		const body = (await request.json()) as {
			eraporMapelId: number;
			semesterId?: string;
			kelasId?: number | null;
			muridIds?: number[];
			forceRegenerate?: boolean;
		};

		const config = await getEraporConfig(auth.sekolah.id);
		const semesterId = body.semesterId?.trim() || config.activeSemesterId || '20261';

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

		const targets = rows.filter((r) => {
			if (r.nilaiRataRata === null) return false;
			if (targetSet && !targetSet.has(r.muridId)) return false;
			if (!body.forceRegenerate && r.deskripsi.trim().length > 0) return false;
			return true;
		});

		let generatedAi = 0;
		let generatedFallback = 0;
		const nowIso = new Date().toISOString();

		for (const item of targets) {
			const res = await generateMapelGabungDescription({
				user: auth.user,
				groupName: group.nm_mapel,
				avgScore: item.nilaiRataRata!,
				details: item.mapelAsalDetails
			});

			if (res.sumber === 'ai') generatedAi += 1;
			else generatedFallback += 1;

			const existing = await db.query.tableEraporMapelGabungCache.findFirst({
				where: and(
					eq(tableEraporMapelGabungCache.sekolahId, auth.sekolah.id),
					eq(tableEraporMapelGabungCache.muridId, item.muridId),
					eq(tableEraporMapelGabungCache.eraporMapelId, group.mata_pelajaran_id),
					eq(tableEraporMapelGabungCache.semesterId, semesterId)
				)
			});

			if (existing) {
				await db
					.update(tableEraporMapelGabungCache)
					.set({
						nilaiRataRata: item.nilaiRataRata,
						deskripsi: res.deskripsi,
						sumber: res.sumber,
						updatedAt: nowIso
					})
					.where(eq(tableEraporMapelGabungCache.id, existing.id));
			} else {
				await db.insert(tableEraporMapelGabungCache).values({
					sekolahId: auth.sekolah.id,
					muridId: item.muridId,
					eraporMapelId: group.mata_pelajaran_id,
					semesterId,
					nilaiRataRata: item.nilaiRataRata,
					deskripsi: res.deskripsi,
					sumber: res.sumber
				});
			}
		}

		return json({
			success: true,
			message: `Berhasil membuat ${targets.length} deskripsi (${generatedAi} AI, ${generatedFallback} fallback).`,
			totalProcessed: targets.length,
			generatedAi,
			generatedFallback
		});
	} catch (err: unknown) {
		return json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
	}
};
