<script lang="ts">
  import { api, type Task } from '../lib/api';
  import { compactLabel, dueLabel, isOverdue } from '../lib/format';
  import { askAgent } from '../lib/router.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';
  import SwipeRow from './SwipeRow.svelte';

  let {
    task,
    today,
    categories = [],
    compact = false,
    swipeOpen = false,
    onswipeopen,
    onswiperight,
    ontoggle,
    onchange,
  }: {
    task: Task;
    today: string;
    categories?: string[];
    compact?: boolean;
    swipeOpen?: boolean;
    onswipeopen?: (open: boolean) => void;
    onswiperight?: (task: Task) => void;
    /** Replaces the checkbox's own done toggle, e.g. to offer an undo. */
    ontoggle?: (task: Task) => void;
    onchange: () => void;
  } = $props();

  let editing = $state(false);
  let menuOpen = $state(false);
  let confirmDelete = $state(false);
  let cancelDelete = $state<HTMLButtonElement>();

  // Keep keyboard focus inside the row when the trash button is swapped for the confirmation.
  $effect(() => {
    if (confirmDelete) cancelDelete?.focus();
  });
  let error = $state('');
  let draft = $state({ title: '', note: '', dueDate: '', category: '' });

  const overdue = $derived(!task.done && isOverdue(task.dueDate, today));
  const aside = $derived(compactLabel(task.dueDate, task.category, today));

  async function run(action: () => Promise<unknown>) {
    error = '';
    try {
      await action();
      onchange();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  /** Closes the action sheet first so the inline form or confirmation is what gets focus. */
  function fromMenu(action: () => void) {
    menuOpen = false;
    action();
  }

  function startEdit() {
    draft = { title: task.title, note: task.note ?? '', dueDate: task.dueDate ?? '', category: task.category ?? '' };
    editing = true;
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    await run(async () => {
      await api.updateTask(task.id, {
        title: draft.title,
        note: draft.note || null,
        dueDate: draft.dueDate || null,
        category: draft.category || null,
      });
      editing = false;
    });
  }
</script>

{#snippet inner()}
  <label class="check">
    <input
      type="checkbox"
      checked={task.done}
      onchange={() => (ontoggle ? ontoggle(task) : void run(() => api.updateTask(task.id, { done: !task.done })))}
    />
    <span class="ring" aria-hidden="true"><Icon name="check" size={17} /></span>
    <span class="visually-hidden">{task.done ? 'Als offen markieren' : 'Als erledigt markieren'}: {task.title}</span>
  </label>

  <div class="body">
    {#if editing}
      <form class="edit" onsubmit={save}>
        <label class="field">Titel<input class="input" bind:value={draft.title} required maxlength="200" /></label>
        <div class="row">
          <label class="field">Fällig<input class="input" type="date" bind:value={draft.dueDate} /></label>
          <label class="field"
            >Liste<input class="input" bind:value={draft.category} maxlength="60" list="task-categories" /></label
          >
        </div>
        <label class="field">Notiz<textarea class="input" bind:value={draft.note} maxlength="4000"></textarea></label>
        <div class="toolbar">
          <button class="button primary" type="submit">Speichern</button>
          <button class="button quiet" type="button" onclick={() => (editing = false)}>Abbrechen</button>
        </div>
        <datalist id="task-categories">
          {#each categories as category (category)}<option value={category}></option>{/each}
        </datalist>
      </form>
    {:else}
      <p class="title">{task.title}</p>
      {#if !compact}
        <p class="meta">
          {#if task.dueDate}<span class="due">{dueLabel(task.dueDate, today)}</span>{/if}
          {#if task.category}<span class="category">{task.category}</span>{/if}
          {#if task.createdByAgent}<span class="origin">Vom Agenten</span>{/if}
        </p>
        {#if task.note}<p class="note">{task.note}</p>{/if}
      {/if}
    {/if}
    {#if error}<p class="notice error" role="alert">{error}</p>{/if}
  </div>

  {#if compact}
    {#if aside || task.createdByAgent}
      <span class="aside" class:due={overdue}>
        {#if task.createdByAgent}
          <span class="origin-mark" title="Vom Agenten"><Icon name="agent" size={15} /><span class="visually-hidden">Vom Agenten</span></span>
        {/if}{aside}
      </span>
    {/if}
  {:else if confirmDelete}
    <div class="actions">
      <span class="confirm">Aufgabe löschen?</span>
      <button class="button danger" type="button" onclick={() => run(() => api.deleteTask(task.id))}>Löschen</button>
      <button class="button quiet" type="button" bind:this={cancelDelete} onclick={() => (confirmDelete = false)}>Abbrechen</button>
    </div>
  {:else if !editing}
    <button class="button quiet menu" type="button" onclick={() => (menuOpen = true)} aria-label="Aktionen: {task.title}">
      <Icon name="more" size={20} />
    </button>
    <Sheet bind:open={menuOpen} title={task.title}>
      <ul class="menu-list">
        <li>
          <button type="button" onclick={() => fromMenu(() => askAgent('task', task.id))}><Icon name="agent" />Agent fragen</button>
        </li>
        <li><button type="button" onclick={() => fromMenu(startEdit)}><Icon name="edit" />Bearbeiten</button></li>
        <li>
          <button class="danger" type="button" onclick={() => fromMenu(() => (confirmDelete = true))}><Icon name="trash" />Löschen</button>
        </li>
      </ul>
    </Sheet>
  {/if}
{/snippet}

{#if compact}
  <li class="task compact" class:done={task.done} class:overdue data-testid="task">
    {@render inner()}
  </li>
{:else}
  <SwipeRow
    testid="task"
    enabled={!editing && !confirmDelete && !menuOpen}
    open={swipeOpen}
    onopen={onswipeopen}
    right={{
      label: task.done ? 'Öffnen' : 'Erledigt',
      icon: task.done ? 'undo' : 'check',
      onclick: () => (onswiperight ? onswiperight(task) : void run(() => api.updateTask(task.id, { done: !task.done }))),
    }}
    left={[
      { label: 'Bearbeiten', icon: 'edit', tone: 'neutral', onclick: startEdit },
      { label: 'Löschen', icon: 'trash', tone: 'danger', onclick: () => (confirmDelete = true) },
    ]}
  >
    <div class="task" class:done={task.done} class:overdue>
      {@render inner()}
    </div>
  </SwipeRow>
{/if}

<style>
  .task {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 0.25rem 0.85rem;
    padding: 0.75rem 0.75rem 0.75rem 1.25rem;
  }

  .menu {
    align-self: start;
    width: 2.75rem;
    margin: -0.4rem 0 -0.4rem;
    padding: 0;
    justify-content: center;
  }

  .check {
    position: relative;
    display: grid;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    margin: -0.4rem 0 0 -0.45rem;
    cursor: pointer;
  }

  .check input {
    position: absolute;
    inset: 0;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .ring {
    display: grid;
    place-items: center;
    width: 1.85rem;
    height: 1.85rem;
    border: 2px solid var(--accent);
    border-radius: 50%;
    color: transparent;
    transition: background-color 180ms ease, transform 180ms ease;
  }

  .ring :global(svg) {
    stroke-width: 2.6;
  }

  .check:hover .ring {
    background: var(--accent-wash);
  }

  .check input:focus-visible + .ring {
    outline: 3px solid var(--accent);
    outline-offset: 3px;
  }

  .done .ring {
    background: var(--accent);
    color: var(--accent-on);
    transform: scale(1.04);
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

  .done .title {
    color: var(--soft);
    text-decoration: line-through;
    text-decoration-thickness: 1.5px;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.6rem;
    margin: 0.15rem 0 0;
  }

  .meta:empty {
    display: none;
  }

  /* Overdue is the only place ochre appears. */
  .overdue .due {
    padding: 0.05rem 0.55rem;
    border-radius: 999px;
    background: var(--badge);
    color: var(--badge-ink);
    font-weight: 650;
  }

  .origin {
    padding: 0.05rem 0.5rem;
    border-radius: 999px;
    background: var(--surface-2);
    color: var(--soft);
    font-weight: 600;
  }

  .origin-mark {
    display: inline-flex;
    vertical-align: -0.15em;
    margin-right: 0.3rem;
    color: var(--accent-ink);
  }

  .note {
    margin: 0.35rem 0 0;
    color: var(--soft);
    white-space: pre-line;
    overflow-wrap: anywhere;
    max-width: 65ch;
  }

  .actions {
    grid-column: 2 / -1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem;
    margin-left: -0.7rem;
  }

  .confirm {
    flex-basis: 100%;
    margin-left: 0.7rem;
    color: var(--soft);
    font-size: var(--step--1);
  }

  .edit {
    display: grid;
    gap: 0.75rem;
    max-width: 40rem;
  }

  .row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
    gap: 0.75rem;
  }

  /* Compact (Heute): one line, title left, due date or list right. */
  .compact {
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0 0.6rem;
    padding: 0.15rem 0;
    border-top: 1px solid var(--line);
  }

  .compact:first-child {
    border-top: 0;
  }

  .compact .check {
    margin: 0 0 0 -0.45rem;
  }

  .compact .ring {
    width: 1.6rem;
    height: 1.6rem;
  }

  .compact .title {
    font-size: var(--step-0);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .aside {
    color: var(--soft);
    font-size: var(--step--1);
    white-space: nowrap;
  }

  @media (min-width: 640px) {
    .compact {
      grid-template-columns: auto minmax(0, 1fr) auto;
      align-items: center;
    }
  }
</style>
