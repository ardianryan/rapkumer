import { relations } from 'drizzle-orm';
import {
	type AnySQLiteColumn,
	blob,
	index,
	int,
	real,
	sqliteTable,
	text,
	unique,
	uniqueIndex
} from 'drizzle-orm/sqlite-core';

const audit = {
	createdAt: text()
		.$defaultFn(() => new Date().toISOString())
		.notNull(),
	updatedAt: text()
};

export const tableAuthUser = sqliteTable(
	'auth_user',
	{
		id: int().primaryKey({ autoIncrement: true }),
		username: text().notNull(),
		usernameNormalized: text().notNull(),
		passwordHash: text().notNull(),
		passwordSalt: text().notNull(),
		passwordUpdatedAt: text(),
		// Sementara true saat akun masih memakai kata sandi default (mis. Admin/Admin123).
		// Login dipaksa untuk mengganti sandi lewat /pengaturan sebelum akses lain.
		mustChangePassword: int({ mode: 'boolean' }).default(false).notNull(),
		permissions: text({ mode: 'json' }).notNull().default('[]').$type<UserPermission[]>(),
		// tipe user: admin (penuh), kepala_sekolah (penuh, per sekolah aktif), wali_kelas (terbatas ke kelas_id), wali_asuh (terbatas ke keasramaan), wali_asrama (terbatas ke kelas yang diampunya + keasramaan), atau user (default/other)
		type: text({
			enum: ['admin', 'kepala_sekolah', 'wali_kelas', 'wali_asuh', 'wali_asrama', 'user']
		})
			.notNull()
			.default('admin'),
		// optional: directly associate a user to a sekolah so login can pick it reliably
		sekolahId: int().references((): AnySQLiteColumn => tableSekolah.id),
		// referensi opsional ke pegawai (nama wali kelas disimpan di tablePegawai)
		pegawaiId: int().references(() => tablePegawai.id),
		// untuk wali_kelas kita bisa menyimpan kelas_id yang diijinkan
		kelasId: int().references(() => tableKelas.id),
		// untuk akun tipe 'user' kita simpan pilihan mata pelajaran yang diassign saat pembuatan akun
		mataPelajaranId: int().references(() => tableMataPelajaran.id),
		// Kunci API AI pribadi (wali_kelas/wali_asuh). Server-side only — jangan
		// pernah ikut payload locals.user; klien hanya melihat versi ter-mask.
		aiApiKey: text(),
		aiModel: text(),
		aiBaseUrl: text(),
		// Profil pribadi pengguna (diisi via /pengaturan/profil)
		namaLengkap: text(),
		tempatLahir: text(),
		tanggalLahir: text(),
		jenisKelamin: text({ enum: ['L', 'P'] }),
		ijazah: text(),
		tahunIjazah: int(),
		statusKepegawaian: text({
			enum: ['CPNS', 'PNS', 'PPPK', 'Honor Pemda', 'Honorer Sekolah']
		}),
		golongan: text(),
		jabatan: text(),
		pangkat: text(),
		tanggalPangkat: text(),
		tanggalDiangkat: text(),
		tanggalBekerja: text(),
		tanggalGajiBerkala: text(),
		...audit
	},
	(table) => [unique().on(table.usernameNormalized)]
);

export const tableAuthSession = sqliteTable(
	'auth_session',
	{
		id: int().primaryKey({ autoIncrement: true }),
		userId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		tokenHash: text().notNull(),
		userAgent: text(),
		ipAddress: text(),
		expiresAt: text().notNull(),
		...audit
	},
	(table) => [unique().on(table.tokenHash), index('auth_session_user_id_idx').on(table.userId)]
);

export const tableAuthZitadelUser = sqliteTable(
	'auth_zitadel_user',
	{
		id: int().primaryKey({ autoIncrement: true }),
		userId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		zitadelUuid: text().notNull(),
		ptkId: text(),
		nip: text(),
		nik: text(),
		role: text(),
		isOnboarded: int({ mode: 'boolean' }).default(false).notNull(),
		rawMetadata: text({ mode: 'json' }).$type<{
			ptk_id?: string;
			dapodik_id?: string;
			source?: string;
			academic_year_id?: string;
			role?: string;
			nik?: string;
			nip?: string;
			uuid?: string;
			[key: string]: unknown;
		}>(),
		lastLoginAt: text(),
		...audit
	},
	(table) => [
		unique().on(table.zitadelUuid),
		unique().on(table.userId),
		index('auth_zitadel_ptk_id_idx').on(table.ptkId),
		index('auth_zitadel_user_id_idx').on(table.userId)
	]
);

export const tableAlamat = sqliteTable('alamat', {
	id: int().primaryKey({ autoIncrement: true }),
	jalan: text().notNull(),
	desa: text().notNull(),
	kecamatan: text().notNull(),
	kabupaten: text().notNull(),
	provinsi: text(),
	kodePos: text(),
	...audit
});

export const tablePegawai = sqliteTable('pegawai', {
	id: int().primaryKey({ autoIncrement: true }),
	nama: text().notNull(),
	nip: text().notNull(),
	// Sekolah pemilik pegawai (null utk placeholder/belum ditetapkan). Dipakai
	// dapodik sync utk memisahkan data GTK antar sekolah.
	sekolahId: int().references((): AnySQLiteColumn => tableSekolah.id),
	// Referensi Dapodik
	dapodikPtkId: text(),
	nuptk: text(),
	...audit
});

export const tableSekolah = sqliteTable('sekolah', {
	id: int().primaryKey({ autoIncrement: true }),
	// include 'slb' and 'srt' as supported jenjang pendidikan
	jenjangPendidikan: text({ enum: ['sd', 'smp', 'sma', 'slb', 'pkbm', 'srt'] }).notNull(),
	// optional variant (e.g. mi, mts, smk, ma, mak, slb-dasar) stored as text
	jenjangVariant: text(),
	nama: text().notNull(),
	npsn: text().notNull(),
	alamatId: int()
		.references(() => tableAlamat.id)
		.notNull(),
	logo: blob().$type<Uint8Array>(),
	logoType: text(),
	logoDinas: blob().$type<Uint8Array>(),
	logoDinasType: text(),
	website: text(),
	email: text().notNull(),
	kepalaSekolahId: int()
		.references((): AnySQLiteColumn => tablePegawai.id)
		.notNull(),
	lokasiTandaTangan: text(),
	// Referensi Dapodik
	dapodikSekolahId: text(),
	// Naungan (organisasi pengelola sekolah)
	naungan: text({ enum: ['kemendikbud', 'kemsos', 'kemenag'] })
		.default('kemendikbud')
		.notNull(),
	// Default weight distribution for sumatif: lingkup 60%, STS 20%, SAS 20%
	sumatifBobotLingkup: int().default(60).notNull(),
	sumatifBobotSts: int().default(20).notNull(),
	sumatifBobotSas: int().default(20).notNull(),
	// Rapor Tengah Semester weight distribution: lingkup 70%, STS 30%
	sumatifBobotRtsLingkup: int().default(70).notNull(),
	sumatifBobotRtsSts: int().default(30).notNull(),
	// Rapor: kriteria intrakurikuler (batas atas untuk kategori Cukup / Baik)
	raporKriteriaCukup: int().default(85).notNull(),
	raporKriteriaBaik: int().default(95).notNull(),
	// Status kepala sekolah: definitif atau PLT (Pelaksana Tugas)
	statusKepalaSekolah: text({ enum: ['definitif', 'plt'] })
		.default('definitif')
		.notNull(),
	// Batas maksimal kolom asesmen formatif & sumatif pada rapor sisipan tengah semester (STS)
	rtsMaxFormatif: int().default(4).notNull(),
	rtsMaxSumatif: int().default(3).notNull(),
	// Pengaturan visibilitas kolom cetak rapor sisipan (kebijakan sekolah, hanya admin)
	rtsShowRataTugas: int().default(1).notNull(),
	rtsShowRataFormatif: int().default(1).notNull(),
	rtsShowSts: int().default(1).notNull(),
	rtsShowNaSts: int().default(1).notNull(),
	rtsShowTtdKepala: int().default(1).notNull(),
	// Daftar path menu yang disembunyikan untuk guru/non-admin
	hiddenMenuPaths: text({ mode: 'json' }).$type<string[]>().default([]).notNull(),
	// Mode bypass pengisian nilai akhir langsung oleh guru (diatur admin)
	allowBypassNilaiAkhir: int().default(0).notNull(),
	...audit
});

export const tableFeatureUnlock = sqliteTable(
	'feature_unlock',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		featureKey: text().notNull(),
		unlockedAt: text()
			.$defaultFn(() => new Date().toISOString())
			.notNull(),
		...audit
	},
	(table) => [unique().on(table.sekolahId, table.featureKey)]
);

