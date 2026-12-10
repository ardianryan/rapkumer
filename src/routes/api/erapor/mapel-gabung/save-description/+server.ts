import { json, type RequestHandler } from '@sveltejs/kit';
import db from '$lib/server/db';
import { ensureEraporSchema } from '$lib/server/db/ensure-erapor';
import { tableEraporMapelGabungCache } from '$lib/server/db/schema';
import { requireEraporAdmin } from '$lib/server/erapor/auth';
import { getEraporConfig } from '$lib/server/erapor/client';
import { clampDescription400 } from '$lib/server/erapor/mapel-gabung';
import { and, eq } from 'drizzle-orm';

export const POST: RequestHandler = async ({ request, locals }) => {
	const auth = requireEraporAdmin(locals);
	if (auth.error) return auth.error;

	try {
		await ensureEraporSchema();
		const body = (await request.json()) as {
			muridId: number;
			eraporMapelId: number;
			semesterId?: string;
			nilaiRataRata?: number | null;
			deskripsi: string;
		};

		if (!body.muridId || !body.eraporMapelId) {
			return json({ error: 'muridId dan eraporMapelId wajib diisi.' }, { status: 400 });
		}

		const config = await getEraporConfig(auth.sekolah.id);
		const semesterId = body.semesterId?.trim() || config.activeSemesterId || '20261';
		const clamped = clampDescription400(body.deskripsi || '');
		const nowIso = new Date().toISOString();

		const existing = await db.query.tableEraporMapelGabungCache.findFirst({
			where: and(
				eq(tableEraporMapelGabungCache.sekolahId, auth.sekolah.id),
				eq(tableEraporMapelGabungCache.muridId, body.muridId),
				eq(tableEraporMapelGabungCache.eraporMapelId, Number(body.eraporMapelId)),
				eq(tableEraporMapelGabungCache.semesterId, semesterId)
			)
		});

		if (existing) {
			await db
				.update(tableEraporMapelGabungCache)
				.set({
					...(body.nilaiRataRata !== undefined ? { nilaiRataRata: body.nilaiRataRata } : {}),
					deskripsi: clamped,
					sumber: 'manual',
					updatedAt: nowIso
				})
				.where(eq(tableEraporMapelGabungCache.id, existing.id));
		} else {
			await db.insert(tableEraporMapelGabungCache).values({
				sekolahId: auth.sekolah.id,
				muridId: body.muridId,
				eraporMapelId: Number(body.eraporMapelId),
				semesterId,
				nilaiRataRata: body.nilaiRataRata ?? null,
				deskripsi: clamped,
				sumber: 'manual'
			});
		}

		return json({
			success: true,
			message: 'Deskripsi gabungan disimpan.',
			deskripsi: clamped
		});
	} catch (err: unknown) {
		return json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
	}
};
