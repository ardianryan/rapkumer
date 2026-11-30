import { json, type RequestHandler } from '@sveltejs/kit';
import db from '$lib/server/db';
import { ensureSimjarSchema } from '$lib/server/db/ensure-simjar';
import { tableSimjarSettings } from '$lib/server/db/schema';
import { maskSimjarToken, normalizeSimjarBaseUrl } from '$lib/server/simjar/client';
import { eq } from 'drizzle-orm';

export const POST: RequestHandler = async ({ request, locals }) => {
	const user = locals.user;
	if (!user) return json({ error: 'Tidak terotentikasi.' }, { status: 401 });
	if (user.type !== 'admin' && user.type !== 'kepala_sekolah') {
		return json(
			{ error: 'Hanya Admin atau Kepala Sekolah yang dapat menyimpan pengaturan SIMJAR.' },
			{ status: 403 }
		);
	}
	const sekolah = locals.sekolah;
	if (!sekolah?.id) return json({ error: 'Sekolah aktif tidak ditemukan.' }, { status: 400 });

	try {
		await ensureSimjarSchema();
		const body = (await request.json()) as { baseUrl?: string; apiToken?: string };
		const normalizedUrl =
			typeof body.baseUrl === 'string' ? normalizeSimjarBaseUrl(body.baseUrl) : '';

		const existing = await db.query.tableSimjarSettings.findFirst({
			where: eq(tableSimjarSettings.sekolahId, sekolah.id)
		});

		const nextData: { baseUrl: string; apiToken?: string; updatedAt: string } = {
			baseUrl: normalizedUrl,
			updatedAt: new Date().toISOString()
		};
		if (typeof body.apiToken === 'string' && body.apiToken.trim() && !body.apiToken.includes('•')) {
			nextData.apiToken = body.apiToken.trim();
		}

		if (existing) {
			await db
				.update(tableSimjarSettings)
				.set(nextData)
				.where(eq(tableSimjarSettings.id, existing.id));
		} else {
			await db.insert(tableSimjarSettings).values({
				sekolahId: sekolah.id,
				baseUrl: nextData.baseUrl,
				apiToken: nextData.apiToken ?? ''
			});
		}

		const finalToken = nextData.apiToken ?? existing?.apiToken ?? '';
		return json({
			success: true,
			message: 'Pengaturan API SIMJAR berhasil disimpan.',
			baseUrl: normalizedUrl,
			maskedToken: finalToken ? maskSimjarToken(finalToken) : '',
			tokenSet: Boolean(finalToken)
		});
	} catch (err: unknown) {
		return json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
	}
};