export const tableTahunAjaran = sqliteTable(
	'tahun_ajaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id)
			.notNull(),
		nama: text().notNull(),
		tanggalMulai: text(),
		tanggalSelesai: text(),
		isAktif: int({ mode: 'boolean' }).default(false).notNull(),
		// Referensi Dapodik (tahun_ajaran_id, mis. '2025')
		dapodikTahunAjaranId: text(),
		...audit
	},
	(table) => [unique().on(table.sekolahId, table.nama)]
);

export const tableSemester = sqliteTable(
	'semester',
	{
		id: int().primaryKey({ autoIncrement: true }),
		tahunAjaranId: int()
			.references(() => tableTahunAjaran.id, { onDelete: 'cascade' })
			.notNull(),
		tipe: text({ enum: ['ganjil', 'genap'] }).notNull(),
		nama: text().notNull(),
		tanggalMulai: text(),
		tanggalSelesai: text(),
		tanggalBagiRaport: text(),
		tanggalMasuk: text(),
		isAktif: int({ mode: 'boolean' }).default(false).notNull(),
		// Referensi Dapodik (semester_id, mis. '20251')
		dapodikSemesterId: text(),
		...audit
	},
	(table) => [unique().on(table.tahunAjaranId, table.tipe)]
);

export const tableKelas = sqliteTable(
	'kelas',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		tahunAjaranId: int()
			.references(() => tableTahunAjaran.id, { onDelete: 'cascade' })
			.notNull(),
		semesterId: int()
			.references(() => tableSemester.id, { onDelete: 'cascade' })
			.notNull(),
		nama: text().notNull(),
		fase: text(),
		waliKelasId: int().references(() => tablePegawai.id, { onDelete: 'set null' }),
		waliAsramaId: int().references(() => tablePegawai.id, { onDelete: 'set null' }),
		waliAsuhId: int().references(() => tablePegawai.id, { onDelete: 'set null' }),
		// Per-class rapor criteria. NULL = fall back to school-level values.
		raporKriteriaCukup: int(),
		raporKriteriaBaik: int(),
		// Referensi Dapodik (rombongan_belajar_id jenis_rombel 1, UUID)
		dapodikRombonganBelajarId: text(),
		...audit
	},
	(table) => [unique().on(table.sekolahId, table.semesterId, table.nama)]
);

export const tableTasks = sqliteTable('tasks', {
	id: int().primaryKey({ autoIncrement: true }),
	sekolahId: int()
		.references(() => tableSekolah.id, { onDelete: 'cascade' })
		.notNull(),
	kelasId: int().references(() => tableKelas.id, { onDelete: 'cascade' }),
	title: text().notNull(),
	status: text({ enum: ['active', 'completed'] })
		.default('active')
		.notNull(),
	...audit
});

export const tableSekolahRelations = relations(tableSekolah, ({ one, many }) => ({
	alamat: one(tableAlamat, { fields: [tableSekolah.alamatId], references: [tableAlamat.id] }),
	kepalaSekolah: one(tablePegawai, {
		fields: [tableSekolah.kepalaSekolahId],
		references: [tablePegawai.id]
	}),
	tahunAjaran: many(tableTahunAjaran),
	tasks: many(tableTasks),
	featureUnlocks: many(tableFeatureUnlock),
	presensiSettings: one(tablePresensiSettings)
}));

export const tableFeatureUnlockRelations = relations(tableFeatureUnlock, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableFeatureUnlock.sekolahId],
		references: [tableSekolah.id]
	})
}));

export const tableTahunAjaranRelations = relations(tableTahunAjaran, ({ one, many }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableTahunAjaran.sekolahId],
		references: [tableSekolah.id]
	}),
	semester: many(tableSemester)
}));

export const tableSemesterRelations = relations(tableSemester, ({ one }) => ({
	tahunAjaran: one(tableTahunAjaran, {
		fields: [tableSemester.tahunAjaranId],
		references: [tableTahunAjaran.id]
	})
}));

export const tableTasksRelations = relations(tableTasks, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableTasks.sekolahId],
		references: [tableSekolah.id]
	}),
	kelas: one(tableKelas, {
		fields: [tableTasks.kelasId],
		references: [tableKelas.id]
	})
}));

export const tableAuthUserRelations = relations(tableAuthUser, ({ many, one }) => ({
	sessions: many(tableAuthSession),
	// optional relation to pegawai (teacher/staff)
	pegawai: one(tablePegawai, { fields: [tableAuthUser.pegawaiId], references: [tablePegawai.id] }),
	// optional relation to kelas (for wali_kelas users)
	kelas: one(tableKelas, { fields: [tableAuthUser.kelasId], references: [tableKelas.id] }),
	// optional relation to a preferred mata pelajaran for 'user' accounts
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableAuthUser.mataPelajaranId],
		references: [tableMataPelajaran.id]
	}),
	// many-to-many: guru bisa mengajar multiple mata pelajaran
	mataPelajaranList: many(tableAuthUserMataPelajaran),
	// many-to-many: guru bisa mengakses multiple kelas
	kelasList: many(tableAuthUserKelas),
	// optional relation to a sekolah (when user was created for a specific sekolah)
	sekolah: one(tableSekolah, {
		fields: [tableAuthUser.sekolahId],
		references: [tableSekolah.id]
	}),
	// optional relation to zitadel sso account
	zitadelUser: one(tableAuthZitadelUser, {
		fields: [tableAuthUser.id],
		references: [tableAuthZitadelUser.userId]
	})
}));

export const tableAuthSessionRelations = relations(tableAuthSession, ({ one }) => ({
	user: one(tableAuthUser, {
		fields: [tableAuthSession.userId],
		references: [tableAuthUser.id]
	})
}));

export const tableAuthZitadelUserRelations = relations(tableAuthZitadelUser, ({ one }) => ({
	user: one(tableAuthUser, {
		fields: [tableAuthZitadelUser.userId],
		references: [tableAuthUser.id]
	})
}));

export const tableLoginAttempt = sqliteTable(
	'login_attempt',
	{
		id: int().primaryKey({ autoIncrement: true }),
		// username normalized (lowercase); NULL saat percobaan tanpa username
		username: text(),
		ipAddress: text().notNull(),
		succeeded: int({ mode: 'boolean' }).default(false).notNull(),
		...audit
	},
	(table) => [
		index('login_attempt_username_idx').on(table.username),
		index('login_attempt_ip_idx').on(table.ipAddress),
		index('login_attempt_created_idx').on(table.createdAt)
	]
);

export const tableKelasRelations = relations(tableKelas, ({ one, many }) => ({
	sekolah: one(tableSekolah, { fields: [tableKelas.sekolahId], references: [tableSekolah.id] }),
	tahunAjaran: one(tableTahunAjaran, {
		fields: [tableKelas.tahunAjaranId],
		references: [tableTahunAjaran.id]
	}),
	semester: one(tableSemester, {
		fields: [tableKelas.semesterId],
		references: [tableSemester.id]
	}),
	waliKelas: one(tablePegawai, { fields: [tableKelas.waliKelasId], references: [tablePegawai.id] }),
	waliAsrama: one(tablePegawai, {
		fields: [tableKelas.waliAsramaId],
		references: [tablePegawai.id]
	}),
	waliAsuh: one(tablePegawai, {
		fields: [tableKelas.waliAsuhId],
		references: [tablePegawai.id]
	}),
	// many-to-many: kelas bisa diakses oleh multiple guru
	authUsers: many(tableAuthUserKelas)
}));

export const tableWaliMurid = sqliteTable('wali_murid', {
	id: int().primaryKey({ autoIncrement: true }),
	nama: text().notNull(),
	pekerjaan: text().notNull(),
	kontak: text(),
	alamat: text(),
	...audit
});

export const tableMurid = sqliteTable(
	'murid',
	{
		id: int().primaryKey({ autoIncrement: true }),
		nis: text().notNull(),
		nisn: text().notNull(),
		sekolahId: int()
			.references(() => tableSekolah.id)
			.notNull(),
		semesterId: int()
			.references(() => tableSemester.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id)
			.notNull(),
		nama: text().notNull(),
		tempatLahir: text().notNull(),
		tanggalLahir: text().notNull(),
		jenisKelamin: text({ enum: ['L', 'P'] }).notNull(),
		agama: text().notNull(),
		pendidikanSebelumnya: text().notNull(),
		tanggalMasuk: text().notNull(),
		alamatId: int()
			.references(() => tableAlamat.id)
			.notNull(),
		ibuId: int().references(() => tableWaliMurid.id),
		ayahId: int().references(() => tableWaliMurid.id),
		waliId: int().references(() => tableWaliMurid.id),
		// optional: path/filename (or url) ke foto murid
		foto: text(),
		// wali asuh (nama + nip) per murid, bukan per kelas
		waliAsuhNama: text(),
		waliAsuhNip: text(),
		// Referensi Dapodik
		dapodikPesertaDidikId: text(),
		dapodikAnggotaRombelId: text(),
		nik: text(),
		anakKe: int(),
		...audit
	},
	(t) => [unique().on(t.sekolahId, t.semesterId, t.nis)]
);

