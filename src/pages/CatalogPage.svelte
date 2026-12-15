<script lang="ts">
  import AltArrowDown from '@solar-icons/svelte/bold-duotone/alt-arrow-down';
  import AltArrowRight from '@solar-icons/svelte/bold-duotone/alt-arrow-right';
  import AltArrowUp from '@solar-icons/svelte/bold-duotone/alt-arrow-up';
  import Cpu from '@solar-icons/svelte/bold-duotone/cpu';
  import Search from '@solar-icons/svelte/bold-duotone/magnifier';
  import X from '@solar-icons/svelte/bold-duotone/close';
  import { onMount } from 'svelte';
  import CatalogIcThumbnail from '../components/catalog/CatalogIcThumbnail.svelte';
  import {
    nextCatalogSort,
    sortCatalogEntries,
    type CatalogSortDirection,
    type CatalogSortField,
  } from '../core/catalog-sort';
  import { thumbnailGeometryFromIndex } from '../core/package-thumbnail';
  import {
    buildVendorTabs,
    catalogFamilies,
    catalogPackageKinds,
  } from '../core/vendor-view';
  import { catalogStore, searchCatalogEntries } from '../state/catalog.svelte';
  import { discoveryPreferences } from '../state/discovery-preferences.svelte';
  import { router } from '../state/router.svelte';

  const SORT_COLUMNS: ReadonlyArray<{
    field: CatalogSortField;
    label: string;
    thClass: string;
    alignRight?: boolean;
  }> = [
    { field: 'part', label: 'Part', thClass: 'px-4 py-2' },
    { field: 'vendor', label: 'Vendor', thClass: 'px-2 py-2' },
    { field: 'family', label: 'Family', thClass: 'px-2 py-2' },
    { field: 'package', label: 'Package', thClass: 'px-2 py-2' },
    { field: 'pins', label: 'Pins', thClass: 'px-2 py-2 text-right', alignRight: true },
    { field: 'flash', label: 'Flash (KB)', thClass: 'px-2 py-2 text-right', alignRight: true },
    { field: 'ram', label: 'RAM (KB)', thClass: 'px-2 py-2 text-right', alignRight: true },
  ];

  /* Discovery filters are localStorage-only preferences, never shareable. */
  const filters = discoveryPreferences.catalog;
  /* Sort order is transient view state; it never enters any persisted schema. */
  let sortBy = $state<CatalogSortField>('part');
  let sortDir = $state<CatalogSortDirection>('asc');

  const vendorTabs = $derived(buildVendorTabs(catalogStore.meta, catalogStore.index));
  const familyOptions = $derived(catalogFamilies(catalogStore.index));
  const packageOptions = $derived(catalogPackageKinds(catalogStore.index));
  const results = $derived(
    searchCatalogEntries(
      catalogStore.index,
      filters.query,
      { vendor: filters.vendor, family: filters.family, packageKind: filters.package },
      500,
    ),
  );
  const sortedResults = $derived(sortCatalogEntries(results, sortBy, sortDir));
  const hasFilters = $derived(
    filters.query.trim().length > 0 ||
      filters.vendor !== 'all' ||
      filters.family !== '' ||
      filters.package !== '',
  );

  function resetFilters(): void {
    filters.reset();
  }

  function toggleSort(field: CatalogSortField): void {
    const next = nextCatalogSort(sortBy, sortDir, field);
    sortBy = next.field;
    sortDir = next.direction;
  }

  function ariaSortFor(field: CatalogSortField): 'ascending' | 'descending' | 'none' {
    if (sortBy !== field) return 'none';
    return sortDir === 'asc' ? 'ascending' : 'descending';
  }

  onMount(() => {
    catalogStore.ensureLoaded();
  });
</script>

