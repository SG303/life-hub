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
  <span class="mark" aria-hidden="true"><Icon name="chat" size={20} /></span>
  <div class="body">
    <p class="title">{item.title}</p>
    <p class="meta">
      {#if open && item.followUpDate}
        <span class="date">Nachfassen: {dueLabel(item.followUpDate, today)}</span>
      {/if}
      {#if outcome}<span class="outcome">{outcome}</span>{/if}
      {#if item.chatId !== null && item.chatTitle !== null}
        <a class="text-action" href="/chat?thread={item.chatId}" onclick={openChat}>Aus Chat «{item.chatTitle}»</a>
      {/if}
    </p>
    {#if item.note && open}<p class="note">{item.note}</p>{/if}
  </div>
  <button class="icon-button menu" type="button" onclick={() => (menuOpen = true)} aria-label="Aktionen: {item.title}">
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
    grid-template-columns: 1.65rem minmax(0, 1fr) auto;
    gap: 0 0.95rem;
    padding: 0.6rem 0;
  }

  /* Not a checkbox: a speech bubble says «kept in mind by the agent», not «yours to tick». */
  .mark {
    display: grid;
    place-items: center;
    width: 1.65rem;
    height: 1.5rem;
    color: var(--soft);
  }

  .body {
    min-width: 0;
    align-self: center;
  }

  .title {
    margin: 0;
    font-weight: 500;
    line-height: 1.36;
    overflow-wrap: anywhere;
  }

  .closed .title {
    color: var(--soft);
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 0.9rem;
    margin: 0.1rem 0 0;
  }

  .meta:empty {
    display: none;
  }

  .late .date {
    color: var(--warn);
    font-weight: 600;
  }

  .outcome {
    overflow-wrap: anywhere;
  }

  .note {
    margin: 0.35rem 0 0;
    color: var(--soft);
    font-size: var(--text-s);
    white-space: pre-line;
    overflow-wrap: anywhere;
    max-width: 65ch;
  }

  .menu {
    align-self: start;
    margin: -0.55rem -0.7rem -0.55rem 0;
  }
</style>