export const tableCatatanWaliKelas = sqliteTable(
	'catatan_wali_kelas',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		catatan: text(),
		...audit
	},
	(table) => [unique().on(table.muridId), index('catatan_wali_kelas_murid_idx').on(table.muridId)]
);

export const tableKehadiranMurid = sqliteTable(
	'kehadiran_murid',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		sakit: int().default(0).notNull(),
		izin: int().default(0).notNull(),
		alfa: int().default(0).notNull(),
		...audit
	},
	(table) => [unique().on(table.muridId), index('kehadiran_murid_murid_idx').on(table.muridId)]
);

export const tableMuridRelations = relations(tableMurid, ({ one, many }) => ({
	kelas: one(tableKelas, { fields: [tableMurid.kelasId], references: [tableKelas.id] }),
	semester: one(tableSemester, { fields: [tableMurid.semesterId], references: [tableSemester.id] }),
	alamat: one(tableAlamat, { fields: [tableMurid.alamatId], references: [tableAlamat.id] }),
	ibu: one(tableWaliMurid, { fields: [tableMurid.ibuId], references: [tableWaliMurid.id] }),
	ayah: one(tableWaliMurid, { fields: [tableMurid.ayahId], references: [tableWaliMurid.id] }),
	wali: one(tableWaliMurid, { fields: [tableMurid.waliId], references: [tableWaliMurid.id] }),
	kehadiran: one(tableKehadiranMurid, {
		fields: [tableMurid.id],
		references: [tableKehadiranMurid.muridId]
	}),
	catatanWali: one(tableCatatanWaliKelas, {
		fields: [tableMurid.id],
		references: [tableCatatanWaliKelas.muridId]
	}),
	keputusan: one(tableKeputusanMurid, {
		fields: [tableMurid.id],
		references: [tableKeputusanMurid.muridId]
	}),
	muridMataPelajaran: many(tableMuridMataPelajaran),
	absensi: many(tableAbsensi),
	ketidakhadiranHarian: many(tableKetidakhadiranHarian)
}));

export const tableCatatanWaliKelasRelations = relations(tableCatatanWaliKelas, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableCatatanWaliKelas.muridId],
		references: [tableMurid.id]
	})
}));

export const tableKehadiranMuridRelations = relations(tableKehadiranMurid, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableKehadiranMurid.muridId],
		references: [tableMurid.id]
	})
}));

export const tableKeputusanMurid = sqliteTable(
	'keputusan_murid',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		naik: int({ mode: 'boolean' }).default(true).notNull(),
		...audit
	},
	(table) => [unique().on(table.muridId), index('keputusan_murid_murid_idx').on(table.muridId)]
);

export const tableKeputusanMuridRelations = relations(tableKeputusanMurid, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableKeputusanMurid.muridId],
		references: [tableMurid.id]
	})
}));

// Join table untuk many-to-many relationship antara auth_user dan mata_pelajaran
// Memungkinkan satu guru mengajar multiple mata pelajaran
export const tableAuthUserMataPelajaran = sqliteTable(
	'auth_user_mata_pelajaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		authUserId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		...audit
	},
	(table) => [
		unique().on(table.authUserId, table.mataPelajaranId),
		index('auth_user_mata_pelajaran_user_idx').on(table.authUserId),
		index('auth_user_mata_pelajaran_mapel_idx').on(table.mataPelajaranId)
	]
);

// Join table untuk many-to-many relationship antara auth_user dan kelas
// Memungkinkan satu guru mengakses multiple kelas (dengan permission kelas_pindah)
export const tableAuthUserKelas = sqliteTable(
	'auth_user_kelas',
	{
		id: int().primaryKey({ autoIncrement: true }),
		authUserId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		...audit
	},
	(table) => [
		unique().on(table.authUserId, table.kelasId),
		index('auth_user_kelas_user_idx').on(table.authUserId),
		index('auth_user_kelas_kelas_idx').on(table.kelasId)
	]
);

// Join table untuk penugasan presisi: auth_user -> kelas -> mata_pelajaran
// Menjamin mapel guru terkunci per kelas dan tidak bocor ke kelas lain
export const tableAuthUserPembelajaran = sqliteTable(
	'auth_user_pembelajaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		authUserId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		...audit
	},
	(table) => [
		unique().on(table.authUserId, table.kelasId, table.mataPelajaranId),
		index('auth_user_pembelajaran_user_idx').on(table.authUserId),
		index('auth_user_pembelajaran_kelas_idx').on(table.kelasId),
		index('auth_user_pembelajaran_mapel_idx').on(table.mataPelajaranId)
	]
);

export const tableMataPelajaran = sqliteTable(
	'mata_pelajaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		kelasId: int()
			.references(() => tableKelas.id)
			.notNull(),
		nama: text().notNull(),
		// Nama lokal tampilan (mis. nama mapel lokal Dapodik). NULL = pakai `nama`.
		namaLokal: text(),
		// optional short code for subjects (e.g. PAPB for Pendidikan Agama dan Budi Pekerti)
		kode: text(),
		kkm: int().notNull().default(0),
		jenis: text({
			enum: ['belum_dipetakan', 'wajib', 'pilihan', 'mulok', 'kejuruan', 'pemberdayaan']
		}).notNull(),
		// Guru pengampu (hasil sinkronisasi pembelajaran Dapodik)
		pengampuId: int().references(() => tablePegawai.id, { onDelete: 'set null' }),
		// Nomor urut tampil mapel (tabel intrakurikuler & cetak rapor). NULL = belum diatur → tampil terakhir.
		urutan: int(),
		// Referensi Dapodik
		dapodikPembelajaranId: text(),
		dapodikMataPelajaranId: text(),
		// Rombel Dapodik asal (mis. UUID rombel pilihan jenis 16). NULL = rombel kelas reguler.
		dapodikRombonganBelajarId: text(),
		// Pembelajaran induk pilihan (Sub Pembelajaran) saat kirim matev ke Dapodik.
		dapodikIndukPembelajaranId: text(),
		...audit
	},
	(table) => [unique().on(table.kelasId, table.nama)]
);

export const tableTujuanPembelajaran = sqliteTable('tujuan_pembelajaran', {
	id: int().primaryKey({ autoIncrement: true }),
	mataPelajaranId: int()
		.references(() => tableMataPelajaran.id)
		.notNull(),
	deskripsi: text().notNull(),
	lingkupMateri: text().notNull(),
	bobot: real().default(0).notNull(),
	...audit
});

export const tableAsesmenSumatif = sqliteTable(
	'asesmen_sumatif',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		naLingkup: real(),
		stsTes: real(),
		stsNonTes: real(),
		sts: real(),
		sasTes: real(),
		sasNonTes: real(),
		sas: real(),
		nilaiAkhir: real(),
		nilaiAkhirRts: real(),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.mataPelajaranId),
		index('asesmen_sumatif_murid_idx').on(table.muridId),
		index('asesmen_sumatif_mapel_idx').on(table.mataPelajaranId)
	]
);

export const tableAsesmenSumatifTujuan = sqliteTable(
	'asesmen_sumatif_tujuan',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		tujuanPembelajaranId: int()
			.references(() => tableTujuanPembelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		nilai: real(),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.tujuanPembelajaranId),
		index('asesmen_sumatif_tujuan_murid_idx').on(table.muridId),
		index('asesmen_sumatif_tujuan_mapel_idx').on(table.mataPelajaranId),
		index('asesmen_sumatif_tujuan_tp_idx').on(table.tujuanPembelajaranId)
	]
);

export const tableAsesmenFormatif = sqliteTable(
	'asesmen_formatif',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		tujuanPembelajaranId: int()
			.references(() => tableTujuanPembelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		tuntas: int({ mode: 'boolean' }).default(false).notNull(),
		catatan: text(),
		dinilaiPada: text(),
		...audit
	},
	(table) => [unique().on(table.muridId, table.tujuanPembelajaranId)]
);

export const tableMataPelajaranRelations = relations(tableMataPelajaran, ({ one, many }) => ({
	tujuanPembelajaran: many(tableTujuanPembelajaran),
	asesmenFormatif: many(tableAsesmenFormatif),
	asesmenSumatif: many(tableAsesmenSumatif),
	asesmenSumatifTujuan: many(tableAsesmenSumatifTujuan),
	kelas: one(tableKelas, { fields: [tableMataPelajaran.kelasId], references: [tableKelas.id] }),
	pengampu: one(tablePegawai, {
		fields: [tableMataPelajaran.pengampuId],
		references: [tablePegawai.id]
	}),
	// many-to-many: mata pelajaran bisa diajar oleh multiple guru
	authUsers: many(tableAuthUserMataPelajaran),
	muridMataPelajaran: many(tableMuridMataPelajaran)
}));

