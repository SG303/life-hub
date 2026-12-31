<script lang="ts">
  import { api, type FeedSource, type FeedType } from '../lib/api';
  import { tr } from '../lib/i18n/index.svelte';

  /** Subscribes to a new feed or YouTube channel; used inside the «Neue Quelle» sheet. */
  let { onadded }: { onadded: (source: FeedSource) => void } = $props();

  const TYPES: FeedType[] = ['news', 'video', 'podcast'];
  let draft = $state({ url: '', type: '' as FeedType | '', title: '' });
  let adding = $state(false);
  let error = $state('');

  async function add(event: SubmitEvent) {
    event.preventDefault();
    adding = true;
    error = '';
    try {
      const source = await api.addSource({ url: draft.url, type: draft.type || undefined, title: draft.title || undefined });
      draft = { url: '', type: '', title: '' };
      onadded(source);
    } catch (e) {
      error = (e as Error).message;
    } finally {
      adding = false;
    }
  }
</script>

<form class="form" onsubmit={add} aria-label={tr.sources.form}>
  <label class="field">
    {tr.sources.url}
    <!-- svelte-ignore a11y_autofocus -->
    <input
      class="input"
      type="url"
      bind:value={draft.url}
      required
      placeholder={tr.sources.urlPlaceholder}
      autocomplete="off"
      autofocus
    />
  </label>
  <div class="row">
    <label class="field">
      {tr.common.type}
      <select class="input" bind:value={draft.type}>
        <option value="">{tr.sources.detectType}</option>
        {#each TYPES as t (t)}<option value={t}>{tr.feeds.typeOf[t]}</option>{/each}
      </select>
    </label>
    <label class="field">{tr.sources.titleOptional}<input class="input" bind:value={draft.title} maxlength="200" /></label>
  </div>
  {#if error}<p class="notice error" role="alert">{error}</p>{/if}
  <button class="button primary" type="submit" disabled={adding}>
    {adding ? tr.sources.checking : tr.sources.subscribe}
  </button>
</form>

<style>
  .form {
    display: grid;
    gap: 0.85rem;
  }

  .row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
    gap: 0.75rem;
  }

  .notice {
    margin: 0;
  }
</style>
