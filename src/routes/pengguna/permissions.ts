export const groupedUserPermissions = {
	user: {
		values: [
			['list', 'Lihat daftar pengguna'],
			['detail', 'Lihat detail pengguna'],
			['add', 'Tambah pengguna'],
			['delete', 'Hapus pengguna'],
			['suspend', 'Tangguhkan pengguna'],
			['set_permissions', 'Atur izin pengguna']
		],
		description: 'Manajemen Pengguna'
	},

	dashboard: {
		values: [['manage', 'Kelola Tindakan Cepat']],
		description: 'Dashboard'
	},
	app: {
		values: [['check_update', 'Cek Pembaruan Aplikasi']],
		description: 'Aplikasi'
	},
	server: {
		values: [['stop', 'Hentikan Server']],
		description: 'Server'
	},
	kelas: {
		values: [['pindah', 'Pindah dan akses kelas lain']],
		description: 'Akses Kelas'
	},
	informasi_umum: {
		values: [
			['sekolah', 'Sekolah'],
			['akademik', 'Akademik'],
			['kelas', 'Kelas'],
			['murid', 'Murid']
		],
		description: 'Informasi Umum'
	},
	mata_pelajaran: {
		values: [
			['intrakurikuler', 'Intrakurikuler'],
			['kokurikuler', 'Kokurikuler'],
			['ekstrakurikuler', 'Ekstrakurikuler'],
			['keasramaan', 'Keasramaan']
		],
		description: 'Mata Pelajaran'
	},
	input_nilai: {
		values: [
			['asesmen_formatif', 'Formatif'],
			['asesmen_sumatif', 'Sumatif'],
			['asesmen_kokurikuler', 'Kokurikuler'],
			['nilai_ekstrakurikuler', 'Ekstrakurikuler'],
			['asesmen_keasramaan', 'Keasramaan']
		],
		description: 'Input Nilai'
	},
	administrasi: {
		values: [
			['absen', 'Presensi Murid'],
			['rpm', 'RPM'],
			['jurnal_mengajar', 'Jurnal Mengajar'],
			['modul_ajar', 'Modul Ajar'],
			['catatan_wali_kelas', 'Catatan Wali Kelas'],
			['rekap_nilai', 'Rekap Nilai'],
			['rekap_keasramaan', 'Rekap Keasramaan'],
			['keputusan', 'Keputusan'],
			['buku_tamu', 'Buku Tamu'],
			['presensi_guru', 'Presensi Guru'],
			['sppd', 'SPPD'],
			['dinas_luar', 'Dinas Luar']
		],
		description: 'Administrasi'
	},
	cetak: {
		values: [['dokumen', 'Cetak Dokumen']],
		description: 'Cetak Dokumen'
	}
} as const;

export const userPermissions = Object.entries(groupedUserPermissions) //
	.flatMap(([key, { values }]) => values.map((value) => <UserPermission>`${key}_${value[0]}`));

/**
 * Default permission per tipe akun non-admin. Admin otomatis memiliki semua akses.
 */