export const tableTujuanPembelajaranRelations = relations(tableTujuanPembelajaran, ({ one }) => ({
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableTujuanPembelajaran.mataPelajaranId],
		references: [tableMataPelajaran.id]
	})
}));

export const tableAuthUserMataPelajaranRelations = relations(
	tableAuthUserMataPelajaran,
	({ one }) => ({
		authUser: one(tableAuthUser, {
			fields: [tableAuthUserMataPelajaran.authUserId],
			references: [tableAuthUser.id]
		}),
		mataPelajaran: one(tableMataPelajaran, {
			fields: [tableAuthUserMataPelajaran.mataPelajaranId],
			references: [tableMataPelajaran.id]
		})
	})
);

export const tableAuthUserKelasRelations = relations(tableAuthUserKelas, ({ one }) => ({
	authUser: one(tableAuthUser, {
		fields: [tableAuthUserKelas.authUserId],
		references: [tableAuthUser.id]
	}),
	kelas: one(tableKelas, {
		fields: [tableAuthUserKelas.kelasId],
		references: [tableKelas.id]
	})
}));

export const tableAsesmenFormatifRelations = relations(tableAsesmenFormatif, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableAsesmenFormatif.muridId],
		references: [tableMurid.id]
	}),
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableAsesmenFormatif.mataPelajaranId],
		references: [tableMataPelajaran.id]
	}),
	tujuanPembelajaran: one(tableTujuanPembelajaran, {
		fields: [tableAsesmenFormatif.tujuanPembelajaranId],
		references: [tableTujuanPembelajaran.id]
	})
}));

export const tableAsesmenSumatifRelations = relations(tableAsesmenSumatif, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableAsesmenSumatif.muridId],
		references: [tableMurid.id]
	}),
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableAsesmenSumatif.mataPelajaranId],
		references: [tableMataPelajaran.id]
	})
}));

export const tableAsesmenSumatifTujuanRelations = relations(
	tableAsesmenSumatifTujuan,
	({ one }) => ({
		murid: one(tableMurid, {
			fields: [tableAsesmenSumatifTujuan.muridId],
			references: [tableMurid.id]
		}),
		mataPelajaran: one(tableMataPelajaran, {
			fields: [tableAsesmenSumatifTujuan.mataPelajaranId],
			references: [tableMataPelajaran.id]
		}),
		tujuanPembelajaran: one(tableTujuanPembelajaran, {
			fields: [tableAsesmenSumatifTujuan.tujuanPembelajaranId],
			references: [tableTujuanPembelajaran.id]
		})
	})
);

export const tableEkstrakurikuler = sqliteTable(
	'ekstrakurikuler',
	{
		id: int().primaryKey({ autoIncrement: true }),
		nama: text().notNull(),
		kelasId: int()
			.references(() => tableKelas.id)
			.notNull(),
		...audit
	},
	(table) => [unique().on(table.kelasId, table.nama)]
);

export const tableMuridEkstrakurikuler = sqliteTable(
	'murid_ekstrakurikuler',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		ekstrakurikulerId: int()
			.references(() => tableEkstrakurikuler.id, { onDelete: 'cascade' })
			.notNull(),
		nilaiKosong: int().notNull().default(0),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.ekstrakurikulerId),
		index('murid_ekstrakurikuler_murid_idx').on(table.muridId),
		index('murid_ekstrakurikuler_ekstrak_idx').on(table.ekstrakurikulerId)
	]
);

export const tableMuridMataPelajaran = sqliteTable(
	'murid_mata_pelajaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		nilaiKosong: int().notNull().default(0),
		// UUID keanggotaan siswa di rombel Dapodik asal (mis. rombel pilihan jenis 16)
		dapodikAnggotaRombelId: text(),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.mataPelajaranId),
		index('murid_mata_pelajaran_murid_idx').on(table.muridId),
		index('murid_mata_pelajaran_mapel_idx').on(table.mataPelajaranId)
	]
);

export const tableEkstrakurikulerTujuan = sqliteTable('ekstrakurikuler_tujuan', {
	id: int().primaryKey({ autoIncrement: true }),
	ekstrakurikulerId: int()
		.references(() => tableEkstrakurikuler.id, { onDelete: 'cascade' })
		.notNull(),
	deskripsi: text().notNull(),
	...audit
});

export const tableAsesmenEkstrakurikuler = sqliteTable(
	'asesmen_ekstrakurikuler',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		ekstrakurikulerId: int()
			.references(() => tableEkstrakurikuler.id, { onDelete: 'cascade' })
			.notNull(),
		tujuanId: int()
			.references(() => tableEkstrakurikulerTujuan.id, { onDelete: 'cascade' })
			.notNull(),
		kategori: text({ enum: ['sangat-baik', 'baik', 'cukup', 'perlu-bimbingan'] }).notNull(),
		dinilaiPada: text(),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.ekstrakurikulerId, table.tujuanId),
		index('asesmen_ekstrakurikuler_murid_idx').on(table.muridId),
		index('asesmen_ekstrakurikuler_ekstrak_idx').on(table.ekstrakurikulerId),
		index('asesmen_ekstrakurikuler_tujuan_idx').on(table.tujuanId)
	]
);

export const tableKokurikuler = sqliteTable(
	'kokurikuler',
	{
		id: int().primaryKey({ autoIncrement: true }),
		kelasId: int()
			.references(() => tableKelas.id)
			.notNull(),
		kode: text().notNull(),
		dimensi: text({ mode: 'json' }).$type<string[]>().notNull(),
		tujuan: text().notNull(),
		...audit
	},
	(table) => [
		unique().on(table.kelasId, table.kode),
		index('kokurikuler_kelas_idx').on(table.kelasId)
	]
);

export const tableEkstrakurikulerRelations = relations(tableEkstrakurikuler, ({ one, many }) => ({
	kelas: one(tableKelas, {
		fields: [tableEkstrakurikuler.kelasId],
		references: [tableKelas.id]
	}),
	tujuan: many(tableEkstrakurikulerTujuan),
	asesmen: many(tableAsesmenEkstrakurikuler),
	muridEkstrakurikuler: many(tableMuridEkstrakurikuler)
}));

export const tableMuridEkstrakurikulerRelations = relations(
	tableMuridEkstrakurikuler,
	({ one }) => ({
		murid: one(tableMurid, {
			fields: [tableMuridEkstrakurikuler.muridId],
			references: [tableMurid.id]
		}),
		ekstrakurikuler: one(tableEkstrakurikuler, {
			fields: [tableMuridEkstrakurikuler.ekstrakurikulerId],
			references: [tableEkstrakurikuler.id]
		})
	})
);

export const tableMuridMataPelajaranRelations = relations(tableMuridMataPelajaran, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableMuridMataPelajaran.muridId],
		references: [tableMurid.id]
	}),
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableMuridMataPelajaran.mataPelajaranId],
		references: [tableMataPelajaran.id]
	})
}));

export const tableEkstrakurikulerTujuanRelations = relations(
	tableEkstrakurikulerTujuan,
	({ one, many }) => ({
		ekstrakurikuler: one(tableEkstrakurikuler, {
			fields: [tableEkstrakurikulerTujuan.ekstrakurikulerId],
			references: [tableEkstrakurikuler.id]
		}),
		asesmen: many(tableAsesmenEkstrakurikuler)
	})
);

export const tableAsesmenEkstrakurikulerRelations = relations(
	tableAsesmenEkstrakurikuler,
	({ one }) => ({
		murid: one(tableMurid, {
			fields: [tableAsesmenEkstrakurikuler.muridId],
			references: [tableMurid.id]
		}),
		ekstrakurikuler: one(tableEkstrakurikuler, {
			fields: [tableAsesmenEkstrakurikuler.ekstrakurikulerId],
			references: [tableEkstrakurikuler.id]
		}),
		tujuan: one(tableEkstrakurikulerTujuan, {
			fields: [tableAsesmenEkstrakurikuler.tujuanId],
			references: [tableEkstrakurikulerTujuan.id]
		})
	})
);

export const tableKokurikulerRelations = relations(tableKokurikuler, ({ one }) => ({
	kelas: one(tableKelas, {
		fields: [tableKokurikuler.kelasId],
		references: [tableKelas.id]
	})
}));

export const tableAsesmenKokurikuler = sqliteTable(
	'asesmen_kokurikuler',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		kokurikulerId: int()
			.references(() => tableKokurikuler.id, { onDelete: 'cascade' })
			.notNull(),
		dimensi: text().notNull(),
		kategori: text({ enum: ['sangat-baik', 'baik', 'cukup', 'perlu-bimbingan'] }).notNull(),
		dinilaiPada: text(),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.kokurikulerId, table.dimensi),
		index('asesmen_kokurikuler_murid_idx').on(table.muridId),
		index('asesmen_kokurikuler_kokurikuler_idx').on(table.kokurikulerId)
	]
);

