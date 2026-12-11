import { json, type RequestHandler } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import db from '$lib/server/db';
import { ensureNilaiAkhirMapelSchema } from '$lib/server/db/ensure-nilai-akhir-mapel';
import { tableSekolah } from '$lib/server/db/schema';

export const POST: RequestHandler = async ({ locals, request }) => {
	const user = locals.user;
	if (!user) {
		return json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
	}
	if (user.type !== 'admin' && user.type !== 'kepala_sekolah') {
		return json(
			{ error: 'Hanya Admin atau Kepala Sekolah yang dapat mengubah mode bypass.' },
			{ status: 403 }
		);
	}
	if (!locals.sekolah?.id) {
		return json({ error: 'Sekolah aktif tidak ditemukan.' }, { status: 400 });
	}

	await ensureNilaiAkhirMapelSchema();

	let body: { enabled?: unknown };
	try {
		body = (await request.json()) as { enabled?: unknown };
	} catch {
		return json({ error: 'Payload JSON tidak valid.' }, { status: 400 });
	}

	const enabled = Boolean(body?.enabled);
	await db
		.update(tableSekolah)
		.set({
			allowBypassNilaiAkhir: enabled ? 1 : 0,
			updatedAt: new Date().toISOString()
		})
		.where(eq(tableSekolah.id, locals.sekolah.id));

	return json({ ok: true, enabled });
};
