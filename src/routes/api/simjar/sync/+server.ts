import { json, type RequestHandler } from '@sveltejs/kit';
import { syncSimjarNilai } from '$lib/server/simjar/client';

export const POST: RequestHandler = async ({ request, locals }) => {
	const user = locals.user;
	if (!user) return json({ error: 'Tidak terotentikasi.' }, { status: 401 });
	if (user.type !== 'admin' && user.type !== 'kepala_sekolah') {
		return json(
			{ error: 'Hanya Admin atau Kepala Sekolah yang dapat menarik data dari SIMJAR.' },
			{ status: 403 }
		);
	}
	const sekolah = locals.sekolah;
	if (!sekolah?.id) return json({ error: 'Sekolah aktif tidak ditemukan.' }, { status: 400 });

	try {
		const body = (await request.json().catch(() => ({}))) as {
			jenisUjianId?: string;
			tingkat?: string;
			status?: string;
			fullSync?: boolean;
		};

		const result = await syncSimjarNilai({
			sekolahId: sekolah.id,
			jenisUjianId: body.jenisUjianId,
			tingkat: body.tingkat,
			status: body.status,
			fullSync: Boolean(body.fullSync)
		});

		return json({
			success: true,
			message: `Sinkronisasi SIMJAR selesai (${result.totalMerged} nilai disimpan/diperbarui).`,
			...result
		});
	} catch (err: unknown) {
		return json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
	}
};