export const tableAsesmenKokurikulerRelations = relations(tableAsesmenKokurikuler, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableAsesmenKokurikuler.muridId],
		references: [tableMurid.id]
	}),
	kokurikuler: one(tableKokurikuler, {
		fields: [tableAsesmenKokurikuler.kokurikulerId],
		references: [tableKokurikuler.id]
	})
}));

export const tablePresensiSettings = sqliteTable(
	'presensi_settings',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		tahunAjaranId: int()
			.references(() => tableTahunAjaran.id, { onDelete: 'cascade' })
			.notNull(),
		jamMasuk: text().notNull().default('07:30'),
		jamPulang: text().notNull().default('15:00'),
		hariSekolah: int().notNull().default(6),
		hariSekolahCustom: text(),
		tipePresensi: text({ enum: ['masuk_pulang', 'masuk_saja', 'awal_mapel', 'awal_akhir_mapel'] })
			.notNull()
			.default('masuk_pulang'),
		liburNasional: text().notNull().default('[]'),
		liburSemester: text().notNull().default('[]'),
		jenisPresensi: text({ enum: ['wali_kelas_saja', 'tiap_mapel'] })
			.notNull()
			.default('wali_kelas_saja'),
		presensiGuruEnabled: int({ mode: 'boolean' }).notNull().default(true),
		bypassJadwal: int({ mode: 'boolean' }).notNull().default(true),
		// Mode sumber data presensi: lokal (manual di Rapkumer) atau akas (terintegrasi AKAS)
		sumberPresensi: text({ enum: ['lokal', 'akas'] })
			.notNull()
			.default('lokal'),
		akasBaseUrl: text().default('https://akas.smage.my.id'),
		akasApiKey: text(),
		...audit
	},
	(table) => [unique().on(table.sekolahId, table.tahunAjaranId)]
);

export const tablePresensiSettingsRelations = relations(tablePresensiSettings, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tablePresensiSettings.sekolahId],
		references: [tableSekolah.id]
	}),
	tahunAjaran: one(tableTahunAjaran, {
		fields: [tablePresensiSettings.tahunAjaranId],
		references: [tableTahunAjaran.id]
	})
}));

export const tableKeasramaan = sqliteTable(
	'keasramaan',
	{
		id: int().primaryKey({ autoIncrement: true }),
		nama: text().notNull(),
		kelasId: int()
			.references(() => tableKelas.id)
			.notNull(),
		...audit
	},
	(table) => [unique().on(table.kelasId, table.nama)]
);

export const tableKeasramaanIndikator = sqliteTable('keasramaan_indikator', {
	id: int().primaryKey({ autoIncrement: true }),
	keasramaanId: int()
		.references(() => tableKeasramaan.id, { onDelete: 'cascade' })
		.notNull(),
	deskripsi: text().notNull(),
	...audit
});

export const tableKeasramaanRelations = relations(tableKeasramaan, ({ one, many }) => ({
	kelas: one(tableKelas, {
		fields: [tableKeasramaan.kelasId],
		references: [tableKelas.id]
	}),
	indikator: many(tableKeasramaanIndikator),
	asesmen: many(tableAsesmenKeasramaan)
}));

export const tableKeasramaanIndikatorRelations = relations(
	tableKeasramaanIndikator,
	({ one, many }) => ({
		keasramaan: one(tableKeasramaan, {
			fields: [tableKeasramaanIndikator.keasramaanId],
			references: [tableKeasramaan.id]
		}),
		tujuan: many(tableKeasramaanTujuan)
	})
);

export const tableKeasramaanTujuan = sqliteTable('keasramaan_tujuan', {
	id: int().primaryKey({ autoIncrement: true }),
	indikatorId: int()
		.references(() => tableKeasramaanIndikator.id, { onDelete: 'cascade' })
		.notNull(),
	deskripsi: text().notNull(),
	...audit
});

export const tableKeasramaanTujuanRelations = relations(tableKeasramaanTujuan, ({ one, many }) => ({
	indikator: one(tableKeasramaanIndikator, {
		fields: [tableKeasramaanTujuan.indikatorId],
		references: [tableKeasramaanIndikator.id]
	}),
	asesmen: many(tableAsesmenKeasramaan)
}));

export const tableAsesmenKeasramaan = sqliteTable(
	'asesmen_keasramaan',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		keasramaanId: int()
			.references(() => tableKeasramaan.id, { onDelete: 'cascade' })
			.notNull(),
		tujuanId: int()
			.references(() => tableKeasramaanTujuan.id, { onDelete: 'cascade' })
			.notNull(),
		kategori: text({ enum: ['sangat-baik', 'baik', 'cukup', 'perlu-bimbingan'] }).notNull(),
		dinilaiPada: text(),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.keasramaanId, table.tujuanId),
		index('asesmen_keasramaan_murid_idx').on(table.muridId),
		index('asesmen_keasramaan_keasramaan_idx').on(table.keasramaanId),
		index('asesmen_keasramaan_tujuan_idx').on(table.tujuanId)
	]
);

export const tableAsesmenKeasramaanRelations = relations(tableAsesmenKeasramaan, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableAsesmenKeasramaan.muridId],
		references: [tableMurid.id]
	}),
	keasramaan: one(tableKeasramaan, {
		fields: [tableAsesmenKeasramaan.keasramaanId],
		references: [tableKeasramaan.id]
	}),
	tujuan: one(tableKeasramaanTujuan, {
		fields: [tableAsesmenKeasramaan.tujuanId],
		references: [tableKeasramaanTujuan.id]
	})
}));

export const tableAbsensi = sqliteTable(
	'absensi',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int().references(() => tableMataPelajaran.id, { onDelete: 'set null' }),
		waktu: text().notNull(),
		...audit
	},
	(table) => [index('absensi_murid_waktu_idx').on(table.muridId, table.waktu)]
);

export const tableAbsensiRelations = relations(tableAbsensi, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableAbsensi.muridId],
		references: [tableMurid.id]
	})
}));

export const tableKetidakhadiranHarian = sqliteTable(
	'ketidakhadiran_harian',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		tanggal: text().notNull(),
		mataPelajaranId: int().references(() => tableMataPelajaran.id, { onDelete: 'set null' }),
		keterangan: text(),
		keteranganPulang: text(),
		...audit
	},
	(table) => [
		uniqueIndex('ketidakhadiran_murid_tanggal_mapel_idx').on(
			table.muridId,
			table.tanggal,
			table.mataPelajaranId
		)
	]
);

export const tableKetidakhadiranHarianRelations = relations(
	tableKetidakhadiranHarian,
	({ one }) => ({
		murid: one(tableMurid, {
			fields: [tableKetidakhadiranHarian.muridId],
			references: [tableMurid.id]
		})
	})
);

export const tableKetidakhadiranRapor = sqliteTable(
	'ketidakhadiran_rapor',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		semesterId: int()
			.references(() => tableSemester.id, { onDelete: 'cascade' })
			.notNull(),
		sakit: int(),
		izin: int(),
		alfa: int(),
		...audit
	},
	(table) => [
		uniqueIndex('ketidakhadiran_rapor_murid_semester_idx').on(table.muridId, table.semesterId)
	]
);

export const tableKetidakhadiranRaporRelations = relations(tableKetidakhadiranRapor, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableKetidakhadiranRapor.muridId],
		references: [tableMurid.id]
	}),
	semester: one(tableSemester, {
		fields: [tableKetidakhadiranRapor.semesterId],
		references: [tableSemester.id]
	})
}));

export const tableBellSettings = sqliteTable(
	'bell_settings',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.notNull()
			.references(() => tableSekolah.id),
		jamPelajaranMenit: int().notNull().default(35),
		durasiIstirahat: int().notNull().default(30),
		durasiUpacara: int().notNull().default(70),
		jamMulai: text().notNull().default('07:00'),
		isActive: int().notNull().default(0),
		...audit
	},
	(table) => [uniqueIndex('bell_settings_sekolah_idx').on(table.sekolahId)]
);

export const tableKegiatanCustom = sqliteTable(
	'kegiatan_custom',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.notNull()
			.references(() => tableSekolah.id),
		nama: text().notNull(),
		kode: text().notNull(),
		durasi: int(),
		soundFileName: text(),
		soundMimeType: text(),
		...audit
	},
	(table) => [uniqueIndex('kegiatan_custom_sekolah_kode_idx').on(table.sekolahId, table.kode)]
);

export const tableBellSounds = sqliteTable(
	'bell_sounds',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.notNull()
			.references(() => tableSekolah.id),
		tipe: text().notNull(),
		fileName: text().notNull(),
		mimeType: text().notNull().default('audio/mpeg'),
		ttsMessage: text(),
		...audit
	},
	(table) => [uniqueIndex('bell_sounds_sekolah_tipe_idx').on(table.sekolahId, table.tipe)]
);

