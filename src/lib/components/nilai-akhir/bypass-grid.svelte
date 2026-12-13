<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { searchQueryMarker } from '$lib/utils';

	interface TpItem {
		id: number;
		deskripsi: string;
		lingkupMateri: string | null;
	}

	interface SiswaBypassRow {
		no: number;
		muridId: number;
		mapelId: number;
		nisn: string | null;
		nama: string;
		agamaLabel?: string | null;
		nilaiAkhir: number | null;
		isLocked: boolean;
		selectedOptimalIds?: number[];
		selectedPerluIds?: number[];
	}

	interface DraftRow {
		nilaiAkhir: string | number | null;
		optimalTpIds: number[];
		perluTpIds: number[];
	}

	function parseNilaiInput(val: unknown): number | null {
		if (val === null || val === undefined) return null;
		if (typeof val === 'number') {
			return Number.isFinite(val) && val >= 0 && val <= 100 ? val : null;
		}
		const str = String(val).replace(',', '.').trim();
		if (str === '') return null;
		const num = Number(str);
		return Number.isFinite(num) && num >= 0 && num <= 100 ? num : null;
	}

	let {
		daftarSiswa,
		tpByMapel,
		selectedMapelId,
		totalTp,
		searchTerm = '',
		canEdit = true
	}: {
		daftarSiswa: SiswaBypassRow[];
		tpByMapel: Record<number, TpItem[]>;
		selectedMapelId: number | null;
		totalTp: number;
		searchTerm?: string;
		canEdit?: boolean;
	} = $props();

	let drafts = $state<Record<number, DraftRow>>({});
	let bulkOptimalIds = $state<number[]>([]);
	let bulkPerluIds = $state<number[]>([]);
	let showBulkPanel = $state(false);
	let showPasteModal = $state(false);
	let pasteText = $state('');
	let isSaving = $state(false);

	$effect(() => {
		const next: Record<number, DraftRow> = {};
		for (const s of daftarSiswa) {
			next[s.muridId] = {
				nilaiAkhir: s.nilaiAkhir != null ? String(s.nilaiAkhir) : '',
				optimalTpIds: [...(s.selectedOptimalIds ?? [])],
				perluTpIds: [...(s.selectedPerluIds ?? [])]
			};
		}
		drafts = next;
		bulkOptimalIds = [];
		bulkPerluIds = [];
	});

	const filteredSiswa = $derived.by(() => {
		const term = searchTerm.trim().toLowerCase();
		if (!term) return daftarSiswa;
		return daftarSiswa.filter(
			(s) => s.nama.toLowerCase().includes(term) || (s.nisn ?? '').toLowerCase().includes(term)
		);
	});

	// Daftar TP utama untuk panel Terapkan Massal
	const primaryTpList = $derived.by(() => {
		if (selectedMapelId && tpByMapel[selectedMapelId]) {
			return tpByMapel[selectedMapelId];
		}
		const firstKey = Object.keys(tpByMapel)[0];
		return firstKey ? (tpByMapel[Number(firstKey)] ?? []) : [];
	});

	function getTpsForStudent(mapelId: number): TpItem[] {
		return tpByMapel[mapelId] ?? primaryTpList;
	}

	function toggleStudentTp(muridId: number, tpId: number, side: 'T' | 'R') {
		const row = drafts[muridId];
		if (!row) return;

		if (side === 'T') {
			const exists = row.optimalTpIds.includes(tpId);
			row.optimalTpIds = exists
				? row.optimalTpIds.filter((id) => id !== tpId)
				: [...row.optimalTpIds, tpId];
			if (!exists) {
				row.perluTpIds = row.perluTpIds.filter((id) => id !== tpId);
			}
		} else {
			const exists = row.perluTpIds.includes(tpId);
			row.perluTpIds = exists
				? row.perluTpIds.filter((id) => id !== tpId)
				: [...row.perluTpIds, tpId];
			if (!exists) {
				row.optimalTpIds = row.optimalTpIds.filter((id) => id !== tpId);
			}
		}
	}

	function toggleBulkTp(tpId: number, side: 'T' | 'R') {
		if (side === 'T') {
			const exists = bulkOptimalIds.includes(tpId);
			bulkOptimalIds = exists
				? bulkOptimalIds.filter((id) => id !== tpId)
				: [...bulkOptimalIds, tpId];
			if (!exists) {
				bulkPerluIds = bulkPerluIds.filter((id) => id !== tpId);
			}
		} else {
			const exists = bulkPerluIds.includes(tpId);
			bulkPerluIds = exists ? bulkPerluIds.filter((id) => id !== tpId) : [...bulkPerluIds, tpId];
			if (!exists) {
				bulkOptimalIds = bulkOptimalIds.filter((id) => id !== tpId);
			}
		}
	}

	function applyBulkTpToVisible() {
		if (!bulkOptimalIds.length && !bulkPerluIds.length) {
			toast('Pilih minimal 1 TP Tertinggi atau Terendah untuk diterapkan.', 'warning');
			return;
		}
		for (const s of filteredSiswa) {
			const row = drafts[s.muridId];
			if (!row) continue;
			const validTpIds = new Set(getTpsForStudent(s.mapelId).map((t) => t.id));
			row.optimalTpIds = bulkOptimalIds.filter((id) => validTpIds.has(id));
			row.perluTpIds = bulkPerluIds.filter(
				(id) => validTpIds.has(id) && !row.optimalTpIds.includes(id)
			);
		}
		toast(`TP diterapkan ke ${filteredSiswa.length} siswa yang tampil.`, 'success');
	}

	function handleApplyPaste() {
		const lines = pasteText
			.split(/\r?\n/)
			.map((l) => l.trim())
			.filter((l, idx, arr) => !(idx === arr.length - 1 && l === ''));

		if (lines.length === 0) {
			toast('Tempelkan minimal satu baris nilai dari Excel.', 'warning');
			return;
		}

		let applied = 0;
		let invalid = 0;
		for (let i = 0; i < filteredSiswa.length && i < lines.length; i++) {
			const rawCell = lines[i].split('\t')[0].replace(',', '.').trim();
			if (rawCell === '') continue;
			const num = Number(rawCell);
			if (!Number.isFinite(num) || num < 0 || num > 100) {
				invalid++;
				continue;
			}
			const s = filteredSiswa[i];
			if (drafts[s.muridId]) {
				drafts[s.muridId].nilaiAkhir = String(Math.round(num * 100) / 100);
				applied++;
			}
		}

		showPasteModal = false;
		pasteText = '';
		if (invalid > 0) {
			toast(
				`${applied} nilai diterapkan, ${invalid} baris dilewati (harus angka 0–100).`,
				'warning'
			);
		} else {
			toast(`${applied} nilai berhasil ditempel ke grid.`, 'success');
		}
	}

	function handleScoreKeydown(e: KeyboardEvent, rowIndex: number) {
		if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		const dir = e.key === 'ArrowUp' ? -1 : 1;
		const targetRow = rowIndex + dir;
		if (targetRow < 0 || targetRow >= filteredSiswa.length) return;
		e.preventDefault();
		const nextInput = document.querySelector<HTMLInputElement>(
			`input[data-bypass-row="${targetRow}"]`
		);
		nextInput?.focus();
		nextInput?.select();
	}

	const filledCount = $derived.by(() => {
		let count = 0;
		for (const s of daftarSiswa) {
			if (parseNilaiInput(drafts[s.muridId]?.nilaiAkhir) !== null) count++;
		}
		return count;
	});

	const payloadJson = $derived.by(() => {
		const items = daftarSiswa.map((s) => {
			const d = drafts[s.muridId];
			return {
				muridId: s.muridId,
				mapelId: s.mapelId,
				nilaiAkhir: parseNilaiInput(d?.nilaiAkhir),
				optimalTpIds: d?.optimalTpIds ?? [],
				perluTpIds: d?.perluTpIds ?? []
			};
		});
		return JSON.stringify(items);
	});
