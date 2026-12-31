<script lang="ts">
  import FeedEntry from '../components/FeedEntry.svelte';
  import BatzenHint from '../components/BatzenHint.svelte';
  import ScioShelf from '../components/ScioShelf.svelte';
  import TaskCreateSheet from '../components/TaskCreateSheet.svelte';
  import TaskItem from '../components/TaskItem.svelte';
  import UndoToast from '../components/UndoToast.svelte';
  import { api, type BatzenSummary, type Cockpit, type FeedItem, type FeedType, type ScioSummary, type Task } from '../lib/api';
  import { feedRefresh } from '../lib/feedRefresh.svelte';
  import { showFeedType } from '../lib/feedsView.svelte';
  import { nextMonday } from '../lib/dates';
  import { tr } from '../lib/i18n/index.svelte';
  import { lastSeen } from '../lib/lastSeen';
  import { linkFor } from '../lib/linkApps.svelte';
  import { router } from '../lib/router.svelte';
  import { taskDraftFromFeedItem } from '../lib/swipe';

  let cockpit = $state<Cockpit | undefined>(lastSeen.cockpit);
  let agent = $state<{ configured: boolean; reachable: boolean | null } | undefined>(lastSeen.agentStatus);
  let scio = $state<ScioSummary | undefined>(lastSeen.scio);
  let scioLoaded = $state(lastSeen.scio !== undefined);
  let batzen = $state<BatzenSummary | undefined>(lastSeen.batzen);
  let batzenLoaded = $state(lastSeen.batzen !== undefined);
  let error = $state('');
  let undo = $state<{ id: number; message: string; onundo: () => Promise<void> } | undefined>();
  let undoSeq = 0;
  let taskSheetOpen = $state(false);
  let taskSourceItem = $state<FeedItem | undefined>();
  let taskCategories = $state<string[]>([]);
  /** The one row whose swipe actions are open. */
  let openSwipe = $state<string | null>(null);

  async function load() {
    try {
      const next = await api.cockpit();
      cockpit = lastSeen.cockpit = next;
      error = '';
    } catch (e) {
      error = (e as Error).message;
    }
  }

  // Loads on opening and again whenever a background refresh of the feeds has finished.
  $effect(() => {
    void feedRefresh.done;
    void load();
  });

  $effect(() => {
    api.agentStatus().then((s) => (agent = lastSeen.agentStatus = s), () => (agent = undefined));
    api.scio().then(
      (s) => (scio = lastSeen.scio = s),
      () => (scio = undefined),
    ).finally(() => (scioLoaded = true));
    api.batzen().then(
      (s) => (batzen = lastSeen.batzen = s),
      () => (batzen = undefined),
    ).finally(() => (batzenLoaded = true));
  });

  const due = $derived(cockpit ? [...cockpit.tasks.overdue, ...cockpit.tasks.dueToday] : []);
  // Undated tasks come last in «Demnächst» (server order).
  const upcoming = $derived(cockpit && due.length ? cockpit.tasks.upcoming.slice(0, 3) : []);
  const expiredBookmarks = $derived(cockpit?.feeds.expiredBookmarks);
  // Sections appear only when they hold something open (#39).
  const showScio = $derived(
    scio?.enabled === true && (scio.state === 'error' || (scio.data?.decks.length ?? 0) > 0) ? scio : undefined,
  );
  // Unreachable without anything to show is no news here; «Mehr» tells when checking the connection.
  const showBatzen = $derived(batzen?.enabled === true && (batzen.code || batzen.data?.due || batzen.data?.checkInDue) ? batzen : undefined);
  const showReview = $derived(Boolean(expiredBookmarks && expiredBookmarks.total > 0));
  const stateLabel = $derived({ up: tr.agent.reachable, down: tr.agent.unreachable, off: tr.agent.notConfigured });
  const types: FeedType[] = ['news', 'video', 'podcast'];
  // Types without unread entries are left out; the whole feeds area goes when every type is empty.
  // The first type opens with a lead story, preferably one with a picture.
  const sections = $derived.by(() => {
    if (!cockpit) return [];
    const feeds = cockpit.feeds;
    return types
      .filter((type) => feeds[type].items.length)
      .map((type, index) => {
        const { items, unreadCount } = feeds[type];
        const lead = index === 0 ? (items.find((item) => item.imageUrl) ?? items[0]) : undefined;
        return { type, lead, rows: items.filter((item) => item !== lead), unreadCount, more: unreadCount > items.length };
      });
  });
  const showAnything = $derived(due.length > 0 || Boolean(showBatzen) || Boolean(showScio) || showReview || sections.length > 0);

  function go(event: MouseEvent, path: string) {
    event.preventDefault();
    router.go(path);
  }

  function swipeState(key: string) {
    return {
      swipeOpen: openSwipe === key,
      onswipeopen: (isOpen: boolean) => (openSwipe = isOpen ? key : openSwipe === key ? null : openSwipe),
    };
  }

  /** Runs a change, reloads and, with `message`, offers to take it back. */
  async function change(action: () => Promise<unknown>, message?: string, revert?: () => Promise<unknown>) {
    openSwipe = null;
    error = '';
    try {
      await action();
      await load();
    } catch (e) {
      error = (e as Error).message;
      return;
    }
    if (message && revert) undo = { id: ++undoSeq, message, onundo: () => change(revert) };
  }

  function markRead(item: FeedItem) {
    if (!item.read) void change(() => api.updateItem(item.id, { read: true }));
  }

  function swipeRead(item: FeedItem) {
    void change(
      () => api.updateItem(item.id, { read: true }),
      tr.feeds.markedRead,
      () => api.updateItem(item.id, { read: false }),
    );
  }

  function releaseBookmark(item: FeedItem) {
    void change(
      () => api.updateItem(item.id, { bookmarked: false, read: true }),
      tr.feeds.released,
      () => api.updateItem(item.id, { bookmarked: true, read: item.read, bookmarkExpiry: item.bookmarkExpiresAt }),
    );
  }

  function toggleDone(task: Task) {
    void change(
      () => api.updateTask(task.id, { done: !task.done }),
      task.done ? tr.tasks.reopened : tr.tasks.completed,
      () => api.updateTask(task.id, { done: task.done }),
    );
  }

  function postpone(task: Task, dueDate: string) {
    void change(
      () => api.updateTask(task.id, { dueDate }),
      dueDate === nextMonday(cockpit!.tasks.today) ? tr.tasks.movedToMonday : tr.tasks.movedToTomorrow,
      () => api.updateTask(task.id, { dueDate: task.dueDate }),
    );
  }

  function allOf(event: MouseEvent, type: FeedType) {
    event.preventDefault();
    showFeedType(type);
    router.go('/feeds');
  }

  function openTaskSheet(item: FeedItem) {
    openSwipe = null;
    taskSourceItem = item;
    taskSheetOpen = true;
    api.categories().then(
      (res) => (taskCategories = res.items),
      () => undefined,
    );
  }

  async function taskCreated() {
    const sourceItem = taskSourceItem;
    taskSourceItem = undefined;
    if (sourceItem && !sourceItem.read) {
      try {
        await api.updateItem(sourceItem.id, { read: true });
      } catch (e) {
        error = (e as Error).message;
      }
    }
    await load();
  }
