import { getEraporConfig } from '$lib/server/erapor/client';
import {
	loadKelasSepuluhMapelGabungData,
	loadMapelGabungTemplates
} from '$lib/server/erapor/mapel-gabung';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const sekolahId = locals.sekolah!.id;
	const config = await getEraporConfig(sekolahId);
	const semesterId = config.activeSemesterId || '20261';

	const requestedGroupId = Number(url.searchParams.get('group') ?? '') || 401100000;
	const requestedKelasIdRaw = Number(url.searchParams.get('kelasId') ?? '');
	const requestedKelasId =
		Number.isInteger(requestedKelasIdRaw) && requestedKelasIdRaw > 0 ? requestedKelasIdRaw : null;

	const data = await loadKelasSepuluhMapelGabungData({
		sekolahId,
		eraporMapelId: requestedGroupId,
		semesterId,
		kelasId: requestedKelasId
	});

	const selectedGroupId = data.group?.mata_pelajaran_id ?? requestedGroupId;
	const templates = await loadMapelGabungTemplates(
		sekolahId,
		selectedGroupId,
		semesterId,
		data.group?.nm_mapel ?? 'IPA'
	);

	const requestedTab: 'monitoring' | 'siswa' =
		url.searchParams.get('tab') === 'siswa' ? 'siswa' : 'monitoring';

	return {
		semesterId,
		selectedGroupId,
		selectedKelasId: requestedKelasId,
		initialTab: requestedTab,
		templates,
		...data
	};
};
