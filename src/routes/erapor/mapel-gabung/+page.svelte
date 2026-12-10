<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';

	let { data } = $props();

	let searchQuery = $state('');
	let generatingAll = $state(false);
	let generatingId = $state<number | null>(null);
	let savingId = $state<number | null>(null);
	let syncing = $state(false);
	let editedDesc = $state<Record<number, string>>({});

	function navigateFilters(nextGroupId: number, nextKelasId: number | null) {
		const params = new URLSearchParams();
		params.set('group', String(nextGroupId));
		if (nextKelasId) params.set('kelasId', String(nextKelasId));
		void goto(resolve(`/erapor/mapel-gabung?${params.toString()}` as '/erapor/mapel-gabung'));
	}

	function getDescValue(muridId: number, fallback: string) {
		return editedDesc[muridId] !== undefined ? editedDesc[muridId] : fallback;
	}

	async function handleGenerateBulk(forceRegenerate: boolean) {
		generatingAll = true;
		try {
			const res = await fetch('/api/erapor/mapel-gabung/generate-ai', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					eraporMapelId: data.selectedGroupId,
					semesterId: data.semesterId,
					kelasId: data.selectedKelasId,
					forceRegenerate
				})
			});
			const json = await res.json();
			if (!res.ok) throw new Error(json.error || 'Gagal generate AI massal.');
			editedDesc = {};
			toast(json.message, 'success');
			await invalidateAll();
		} catch (err: unknown) {
			toast(err instanceof Error ? err.message : String(err), 'error');
		} finally {
			generatingAll = false;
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
</script>

<div class="space-y-4">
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
					class="btn btn-xs sm:btn-sm btn-outline btn-info"
					disabled={generatingAll || readyToSyncCount === 0}
					onclick={() => handleGenerateBulk(false)}
				>
					{#if generatingAll}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Icon name="sparkles" class="h-4 w-4" />
					{/if}
					Generate AI Massal (Yang Kosong)
				</button>
				<button
					type="button"
					class="btn btn-xs sm:btn-sm btn-ghost bg-base-200/70"
					disabled={generatingAll || readyToSyncCount === 0}
					onclick={() => handleGenerateBulk(true)}
				>
					Generate Ulang Semua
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
</div>
