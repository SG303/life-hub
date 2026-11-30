<script lang="ts">
  import type { AgentItem } from '../lib/api';
  import { dueLabel, isOverdue } from '../lib/format';
  import { router } from '../lib/router.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';

  let {
    item,
    today,
    onconvert,
    onstrike,
  }: {
    item: AgentItem;
    today: string;
    onconvert: (item: AgentItem) => void;
    onstrike: (item: AgentItem) => void;
  } = $props();

  let menuOpen = $state(false);

  const open = $derived(item.status === 'open');
  const late = $derived(open && isOverdue(item.followUpDate, today));
  const outcome = $derived(
    item.status === 'taken_over'
      ? 'Von dir übernommen'
      : item.status === 'done'
        ? `Erledigt${item.closeReason ? `: ${item.closeReason}` : ''}`
        : item.status === 'dropped'
          ? `Verworfen${item.closeReason ? `: ${item.closeReason}` : ''}`
          : '',
  );

  function openChat(event: MouseEvent) {
    event.preventDefault();
    router.go(`/chat?thread=${item.chatId}`);
  }

  function fromMenu(action: () => void) {
    menuOpen = false;
    action();
  }
</script>

<!-- Agent-written text: plain interpolation only (escaped), never Markdown or HTML. -->
<li class="item" class:closed={!open} class:late data-testid="agent-item">
  <span class="mark" aria-hidden="true"><Icon name="agent" size={16} /></span>
  <div class="body">
    <p class="title">{item.title}</p>
    <p class="meta">
      {#if open && item.followUpDate}
        <span class="date">Nachfassen: {dueLabel(item.followUpDate, today)}</span>
      {/if}
      {#if outcome}<span class="outcome">{outcome}</span>{/if}
      {#if item.chatId !== null && item.chatTitle !== null}
        <a class="chat" href="/chat?thread={item.chatId}" onclick={openChat}>Aus Chat «{item.chatTitle}»</a>
      {/if}
    </p>
    {#if item.note && open}<p class="note">{item.note}</p>{/if}
  </div>
  <button class="button quiet menu" type="button" onclick={() => (menuOpen = true)} aria-label="Aktionen: {item.title}">
    <Icon name="more" size={20} />
  </button>
  <Sheet bind:open={menuOpen} title={item.title}>
    <ul class="menu-list">
      {#if open}
        <li>
          <button type="button" onclick={() => fromMenu(() => onconvert(item))}><Icon name="tasks" />In Aufgabe umwandeln</button>
        </li>
      {/if}
      <li>
        <button class="danger" type="button" onclick={() => fromMenu(() => onstrike(item))}><Icon name="trash" />Streichen</button>
      </li>
    </ul>
  </Sheet>
</li>

<style>
  .item {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 0.25rem 0.85rem;
    padding: 0.75rem 0;
    border-top: 1px solid var(--line);
  }

  /* Not a checkbox: a dashed ring says «kept in mind by the agent», not «yours to tick». */
  .mark {
    display: grid;
    place-items: center;
    width: 1.85rem;
    height: 1.85rem;
    margin-top: -0.1rem;
    border: 1.5px dashed var(--accent);
    border-radius: 50%;
    color: var(--accent-ink);
  }

  .closed .mark {
    border-color: var(--line);
    color: var(--soft);
  }

  .body {
    min-width: 0;
    align-self: center;
  }

  .title {
    margin: 0;
    font-size: 1.0625rem;
    font-weight: 600;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .closed .title {
    color: var(--soft);
    font-weight: 500;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.75rem;
    margin: 0.15rem 0 0;
  }

  .meta:empty {
    display: none;
  }

  /* A missed date is noted, not alarmed: warm ink, no badge. */
  .late .date {
    color: var(--warn);
    font-weight: 600;
  }

  .outcome {
    overflow-wrap: anywhere;
  }

  .chat {
    color: var(--accent-ink);
    font-weight: 600;
    text-decoration: none;
    overflow-wrap: anywhere;
  }

  .chat:hover,
  .chat:focus-visible {
    text-decoration: underline;
  }

  .note {
    margin: 0.35rem 0 0;
    color: var(--soft);
    white-space: pre-line;
    overflow-wrap: anywhere;
    max-width: 65ch;
  }

  .menu {
    align-self: start;
    width: 2.75rem;
    margin: -0.4rem -0.6rem -0.4rem 0;
    padding: 0;
    justify-content: center;
  }
</style>