export const tableUserFavorites = sqliteTable(
	'user_favorites',
	{
		id: int().primaryKey({ autoIncrement: true }),
		userId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		path: text().notNull(),
		title: text().notNull(),
		...audit
	},
	(table) => [
		unique().on(table.userId, table.path),
		index('user_favorites_user_idx').on(table.userId)
	]
);

export const tableUserFavoritesRelations = relations(tableUserFavorites, ({ one }) => ({
	user: one(tableAuthUser, {
		fields: [tableUserFavorites.userId],
		references: [tableAuthUser.id]
	})
}));

export const tableJurnalMengajar = sqliteTable(
	'jurnal_mengajar',
	{
		id: int().primaryKey({ autoIncrement: true }),
		authUserId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		tanggal: text().notNull(),
		jamPelajaran: text().notNull(),
		lingkupMateri: text().notNull(),
		tujuanPembelajaranId: int().references(() => tableTujuanPembelajaran.id, {
			onDelete: 'set null'
		}),
		catatan: text(),
		...audit
	},
	(table) => [index('jurnal_mengajar_auth_user_idx').on(table.authUserId)]
);

export const tableJurnalMengajarRelations = relations(tableJurnalMengajar, ({ one }) => ({
	authUser: one(tableAuthUser, {
		fields: [tableJurnalMengajar.authUserId],
		references: [tableAuthUser.id]
	}),
	kelas: one(tableKelas, {
		fields: [tableJurnalMengajar.kelasId],
		references: [tableKelas.id]
	}),
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableJurnalMengajar.mataPelajaranId],
		references: [tableMataPelajaran.id]
	}),
	tujuanPembelajaran: one(tableTujuanPembelajaran, {
		fields: [tableJurnalMengajar.tujuanPembelajaranId],
		references: [tableTujuanPembelajaran.id]
	})
}));

export const tableJadwalPelajaran = sqliteTable(
	'jadwal_pelajaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.notNull()
			.references(() => tableSekolah.id),
		hari: text().notNull(),
		jamKe: int().notNull(),
		kodeKegiatan: text().notNull(),
		kelasId: int()
			.notNull()
			.references(() => tableKelas.id),
		...audit
	},
	(table) => [
		uniqueIndex('jadwal_pelajaran_uniq_idx').on(
			table.sekolahId,
			table.hari,
			table.jamKe,
			table.kelasId
		)
	]
);

export const tablePresensiGuru = sqliteTable(
	'presensi_guru',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		tahunAjaranId: int()
			.references(() => tableTahunAjaran.id, { onDelete: 'cascade' })
			.notNull(),
		semesterId: int()
			.references(() => tableSemester.id, { onDelete: 'cascade' })
			.notNull(),
		authUserId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		tanggal: text().notNull(),
		status: text({ enum: ['hadir', 'izin', 'sakit', 'dinas_luar', 'cuti'] }).notNull(),
		// ISO timestamp saat presensi dicatat
		waktu: text()
			.$defaultFn(() => new Date().toISOString())
			.notNull(),
		tandaTangan: text(),
		keterangan: text(),
		...audit
	},
	(table) => [
		uniqueIndex('presensi_guru_sekolah_user_tanggal_idx').on(
			table.sekolahId,
			table.authUserId,
			table.tanggal
		),
		index('presensi_guru_sekolah_tanggal_idx').on(table.sekolahId, table.tanggal)
	]
);

export const tablePresensiGuruRelations = relations(tablePresensiGuru, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tablePresensiGuru.sekolahId],
		references: [tableSekolah.id]
	}),
	tahunAjaran: one(tableTahunAjaran, {
		fields: [tablePresensiGuru.tahunAjaranId],
		references: [tableTahunAjaran.id]
	}),
	semester: one(tableSemester, {
		fields: [tablePresensiGuru.semesterId],
		references: [tableSemester.id]
	}),
	authUser: one(tableAuthUser, {
		fields: [tablePresensiGuru.authUserId],
		references: [tableAuthUser.id]
	})
}));

export const tableBukuTamu = sqliteTable(
	'buku_tamu',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		tahunAjaranId: int().references(() => tableTahunAjaran.id, { onDelete: 'set null' }),
		semesterId: int().references(() => tableSemester.id, { onDelete: 'set null' }),
		nama: text().notNull(),
		asalInstansi: text().notNull(),
		nip: text(),
		keperluan: text().notNull(),
		pesanKesan: text(),
		tandaTangan: text(),
		...audit
	},
	(table) => [
		index('buku_tamu_sekolah_idx').on(table.sekolahId),
		index('buku_tamu_tanggal_idx').on(table.createdAt)
	]
);

export const tableBukuTamuSettings = sqliteTable(
	'buku_tamu_settings',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		// ponytail: plaintext on purpose — the guest-book gate is low-sensitivity and the
		// admin UI must display the active passkey. Upgrade path: encrypt at rest (or show
		// once at save) if the threat model changes.
		passkey: text(),
		passkeyHash: text(),
		passkeySalt: text(),
		unlockToken: text(),
		...audit
	},
	(table) => [unique().on(table.sekolahId)]
);

// Global AI settings (single row, not per-sekolah). Admin/kepala_sekolah set the
// Gemini API key via /pengaturan; the key is read server-side only, never sent to the client.
export const tableAiSettings = sqliteTable('ai_settings', {
	id: int().primaryKey({ autoIncrement: true }),
	provider: text({ enum: ['gemini'] })
		.default('gemini')
		.notNull(),
	apiKey: text().notNull(),
	model: text().default('gemini-3.6-flash').notNull(),
	baseUrl: text(),
	...audit
});

export const tableSppd = sqliteTable(
	'sppd',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		tahunAjaranId: int().references(() => tableTahunAjaran.id, { onDelete: 'set null' }),
		semesterId: int().references(() => tableSemester.id, { onDelete: 'set null' }),
		maksud: text().notNull(),
		nomorSuratTugas: text(),
		tanggalSuratTugas: text(),
		dasarSuratTugas: text(),
		alatAngkut: text(),
		tempatBerangkat: text(),
		tempatTujuan: text(),
		lamanya: text(),
		tanggalBerangkat: text().notNull(),
		tanggalKembali: text().notNull(),
		keteranganPengikut: text(),
		kodeRekening: text(),
		tingkatBiaya: text(),
		keteranganLain: text(),
		undanganFile: text(),
		...audit
	},
	(table) => [
		index('sppd_sekolah_idx').on(table.sekolahId),
		index('sppd_tanggal_berangkat_idx').on(table.tanggalBerangkat)
	]
);

export const tableSppdPegawai = sqliteTable(
	'sppd_pegawai',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sppdId: int()
			.references(() => tableSppd.id, { onDelete: 'cascade' })
			.notNull(),
		authUserId: int().references(() => tableAuthUser.id, { onDelete: 'set null' }),
		nama: text().notNull(),
		urutan: int().notNull().default(0),
		...audit
	},
	(table) => [
		index('sppd_pegawai_sppd_idx').on(table.sppdId),
		index('sppd_pegawai_user_idx').on(table.authUserId)
	]
);

export const tableSppdPengikut = sqliteTable(
	'sppd_pengikut',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sppdId: int()
			.references(() => tableSppd.id, { onDelete: 'cascade' })
			.notNull(),
		nama: text().notNull(),
		tempatLahir: text().notNull(),
		tanggalLahir: text().notNull(),
		...audit
	},
	(table) => [index('sppd_pengikut_sppd_idx').on(table.sppdId)]
);

export const tableSppdRelations = relations(tableSppd, ({ one, many }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableSppd.sekolahId],
		references: [tableSekolah.id]
	}),
	tahunAjaran: one(tableTahunAjaran, {
		fields: [tableSppd.tahunAjaranId],
		references: [tableTahunAjaran.id]
	}),
	semester: one(tableSemester, {
		fields: [tableSppd.semesterId],
		references: [tableSemester.id]
	}),
	pegawai: many(tableSppdPegawai),
	pengikut: many(tableSppdPengikut)
}));

export const tableSppdPegawaiRelations = relations(tableSppdPegawai, ({ one }) => ({
	sppd: one(tableSppd, {
		fields: [tableSppdPegawai.sppdId],
		references: [tableSppd.id]
	}),
	authUser: one(tableAuthUser, {
		fields: [tableSppdPegawai.authUserId],
		references: [tableAuthUser.id]
	})
}));

export const tableSppdPengikutRelations = relations(tableSppdPengikut, ({ one }) => ({
	sppd: one(tableSppd, {
		fields: [tableSppdPengikut.sppdId],
		references: [tableSppd.id]
	})
}));

