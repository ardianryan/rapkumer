<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';

	let { data } = $props();

	let searchQuery = $state('');
	// svelte-ignore state_referenced_locally
	let activeTab = $state<'monitoring' | 'siswa'>(data.initialTab ?? 'monitoring');
	let monitoringFilter = $state<'all' | 'complete' | 'incomplete'>('all');
	let showTemplates = $state(true);
	let generatingTemplates = $state(false);
	let savingTemplates = $state(false);
	let applyingTemplates = $state(false);
	let preserveManual = $state(true);
	let generatingId = $state<number | null>(null);
	let savingId = $state<number | null>(null);
	let syncing = $state(false);
	let editedDesc = $state<Record<number, string>>({});

	// svelte-ignore state_referenced_locally
	let tplMinSangatBaik = $state(data.templates.minSangatBaik);
	// svelte-ignore state_referenced_locally
	let tplMinBaik = $state(data.templates.minBaik);
	// svelte-ignore state_referenced_locally
	let tplMinCukup = $state(data.templates.minCukup);
	// svelte-ignore state_referenced_locally
	let tplSangatBaik = $state(data.templates.sangatBaik);
	// svelte-ignore state_referenced_locally
	let tplBaik = $state(data.templates.baik);
	// svelte-ignore state_referenced_locally
	let tplCukup = $state(data.templates.cukup);
	// svelte-ignore state_referenced_locally
	let tplPerluPendampingan = $state(data.templates.perluPendampingan);

	$effect(() => {
		tplMinSangatBaik = data.templates.minSangatBaik;
		tplMinBaik = data.templates.minBaik;
		tplMinCukup = data.templates.minCukup;
		tplSangatBaik = data.templates.sangatBaik;
		tplBaik = data.templates.baik;
		tplCukup = data.templates.cukup;
		tplPerluPendampingan = data.templates.perluPendampingan;
	});

	function getDraftTemplates() {
		return {
			minSangatBaik: Number(tplMinSangatBaik) || 88,
			minBaik: Number(tplMinBaik) || 80,
			minCukup: Number(tplMinCukup) || 70,
			sangatBaik: tplSangatBaik,
			baik: tplBaik,
			cukup: tplCukup,
			perluPendampingan: tplPerluPendampingan
		};
	}

	function navigateFilters(
		nextGroupId: number,
		nextKelasId: number | null,
		nextTab: 'monitoring' | 'siswa' = activeTab
	) {
		const params = new URLSearchParams();
		params.set('group', String(nextGroupId));
		if (nextKelasId) params.set('kelasId', String(nextKelasId));
		if (nextTab === 'siswa') params.set('tab', 'siswa');
		activeTab = nextTab;
		void goto(resolve(`/erapor/mapel-gabung?${params.toString()}` as '/erapor/mapel-gabung'));
	}

	function getDescValue(muridId: number, fallback: string) {
		return editedDesc[muridId] !== undefined ? editedDesc[muridId] : fallback;
	}

	async function handleGenerateTemplates() {
		generatingTemplates = true;
		try {
			const res = await fetch('/api/erapor/mapel-gabung/generate-ai', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'generate_templates',
					eraporMapelId: data.selectedGroupId,
					semesterId: data.semesterId,
					templates: getDraftTemplates()
				})
			});
			const json = await res.json();
			if (!res.ok) throw new Error(json.error || 'Gagal generate template AI.');
			toast(json.message, 'success');
			await invalidateAll();
		} catch (err: unknown) {
			toast(err instanceof Error ? err.message : String(err), 'error');
		} finally {
			generatingTemplates = false;
		}
	}

	async function handleSaveTemplates() {
		savingTemplates = true;
		try {
			const res = await fetch('/api/erapor/mapel-gabung/generate-ai', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'save_templates',
					eraporMapelId: data.selectedGroupId,
					semesterId: data.semesterId,
					templates: getDraftTemplates()
				})
			});
			const json = await res.json();
			if (!res.ok) throw new Error(json.error || 'Gagal menyimpan template.');
			toast(json.message, 'success');
			await invalidateAll();
		} catch (err: unknown) {
			toast(err instanceof Error ? err.message : String(err), 'error');
		} finally {
			savingTemplates = false;
		}
	}

	async function handleApplyTemplates() {
		applyingTemplates = true;
		try {
			const res = await fetch('/api/erapor/mapel-gabung/generate-ai', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'apply_templates',
					eraporMapelId: data.selectedGroupId,
					semesterId: data.semesterId,
					kelasId: data.selectedKelasId,
					preserveManual,
					templates: getDraftTemplates()
				})
			});
			const json = await res.json();
			if (!res.ok) throw new Error(json.error || 'Gagal menerapkan template.');
			editedDesc = {};
			toast(json.message, 'success');
			await invalidateAll();
		} catch (err: unknown) {
			toast(err instanceof Error ? err.message : String(err), 'error');
		} finally {
			applyingTemplates = false;
		}
	}

	async function handleRegenerateOne(muridId: number) {
		generatingId = muridId;
		try {
			const res = await fetch('/api/erapor/mapel-gabung/generate-ai', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					eraporMapelId: data.selectedGroupId,
					semesterId: data.semesterId,
					kelasId: data.selectedKelasId,
					muridIds: [muridId],
					forceRegenerate: true
				})
			});
			const json = await res.json();
			if (!res.ok) throw new Error(json.error || 'Gagal generate ulang AI.');
			const next = { ...editedDesc };
			delete next[muridId];
			editedDesc = next;
			toast('Deskripsi AI berhasil diperbarui.', 'success');
			await invalidateAll();
		} catch (err: unknown) {
			toast(err instanceof Error ? err.message : String(err), 'error');
		} finally {
			generatingId = null;
		}
	}

	async function handleSaveManual(
		muridId: number,
		nilaiRataRata: number | null,
		currentDesc: string
	) {
		savingId = muridId;
		try {
			const res = await fetch('/api/erapor/mapel-gabung/save-description', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					muridId,
					eraporMapelId: data.selectedGroupId,
					semesterId: data.semesterId,
					nilaiRataRata,
					deskripsi: currentDesc
				})
			});
			const json = await res.json();
			if (!res.ok) throw new Error(json.error || 'Gagal menyimpan deskripsi.');
			const next = { ...editedDesc };
			delete next[muridId];
			editedDesc = next;
			toast('Deskripsi manual disimpan.', 'success');
			await invalidateAll();
		} catch (err: unknown) {
			toast(err instanceof Error ? err.message : String(err), 'error');
		} finally {
			savingId = null;
		}
	}

	async function handleSyncToErapor() {
		syncing = true;
		try {
			const res = await fetch('/api/erapor/mapel-gabung/sync', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					eraporMapelId: data.selectedGroupId,
					semesterId: data.semesterId,
					kelasId: data.selectedKelasId
				})
			});
			const json = await res.json();
			if (!res.ok) throw new Error(json.error || 'Gagal mengirim ke e-Rapor.');
			toast(
				`Sinkronisasi ${json.status}: ${json.totalSuccess}/${json.totalData} siswa berhasil dikirim ke e-Rapor.`,
				json.totalFailed === 0 ? 'success' : 'warning'
			);
			await invalidateAll();
		} catch (err: unknown) {
			toast(err instanceof Error ? err.message : String(err), 'error');
		} finally {
			syncing = false;
		}
	}

	const filteredRows = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		if (!q) return data.rows;
		return data.rows.filter(
			(r) =>
				r.nama.toLowerCase().includes(q) ||
				r.nisn.toLowerCase().includes(q) ||
				r.kelasNama.toLowerCase().includes(q)
		);
	});

	const missingScoresCount = $derived(data.rows.filter((r) => r.missingSubjects.length > 0).length);
	const readyToSyncCount = $derived(
		data.rows.filter((r) => r.nisn && r.nilaiRataRata !== null).length
	);

	const totalKelasMonitoring = $derived(data.monitoring.length);
	const totalKelasLengkap = $derived(data.monitoring.filter((m) => m.status === 'complete').length);
	const totalKelasBelumLengkap = $derived(totalKelasMonitoring - totalKelasLengkap);
	const monitoringPersentase = $derived(
		totalKelasMonitoring > 0 ? Math.round((totalKelasLengkap / totalKelasMonitoring) * 100) : 0
	);
	const filteredMonitoring = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		return data.monitoring.filter((item) => {
			if (monitoringFilter !== 'all' && item.status !== monitoringFilter) return false;
			if (!q) return true;
			return (
				item.kelasNama.toLowerCase().includes(q) ||
				item.mapelAsalStats.some(
					(s) =>
						s.namaMapel.toLowerCase().includes(q) || (s.guruNama ?? '').toLowerCase().includes(q)
				)
			);
		});
	});