</script>

{#if totalTp === 0}
	<div
		class="alert alert-soft alert-warning mt-4 flex flex-wrap items-center justify-between gap-3"
	>
		<div class="flex items-center gap-2">
			<Icon name="alert" />
			<span>
				<strong>Tujuan Pembelajaran (TP) wajib diisi terlebih dahulu.</strong> Mode bypass membutuhkan
				daftar TP agar guru dapat mencentang Capaian Tertinggi dan Terendah langsung di tempat.
			</span>
		</div>
		{#if selectedMapelId}
			<a
				href={resolve(`/intrakurikuler/${selectedMapelId}/tp-rl` as '/intrakurikuler/[id]/tp-rl')}
				class="btn btn-sm btn-warning"
			>
				Isi TP Sekarang
			</a>
		{:else}
			<a href={resolve('/intrakurikuler')} class="btn btn-sm btn-warning"> Kelola TP Mapel </a>
		{/if}
	</div>
{/if}

<div class="mt-4 flex flex-wrap items-center justify-between gap-2">
	<div class="flex flex-wrap items-center gap-2">
		<span class="badge badge-soft badge-info py-3 px-3">
			Mode Bypass Aktif • {filledCount}/{daftarSiswa.length} siswa terisi
		</span>
		{#if canEdit && totalTp > 0}
			<button type="button" class="btn btn-sm btn-soft" onclick={() => (showPasteModal = true)}>
				<Icon name="copy" />
				Paste dari Excel
			</button>
			<button
				type="button"
				class="btn btn-sm btn-soft"
				onclick={() => (showBulkPanel = !showBulkPanel)}
			>
				<Icon name="check-square" />
				{showBulkPanel ? 'Tutup Terapkan TP Massal' : 'Terapkan TP Massal'}
			</button>
		{/if}
	</div>

	{#if canEdit}
		<form
			action="?/simpanBypass"
			method="POST"
			use:enhance={() => {
				isSaving = true;
				return async ({ result, update }) => {
					isSaving = false;
					await update({ reset: false });
					if (result.type === 'success') {
						const msg =
							(result.data as { message?: string } | undefined)?.message ??
							'Nilai akhir bypass berhasil disimpan.';
						toast(msg, 'success');
					} else if (result.type === 'failure') {
						const msg =
							(result.data as { message?: string } | undefined)?.message ??
							'Gagal menyimpan nilai akhir bypass.';
						toast(msg, 'error');
					} else if (result.type === 'error') {
						toast(
							result.error?.message ?? 'Terjadi kesalahan saat menyimpan nilai akhir.',
							'error'
						);
					}
				};
			}}
		>
			<input type="hidden" name="items" value={payloadJson} />
			<button
				type="submit"
				class="btn btn-primary shadow-none"
				disabled={isSaving || totalTp === 0 || filledCount === 0}
			>
				<Icon name="save" />
				{isSaving ? 'Menyimpan...' : 'Simpan Nilai Akhir'}
			</button>
		</form>
	{/if}
</div>

{#if showBulkPanel && totalTp > 0 && canEdit}
	<div class="bg-base-200/70 border-base-300 mt-3 rounded-lg border p-3">
		<div class="mb-2 flex flex-wrap items-center justify-between gap-2">
			<span class="text-sm font-semibold">
				Terapkan Centang TP Massal ke {filteredSiswa.length} Siswa Tampil
			</span>
			<button type="button" class="btn btn-xs btn-primary" onclick={applyBulkTpToVisible}>
				<Icon name="check" />
				Terapkan ke Semua Tampil
			</button>
		</div>
		<div class="grid gap-3 md:grid-cols-2">
			<div class="bg-base-100 rounded-md p-2.5">
				<div class="text-success mb-1.5 text-xs font-bold uppercase">Capaian Tertinggi (T)</div>
				<div class="max-h-36 space-y-1 overflow-y-auto pr-1">
					{#each primaryTpList as tp, tpIdx (tp.id)}
						<label class="flex cursor-pointer items-start gap-2 text-xs">
							<input
								type="checkbox"
								class="checkbox checkbox-xs checkbox-success mt-0.5"
								checked={bulkOptimalIds.includes(tp.id)}
								onchange={() => toggleBulkTp(tp.id, 'T')}
							/>
							<span><strong>TP {tpIdx + 1}:</strong> {tp.deskripsi}</span>
						</label>
					{/each}
				</div>
			</div>
			<div class="bg-base-100 rounded-md p-2.5">
				<div class="text-warning mb-1.5 text-xs font-bold uppercase">Capaian Terendah (R)</div>
				<div class="max-h-36 space-y-1 overflow-y-auto pr-1">
					{#each primaryTpList as tp, tpIdx (tp.id)}
						<label class="flex cursor-pointer items-start gap-2 text-xs">
							<input
								type="checkbox"
								class="checkbox checkbox-xs checkbox-warning mt-0.5"
								checked={bulkPerluIds.includes(tp.id)}
								onchange={() => toggleBulkTp(tp.id, 'R')}
							/>
							<span><strong>TP {tpIdx + 1}:</strong> {tp.deskripsi}</span>
						</label>
					{/each}
				</div>
			</div>
		</div>
	</div>
{/if}

<div
	class="bg-base-100 dark:bg-base-200 mt-4 overflow-x-auto rounded-md shadow-md dark:shadow-none"
>
	<table class="border-base-200 table table-sm min-w-220 border dark:border-none">
		<thead>
			<tr class="bg-base-200 dark:bg-base-300 text-base-content text-left font-bold">
				<th class="w-12 text-center">No</th>
				<th class="min-w-52">Nama Siswa</th>
				<th class="w-32 text-center">Nilai Akhir</th>
				<th class="min-w-72">Capaian Tertinggi (T)</th>
				<th class="min-w-72">Capaian Terendah (R)</th>
			</tr>
		</thead>
		<tbody>
			{#each filteredSiswa as siswa, idx (siswa.muridId)}
				{@const draft = drafts[siswa.muridId]}
				{@const studentTps = getTpsForStudent(siswa.mapelId)}
				<tr class="hover:bg-base-200/40 align-top">
					<td class="pt-3 text-center font-medium">{siswa.no}</td>
					<td class="pt-2.5">
						<div class="font-medium">
							{@html searchQueryMarker(searchTerm, siswa.nama)}
						</div>
						{#if siswa.nisn}
							<div class="text-[11px] opacity-70">NISN: {siswa.nisn}</div>
						{/if}
						{#if siswa.agamaLabel}
							<div class="text-[11px] opacity-70">{siswa.agamaLabel}</div>
						{/if}
					</td>
					<td class="pt-2 text-center">
						{#if draft}
							<input
								type="number"
								min="0"
								max="100"
								step="0.01"
								data-bypass-row={idx}
								class="input input-sm input-bordered w-24 text-center font-bold"
								placeholder="0–100"
								disabled={!canEdit || totalTp === 0}
								bind:value={draft.nilaiAkhir}
								onkeydown={(e) => handleScoreKeydown(e, idx)}
							/>
						{/if}
					</td>
					<td class="py-2">
						{#if studentTps.length === 0}
							<span class="text-error text-xs">Belum ada TP</span>
						{:else if draft}
							<div class="max-h-36 space-y-1 overflow-y-auto pr-1">
								{#each studentTps as tp, tpIdx (tp.id)}
									<label class="flex cursor-pointer items-start gap-1.5 text-xs leading-snug">
										<input
											type="checkbox"
											class="checkbox checkbox-xs checkbox-success mt-0.5 shrink-0"
											disabled={!canEdit}
											checked={draft.optimalTpIds.includes(tp.id)}
											onchange={() => toggleStudentTp(siswa.muridId, tp.id, 'T')}
										/>
										<span>
											<span class="font-semibold">TP {tpIdx + 1}:</span>
											{tp.deskripsi}
										</span>
									</label>
								{/each}
							</div>
						{/if}
					</td>
					<td class="py-2">
						{#if studentTps.length === 0}
							<span class="text-error text-xs">Belum ada TP</span>
						{:else if draft}
							<div class="max-h-36 space-y-1 overflow-y-auto pr-1">
								{#each studentTps as tp, tpIdx (tp.id)}
									<label class="flex cursor-pointer items-start gap-1.5 text-xs leading-snug">
										<input
											type="checkbox"
											class="checkbox checkbox-xs checkbox-warning mt-0.5 shrink-0"
											disabled={!canEdit}
											checked={draft.perluTpIds.includes(tp.id)}
											onchange={() => toggleStudentTp(siswa.muridId, tp.id, 'R')}
										/>
										<span>
											<span class="font-semibold">TP {tpIdx + 1}:</span>
											{tp.deskripsi}
										</span>
									</label>
								{/each}
							</div>
						{/if}
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>

{#if showPasteModal}
	<dialog class="modal modal-open">
		<div class="modal-box max-w-md">
			<h3 class="text-lg font-bold">Paste Nilai Akhir dari Excel</h3>
			<p class="text-base-content/70 mt-1 text-xs">
				Salin satu kolom angka nilai (0–100) dari Excel, lalu tempel di bawah ini. Nilai akan
				diisikan berurutan sesuai {filteredSiswa.length} siswa yang sedang tampil.
			</p>
			<textarea
				class="textarea textarea-bordered mt-3 h-44 w-full font-mono text-sm"
				placeholder="85&#10;90&#10;78.5"
				bind:value={pasteText}></textarea>
			<div class="modal-action">
				<button type="button" class="btn btn-ghost" onclick={() => (showPasteModal = false)}>
					Batal
				</button>
				<button type="button" class="btn btn-primary" onclick={handleApplyPaste}>
					Terapkan Nilai
				</button>
			</div>
		</div>
		<form method="dialog" class="modal-backdrop">
			<button type="button" onclick={() => (showPasteModal = false)}>tutup</button>
		</form>
	</dialog>
{/if}
