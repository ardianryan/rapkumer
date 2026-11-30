import { json, type RequestHandler } from '@sveltejs/kit';
import { getSimjarConfig, testSimjarConnection } from '$lib/server/simjar/client';

export const POST: RequestHandler = async ({ request, locals }) => {
	const user = locals.user;
	if (!user) return json({ error: 'Tidak terotentikasi.' }, { status: 401 });
	if (user.type !== 'admin' && user.type !== 'kepala_sekolah') {
		return json(
			{ error: 'Hanya Admin atau Kepala Sekolah yang dapat menguji koneksi SIMJAR.' },
			{ status: 403 }
		);
	}
	const sekolah = locals.sekolah;
	if (!sekolah?.id) return json({ error: 'Sekolah aktif tidak ditemukan.' }, { status: 400 });

	const body = (await request.json().catch(() => ({}))) as {
		baseUrl?: string;
		apiToken?: string;
	};
	const stored = await getSimjarConfig(sekolah.id);
	const rawUrl =
		typeof body.baseUrl === 'string' && body.baseUrl.trim() ? body.baseUrl : stored.baseUrl;
	const rawToken =
		typeof body.apiToken === 'string' && body.apiToken.trim() && !body.apiToken.includes('•')
			? body.apiToken.trim()
			: stored.apiToken;

	const result = await testSimjarConnection(rawUrl, rawToken);
	return json(result, { status: result.success ? 200 : 400 });
};
