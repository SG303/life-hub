<script lang="ts">
  import type { BatzenSummary } from '../lib/api';
  import { dueLabel } from '../lib/batzen';
  import { sinceLabel } from '../lib/dates';
  import { serverText, tr } from '../lib/i18n/index.svelte';
  import { router } from '../lib/router.svelte';
  import Icon from './Icon.svelte';

  /** What Batzen says about this month, without amounts. Shown only when there is something to say. */
  let { summary }: { summary: Extract<BatzenSummary, { enabled: true }> } = $props();

  const data = $derived(summary.data);

  function openSettings(event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    router.go('/mehr?batzen');
  }
</script>

{#snippet line(text: string, href: string)}
  <li>
    <a {href} target="_blank" rel="noopener noreferrer"><span>{text}</span><Icon name="external" size={16} /></a>
  </li>
{/snippet}

<section class="batzen" aria-labelledby="h-batzen" data-testid="batzen-hint">
  <div class="section-head">
    <h2 id="h-batzen">{tr.batzen.title}</h2>
    {#if summary.state === 'error' && data && summary.updatedAt}<span class="meta">{sinceLabel(summary.updatedAt)}</span>{/if}
  </div>
  {#if summary.code}
    <p class="notice error" role="status">
      {serverText(summary.error ?? '', summary.detail)}
      <a href="/mehr?batzen" onclick={openSettings}>{summary.code === 'key_rejected' ? tr.apps.newKey : tr.apps.enterKey}</a>
    </p>
  {:else if data}
    <ul class="list">
      {#if data.due}{@render line(dueLabel(data.due), data.url)}{/if}
      {#if data.checkInDue}{@render line(tr.batzen.checkInDue, data.checkInUrl)}{/if}
    </ul>
  {/if}
</section>

<style>
  li {
    border-bottom: 1px solid var(--line);
  }

  li a {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    min-height: 3.25rem;
    padding: 0.5rem 0;
    text-decoration: none;
  }

  li span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  li a :global(svg) {
    flex: none;
    color: var(--soft);
  }

  .notice {
    margin: 0.4rem 0 0;
    font-size: var(--text-s);
  }

  .notice a {
    display: inline-flex;
    align-items: center;
    min-height: 2.75rem;
    font-weight: 600;
  }
</style>