</script>

{#snippet taskList(tasks: Task[], today: string)}
  <ul class="list bleed">
    {#each tasks as task (task.id)}
      <TaskItem {task} {today} compact {...swipeState(`task-${task.id}`)} ontoggle={toggleDone} onpostpone={postpone} onchange={load} />
    {/each}
  </ul>
{/snippet}

{#snippet entry(item: FeedItem, variant: 'lead' | 'row')}
  <FeedEntry
    {item}
    {variant}
    layout="cards"
    {...swipeState(`feed-${item.id}`)}
    onswiperight={swipeRead}
    ontask={openTaskSheet}
    onchange={load}
  />
{/snippet}

<header class="page-head">
  <h1>{tr.nav.today}</h1>
  {#if agent}
    {const state = $derived(!agent.configured ? 'off' : agent.reachable ? 'up' : 'down')}
    <p class="agent {state}" title={stateLabel[state]}>
      {tr.common.agent}<span class="visually-hidden">: {stateLabel[state]}</span>
    </p>
  {/if}
</header>

{#if error}
  <p class="notice error" role="alert">{error}</p>
{/if}

{#if cockpit && showAnything}
  <div class={['layout', { single: !sections.length || !(due.length || showBatzen || showScio || showReview) }]}>
    {#if due.length}
      <section class="tasks" aria-labelledby="h-tasks">
        <h2 id="h-tasks" class="visually-hidden">{tr.nav.tasks}</h2>
        {@render taskList(due, cockpit.tasks.today)}
      </section>
    {/if}

    {#if showBatzen}
      <div><BatzenHint summary={showBatzen} /></div>
    {/if}

    {#if showScio}
      <div class="scio"><ScioShelf summary={showScio} /></div>
    {/if}

    {#if sections.length}
      <section class="feeds" aria-labelledby="h-feeds">
        <h2 id="h-feeds" class="visually-hidden">{tr.today.newInFeeds}</h2>
        {#each sections as section (section.type)}
          <div class="shelf" data-testid="today-{section.type}">
            <h3 class={{ 'visually-hidden': section.lead }}>{tr.feeds.types[section.type]}</h3>
            <ul class="list bleed">
              {#if section.lead}{@render entry(section.lead, 'lead')}{/if}
              {#each section.rows as item (item.id)}{@render entry(item, 'row')}{/each}
            </ul>
            {#if section.more}
              <a class="text-action" href="/feeds" onclick={(e) => allOf(e, section.type)}>
                {tr.today.allUnread(section.unreadCount, section.type)}
              </a>
            {/if}
          </div>
        {/each}
      </section>
    {/if}

    {#if showReview && expiredBookmarks}
      <section class="review" aria-labelledby="h-review" data-testid="expired-bookmarks">
        <div class="section-head">
          <h2 id="h-review">{tr.today.review}</h2>
          <span class="meta expired">{tr.today.expired(expiredBookmarks.total)}</span>
        </div>
        <ul class="list">
          {#each expiredBookmarks.items as item (item.id)}
            {const link = $derived(linkFor(item))}
            <li class="review-item" data-testid="expired-bookmark">
              <p class="meta">{item.sourceTitle}</p>
              {#if link}
                <a
                  class="review-title"
                  href={link.href}
                  target={link.app ? undefined : '_blank'}
                  rel="noopener noreferrer"
                  onclick={() => markRead(item)}
                  onauxclick={() => markRead(item)}>{item.title}</a
                >
              {:else}
                <p class="review-title">{item.title}</p>
              {/if}
              <div class="review-actions">
                <button
                  class="text-action"
                  type="button"
                  title={expiredBookmarks.defaultExpiryDays
                    ? tr.feeds.extendBy(expiredBookmarks.defaultExpiryDays)
                    : tr.feeds.keep}
                  onclick={() => change(() => api.updateItem(item.id, { bookmarkExpiry: 'extend' }))}
                >
                  {tr.feeds.extend}
                </button>
                <button
                  class="text-action"
                  type="button"
                  onclick={() => change(() => api.updateItem(item.id, { bookmarkExpiry: 'permanent' }))}>{tr.feeds.permanent}</button
                >
                <button class="text-action" type="button" onclick={() => releaseBookmark(item)}>{tr.feeds.release}</button>
                <button class="text-action" type="button" onclick={() => openTaskSheet(item)}>{tr.common.task}</button>
              </div>
            </li>
          {/each}
        </ul>
        {#if expiredBookmarks.total > expiredBookmarks.items.length}
          <a class="text-action" href="/feeds?gemerkt=1" onclick={(e) => go(e, '/feeds?gemerkt=1')}>
            {tr.today.allBookmarked(expiredBookmarks.total)}
          </a>
        {/if}
      </section>
    {/if}

    {#if due.length}
      <section class="upcoming" aria-label={tr.today.upcoming}>
        {#if upcoming.length}
          <div class="section-head"><h2>{tr.today.upcoming}</h2></div>
          {@render taskList(upcoming, cockpit.tasks.today)}
        {/if}
        <a class="text-action all-tasks" href="/aufgaben" onclick={(e) => go(e, '/aufgaben')}>
          {tr.today.openTasks(cockpit.tasks.openCount)}
        </a>
      </section>
    {/if}
  </div>
{:else if cockpit && scioLoaded && batzenLoaded}
  <p class="all-clear" data-testid="all-clear">{tr.today.allClear}</p>
{/if}

<TaskCreateSheet
  bind:open={taskSheetOpen}
  categories={taskCategories}
  initial={taskSourceItem ? taskDraftFromFeedItem(taskSourceItem) : undefined}
  oncreated={taskCreated}
/>

{#if undo}
  <UndoToast id={undo.id} message={undo.message} onundo={undo.onundo} ondismiss={() => (undo = undefined)} />
{/if}

<style>
  .agent {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    color: var(--soft);
    font-size: var(--text-s);
  }

  /* The dot carries the state: olive = reachable, ochre ring = down, grey ring = not configured. */
  .agent::before {
    content: '';
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--accent);
  }

  .agent.down::before {
    background: transparent;
    box-shadow: inset 0 0 0 2px var(--warn);
  }

  .agent.off::before {
    background: transparent;
    box-shadow: inset 0 0 0 2px var(--soft);
  }

  .feeds {
    margin-top: 2rem;
  }

  .shelf + .shelf {
    margin-top: 2.25rem;
  }

  .shelf h3 {
    font-size: var(--text-h2);
    letter-spacing: -0.045em;
  }

  .expired {
    color: var(--warn);
    font-weight: 600;
  }

  .review-item {
    padding: 0.85rem 0 0.35rem;
    border-bottom: 1px solid var(--line);
  }

  .review-item .meta {
    margin: 0;
  }

  .review-title {
    display: block;
    margin: 0.15rem 0 0;
    font-size: var(--text-row);
    font-weight: 600;
    letter-spacing: -0.045em;
    line-height: 1.28;
    text-decoration: none;
    overflow-wrap: anywhere;
  }

  a.review-title:hover {
    text-decoration: underline;
    text-decoration-color: var(--accent);
    text-decoration-thickness: 2px;
  }

  .review-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0 1.2rem;
  }

  /* Upcoming tasks recede so today's stand out. */
  .upcoming :global(.title) {
    color: var(--soft);
  }

  .all-tasks {
    margin-top: 0.4rem;
  }

  .all-clear {
    margin: 30vh 0 0;
    color: var(--soft);
    font-size: var(--text-h2);
    text-align: center;
  }

  /* Wide screens: what to do on the left, what to read on the right. */
  @media (min-width: 900px) {
    .layout {
      display: grid;
      grid-template-columns: 25rem minmax(0, 1fr);
      grid-template-rows: auto auto auto auto 1fr;
      column-gap: 4rem;
      align-items: start;
    }

    .layout > * {
      grid-column: 1;
      min-width: 0;
    }

    .layout > .feeds {
      grid-column: 2;
      grid-row: 1 / 6;
      max-width: 44rem;
      margin-top: 0;
    }

    .layout.single {
      display: block;
      max-width: 44rem;
    }
  }
</style>