export const tableDinasLuarPermohonan = sqliteTable(
	'dinas_luar_permohonan',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		authUserId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		nama: text().notNull(),
		maksud: text().notNull(),
		undanganFile: text(),
		...audit
	},
	(table) => [
		index('dinas_luar_permohonan_sekolah_idx').on(table.sekolahId),
		index('dinas_luar_permohonan_auth_user_idx').on(table.authUserId)
	]
);

export const tableDinasLuarPermohonanRelations = relations(tableDinasLuarPermohonan, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableDinasLuarPermohonan.sekolahId],
		references: [tableSekolah.id]
	}),
	authUser: one(tableAuthUser, {
		fields: [tableDinasLuarPermohonan.authUserId],
		references: [tableAuthUser.id]
	})
}));

export const tableDinasLuarBukti = sqliteTable(
	'dinas_luar_bukti',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sppdId: int()
			.references(() => tableSppd.id, { onDelete: 'cascade' })
			.notNull(),
		authUserId: int().references(() => tableAuthUser.id, { onDelete: 'set null' }),
		jenis: text({ enum: ['pdf', 'foto'] }).notNull(),
		namaFile: text().notNull(),
		...audit
	},
	(table) => [
		index('dinas_luar_bukti_sppd_idx').on(table.sppdId),
		index('dinas_luar_bukti_auth_user_idx').on(table.authUserId)
	]
);

export const tableDinasLuarBuktiRelations = relations(tableDinasLuarBukti, ({ one }) => ({
	sppd: one(tableSppd, {
		fields: [tableDinasLuarBukti.sppdId],
		references: [tableSppd.id]
	}),
	authUser: one(tableAuthUser, {
		fields: [tableDinasLuarBukti.authUserId],
		references: [tableAuthUser.id]
	})
}));

export const tableAppMeta = sqliteTable('app_meta', {
	key: text().primaryKey(),
	value: text().notNull(),
	...audit
});

// Kredensial WebService Dapodik desktop per sekolah (Bearer token, lihat docs/erapor.md §5.2).
export const tableDapodikSettings = sqliteTable(
	'dapodik_settings',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		// Base URL WebService Dapodik, mis. http://192.168.8.114:5774/WebService
		url: text().notNull(),
		token: text().notNull(),
		npsn: text(),
		semesterIdDapodikTerakhir: text(),
		lastSyncAt: text(),
		...audit
	},
	(table) => [unique().on(table.sekolahId)]
);

export const tableDapodikSettingsRelations = relations(tableDapodikSettings, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableDapodikSettings.sekolahId],
		references: [tableSekolah.id]
	})
}));

// Konfigurasi integrasi API ScholarGate (SMAGE ID) per sekolah (diatur via UI Pengaturan dan disimpan di DB)
export const tableScholargateSettings = sqliteTable(
	'scholargate_settings',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		baseUrl: text(),
		apiKey: text(),
		referer: text(),
		...audit
	},
	(table) => [unique().on(table.sekolahId)]
);

export const tableScholargateSettingsRelations = relations(tableScholargateSettings, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableScholargateSettings.sekolahId],
		references: [tableSekolah.id]
	})
}));

/**
 * Referensi mata pelajaran nasional Dapodik (endpoint getMataPelajaran).
 * Primary key = ID referensi Dapodik (mis. 400200000 = "Guru Kelas SD/MI/SLB") sehingga
 * mapel lokal yang dipetakan ke ID ini bisa dirujuk saat posting nilai balik ke Dapodik.
 */
export const tableDapodikMataPelajaran = sqliteTable('dapodik_mata_pelajaran', {
	mataPelajaranId: int().primaryKey(),
	nama: text().notNull(),
	jurusanId: text(),
	pilihanSekolah: int({ mode: 'boolean' }).default(false).notNull(),
	pilihanBuku: int({ mode: 'boolean' }).default(false).notNull(),
	pilihanKepengawasan: int({ mode: 'boolean' }).default(false).notNull(),
	pilihanEvaluasi: int({ mode: 'boolean' }).default(false).notNull(),
	...audit
});

/**
 * Cermin pembelajaran Dapodik per rombel (nested pada getRombonganBelajar).
 * Tidak otomatis menjadi baris mata_pelajaran — dipakai sebagai daftar pilihan
 * nama mapel (sesuai rombel kelasnya) pada form "Tambah Mata Pelajaran".
 */
export const tableDapodikPembelajaran = sqliteTable(
	'dapodik_pembelajaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		pembelajaranId: text().notNull(),
		// ID referensi dapodik_mata_pelajaran (bila ada).
		mataPelajaranId: text(),
		nama: text().notNull(),
		...audit
	},
	// Komposit: satu pembelajaran rombel pilihan bisa dipakai lintas kelas.
	(table) => [unique().on(table.kelasId, table.pembelajaranId)]
);

/**
 * Konfigurasi bobot persentase Formatif vs Sumatif per mata pelajaran.
 * Berdiri sendiri agar tidak mengotori tabel bawaan Rapkumer maupun Dapodik.
 */
export const tableBobotNilaiAkhirMapel = sqliteTable(
	'bobot_nilai_akhir_mapel',
	{
		id: int().primaryKey({ autoIncrement: true }),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		bobotFormatif: int().default(30).notNull(),
		bobotSumatif: int().default(70).notNull(),
		...audit
	},
	(table) => [unique().on(table.mataPelajaranId)]
);

export const tableBobotNilaiAkhirMapelRelations = relations(
	tableBobotNilaiAkhirMapel,
	({ one }) => ({
		mataPelajaran: one(tableMataPelajaran, {
			fields: [tableBobotNilaiAkhirMapel.mataPelajaranId],
			references: [tableMataPelajaran.id]
		})
	})
);

/**
 * Nilai Akhir gabungan resmi (Formatif + Sumatif berbobot) per murid per mata pelajaran.
 * Menyimpan snapshot skor saat dikunci, rincian capaian TP, dan status penguncian.
 */
export const tableNilaiAkhirMapel = sqliteTable(
	'nilai_akhir_mapel',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		nilaiFormatif: real(),
		nilaiSumatif: real(),
		bobotFormatif: int().notNull(),
		bobotSumatif: int().notNull(),
		nilaiAkhir: real().notNull(),
		capaianTp: text(), // JSON Array: [{ tpId, kode, deskripsi, skor, status: 'T' | 'R' }]
		status: text().default('terkunci').notNull(),
		dikunciPada: text(),
		dikunciOlehId: int().references(() => tableAuthUser.id, { onDelete: 'set null' }),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.mataPelajaranId),
		index('idx_nilai_akhir_mapel_lookup').on(table.mataPelajaranId, table.muridId),
		index('idx_nilai_akhir_mapel_murid').on(table.muridId)
	]
);

export const tableNilaiAkhirMapelRelations = relations(tableNilaiAkhirMapel, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableNilaiAkhirMapel.muridId],
		references: [tableMurid.id]
	}),
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableNilaiAkhirMapel.mataPelajaranId],
		references: [tableMataPelajaran.id]
	}),
	dikunciOleh: one(tableAuthUser, {
		fields: [tableNilaiAkhirMapel.dikunciOlehId],
		references: [tableAuthUser.id]
	})
}));

/**
 * ============================================================================
 * MODUL RAPOR SISIPAN TENGAH SEMESTER (STS / PTS)
 * ============================================================================
 */

export type RtsKomponenFormatifItem = {
	kode: string;
	nama: string;
};

export type RtsKomponenSumatifItem = {
	kode: string;
	lingkupMateri: string;
	tpDeskripsi: string;
	tpId?: number;
};

/**
 * Konfigurasi Asesmen Tengah Semester per Kelas dan Mata Pelajaran
 */
export const tableRtsMapelSetup = sqliteTable(
	'rts_mapel_setup',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		komponenFormatif: text({ mode: 'json' }).$type<RtsKomponenFormatifItem[]>().notNull(),
		komponenSumatif: text({ mode: 'json' }).$type<RtsKomponenSumatifItem[]>().notNull(),
		adaStsTes: int({ mode: 'boolean' }).default(true).notNull(),
		adaStsNonTes: int({ mode: 'boolean' }).default(false).notNull(),
		bobotSumatifTp: real().default(70),
		bobotSts: real().default(30),
		...audit
	},
	(table) => [
		unique().on(table.kelasId, table.mataPelajaranId),
		index('rts_setup_kelas_mapel_idx').on(table.kelasId, table.mataPelajaranId)
	]
);

export const tableRtsMapelSetupRelations = relations(tableRtsMapelSetup, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableRtsMapelSetup.sekolahId],
		references: [tableSekolah.id]
	}),
	kelas: one(tableKelas, {
		fields: [tableRtsMapelSetup.kelasId],
		references: [tableKelas.id]
	}),
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableRtsMapelSetup.mataPelajaranId],
		references: [tableMataPelajaran.id]
	})
}));

/**
 * Data Nilai Tengah Semester Siswa per Mata Pelajaran
 */
