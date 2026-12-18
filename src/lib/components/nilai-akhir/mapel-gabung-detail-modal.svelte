<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import type { ClassDashboardMapelGabungGroup } from '$lib/server/erapor/mapel-gabung';

	let {
		open = $bindable(false),
		groups,
		selectedId = $bindable<number | null>(null)
	}: {
		open: boolean;
		groups: ClassDashboardMapelGabungGroup[];
		selectedId?: number | null;
	} = $props();

	let searchTerm = $state('');

	const activeGroup = $derived.by(() => {
		if (!groups.length) return null;
		return groups.find((g) => g.eraporMapelId === selectedId) ?? groups[0];
	});

	const filteredStudents = $derived.by(() => {
		if (!activeGroup) return [];
		const q = searchTerm.trim().toLowerCase();
		if (!q) return activeGroup.students;
		return activeGroup.students.filter(
			(s) => s.nama.toLowerCase().includes(q) || s.nisn.toLowerCase().includes(q)
		);
	});

	function formatNilai(val: number | null): string {
		if (val === null || !Number.isFinite(val)) return '—';
		return Number.isInteger(val) ? String(val) : val.toFixed(2);
	}
</script>

{#if open && activeGroup}
	<dialog class="modal modal-open">
		<div class="modal-box max-w-5xl">
			<div class="border-base-300 flex flex-wrap items-start justify-between gap-2 border-b pb-3">
				<div>
					<h3 class="text-lg font-bold">
						Hasil Akhir Nilai Gabungan {activeGroup.namaGrup} — Kelas {activeGroup.kelasNama}
					</h3>
					<p class="text-base-content/70 mt-0.5 text-xs">
						Nilai gabungan dihitung dari rata-rata mapel asal yang sudah terisi.
						{#if activeGroup.rataRataKelas !== null}
							Rata-rata kelas: <strong>{formatNilai(activeGroup.rataRataKelas)}</strong>
						{/if}
					</p>
				</div>
				<button
					type="button"
					class="btn btn-sm btn-circle btn-ghost"
					aria-label="Tutup"
					onclick={() => (open = false)}
				>
					<Icon name="close" />
				</button>
			</div>

			<div class="mt-3 flex flex-wrap items-center justify-between gap-2">
				{#if groups.length > 1}
					<div class="join">
						{#each groups as g (g.eraporMapelId)}
							<button
								type="button"
								class="btn btn-xs join-item {activeGroup.eraporMapelId === g.eraporMapelId
									? 'btn-primary'
									: 'btn-soft'}"
								onclick={() => (selectedId = g.eraporMapelId)}
							>
								{g.shortName}
							</button>
						{/each}
					</div>
				{:else}
					<div class="text-xs text-base-content/70">
						Status kelengkapan:
						<strong>{activeGroup.muridLengkapNilai}/{activeGroup.totalMurid}</strong> siswa lengkap
					</div>
				{/if}

				<label class="input input-sm bg-base-200 w-full sm:max-w-xs dark:border-none">
					<Icon name="search" />
					<input type="search" placeholder="Cari nama atau NISN..." bind:value={searchTerm} />
				</label>
			</div>

			<div class="border-base-300 mt-3 max-h-[60vh] overflow-auto rounded-lg border">
				<table class="table table-sm table-pin-rows">
					<thead>
						<tr class="bg-base-200 text-base-content">
							<th class="w-10 text-center">No</th>
							<th class="min-w-48">Nama Siswa</th>
							{#each activeGroup.mapelAsalStats as stat (stat.mataPelajaranId)}
								<th class="text-center">{stat.namaMapel}</th>
							{/each}
							<th class="text-primary text-center font-bold">Nilai Gabungan</th>
							<th class="w-20 text-center">Predikat</th>
						</tr>
					</thead>
					<tbody>
						{#if filteredStudents.length === 0}
							<tr>
								<td
									colspan={activeGroup.mapelAsalStats.length + 4}
									class="py-6 text-center text-xs opacity-70"
								>
									Tidak ada siswa yang sesuai pencarian.
								</td>
							</tr>
						{:else}
							{#each filteredStudents as siswa, idx (siswa.muridId)}
								<tr class="hover:bg-base-200/40">
									<td class="text-center">{idx + 1}</td>
									<td>
										<div class="font-medium">{siswa.nama}</div>
										{#if siswa.nisn}
											<div class="text-[11px] opacity-60">NISN: {siswa.nisn}</div>
										{/if}
									</td>
									{#each siswa.scores as sc, scIdx (scIdx)}
										<td class="text-center font-mono text-xs">
											{#if sc.nilai !== null}
												{formatNilai(sc.nilai)}
											{:else}
												<span class="opacity-40">—</span>
											{/if}
										</td>
									{/each}
									<td class="text-primary text-center font-mono font-bold">
										{formatNilai(siswa.nilaiRataRata)}
									</td>
									<td class="text-center">
										{#if siswa.predikat}
											<span class="badge badge-sm badge-soft badge-primary font-bold">
												{siswa.predikat}
											</span>
										{:else}
											<span class="opacity-40">—</span>
										{/if}
									</td>
								</tr>
							{/each}
						{/if}
					</tbody>
				</table>
			</div>

			<div class="modal-action">
				<button type="button" class="btn btn-sm" onclick={() => (open = false)}> Tutup </button>
			</div>
		</div>
		<form method="dialog" class="modal-backdrop">
			<button type="button" onclick={() => (open = false)}>tutup</button>
		</form>
	</dialog>
{/if}