export const defaultPermissionsByType: Partial<Record<AuthUser['type'], UserPermission[]>> = {
	kepala_sekolah: userPermissions,
	wali_kelas: [
		'informasi_umum_murid',
		'mata_pelajaran_intrakurikuler',
		'mata_pelajaran_kokurikuler',
		'mata_pelajaran_ekstrakurikuler',
		'input_nilai_asesmen_formatif',
		'input_nilai_asesmen_sumatif',
		'input_nilai_asesmen_kokurikuler',
		'input_nilai_nilai_ekstrakurikuler',
		'administrasi_absen',
		'administrasi_rpm',
		'administrasi_jurnal_mengajar',
		'administrasi_modul_ajar',
		'administrasi_catatan_wali_kelas',
		'administrasi_rekap_nilai',
		'administrasi_keputusan',
		'administrasi_dinas_luar',
		'cetak_dokumen'
	],
	wali_asuh: [
		'mata_pelajaran_keasramaan',
		'input_nilai_asesmen_keasramaan',
		'cetak_dokumen',
		'kelas_pindah',
		'administrasi_rekap_keasramaan',
		'administrasi_dinas_luar'
	],
	// Wali asrama: kelas yang diampunya (kelas.wali_asrama_id). Masuk ke halaman
	// keasramaan + asesmen keasramaan, mengajukan dinas luar, dan pada /cetak
	// hanya "Rapor Keasramaan". `kelas_pindah` supaya bisa pindah kelas via navbar.
	wali_asrama: [
		'mata_pelajaran_keasramaan',
		'input_nilai_asesmen_keasramaan',
		'cetak_dokumen',
		'kelas_pindah',
		'administrasi_rekap_keasramaan',
		'administrasi_dinas_luar'
	],
	user: [
		'mata_pelajaran_intrakurikuler',
		'mata_pelajaran_kokurikuler',
		'input_nilai_asesmen_formatif',
		'input_nilai_asesmen_sumatif',
		'input_nilai_asesmen_kokurikuler',
		'administrasi_absen',
		'administrasi_rpm',
		'administrasi_jurnal_mengajar',
		'administrasi_modul_ajar',
		'administrasi_rekap_nilai',
		'administrasi_dinas_luar',
		'cetak_dokumen'
	]
};

/**
 * Permissions exclusive to wali_kelas — present in wali_kelas's default set but
 * absent from the user (guru) default set. Used to downgrade menu visibility and
 * block direct URL access when a wali_kelas views a non-own class.
 */
export const WALI_KELAS_ONLY_PERMISSIONS = new Set(
	(defaultPermissionsByType.wali_kelas ?? []).filter(
		(p) => !(defaultPermissionsByType.user ?? []).includes(p)
	)
);

/**
 * Key permission lama yang tidak lagi valid di model baru. Diperbaiki saat migrasi.
 */
export const removedLegacyPermissionKeys = new Set([
	'sekolah_manage',
	'rapor_manage',
	'kelas_manage'
]);

/**
 * Mapping prefix rute menu → permission akses. Dipakai untuk memblokir akses
 * halaman (server) dan menyembunyikan item di drawer (client).
 */
export const menuRoutePermissions: { path: string; permission: UserPermission }[] = [
	{ path: '/sekolah', permission: 'informasi_umum_sekolah' },
	{ path: '/akademik', permission: 'informasi_umum_akademik' },
	{ path: '/kelas', permission: 'informasi_umum_kelas' },
	{ path: '/murid', permission: 'informasi_umum_murid' },
	{ path: '/intrakurikuler', permission: 'mata_pelajaran_intrakurikuler' },
	{ path: '/kokurikuler', permission: 'mata_pelajaran_kokurikuler' },
	{ path: '/ekstrakurikuler', permission: 'mata_pelajaran_ekstrakurikuler' },
	{ path: '/keasramaan', permission: 'mata_pelajaran_keasramaan' },
	{ path: '/asesmen-formatif', permission: 'input_nilai_asesmen_formatif' },
	{ path: '/asesmen-sumatif', permission: 'input_nilai_asesmen_sumatif' },
	{ path: '/rapor-sisipan', permission: 'input_nilai_asesmen_sumatif' },
	{ path: '/intrakurikuler-nilai-akhir', permission: 'input_nilai_asesmen_sumatif' },
	{ path: '/asesmen-kokurikuler', permission: 'input_nilai_asesmen_kokurikuler' },
	{ path: '/nilai-ekstrakurikuler', permission: 'input_nilai_nilai_ekstrakurikuler' },
	{ path: '/asesmen-keasramaan', permission: 'input_nilai_asesmen_keasramaan' },
	{ path: '/presensi-murid', permission: 'administrasi_absen' },
	{ path: '/rpm', permission: 'administrasi_rpm' },
	{ path: '/jurnal-mengajar', permission: 'administrasi_jurnal_mengajar' },
	{ path: '/modul-ajar', permission: 'administrasi_modul_ajar' },
	{ path: '/catatan-wali-kelas', permission: 'administrasi_catatan_wali_kelas' },
	{ path: '/nilai-akhir', permission: 'administrasi_rekap_nilai' },
	{ path: '/rekap-sas', permission: 'administrasi_rekap_nilai' },
	{ path: '/rekap-keasramaan', permission: 'administrasi_rekap_keasramaan' },
	{ path: '/keputusan', permission: 'administrasi_keputusan' },
	{ path: '/buku-tamu', permission: 'administrasi_buku_tamu' },
	{ path: '/presensi-guru', permission: 'administrasi_presensi_guru' },
	{ path: '/sppd', permission: 'administrasi_sppd' },
	{ path: '/dinas-luar', permission: 'administrasi_dinas_luar' },
	{ path: '/cetak', permission: 'cetak_dokumen' }
];