</script>

<div class="space-y-4">
	<div class="flex flex-wrap items-center justify-between gap-2">
		<div class="tabs tabs-box bg-base-200/70 p-1">
			<button
				type="button"
				class="tab tab-sm gap-1.5 font-semibold {activeTab === 'monitoring'
					? 'tab-active bg-base-100 shadow-xs'
					: ''}"
				onclick={() => (activeTab = 'monitoring')}
			>
				<Icon name="chart" class="h-3.5 w-3.5" />
				Monitoring Kelengkapan ({totalKelasLengkap}/{totalKelasMonitoring})
			</button>
			<button
				type="button"
				class="tab tab-sm gap-1.5 font-semibold {activeTab === 'siswa'
					? 'tab-active bg-base-100 shadow-xs'
					: ''}"
				onclick={() => (activeTab = 'siswa')}
			>
				<Icon name="users" class="h-3.5 w-3.5" />
				Daftar Siswa & Kirim ({data.rows.length})
			</button>
		</div>
	</div>
	<div class="card bg-base-100 border-base-200 space-y-4 rounded-xl border p-4 shadow-xs">
		<div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
			<div>
				<h2 class="text-base font-bold">Sinkronisasi Mapel Gabungan Kelas X (IPA & IPS)</h2>
				<p class="text-base-content/70 text-xs">
					Menggabungkan nilai & deskripsi mapel asal Kelas X menjadi 1 nilai rata-rata + 1 deskripsi
					AI (maks 400 karakter) ke <code>POST /bridge/nilai-mapel-gabung</code>.
				</p>
			</div>
			<span class="badge badge-xs {data.fromBridge ? 'badge-success text-white' : 'badge-ghost'}">
				{data.fromBridge ? 'Aturan Live Bridge' : 'Aturan Default'}
			</span>
		</div>

		<div class="grid grid-cols-1 gap-3 md:grid-cols-3">
			<label class="form-control w-full">
				<span class="label-text mb-1 text-xs font-semibold">Grup Mapel Gabungan</span>
				<select
					class="select select-bordered select-sm w-full"
					value={data.selectedGroupId}
					onchange={(e) => navigateFilters(Number(e.currentTarget.value), data.selectedKelasId)}
				>
					{#each data.groups as g (g.mata_pelajaran_id)}
						<option value={g.mata_pelajaran_id}>
							{g.mata_pelajaran_id} — {g.nm_mapel}
						</option>
					{/each}
				</select>
			</label>

			<label class="form-control w-full">
				<span class="label-text mb-1 text-xs font-semibold">Filter Kelas X</span>
				<select
					class="select select-bordered select-sm w-full"
					value={data.selectedKelasId ?? ''}
					onchange={(e) =>
						navigateFilters(
							data.selectedGroupId,
							e.currentTarget.value ? Number(e.currentTarget.value) : null
						)}
				>
					<option value="">Semua Kelas X ({data.kelasList.length})</option>
					{#each data.kelasList as k (k.id)}
						<option value={k.id}>{k.nama}</option>
					{/each}
				</select>
			</label>

			<label class="form-control w-full">
				<span class="label-text mb-1 text-xs font-semibold">Cari Siswa / NISN</span>
				<input
					type="text"
					class="input input-bordered input-sm w-full"
					placeholder="Ketik nama, NISN, atau kelas..."
					bind:value={searchQuery}
				/>
			</label>
		</div>

		{#if missingScoresCount > 0}
			<div class="alert alert-warning text-xs">
				<Icon name="warning" class="h-4 w-4 shrink-0" />
				<span>
					Perhatian: <strong>{missingScoresCount}</strong> siswa masih memiliki mapel asal dengan nilai
					kosong. Rata-rata dihitung hanya dari mapel asal yang sudah memiliki nilai.
				</span>
			</div>
		{/if}

		<div class="flex flex-wrap items-center justify-between gap-2 border-t border-base-200 pt-3">
			<div class="flex flex-wrap gap-2">
				<button
					type="button"
					class="btn btn-xs sm:btn-sm btn-outline"
					onclick={() => (showTemplates = !showTemplates)}
				>
					<Icon name="edit" class="h-4 w-4" />
					{showTemplates ? 'Sembunyikan Template Rentang' : 'Atur Template Rentang'}
				</button>
				<button
					type="button"
					class="btn btn-xs sm:btn-sm btn-outline btn-info"
					disabled={generatingTemplates}
					onclick={handleGenerateTemplates}
				>
					{#if generatingTemplates}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Icon name="sparkles" class="h-4 w-4" />
					{/if}
					Generate Template AI
				</button>
				<button
					type="button"
					class="btn btn-xs sm:btn-sm btn-soft btn-secondary"
					disabled={applyingTemplates || readyToSyncCount === 0}
					title="Menyusun deskripsi rapor otomatis sesuai capaian tiap siswa"
					onclick={handleApplyTemplates}
				>
					{#if applyingTemplates}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Icon name="check" class="h-4 w-4" />
					{/if}
					Generate & Terapkan Deskripsi
				</button>
			</div>

			<button
				type="button"
				class="btn btn-xs sm:btn-sm btn-primary"
				disabled={syncing || readyToSyncCount === 0}
				onclick={handleSyncToErapor}
			>
				{#if syncing}
					<span class="loading loading-spinner loading-xs"></span>
				{:else}
					<Icon name="export" class="h-4 w-4" />
				{/if}
				Kirim ke e-Rapor ({readyToSyncCount} Siswa)
			</button>
		</div>
	</div>

	{#if activeTab === 'monitoring'}
		<div class="space-y-4">
			<!-- RINGKASAN MONITORING -->
			<div
				class="card bg-base-100 border-base-200 flex flex-col items-center justify-between gap-4 rounded-xl border p-5 shadow-xs sm:flex-row"
			>
				<div>
					<h3 class="text-base font-bold">
						Monitoring Kelengkapan Nilai {data.group?.nm_mapel ?? 'Mapel Gabungan'} (Kelas X)
					</h3>
					<p class="text-base-content/70 mt-0.5 text-xs">
						<strong>{totalKelasLengkap}</strong> dari <strong>{totalKelasMonitoring}</strong> kelas
						X sudah lengkap semua mapel asal ({data.group?.mapel_asal
							.map((a) => a.nm_mapel)
							.join(', ')}).
					</p>
					<div class="mt-3 flex flex-wrap gap-1.5">
						<button
							type="button"
							class="btn btn-xs {monitoringFilter === 'all' ? 'btn-primary' : 'btn-ghost'}"
							onclick={() => (monitoringFilter = 'all')}
						>
							Semua ({totalKelasMonitoring})
						</button>
						<button
							type="button"
							class="btn btn-xs {monitoringFilter === 'complete'
								? 'btn-success text-white'
								: 'btn-ghost'}"
							onclick={() => (monitoringFilter = 'complete')}
						>
							Sudah Lengkap ({totalKelasLengkap})
						</button>
						<button
							type="button"
							class="btn btn-xs {monitoringFilter === 'incomplete' ? 'btn-warning' : 'btn-ghost'}"
							onclick={() => (monitoringFilter = 'incomplete')}
						>
							Belum Lengkap ({totalKelasBelumLengkap})
						</button>
					</div>
				</div>

				<div class="flex shrink-0 items-center gap-4">
					<div class="text-right">
						<div class="text-base-content/70 text-xs font-semibold">Kelas Lengkap:</div>
						<div class="text-primary text-xl font-black">{monitoringPersentase}%</div>
					</div>
					<div
						class="radial-progress text-primary bg-primary/10 border-primary/20 text-xs font-bold"
						style="--value:{monitoringPersentase}; --size:3rem; --thickness: 4px;"
						role="progressbar"
						aria-valuenow={monitoringPersentase}
						aria-valuemin={0}
						aria-valuemax={100}
					>
						{monitoringPersentase}%
					</div>
				</div>
			</div>

			<!-- GRID KARTU KELAS X -->
			<div class="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
				{#each filteredMonitoring as item (item.kelasId)}
					<div
						class="card bg-base-100 border-base-200 hover:border-primary/40 flex flex-col justify-between rounded-xl border p-4 shadow-sm transition-all"
					>
						<div>
							<div class="mb-2 flex items-start justify-between gap-2">
								<div>
									<h4 class="text-sm font-bold">{item.kelasNama}</h4>
									<p class="text-base-content/60 text-[11px]">
										{item.muridLengkapNilai} / {item.totalMurid} murid lengkap ·
										<span class="text-info font-semibold">
											{item.muridTerkirim} terkirim
										</span>
									</p>
								</div>
								{#if item.status === 'complete'}
									<span class="badge badge-xs badge-success shrink-0 font-bold text-white">
										100% Lengkap
									</span>
								{:else}
									<span class="badge badge-xs badge-warning shrink-0 font-bold">
										{item.persentase}%
									</span>
								{/if}
							</div>

							<div class="mb-3 space-y-2">
								{#each item.mapelAsalStats as stat (stat.mataPelajaranId)}
									<div class="bg-base-200/40 rounded-lg p-2">
										<div class="flex items-center justify-between text-xs">
											<span class="font-semibold">{stat.namaMapel}</span>
											<span
												class="font-bold {stat.persentase === 100
													? 'text-success'
													: stat.terisi > 0
														? 'text-warning'
														: 'text-error'}"
											>
												{stat.terisi} / {stat.totalMurid}
											</span>
										</div>
										<div class="text-base-content/60 mb-1 flex items-center gap-1 text-[10px]">
											<Icon name="user" class="h-2.5 w-2.5 shrink-0" />
											<span class="truncate">{stat.guruNama || 'Belum ada guru pengampu'}</span>
										</div>
										<progress
											class="progress {stat.persentase === 100
												? 'progress-success'
												: stat.terisi > 0
													? 'progress-warning'
													: 'progress-error'} h-1 w-full"
											value={stat.persentase}
											max="100"
										></progress>
									</div>
								{/each}
							</div>
						</div>

						<div class="border-base-200 border-t pt-2">
							<button
								type="button"
								class="btn btn-xs btn-soft btn-primary w-full font-semibold"
								onclick={() => navigateFilters(data.selectedGroupId, item.kelasId, 'siswa')}
							>
								<Icon name="users" class="h-3.5 w-3.5" />
								Lihat Siswa Kelas Ini
							</button>
						</div>
					</div>
				{:else}
					<div
						class="card bg-base-100 border-base-200 col-span-full rounded-xl border p-6 text-center text-sm italic opacity-60"
					>
						Tidak ada kelas X yang sesuai dengan filter.
					</div>
				{/each}
			</div>
		</div>
	{:else}
		{#if showTemplates}
			<div class="card bg-base-100 border-base-200 space-y-3 rounded-xl border p-4 shadow-xs">
				<div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
					<div>
						<h3 class="text-sm font-bold">
							Template Deskripsi Berdasarkan Rentang Nilai (Hemat Token AI)
						</h3>
						<p class="text-base-content/60 text-xs">
							1× panggilan AI menyusun 4 template akademis untuk seluruh siswa sesuai rentang
							nilainya.
						</p>
					</div>
					<label class="flex cursor-pointer items-center gap-2 text-xs">
						<input
							type="checkbox"
							class="checkbox checkbox-xs checkbox-primary"
							bind:checked={preserveManual}
						/>
						<span>Pertahankan deskripsi edit manual</span>
					</label>
				</div>

				<div class="grid grid-cols-1 gap-3 md:grid-cols-2">
					<div class="bg-base-200/40 space-y-1.5 rounded-lg p-3">
						<div class="flex items-center justify-between gap-2">
							<span class="badge badge-xs badge-success font-bold text-white">Sangat Baik</span>
							<label class="flex items-center gap-1 text-xs">
								<span>Nilai ≥</span>
								<input
									type="number"
									class="input input-bordered input-xs w-16 text-center"
									bind:value={tplMinSangatBaik}
								/>
							</label>
						</div>
						<textarea
							rows="3"
							maxlength="400"
							class="textarea textarea-bordered textarea-xs w-full text-xs"
							bind:value={tplSangatBaik}></textarea>
						<div class="text-[10px] opacity-60">{tplSangatBaik.length} / 400 karakter</div>
					</div>

					<div class="bg-base-200/40 space-y-1.5 rounded-lg p-3">
						<div class="flex items-center justify-between gap-2">
							<span class="badge badge-xs badge-info font-bold text-white">Baik</span>
							<label class="flex items-center gap-1 text-xs">
								<span>Nilai ≥</span>
								<input
									type="number"
									class="input input-bordered input-xs w-16 text-center"
									bind:value={tplMinBaik}
								/>
							</label>
						</div>
						<textarea
							rows="3"
							maxlength="400"
							class="textarea textarea-bordered textarea-xs w-full text-xs"
							bind:value={tplBaik}></textarea>
						<div class="text-[10px] opacity-60">{tplBaik.length} / 400 karakter</div>
					</div>

					<div class="bg-base-200/40 space-y-1.5 rounded-lg p-3">
						<div class="flex items-center justify-between gap-2">
							<span class="badge badge-xs badge-warning font-bold">Cukup</span>
							<label class="flex items-center gap-1 text-xs">
								<span>Nilai ≥</span>
								<input
									type="number"
									class="input input-bordered input-xs w-16 text-center"
									bind:value={tplMinCukup}
								/>
							</label>
						</div>
						<textarea
							rows="3"
							maxlength="400"
							class="textarea textarea-bordered textarea-xs w-full text-xs"
							bind:value={tplCukup}></textarea>
						<div class="text-[10px] opacity-60">{tplCukup.length} / 400 karakter</div>
					</div>

					<div class="bg-base-200/40 space-y-1.5 rounded-lg p-3">
						<div class="flex items-center justify-between gap-2">
							<span class="badge badge-xs badge-error font-bold text-white">Perlu Pendampingan</span
							>
							<span class="text-xs opacity-70">Nilai &lt; {tplMinCukup}</span>
						</div>
						<textarea
							rows="3"
							maxlength="400"
							class="textarea textarea-bordered textarea-xs w-full text-xs"
							bind:value={tplPerluPendampingan}></textarea>
						<div class="text-[10px] opacity-60">{tplPerluPendampingan.length} / 400 karakter</div>
					</div>
				</div>

				<div class="flex justify-end">
					<button
						type="button"
						class="btn btn-xs btn-primary"
						disabled={savingTemplates}
						onclick={handleSaveTemplates}
					>
						<Icon name="save" class="h-3.5 w-3.5" />
						Simpan Template
					</button>
				</div>
			</div>
		{/if}

		<div class="card bg-base-100 border-base-200 overflow-x-auto rounded-xl border p-4 shadow-xs">
			<table class="table-xs table">
				<thead>
					<tr>
						<th>No</th>
						<th>Kelas</th>
						<th>Siswa</th>
						{#each data.group?.mapel_asal ?? [] as asal (asal.mata_pelajaran_id)}
							<th class="text-center">{asal.nm_mapel}</th>
						{/each}
						<th class="text-center">Rata-rata</th>
						<th class="min-w-80">Deskripsi Gabungan (Maks 400 Karakter)</th>
						<th>Status</th>
					</tr>
				</thead>
				<tbody>
					{#each filteredRows as row, idx (row.muridId)}
						{@const descText = getDescValue(row.muridId, row.deskripsi)}
						{@const charCount = descText.length}
						{@const isDirty =
							editedDesc[row.muridId] !== undefined && editedDesc[row.muridId] !== row.deskripsi}
						<tr>
							<td>{idx + 1}</td>
							<td class="font-semibold whitespace-nowrap">{row.kelasNama}</td>
							<td>
								<div class="font-medium whitespace-nowrap">{row.nama}</div>
								<div class="font-mono text-[10px] opacity-60">{row.nisn || 'NISN kosong'}</div>
							</td>
							{#each row.mapelAsalDetails as det (det.mataPelajaranId)}
								<td class="text-center">
									{#if det.nilai !== null}
										<span class="font-semibold">{det.nilai}</span>
									{:else}
										<span class="text-warning text-[11px]">-</span>
									{/if}
								</td>
							{/each}
							<td class="text-center">
								{#if row.nilaiRataRata !== null}
									<div class="text-primary font-bold">{row.nilaiRataRata}</div>
									<div class="badge badge-xs badge-ghost">{row.predikat}</div>
								{:else}
									<span class="opacity-50">-</span>
								{/if}
							</td>
							<td>
								<textarea
									rows="3"
									maxlength="400"
									class="textarea textarea-bordered textarea-xs w-full text-xs leading-snug"
									placeholder="Klik Generate AI atau ketik deskripsi gabungan..."
									value={descText}
									oninput={(e) => {
										editedDesc[row.muridId] = e.currentTarget.value;
									}}></textarea>
								<div class="mt-1 flex items-center justify-between gap-2">
									<span
										class="text-[10px] {charCount > 400
											? 'text-error font-bold'
											: charCount >= 220
												? 'text-success'
												: 'opacity-60'}"
									>
										{charCount} / 400 karakter
										{#if row.sumber !== 'empty'}
											· {row.sumber.toUpperCase()}
										{/if}
									</span>
									<div class="flex gap-1">
										{#if isDirty}
											<button
												type="button"
												class="btn btn-xs btn-success text-white"
												disabled={savingId === row.muridId}
												onclick={() => handleSaveManual(row.muridId, row.nilaiRataRata, descText)}
											>
												Simpan
											</button>
										{/if}
										<button
											type="button"
											class="btn btn-xs btn-ghost"
											disabled={generatingId === row.muridId || row.nilaiRataRata === null}
											onclick={() => handleRegenerateOne(row.muridId)}
											title="Generate ulang AI untuk siswa ini"
										>
											<Icon name="sparkles" class="h-3 w-3" />
										</button>
									</div>
								</div>
							</td>
							<td>
								{#if !row.nisn}
									<span class="badge badge-xs badge-error text-white">NISN Kosong</span>
								{:else if row.nilaiRataRata === null}
									<span class="badge badge-xs badge-warning">Nilai Kosong</span>
								{:else if row.lastSyncedAt}
									<span class="badge badge-xs badge-success text-white">Terkirim</span>
								{:else}
									<span class="badge badge-xs badge-info text-white">Siap Kirim</span>
								{/if}
							</td>
						</tr>
					{:else}
						<tr>
							<td
								colspan={5 + (data.group?.mapel_asal.length ?? 0)}
								class="py-8 text-center italic opacity-60"
							>
								Tidak ada siswa Kelas X ditemukan.
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</div>