<div class="shell-route flex flex-col bg-base-200 text-foreground">
  <main class="max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-8 space-y-4 sm:space-y-6 flex-1">
    <p class="text-[11px] text-base-content/60 font-mono-tabular">
      {#if catalogStore.meta}
        {catalogStore.index.length.toLocaleString()} parts indexed
      {:else}
        Loading generated catalog
      {/if}
    </p>
    <section class="card card-border bg-base-100 p-3.5 sm:p-5 space-y-3 sm:space-y-4">
      <div class="flex items-center gap-2.5">
        <Search class="size-4 text-base-content/40 shrink-0" />
        <input
          bind:value={filters.query}
          type="text"
          class="input w-full font-mono"
          placeholder="Filter by part, family, package or core"
          aria-label="Search the catalog"
        />
        {#if hasFilters}
          <button type="button" onclick={resetFilters} class="btn btn-ghost btn-sm btn-square" aria-label="Clear filters" title="Clear filters">
            <X class="size-4" />
          </button>
        {/if}
      </div>
      <div class="flex flex-wrap items-center gap-1.5 text-xs">
        {#each vendorTabs as tab (tab.id)}
          <button
            type="button"
            onclick={() => (filters.vendor = tab.id)}
            class={`btn btn-sm font-mono whitespace-nowrap ${filters.vendor === tab.id ? 'btn-primary' : 'btn-outline'}`}
          >
            {tab.label} <span class="font-mono-tabular opacity-75">({tab.count})</span>
          </button>
        {/each}
        <span class="hidden sm:inline text-base-content/60 mx-0.5">|</span>
        <label class="inline-flex items-center gap-1 text-base-content/60">
          Family
          <select bind:value={filters.family} class="select select-sm" aria-label="Filter by family">
            <option value="">All</option>
            {#each familyOptions as fam (fam)}
              <option value={fam}>{fam}</option>
            {/each}
          </select>
        </label>
        <label class="inline-flex items-center gap-1 text-base-content/60">
          Package
          <select bind:value={filters.package} class="select select-sm" aria-label="Filter by package">
            <option value="">All</option>
            {#each packageOptions as pkg (pkg)}
              <option value={pkg}>{pkg}</option>
            {/each}
          </select>
        </label>
      </div>
    </section>

    {#if catalogStore.indexError}
      <div role="alert" class="alert alert-soft alert-error p-8 text-center space-y-3">
        <p class="text-sm">{catalogStore.indexError}</p>
        <button type="button" onclick={() => catalogStore.retry()} class="btn btn-sm btn-outline">
          Retry catalog load
        </button>
      </div>
    {:else if catalogStore.loadingIndex}
      <p class="py-10 text-center text-xs text-base-content/60">
        <span class="loading loading-spinner loading-xs"></span>
        Loading multi-vendor catalog...
      </p>
    {:else if results.length === 0}
      <p class="py-10 text-center text-xs text-base-content/60">No parts matched the current filters.</p>
    {:else}
      <section class="card card-border bg-base-100 overflow-hidden">
        <!-- Compact card-list for narrow screens (< md) -->
        <div class="md:hidden">
          <div class="flex items-center justify-between gap-2 px-3 py-2 border-b border-base-300 bg-base-200 text-xs">
            <span class="font-mono-tabular text-base-content/60">
              {sortedResults.length} shown
            </span>
            <div class="flex items-center gap-1.5">
              <label class="inline-flex items-center gap-1 text-base-content/60">
                <span>Sort</span>
                <select
                  bind:value={sortBy}
                  class="select select-xs"
                  aria-label="Sort catalog results"
                >
                  {#each SORT_COLUMNS as col (col.field)}
                    <option value={col.field}>{col.label}</option>
                  {/each}
                </select>
              </label>
              <button
                type="button"
                onclick={() => (sortDir = sortDir === 'asc' ? 'desc' : 'asc')}
                aria-label={sortDir === 'asc' ? 'Sort descending' : 'Sort ascending'}
                title={sortDir === 'asc' ? 'Ascending' : 'Descending'}
                class="btn btn-ghost btn-xs btn-square min-h-8 min-w-8"
              >
                {#if sortDir === 'asc'}
                  <AltArrowUp class="size-3.5" />
                {:else}
                  <AltArrowDown class="size-3.5" />
                {/if}
              </button>
            </div>
          </div>
          <div class="divide-y divide-base-300">
            {#each sortedResults as entry (entry.id)}
              <a
                href={`#/mcu/${encodeURIComponent(entry.id)}`}
                aria-label={`Open ${entry.id}`}
                class="flex items-center gap-3 px-3 py-3 min-h-[68px] hover:bg-base-200/70 transition-colors"
              >
                <div class="shrink-0">
                  <CatalogIcThumbnail
                    partId={entry.id}
                    geometry={thumbnailGeometryFromIndex(entry)}
                    size={44}
                  />
                </div>
                <div class="min-w-0 flex-1 space-y-0.5">
                  <div class="flex items-center gap-1.5 min-w-0">
                    <span class="font-mono text-sm font-semibold text-foreground truncate">
                      {entry.id}
                    </span>
                    {#if entry.module}
                      <span class="badge badge-xs badge-outline font-mono text-[9px] uppercase shrink-0">MODULE</span>
                    {/if}
                  </div>
                  <div class="text-xs font-mono text-base-content/70 truncate">
                    {entry.vendor} · {entry.family} · {entry.package}
                  </div>
                  <div class="text-[11px] font-mono-tabular text-base-content/60 truncate">
                    {entry.pinCount} pins · {entry.flashKb ?? '—'} KB flash · {entry.ramKb ?? '—'} KB RAM
                  </div>
                </div>
                <AltArrowRight class="size-4 text-base-content/40 shrink-0" aria-hidden="true" />
              </a>
            {/each}
          </div>
        </div>

        <!-- Full engineering table for medium and wide screens (md+) -->
        <div class="hidden md:block overflow-x-auto">
          <table class="table table-sm w-full text-left text-xs">
            <thead class="bg-base-200 text-[11px] text-base-content/60 uppercase tracking-wide">
              <tr>
                <th class="w-12 px-2 py-2 font-medium">Outline</th>
                {#each SORT_COLUMNS as col (col.field)}
                  <th class={`${col.thClass} font-medium`} aria-sort={ariaSortFor(col.field)}>
                    <button
                      type="button"
                      onclick={() => toggleSort(col.field)}
                      class={`inline-flex items-center gap-1 uppercase tracking-wide transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-info cursor-pointer ${
                        col.alignRight ? 'justify-end' : ''
                      } ${sortBy === col.field ? 'text-foreground font-semibold' : 'text-base-content/60'}`}
                    >
                      <span>{col.label}</span>
                      {#if sortBy === col.field}
                        {#if sortDir === 'asc'}
                          <AltArrowUp class="size-3.5 shrink-0" aria-hidden="true" />
                        {:else}
                          <AltArrowDown class="size-3.5 shrink-0" aria-hidden="true" />
                        {/if}
                      {:else}
                        <AltArrowDown class="size-3.5 shrink-0 opacity-25" aria-hidden="true" />
                      {/if}
                    </button>
                  </th>
                {/each}
                <th class="px-2 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {#each sortedResults as entry (entry.id)}
                <tr class="border-t border-base-300">
                  <td class="w-12 px-2 py-2">
                    <CatalogIcThumbnail
                      partId={entry.id}
                      geometry={thumbnailGeometryFromIndex(entry)}
                      size={44}
                    />
                  </td>
                  <td class="px-4 py-2">
                    <a
                      href={`#/mcu/${encodeURIComponent(entry.id)}`}
                      class="flex items-center gap-2 font-mono font-semibold text-foreground hover:text-info"
                      aria-label={`Open ${entry.id}`}
                    >
                      <Cpu class="size-3.5 text-base-content/40 shrink-0" />
                      {entry.id}
                      {#if entry.module}
                        <span class="badge badge-xs badge-outline font-mono text-[9px] uppercase">MODULE</span>
                      {/if}
                    </a>
                  </td>
                  <td class="px-2 py-2 font-mono text-base-content/60">{entry.vendor}</td>
                  <td class="px-2 py-2 font-mono text-base-content/60">{entry.family}</td>
                  <td class="px-2 py-2 font-mono text-foreground">{entry.package}</td>
                  <td class="px-2 py-2 text-right font-mono-tabular text-base-content/60">{entry.pinCount}</td>
                  <td class="px-2 py-2 text-right font-mono-tabular text-base-content/60">
                    {entry.flashKb ?? '—'}
                  </td>
                  <td class="px-2 py-2 text-right font-mono-tabular text-base-content/60">
                    {entry.ramKb ?? '—'}
                  </td>
                  <td class="px-2 py-2 text-right">
                    <button
                      type="button"
                      onclick={() => router.navigateMcu(entry.id)}
                      class="btn btn-xs btn-outline"
                    >
                      Open
                    </button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </section>
    {/if}
  </main>
</div>
