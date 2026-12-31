<script lang="ts">
  import type { ScioSummary } from '../lib/api';
  import { sinceLabel } from '../lib/dates';
  import { serverText, tr } from '../lib/i18n/index.svelte';
  import { router } from '../lib/router.svelte';

  let { summary }: { summary: Extract<ScioSummary, { enabled: true }> } = $props();

  const data = $derived(summary.data);
  const error = $derived(serverText(summary.error ?? '', summary.detail));
  const stale = $derived(summary.state === 'error');

  function openSettings(event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    router.go('/mehr?scio');
  }

  const countLabel = $derived.by(() => {
    if (!data) return '';
    if (data.dueToday > 0) return tr.scio.due(data.dueToday, data.reviewsToday, data.dailyGoal);
    return data.currentStreak > 0 ? tr.scio.streak(data.currentStreak) : '';
  });
</script>

<section class="scio" aria-labelledby="h-scio" data-testid="scio-shelf">
  <div class="section-head">
    <h2 id="h-scio">{tr.scio.title}</h2>
    {#if countLabel}<span class="meta">{countLabel}</span>{/if}
  </div>

  {#if stale}
    <p class="notice error" role="status">
      {summary.updatedAt ? `${error} ${sinceLabel(summary.updatedAt)}` : error}
      {#if summary.code}
        <a href="/mehr?scio" onclick={openSettings}>{summary.code === 'key_rejected' ? tr.apps.newKey : tr.apps.enterKey}</a>
      {/if}
    </p>
  {/if}

  {#if data}
    <div class={{ stale }}>
      {#if data.decks.length}
        <ul class="decks">
          {#each data.decks as deck (deck.id)}
            <li>
              <a class="deck" href={deck.studyUrl} target="_blank" rel="noopener noreferrer" data-testid="scio-deck">
                <span class="due">{deck.due}<span class="visually-hidden">{tr.scio.dueCards}</span></span>
                <span class="title">{deck.title}</span>
                {#if deck.subject}<span class="meta">{deck.subject}</span>{/if}
                <span class="split" aria-hidden="true">
                  {#if deck.dueReviews}<i style:flex-grow={deck.dueReviews}></i>{/if}
                  {#if deck.newAvailable}<u style:flex-grow={deck.newAvailable}></u>{/if}
                </span>
                <span class="visually-hidden">{tr.scio.split(deck.dueReviews, deck.newAvailable)}</span>
              </a>
            </li>
          {/each}
          <li>
            <a class="deck all" href={data.decksUrl} target="_blank" rel="noopener noreferrer">
              <span class="title">{tr.scio.allDecks}</span>
              <span class="meta">{tr.scio.decks(data.deckCount)}</span>
            </a>
          </li>
        </ul>
        <p class="legend" aria-hidden="true">
          <span><i></i>{tr.scio.review}</span>
          <span><u></u>{tr.scio.new}</span>
        </p>
      {:else}
        <a class="text-action" href={data.decksUrl} target="_blank" rel="noopener noreferrer">{tr.scio.allLearned}</a>
        {#if data.dailyGoal}<p class="meta goal">{tr.scio.goal(data.reviewsToday, data.dailyGoal)}</p>{/if}
      {/if}
    </div>
  {/if}
</section>

<style>
  .notice {
    margin: 0.4rem 0 0.75rem;
    font-size: var(--text-s);
  }

  .notice a {
    display: inline-flex;
    align-items: center;
    min-height: 2.75rem;
    font-weight: 600;
  }

  .goal {
    margin: 0;
  }

  /* An old state stays readable but recedes while Scio is unreachable. */
  .stale {
    opacity: 0.6;
  }

  /* One column per deck between hairlines, to swipe through sideways. */
  .decks {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: max(42%, 9.5rem);
    margin: 0.5rem calc(-1 * var(--gutter)) 0;
    padding: 0 var(--gutter);
    list-style: none;
    overflow-x: auto;
    scroll-snap-type: x mandatory;
    scroll-padding-inline: var(--gutter);
    scrollbar-width: none;
  }

  .decks li {
    display: grid;
    border-left: 1px solid var(--line);
    scroll-snap-align: start;
  }

  .decks li:first-child {
    border-left: 0;
  }

  .deck {
    display: flex;
    flex-direction: column;
    padding: 0.1rem 0.9rem;
    color: var(--ink);
    text-decoration: none;
  }

  .decks li:first-child .deck {
    padding-left: 0;
  }

  .deck:hover .title {
    text-decoration: underline;
    text-decoration-color: var(--accent);
    text-decoration-thickness: 2px;
  }

  .deck:focus-visible {
    outline-offset: -2px;
  }

  .due {
    font-size: 2.75rem;
    font-weight: 600;
    letter-spacing: -0.06em;
    line-height: 1.05;
  }

  .title {
    margin-top: 0.25rem;
    font-size: 0.9063rem;
    font-weight: 500;
    line-height: 1.35;
    overflow-wrap: anywhere;
    hyphens: auto;
  }

  .all .title {
    margin-top: 0.8rem;
  }

  /* The bar sits at the bottom so bars line up across one- and two-line titles. */
  .split {
    display: flex;
    gap: 2px;
    flex: none;
    height: 5px;
    margin-top: auto;
  }

  .split i,
  .legend i {
    background: var(--accent);
  }

  .split u,
  .legend u {
    background: color-mix(in srgb, var(--soft) 55%, transparent);
  }

  .deck .title:has(+ .split),
  .deck .meta:has(+ .split) {
    margin-bottom: 0.75rem;
  }

  .legend {
    display: flex;
    gap: 1.1rem;
    margin: 0.7rem 0 0;
    color: var(--soft);
    font-size: 0.75rem;
  }

  .legend :is(i, u) {
    display: inline-block;
    width: 0.75rem;
    height: 5px;
    margin-right: 0.45rem;
    vertical-align: middle;
  }
</style>