export const tableRtsNilaiSiswa = sqliteTable(
	'rts_nilai_siswa',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		nilaiFormatif: text({ mode: 'json' }).$type<Record<string, number | null>>(),
		rataFormatif: real(),
		nilaiSumatif: text({ mode: 'json' }).$type<Record<string, number | null>>(),
		rataSumatifTp: real(),
		stsTes: real(),
		stsNonTes: real(),
		nilaiSts: real(),
		nilaiAkhirRts: real(),
		catatanGuru: text(),
		...audit
	},
	(table) => [
		unique().on(table.kelasId, table.mataPelajaranId, table.muridId),
		index('rts_nilai_murid_idx').on(table.muridId),
		index('rts_nilai_kelas_mapel_idx').on(table.kelasId, table.mataPelajaranId)
	]
);

export const tableRtsNilaiSiswaRelations = relations(tableRtsNilaiSiswa, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableRtsNilaiSiswa.sekolahId],
		references: [tableSekolah.id]
	}),
	kelas: one(tableKelas, {
		fields: [tableRtsNilaiSiswa.kelasId],
		references: [tableKelas.id]
	}),
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableRtsNilaiSiswa.mataPelajaranId],
		references: [tableMataPelajaran.id]
	}),
	murid: one(tableMurid, {
		fields: [tableRtsNilaiSiswa.muridId],
		references: [tableMurid.id]
	})
}));

/**
 * Catatan Wali Kelas & Presensi Tengah Semester
 */
export const tableRtsCatatanWali = sqliteTable(
	'rts_catatan_wali',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		catatanWali: text(),
		sakit: int(),
		izin: int(),
		alfa: int(),
		jumlahPelanggaran: int().default(0),
		poinPelanggaran: int().default(0),
		akasViolationsSyncedAt: text(),
		...audit
	},
	(table) => [
		unique().on(table.kelasId, table.muridId),
		index('rts_catatan_wali_murid_idx').on(table.muridId)
	]
);

export const tableRtsCatatanWaliRelations = relations(tableRtsCatatanWali, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableRtsCatatanWali.sekolahId],
		references: [tableSekolah.id]
	}),
	kelas: one(tableKelas, {
		fields: [tableRtsCatatanWali.kelasId],
		references: [tableKelas.id]
	}),
	murid: one(tableMurid, {
		fields: [tableRtsCatatanWali.muridId],
		references: [tableMurid.id]
	})
}));

/**
 * Pengaturan koneksi Bridge REST API e-Rapor SMA per sekolah
 */
export const tableEraporConfig = sqliteTable('erapor_config', {
	id: int().primaryKey({ autoIncrement: true }),
	sekolahId: int()
		.references(() => tableSekolah.id, { onDelete: 'cascade' })
		.notNull()
		.unique(),
	apiUrl: text().notNull().default(''),
	apiKey: text().notNull().default(''),
	activeSemesterId: text(),
	timeoutMs: int().notNull().default(30000),
	...audit
});

/**
 * Pemetaan Rombel/Kelas SIAKAD -> e-Rapor SMA
 */
export const tableEraporMapRombel = sqliteTable(
	'erapor_map_rombel',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		siakadKelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		eraporRombelId: text().notNull(),
		eraporNmKelas: text(),
		semesterId: text().notNull(),
		...audit
	},
	(table) => [
		unique().on(table.sekolahId, table.siakadKelasId, table.semesterId),
		index('erapor_map_rombel_sekolah_idx').on(table.sekolahId, table.semesterId)
	]
);

/**
 * Pemetaan Mata Pelajaran SIAKAD (berdasarkan nama mapel sekolah) -> e-Rapor SMA
 */
export const tableEraporMapMapel = sqliteTable(
	'erapor_map_mapel',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		siakadMapelNama: text().notNull(),
		eraporMapelId: text().notNull(),
		eraporNmMapel: text(),
		...audit
	},
	(table) => [
		unique().on(table.sekolahId, table.siakadMapelNama),
		index('erapor_map_mapel_sekolah_idx').on(table.sekolahId)
	]
);

/**
 * Pemetaan Kegiatan Kokurikuler & Subdimensi P5 SIAKAD -> e-Rapor SMA
 */
export const tableEraporMapKokurikuler = sqliteTable(
	'erapor_map_kokurikuler',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		siakadKode: text().notNull(),
		eraporKelompokId: text().notNull().default(''),
		eraporKegiatanId: text(),
		eraporKegiatanNama: text(),
		dimensiMap: text({ mode: 'json' }).$type<Record<string, string>>(),
		semesterId: text().notNull(),
		...audit
	},
	(table) => [
		unique().on(table.sekolahId, table.siakadKode, table.semesterId),
		index('erapor_map_kokurikuler_sekolah_idx').on(table.sekolahId, table.semesterId)
	]
);

/**
 * Riwayat & Log Sinkronisasi Bridge REST API e-Rapor SMA
 */
export const tableEraporSyncLogs = sqliteTable(
	'erapor_sync_logs',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		syncType: text().notNull(),
		targetInfo: text(),
		totalData: int().notNull().default(0),
		totalSuccess: int().notNull().default(0),
		totalFailed: int().notNull().default(0),
		requestPayload: text(),
		responseBody: text(),
		status: text().notNull(),
		executedBy: text(),
		...audit
	},
	(table) => [index('erapor_sync_logs_sekolah_idx').on(table.sekolahId)]
);

/**
 * Cache deskripsi gabungan AI & manual untuk Mapel Gabungan Kelas X (IPA & IPS)
 */
export const tableEraporMapelGabungCache = sqliteTable(
	'erapor_mapel_gabung_cache',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		eraporMapelId: int().notNull(),
		semesterId: text().notNull(),
		nilaiRataRata: real(),
		deskripsi: text().notNull(),
		sumber: text().notNull().default('ai'),
		lastSyncedAt: text(),
		...audit
	},
	(table) => [
		unique().on(table.sekolahId, table.muridId, table.eraporMapelId, table.semesterId),
		index('erapor_mapel_gabung_lookup_idx').on(
			table.sekolahId,
			table.semesterId,
			table.eraporMapelId
		)
	]
);

/**
 * Template deskripsi per rentang nilai untuk Mapel Gabungan Kelas X (hemat token AI)
 */
export const tableEraporMapelGabungTemplates = sqliteTable(
	'erapor_mapel_gabung_templates',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		eraporMapelId: int().notNull(),
		semesterId: text().notNull(),
		minSangatBaik: real().notNull().default(88),
		minBaik: real().notNull().default(80),
		minCukup: real().notNull().default(70),
		templateSangatBaik: text().notNull().default(''),
		templateBaik: text().notNull().default(''),
		templateCukup: text().notNull().default(''),
		templatePerluPendampingan: text().notNull().default(''),
		...audit
	},
	(table) => [unique().on(table.sekolahId, table.eraporMapelId, table.semesterId)]
);

/**
 * Pengaturan koneksi API Rekap Nilai SIMJAR per sekolah
 */
export const tableSimjarSettings = sqliteTable('simjar_settings', {
	id: int().primaryKey({ autoIncrement: true }),
	sekolahId: int()
		.references(() => tableSekolah.id, { onDelete: 'cascade' })
		.notNull()
		.unique(),
	baseUrl: text().notNull().default(''),
	apiToken: text().notNull().default(''),
	lastSyncAt: text(),
	lastJenisUjianId: text(),
	...audit
});

/**
 * Tabel staging nilai hasil ujian dari SIMJAR (Sesi 1 + Sesi 2 menyatu per jenis_ujian_id, nisn, mapel_id)
 */
export const tableSimjarNilaiStaging = sqliteTable(
	'simjar_nilai_staging',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		jenisUjianId: text().notNull(),
		jenisUjianKode: text(),
		jenisUjianNama: text(),
		ujianId: text(),
		namaUjian: text(),
		pesertaId: text(),
		nisn: text().notNull(),
		noPeserta: text(),
		username: text(),
		namaPeserta: text().notNull(),
		tingkat: text(),
		kelas: text(),
		sesi: text(),
		mapelId: text().notNull(),
		kodeMapel: text(),
		namaMapel: text(),
		status: text(),
		nilaiPg: real().default(0),
		nilaiEsai: real().default(0),
		nilaiTotal: real().default(0),
		soalBenar: int().default(0),
		soalSalah: int().default(0),
		kosong: int().default(0),
		waktuMulai: text(),
		waktuSelesai: text(),
		simjarUpdatedAt: text(),
		...audit
	},
	(table) => [
		unique().on(table.sekolahId, table.jenisUjianId, table.nisn, table.mapelId),
		index('simjar_staging_sekolah_kelas_idx').on(table.sekolahId, table.tingkat, table.kelas),
		index('simjar_staging_sekolah_mapel_idx').on(table.sekolahId, table.kodeMapel)
	]
);
