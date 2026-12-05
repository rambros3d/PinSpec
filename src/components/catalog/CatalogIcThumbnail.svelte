<script lang="ts">
  import type { ThumbnailGeometry } from '../../core/package-thumbnail';
  import {
    getCachedJlcThumbnailUrl,
    markJlcThumbnailFailed,
    resolveJlcThumbnailUrl,
  } from '../../state/jlc-thumbnails';
  import PackageThumbnail from './PackageThumbnail.svelte';

  interface Props {
    partId: string;
    geometry: ThumbnailGeometry;
    size?: number;
  }

  let { partId, geometry, size = 44 }: Props = $props();

  let containerEl = $state<HTMLDivElement | null>(null);
  let imgEl = $state<HTMLImageElement | null>(null);
  let imageUrl = $state<string | null>(null);
  let imageLoaded = $state(false);
  let imageFailed = $state(false);

  $effect(() => {
    if (imgEl && imageUrl && !imageFailed && imgEl.complete && imgEl.naturalWidth > 0) {
      imageLoaded = true;
    }
  });

  $effect(() => {
    const currentPartId = partId;
    const cached = getCachedJlcThumbnailUrl(currentPartId);
    imageLoaded = false;
    imageFailed = cached === null;
    imageUrl = typeof cached === 'string' ? cached : null;

    if (cached !== undefined) return;
    const node = containerEl;
    if (!node || typeof IntersectionObserver === 'undefined') return;

    const controller = new AbortController();
    let started = false;

    const startLookup = () => {
      if (started) return;
      started = true;
      resolveJlcThumbnailUrl(currentPartId, controller.signal).then((url) => {
        if (controller.signal.aborted) return;
        if (url) {
          imageUrl = url;
        } else {
          imageFailed = true;
        }
      });
    };

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          startLookup();
        }
      },
      { rootMargin: '120px 0px' },
    );

    observer.observe(node);

    return () => {
      observer.disconnect();
      controller.abort();
    };
  });

  function handleImageLoad(event: Event): void {
    const img = event.currentTarget as HTMLImageElement | null;
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      handleImageError();
      return;
    }
    imageLoaded = true;
  }

  function handleImageError(): void {
    imageLoaded = false;
    imageFailed = true;
    imageUrl = null;
    markJlcThumbnailFailed(partId);
  }
</script>

<div
  bind:this={containerEl}
  class="relative shrink-0 overflow-hidden"
  style={`width:${size}px;height:${size}px;`}
>
  <div class={`transition-opacity duration-150 ${imageLoaded && !imageFailed ? 'opacity-0' : 'opacity-100'}`}>
    <PackageThumbnail {geometry} {size} />
  </div>
  {#if imageUrl && !imageFailed}
    <img
      bind:this={imgEl}
      src={imageUrl}
      alt=""
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      referrerpolicy="no-referrer"
      onload={handleImageLoad}
      onerror={handleImageError}
      class={`pointer-events-none absolute inset-0 size-full rounded-box border border-base-300 bg-base-100 object-contain p-0.5 transition-opacity duration-150 ${imageLoaded ? 'opacity-100' : 'opacity-0'}`}
    />
  {/if}
</div>
