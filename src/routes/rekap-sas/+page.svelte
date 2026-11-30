<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';

	let { data } = $props();

	let searchQuery = $state('');
	let showSettings = $state(false);
	let viewMode = $state<'per_mapel' | 'matrix'>('per_mapel');

	// Admin SIMJAR settings state
	// svelte-ignore state_referenced_locally
	let baseUrl = $state(data.simjarConfig.baseUrl || '');
	// svelte-ignore state_referenced_locally
	let apiTokenInput = $state(data.simjarConfig.maskedToken || '');
	let showToken = $state(false);
	let testing = $state(false);
	let savingSettings = $state(false);
	let syncing = $state(false);
	let applying = $state(false);

	// Sync parameters
	// svelte-ignore state_referenced_locally
	let syncJenisUjianId = $state(data.selectedJenisUjianId || '');
	let syncTingkat = $state('');
	let masterJenisUjian = $state<Array<{ id: string; kode?: string; nama: string }>>([]);
	let masterTingkat = $state<Array<{ id: string; nama: string }>>([]);

	function navigateWithParams(next: Record<string, string | number | null>) {
		const params = new URLSearchParams();
		const kelasId = next.kelasId !== undefined ? next.kelasId : data.selectedKelasId;
		const mapelId = next.mapelId !== undefined ? next.mapelId : data.selectedMapelId;
		const jenisUjianId =
			next.jenisUjianId !== undefined ? next.jenisUjianId : data.selectedJenisUjianId;
		const simjarMapelId =
			next.simjarMapelId !== undefined ? next.simjarMapelId : data.selectedSimjarMapelId;

		if (kelasId) params.set('kelasId', String(kelasId));
		if (mapelId) params.set('mapelId', String(mapelId));
		if (jenisUjianId) params.set('jenisUjianId', String(jenisUjianId));
		if (simjarMapelId) params.set('simjarMapelId', String(simjarMapelId));

		void goto(resolve(`/rekap-sas?${params.toString()}` as '/rekap-sas'));
	}

	async function handleTestConnection() {
		testing = true;
		try {
			const res = await fetch('/api/simjar/test', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ baseUrl, apiToken: apiTokenInput })
			});
			const json = await res.json();
			if (json.master?.jenis_ujian) masterJenisUjian = json.master.jenis_ujian;
			if (json.master?.tingkat) masterTingkat = json.master.tingkat;
			toast(json.message || 'Gagal menguji koneksi SIMJAR.', json.success ? 'success' : 'error');
		} catch (err: unknown) {
			toast(err instanceof Error ? err.message : String(err), 'error');
		} finally {
			testing = false;
		}
	}

	async function handleSaveSettings() {
		savingSettings = true;
		try {
			const res = await fetch('/api/simjar/settings', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ baseUrl, apiToken: apiTokenInput })
			});
			const json = await res.json();
			if (!res.ok) throw new Error(json.error || 'Gagal menyimpan pengaturan.');
			if (json.baseUrl) baseUrl = json.baseUrl;
			if (json.maskedToken) apiTokenInput = json.maskedToken;
			toast(json.message, 'success');
			await invalidateAll();
		} catch (err: unknown) {
			toast(err instanceof Error ? err.message : String(err), 'error');
		} finally {
			savingSettings = false;
		}
	}

	async function handleSync(fullSync: boolean) {
		syncing = true;
		try {
			const res = await fetch('/api/simjar/sync', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					jenisUjianId: syncJenisUjianId || undefined,
					tingkat: syncTingkat || undefined,
					status: 'selesai',
					fullSync
				})
			});
			const json = await res.json();
			if (!res.ok) throw new Error(json.error || 'Gagal menarik data SIMJAR.');
			toast(json.message, 'success');
			await invalidateAll();
		} catch (err: unknown) {
			toast(err instanceof Error ? err.message : String(err), 'error');
		} finally {
			syncing = false;
		}
	}

	async function handleApplyToSumatif() {
		if (
			!data.selectedKelasId ||
			!data.selectedMapelId ||
			!data.selectedJenisUjianId ||
			!data.selectedSimjarMapelId
		) {
			toast('Pilih kelas, mapel, dan hasil SIMJAR terlebih dahulu.', 'warning');
			return;
		}
		if (
			!confirm(
				'Terapkan nilai Total SAS dari SIMJAR ke kolom SAS pada Asesmen Sumatif untuk kelas dan mapel ini?'
			)
		) {
			return;
		}
		applying = true;
		try {
			const res = await fetch('/api/simjar/apply-sumatif', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					kelasId: data.selectedKelasId,
					mataPelajaranId: data.selectedMapelId,
					jenisUjianId: data.selectedJenisUjianId,
					simjarMapelKey: data.selectedSimjarMapelId
				})
			});
			const json = await res.json();
			if (!res.ok) throw new Error(json.error || 'Gagal menerapkan nilai.');
			toast(json.message, 'success');
		} catch (err: unknown) {
			toast(err instanceof Error ? err.message : String(err), 'error');
		} finally {
			applying = false;
		}
	}

	function exportCsv() {
		const headers = [
			'No',
			'NISN',
			'Nama Murid',
			'Sesi',
			'Status',
			'PG',
			'Esai',
			'Nilai Total',
			'Benar',
			'Salah',
			'Kosong',
			'Waktu Selesai'
		];
		const lines = [headers.join(',')];
		for (const r of filteredRows) {
			const vals = [
				r.no,
				`"${r.nisn}"`,
				`"${r.nama.replace(/"/g, '""')}"`,
				`"${r.sesi ?? ''}"`,
				`"${r.status ?? ''}"`,
				r.nilaiPg ?? '',
				r.nilaiEsai ?? '',
				r.nilaiTotal ?? '',
				r.soalBenar ?? '',
				r.soalSalah ?? '',
				r.kosong ?? '',
				`"${r.waktuSelesai ?? ''}"`
			];
			lines.push(vals.join(','));
		}
		const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `rekap-sas-${data.selectedKelasId ?? 'kelas'}.csv`;
		a.click();
		URL.revokeObjectURL(url);
	}

	const filteredRows = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		if (!q) return data.rows;
		return data.rows.filter(
			(r) => r.nama.toLowerCase().includes(q) || r.nisn.toLowerCase().includes(q)
		);
	});

	const filledCount = $derived(data.rows.filter((r) => r.nilaiTotal !== null).length);