/**
 * Resolve permission akses untuk sebuah pathname (termasuk turunannya).
 * Mengembalikan `null` bila path tidak masuk dalam menu ber-permission.
 */
export function resolveRoutePermission(pathname: string): UserPermission | null {
	const normalized = pathname.replace(/\/+$/, '') || '/';
	for (const { path, permission } of menuRoutePermissions) {
		if (normalized === path || normalized.startsWith(path + '/')) return permission;
	}
	return null;
}

/**
 * Mengambil himpunan izin efektif akun (gabungan default role + izin kustom khusus).
 */
export function getEffectivePermissions(
	user?: Pick<AuthUser, 'permissions' | 'type'> | null
): Set<UserPermission> {
	if (!user) return new Set();
	if (user.type === 'admin' || user.type === 'kepala_sekolah') {
		return new Set(userPermissions);
	}
	const result = new Set<UserPermission>();
	// Default permissions berdasarkan tipe peran akun
	if (user.type && defaultPermissionsByType[user.type as AuthUser['type']]) {
		for (const p of defaultPermissionsByType[user.type as AuthUser['type']]!) {
			result.add(p);
		}
	}
	// Izin khusus yang dicentang eksplisit untuk user ini
	if (user.permissions && Array.isArray(user.permissions)) {
		for (const p of user.permissions) {
			result.add(p);
		}
	}
	return result;
}

export function isAuthorizedUser(
	allowedPermissions: UserPermission[],
	// include 'type' so we can treat admins as authorized
	user?: Pick<AuthUser, 'permissions' | 'type'>
) {
	if (!user) return false;
	// Admins are authorized for everything by policy
	if ('type' in user && (user.type === 'admin' || user.type === 'kepala_sekolah')) return true;
	const effective = getEffectivePermissions(user);
	return allowedPermissions.some(
		(r) => effective.has(r) && (!KEASRAMAAN_PERMISSIONS.has(r) || canAccessKeasramaan(user))
	);
}

const KEASRAMAAN_PERMISSIONS = new Set<UserPermission>([
	'mata_pelajaran_keasramaan',
	'input_nilai_asesmen_keasramaan',
	'administrasi_rekap_keasramaan'
]);

export function canAccessKeasramaan(user?: Pick<AuthUser, 'type'> | null): boolean {
	return !!user && ['admin', 'kepala_sekolah', 'wali_asuh', 'wali_asrama'].includes(user.type);
}

/**
 * True for roles with full administrative access (admin, kepala_sekolah).
 * Kepala sekolah has the same access as admin but is scoped to a specific
 * (active) sekolah rather than being a global account.
 */
export function isAdminUser(user?: Pick<AuthUser, 'type'> | null): boolean {
	return user?.type === 'admin' || user?.type === 'kepala_sekolah';
}
