<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import MapelGabungDetailModal from '$lib/components/nilai-akhir/mapel-gabung-detail-modal.svelte';
	import type { ClassDashboardMapelGabungGroup } from '$lib/server/erapor/mapel-gabung';

	let {
		groups
	}: {
		groups: ClassDashboardMapelGabungGroup[];
	} = $props();

	let selectedId = $state<number | null>(null);
	let showDetailModal = $state(false);

	const activeGroup = $derived.by(() => {
		if (!groups.length) return null;
		return groups.find((g) => g.eraporMapelId === selectedId) ?? groups[0];
	});

	function formatNilai(val: number | null): string {
		if (val === null || !Number.isFinite(val)) return '—';
		return Number.isInteger(val) ? String(val) : val.toFixed(2);
	}
</script>

{#if activeGroup}
	<div class="card-clean p-5 sm:p-6">
		<div
			class="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800"
		>
			<div class="flex items-center gap-2.5">
				<div
					class="h-9 w-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shadow-2xs"
				>
					<Icon name="layers" class="h-4.5 w-4.5" />
				</div>
				<div>
					<h2 class="font-display text-base font-bold text-slate-800 dark:text-slate-100">
						Nilai Gabungan Kelas {activeGroup.kelasNama}
					</h2>
					<p class="text-xs text-base-content/60">Rekap hasil akhir rumpun IPA / IPS</p>
				</div>
			</div>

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
			{/if}
		</div>

		<div class="space-y-4 pt-4">
			<!-- Status Ringkas -->
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div class="flex items-center gap-2">
					{#if activeGroup.isComplete}
						<span class="badge badge-sm badge-soft badge-success font-semibold gap-1">
							<Icon name="check" class="h-3.5 w-3.5" />
							Lengkap ({activeGroup.muridLengkapNilai}/{activeGroup.totalMurid} siswa)
						</span>
					{:else}
						<span class="badge badge-sm badge-soft badge-warning font-semibold gap-1">
							<Icon name="alert" class="h-3.5 w-3.5" />
							{activeGroup.muridLengkapNilai}/{activeGroup.totalMurid} siswa lengkap
						</span>
					{/if}
				</div>

				{#if activeGroup.rataRataKelas !== null}
					<div class="text-xs text-base-content/70">
						Rata-rata kelas:
						<strong class="font-mono text-sm text-primary">
							{formatNilai(activeGroup.rataRataKelas)}
						</strong>
					</div>
				{/if}
			</div>

			<!-- Progres per Mapel Asal -->
			<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
				{#each activeGroup.mapelAsalStats as stat (stat.mataPelajaranId)}
					<div
						class="rounded-lg border border-slate-200/80 bg-base-200/40 px-3 py-2 dark:border-slate-800"
					>
						<div class="flex items-center justify-between text-xs">
							<span class="font-semibold truncate">{stat.namaMapel}</span>
							<span
								class="font-mono font-bold {stat.persentase === 100
									? 'text-success'
									: 'text-base-content/70'}"
							>
								{stat.terisi}/{stat.totalMurid}
							</span>
						</div>
						<div
							class="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700"
						>
							<div
								class="h-full rounded-full transition-all duration-300 {stat.persentase === 100
									? 'bg-emerald-500'
									: 'bg-amber-500'}"
								style="width: {Math.min(100, Math.max(0, stat.persentase))}%;"
							></div>
						</div>
						{#if stat.guruNama}
							<p class="mt-1 truncate text-[11px] text-base-content/60">{stat.guruNama}</p>
						{/if}
					</div>
				{/each}
			</div>

			<button
				type="button"
				class="btn btn-soft btn-primary btn-sm w-full shadow-none"
				onclick={() => (showDetailModal = true)}
			>
				<Icon name="eye" class="h-4 w-4" />
				Lihat Hasil Akhir Nilai {activeGroup.shortName} ({activeGroup.totalMurid} Siswa)
			</button>
		</div>
	</div>
{/if}

<MapelGabungDetailModal bind:open={showDetailModal} {groups} bind:selectedId />