</script>

<div class="space-y-4">
	<!-- HEADER -->
	<div class="card bg-base-100 border-base-200 rounded-xl border p-4 shadow-xs">
		<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div>
				<h1 class="text-xl font-bold">Rekap Nilai SAS (SIMJAR)</h1>
				<p class="text-base-content/70 text-xs">
					Hasil Sumatif Akhir Semester dari SIMJAR (Sesi 1 & Sesi 2 tergabung otomatis). Guru hanya
					melihat kelas dan mata pelajaran yang diampu.
				</p>
			</div>

			{#if data.isAdmin}
				<div class="flex flex-wrap items-center gap-2">
					<button
						type="button"
						class="btn btn-xs sm:btn-sm btn-outline"
						onclick={() => (showSettings = !showSettings)}
					>
						<Icon name="gear" class="h-4 w-4" />
						Pengaturan SIMJAR
					</button>
					<button
						type="button"
						class="btn btn-xs sm:btn-sm btn-primary"
						disabled={syncing || !data.simjarConfig.configured}
						onclick={() => handleSync(false)}
					>
						{#if syncing}
							<span class="loading loading-spinner loading-xs"></span>
						{:else}
							<Icon name="repeat" class="h-4 w-4" />
						{/if}
						Tarik Inkremental
					</button>
					<button
						type="button"
						class="btn btn-xs sm:btn-sm btn-soft btn-secondary"
						disabled={syncing || !data.simjarConfig.configured}
						onclick={() => handleSync(true)}
					>
						Tarik Penuh
					</button>
				</div>
			{/if}
		</div>

		{#if data.isAdmin}
			<div class="text-base-content/60 mt-2 flex flex-wrap gap-3 text-[11px]">
				<span>
					Status:
					<strong class={data.simjarConfig.configured ? 'text-success' : 'text-warning'}>
						{data.simjarConfig.configured ? 'Terkonfigurasi' : 'Belum Dikonfigurasi'}
					</strong>
				</span>
				<span>Data staging lokal: <strong>{data.totalStagingRows}</strong> baris</span>
				<span>
					Sinkronisasi terakhir: <strong>{data.simjarConfig.lastSyncAt ?? 'Belum pernah'}</strong>
				</span>
			</div>
		{/if}
	</div>

	<!-- PANEL PENGATURAN & TARIK ADMIN -->
	{#if data.isAdmin && showSettings}
		<div class="card bg-base-100 border-base-200 space-y-4 rounded-xl border p-4 shadow-xs">
			<h2 class="text-sm font-bold">Pengaturan Koneksi API SIMJAR</h2>
			<div class="grid grid-cols-1 gap-3 md:grid-cols-2">
				<label class="form-control w-full">
					<span class="label-text mb-1 text-xs font-semibold">Base URL SIMJAR</span>
					<input
						type="url"
						class="input input-bordered input-sm w-full"
						placeholder="https://simjar.ppti.me"
						bind:value={baseUrl}
					/>
				</label>

				<label class="form-control w-full">
					<span class="label-text mb-1 text-xs font-semibold">API Token Sinkronisasi</span>
					<div class="join w-full">
						<input
							type={showToken ? 'text' : 'password'}
							class="input input-bordered input-sm join-item w-full font-mono"
							placeholder="Token dari Pengaturan Sekolah SIMJAR"
							bind:value={apiTokenInput}
						/>
						<button
							type="button"
							class="btn btn-sm btn-ghost join-item border-base-300 border"
							onclick={() => (showToken = !showToken)}
						>
							<Icon name={showToken ? 'eye-off' : 'eye'} class="h-4 w-4" />
						</button>
					</div>
				</label>

				{#if masterJenisUjian.length > 0 || data.jenisUjianList.length > 0}
					<label class="form-control w-full">
						<span class="label-text mb-1 text-xs font-semibold">Filter Jenis Ujian saat Tarik</span>
						<select class="select select-bordered select-sm w-full" bind:value={syncJenisUjianId}>
							<option value="">Semua Jenis Ujian</option>
							{#each masterJenisUjian.length > 0 ? masterJenisUjian : data.jenisUjianList as j (j.id)}
								<option value={j.id}>{j.nama}</option>
							{/each}
						</select>
					</label>
				{/if}

				{#if masterTingkat.length > 0}
					<label class="form-control w-full">
						<span class="label-text mb-1 text-xs font-semibold">Filter Tingkat saat Tarik</span>
						<select class="select select-bordered select-sm w-full" bind:value={syncTingkat}>
							<option value="">Semua Tingkat (X, XI, XII)</option>
							{#each masterTingkat as t (t.id)}
								<option value={t.nama}>{t.nama}</option>
							{/each}
						</select>
					</label>
				{/if}
			</div>

			<div class="flex flex-wrap gap-2">
				<button
					type="button"
					class="btn btn-xs sm:btn-sm btn-outline btn-info"
					disabled={testing}
					onclick={handleTestConnection}
				>
					{#if testing}
						<span class="loading loading-spinner loading-xs"></span>
					{/if}
					Tes Koneksi
				</button>
				<button
					type="button"
					class="btn btn-xs sm:btn-sm btn-primary"
					disabled={savingSettings}
					onclick={handleSaveSettings}
				>
					Simpan Pengaturan
				</button>
			</div>
		</div>
	{/if}

	<!-- FILTER TAMPILAN -->
	<div class="card bg-base-100 border-base-200 space-y-3 rounded-xl border p-4 shadow-xs">
		<div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
			<label class="form-control w-full">
				<span class="label-text mb-1 text-xs font-semibold">Kelas</span>
				<select
					class="select select-bordered select-sm w-full"
					value={data.selectedKelasId ?? ''}
					onchange={(e) =>
						navigateWithParams({ kelasId: Number(e.currentTarget.value), mapelId: null })}
				>
					{#each data.kelasList as k (k.id)}
						<option value={k.id}>{k.nama} {k.fase ? `(${k.fase})` : ''}</option>
					{/each}
				</select>
			</label>

			<label class="form-control w-full">
				<span class="label-text mb-1 text-xs font-semibold">Mata Pelajaran (SIAKAD)</span>
				<select
					class="select select-bordered select-sm w-full"
					value={data.selectedMapelId ?? ''}
					onchange={(e) =>
						navigateWithParams({
							mapelId: Number(e.currentTarget.value),
							simjarMapelId: ''
						})}
				>
					{#each data.mapelList as m (m.id)}
						<option value={m.id}>{m.kode ? `[${m.kode}] ` : ''}{m.nama}</option>
					{:else}
						<option value="">Tidak ada mapel yang diampu</option>
					{/each}
				</select>
			</label>

			<label class="form-control w-full">
				<span class="label-text mb-1 text-xs font-semibold">Jenis Ujian SIMJAR</span>
				<select
					class="select select-bordered select-sm w-full"
					value={data.selectedJenisUjianId}
					onchange={(e) => navigateWithParams({ jenisUjianId: e.currentTarget.value })}
				>
					{#each data.jenisUjianList as j (j.id)}
						<option value={j.id}>{j.nama}</option>
					{:else}
						<option value="">Belum ada data SIMJAR</option>
					{/each}
				</select>
			</label>

			<label class="form-control w-full">
				<span class="label-text mb-1 text-xs font-semibold">Mapel Sumber SIMJAR</span>
				<select
					class="select select-bordered select-sm w-full"
					value={data.selectedSimjarMapelId}
					onchange={(e) => navigateWithParams({ simjarMapelId: e.currentTarget.value })}
				>
					<option value="">-- Pilih Mapel SIMJAR --</option>
					{#each data.simjarMapelList as sm (sm.mapelId)}
						<option value={sm.mapelId}>
							{sm.kodeMapel ? `[${sm.kodeMapel}] ` : ''}{sm.namaMapel}
						</option>
					{/each}
				</select>
			</label>
		</div>

		<div
			class="flex flex-col gap-2 border-t border-base-200 pt-3 sm:flex-row sm:items-center sm:justify-between"
		>
			<div class="flex items-center gap-2">
				<input
					type="text"
					class="input input-bordered input-xs sm:input-sm w-full sm:w-64"
					placeholder="Cari nama murid / NISN..."
					bind:value={searchQuery}
				/>
				<span class="text-base-content/60 text-xs whitespace-nowrap">
					{filledCount} / {data.rows.length} ada nilai
				</span>
			</div>

			<div class="flex flex-wrap gap-2">
				<div class="join">
					<button
						type="button"
						class="btn btn-xs sm:btn-sm join-item {viewMode === 'per_mapel'
							? 'btn-primary'
							: 'btn-ghost bg-base-200'}"
						onclick={() => (viewMode = 'per_mapel')}
					>
						Per Mapel
					</button>
					<button
						type="button"
						class="btn btn-xs sm:btn-sm join-item {viewMode === 'matrix'
							? 'btn-primary'
							: 'btn-ghost bg-base-200'}"
						onclick={() => (viewMode = 'matrix')}
					>
						Matriks Kelas
					</button>
				</div>
				<button
					type="button"
					class="btn btn-xs sm:btn-sm btn-outline"
					disabled={filteredRows.length === 0}
					onclick={exportCsv}
				>
					<Icon name="download" class="h-4 w-4" />
					Unduh CSV/Excel
				</button>
				<button
					type="button"
					class="btn btn-xs sm:btn-sm btn-success text-white"
					disabled={applying || filledCount === 0 || !data.selectedMapelId}
					onclick={handleApplyToSumatif}
				>
					{#if applying}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Icon name="check" class="h-4 w-4" />
					{/if}
					Terapkan ke Asesmen Sumatif
				</button>
			</div>
		</div>
	</div>

	<!-- TABEL NILAI SAS -->
	<div class="card bg-base-100 border-base-200 overflow-x-auto rounded-xl border p-4 shadow-xs">
		{#if viewMode === 'matrix'}
			<table class="table-xs table">
				<thead>
					<tr>
						<th>No</th>
						<th>NISN</th>
						<th>Nama Murid</th>
						{#each data.matrixColumns as col (col.id)}
							<th class="text-center" title={col.nama}>
								{col.kode || col.nama}
							</th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each data.matrixRows.filter((r) => {
						const q = searchQuery.trim().toLowerCase();
						return !q || r.nama.toLowerCase().includes(q) || r.nisn.toLowerCase().includes(q);
					}) as row (row.muridId)}
						<tr>
							<td>{row.no}</td>
							<td class="font-mono">{row.nisn || '-'}</td>
							<td class="font-medium whitespace-nowrap">{row.nama}</td>
							{#each data.matrixColumns as col (col.id)}
								<td class="text-center font-semibold">
									{row.scores[col.id] ?? '-'}
								</td>
							{/each}
						</tr>
					{:else}
						<tr>
							<td
								colspan={3 + data.matrixColumns.length}
								class="py-8 text-center italic opacity-60"
							>
								Tidak ada data murid untuk matriks ini.
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{:else}
			<table class="table-xs sm:table-sm table">
				<thead>
					<tr>
						<th>No</th>
						<th>NISN</th>
						<th>Nama Murid</th>
						<th>Sesi</th>
						<th>Status</th>
						<th class="text-right">PG</th>
						<th class="text-right">Esai</th>
						<th class="text-right">Nilai Total</th>
						<th class="text-center">B / S / K</th>
						<th>Selesai</th>
					</tr>
				</thead>
				<tbody>
					{#each filteredRows as row (row.muridId)}
						<tr>
							<td>{row.no}</td>
							<td class="font-mono">{row.nisn || '-'}</td>
							<td class="font-medium">{row.nama}</td>
							<td>{row.sesi ?? '-'}</td>
							<td>
								{#if row.status === 'selesai'}
									<span class="badge badge-xs badge-success text-white">Selesai</span>
								{:else if row.status}
									<span class="badge badge-xs badge-warning">{row.status}</span>
								{:else}
									<span class="badge badge-xs badge-ghost">Belum Ada</span>
								{/if}
							</td>
							<td class="text-right">{row.nilaiPg ?? '-'}</td>
							<td class="text-right">{row.nilaiEsai ?? '-'}</td>
							<td class="text-right font-bold text-primary">{row.nilaiTotal ?? '-'}</td>
							<td class="text-center font-mono text-xs">
								{#if row.soalBenar !== null}
									{row.soalBenar} / {row.soalSalah} / {row.kosong}
								{:else}
									-
								{/if}
							</td>
							<td class="text-xs whitespace-nowrap">{row.waktuSelesai ?? '-'}</td>
						</tr>
					{:else}
						<tr>
							<td colspan="10" class="py-8 text-center italic opacity-60">
								Tidak ada data murid atau belum ada nilai SAS yang cocok.
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}
	</div>
</div>
