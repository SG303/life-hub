<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import FeedEntry from '../components/FeedEntry.svelte';
  import Icon from '../components/Icon.svelte';
  import Sheet from '../components/Sheet.svelte';
  import SourceForm from '../components/SourceForm.svelte';
  import TaskCreateSheet from '../components/TaskCreateSheet.svelte';
  import UndoToast from '../components/UndoToast.svelte';
  import { api, type BookmarkExpiryDays, type FeedItem, type FeedSource, type FeedType } from '../lib/api';
  import { feedRefresh } from '../lib/feedRefresh.svelte';
  import { feedsView } from '../lib/feedsView.svelte';
  import { countFresh } from '../lib/freshItems';
  import { feedLayouts, setFeedLayout } from '../lib/feedLayout.svelte';
  import { markAllReadLabel } from '../lib/format';
  import { router } from '../lib/router.svelte';
  import { taskDraftFromFeedItem } from '../lib/swipe';

  const PAGE = 50;
  const TYPES: { value: FeedType | ''; label: string }[] = [
    { value: '', label: 'Alle' },
    { value: 'news', label: 'News' },
    { value: 'video', label: 'Videos' },
    { value: 'podcast', label: 'Podcasts' },
  ];

  const startBookmarked = router.params.has('gemerkt');
  if (startBookmarked) {
    router.go('/feeds', { replace: true });
    Object.assign(feedsView, { type: '', unread: false, bookmarked: true, items: [], total: 0, scrollY: 0, anchor: null });
  }

  let type = $state<FeedType | ''>(feedsView.type);
  let unread = $state(feedsView.unread);
  let bookmarked = $state(feedsView.bookmarked);
  let unreadBeforeBookmarked = $state<boolean | null>(startBookmarked ? true : null);
  let defaultExpiryDays = $state<BookmarkExpiryDays>(14);
  let items = $state<FeedItem[]>(feedsView.items);
  let total = $state(feedsView.total);
  /** New entries a background refresh found while the list is scrolled down. */
  let fresh = $state(0);
  let loaded = $state(false);
  let loading = $state(false);
  let refreshing = $state(false);
  let markingAllRead = $state(false);
  let message = $state('');
  let error = $state('');
  let hasSources = $state(true);
  let addingSource = $state(false);
  let filtering = $state(false);
  let openSwipeId = $state<number | null>(null);
  let undo = $state<{ id: number; message: string; onundo: () => Promise<void> } | undefined>();
  let taskSheetOpen = $state(false);
  let taskSourceItem = $state<FeedItem | undefined>();
  let taskCategories = $state<string[]>([]);
  let request = 0;
  let undoSeq = 0;

  // Items toggled out of the filter (e.g. read via button under «Ungelesen») stay visible so the
  // button toggle can be undone in place, but they are no longer part of the server's result set.
  const matches = (item: FeedItem) => (!unread || !item.read) && (!bookmarked || item.bookmarked);
  const matching = $derived(items.filter(matches).length);
  const showBottomMarkAllRead = $derived(unread && !bookmarked && !loading && total > 0);
  const layoutKey = $derived(type || 'all');
  const layout = $derived(feedLayouts[layoutKey]);

  async function load(append = false) {
    const current = ++request;
    if (!append) loading = true;
    try {
      const result = await api.items({
        type: type || undefined,
        unread,
        bookmarked,
        // A reload keeps as many entries as are on screen, so the scroll position stays valid.
        limit: append ? PAGE : Math.min(200, Math.max(PAGE, untrack(() => items.length))),
        offset: append ? matching : 0,
      });
      if (current !== request) return; // a newer filter or reload superseded this response
      const known = new Set(items.map((item) => item.id));
      items = append ? [...items, ...result.items.filter((item) => !known.has(item.id))] : result.items;
      total = result.total;
      if (!append) fresh = 0;
      error = '';
      if (!append && result.total === 0) hasSources = (await api.sources()).items.length > 0;
    } catch (e) {
      if (current === request) error = (e as Error).message;
    } finally {
      if (current === request) {
        loaded = true;
        loading = false;
      }
    }
  }

  $effect(() => {
    api.feedSettings().then((s) => (defaultExpiryDays = s.bookmarkExpiryDays), () => undefined);
  });

  $effect(() => {
    const selectedType = type;
    void unread;
    void bookmarked;
    openSwipeId = null;
    undo = undefined;
    fresh = 0;
    if (selectedType) items = untrack(() => items).filter((item) => item.type === selectedType);
    void load();
  });

  // Coming back from another view: same filter, same entries, same place.
  $effect(() => {
    Object.assign(feedsView, { type, unread, bookmarked, items, total });
  });

  onMount(() => {
    const { scrollY: top, anchor } = feedsView;
    if (top > 0) void tick().then(() => restorePlace(top, anchor));
    const remember = () => {
      feedsView.scrollY = window.scrollY;
      const entry = document.elementFromPoint(window.innerWidth / 2, 80)?.closest<HTMLElement>('[data-entry]');
      feedsView.anchor = entry ? { id: entry.dataset.entry!, top: entry.getBoundingClientRect().top } : null;
    };
    window.addEventListener('scroll', remember, { passive: true });
    return () => window.removeEventListener('scroll', remember);
  });

  /** Entries off screen have estimated heights until they are drawn, so the place is found by the entry itself. */
  function restorePlace(top: number, anchor: typeof feedsView.anchor) {
    window.scrollTo(0, top);
    if (!anchor) return;
    let frames = 6;
    const settle = () => {
      const entry = document.querySelector(`[data-entry="${anchor.id}"]`);
      if (!entry) return;
      window.scrollBy(0, entry.getBoundingClientRect().top - anchor.top);
      // Drawing the entries around it corrects their heights, which can move it again for a few frames.
      if (--frames > 0) requestAnimationFrame(settle);
    };
    settle();
  }

  // A background refresh never moves the entries being read: at the top the new ones
  // appear right away, further down a button offers them.
  $effect(() => {
    if (feedRefresh.done > 0) untrack(() => void lookForFresh());
  });

  async function lookForFresh() {
    const current = request;
    try {
      const result = await api.items({ type: type || undefined, unread, bookmarked, limit: PAGE });
      if (current !== request) return; // the list was loaded again in the meantime
      const count = countFresh(result.items, items);
      if (count === 0) return;
      if (window.scrollY < 120) await load();
      else fresh = count;
    } catch {
      // Offline: the entries already shown stay.
    }
  }

  async function showFresh() {
    await load();
    window.scrollTo(0, 0);
  }

  function toggleBookmarked() {
    if (!bookmarked) {
      unreadBeforeBookmarked = unread;
      unread = false;
      bookmarked = true;
    } else {
      bookmarked = false;
      if (unreadBeforeBookmarked !== null) {
        unread = unreadBeforeBookmarked;
        unreadBeforeBookmarked = null;
      }
    }
  }

  function toggleUnread() {
    unread = !unread;
    if (bookmarked) unreadBeforeBookmarked = null;
  }

  async function refresh() {
    refreshing = true;
    message = '';
    try {
      const result = await api.refresh();
      message =
        result.newItems === 1 ? '1 neuer Eintrag.' : result.newItems ? `${result.newItems} neue Einträge.` : 'Keine neuen Einträge.';
      if (result.failed) message += ` ${result.failed} Quelle(n) konnten nicht abgerufen werden.`;
      await load();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      refreshing = false;
    }
  }

  async function markAllRead(scrollToTop = false) {
    if (markingAllRead) return;
    markingAllRead = true;
    try {
      const result = await api.markAllRead(type || undefined);
      message = `${result.updated} als gelesen markiert.`;
      undo = undefined;
      await load();
      if (scrollToTop) {
        const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
      }
    } catch (e) {
      error = (e as Error).message;
    } finally {
      markingAllRead = false;
    }
  }

  function sourceAdded(source: FeedSource) {
    addingSource = false;
    hasSources = true;
    message = `«${source.title}» abonniert: ${source.itemCount} Einträge, davon ${source.unreadCount} ungelesen.`;
    void load();
  }

  function updated(next: FeedItem) {
    const previous = items.find((item) => item.id === next.id);
    if (previous) total += Number(matches(next)) - Number(matches(previous));
    items = items.map((item) => (item.id === next.id ? next : item));
    if (bookmarked && previous?.bookmarkExpired && !next.bookmarkExpired) void load();
  }

  async function releaseBookmark(item: FeedItem) {
    openSwipeId = null;
    error = '';
    const previousIndex = items.findIndex((entry) => entry.id === item.id);
    const wasMatching = matches(item);
    const previousRead = item.read;
    const previousExpiresAt = item.bookmarkExpiresAt;
    try {
      const next = await api.updateItem(item.id, { bookmarked: false, read: true });
      if (bookmarked || unread) {
        if (wasMatching) total = Math.max(0, total - 1);
        items = items.filter((entry) => entry.id !== item.id);
      } else {
        updated(next);
      }
      const token = ++undoSeq;
      undo = {
        id: token,
        message: 'Lesezeichen losgelassen',
        onundo: async () => {
          try {
            const restored = await api.updateItem(item.id, {
              bookmarked: true,
              read: previousRead,
              bookmarkExpiry: previousExpiresAt,
            });
            if (items.some((entry) => entry.id === restored.id)) {
              updated(restored);
            } else if (matches(restored)) {
              const idx = previousIndex >= 0 ? Math.min(previousIndex, items.length) : 0;
              items = [...items.slice(0, idx), restored, ...items.slice(idx)];
              total += 1;
            }
            error = '';
          } catch (e) {
            error = (e as Error).message;
          }
        },
      };
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function swipeToggleRead(item: FeedItem) {
    openSwipeId = null;
    error = '';
    const previousIndex = items.findIndex((entry) => entry.id === item.id);
    const wasMatching = matches(item);
    const targetRead = !item.read;
    try {
      const next = await api.updateItem(item.id, { read: targetRead });
      if (unread && next.read) {
        if (wasMatching) total = Math.max(0, total - 1);
        items = items.filter((entry) => entry.id !== item.id);
      } else {
        updated(next);
      }
      const token = ++undoSeq;
      undo = {
        id: token,
        message: next.read ? 'Als gelesen markiert' : 'Als ungelesen markiert',
        onundo: async () => {
          try {
            const restored = await api.updateItem(item.id, { read: !next.read });
            if (items.some((entry) => entry.id === restored.id)) {
              updated(restored);
            } else if (!unread || !restored.read) {
              const idx = previousIndex >= 0 ? Math.min(previousIndex, items.length) : 0;
              items = [...items.slice(0, idx), restored, ...items.slice(idx)];
              if (matches(restored)) total += 1;
            }
            error = '';
          } catch (e) {
            error = (e as Error).message;
          }
        },
      };
    } catch (e) {
      error = (e as Error).message;
    }
  }

  function openTaskSheet(item: FeedItem) {
    openSwipeId = null;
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
    message = 'Aufgabe erstellt.';
    if (!sourceItem || sourceItem.read) return;
    try {
      const wasMatching = matches(sourceItem);
      const next = await api.updateItem(sourceItem.id, { read: true });
      if (unread) {
        if (wasMatching) total = Math.max(0, total - 1);
        items = items.filter((entry) => entry.id !== sourceItem.id);
      } else {
        updated(next);
      }
    } catch (e) {
      error = (e as Error).message;
    }
  }
</script>

<header class="page-head">
  <h1>Feeds</h1>
  <div class="icons">
    <button class="icon-button" type="button" onclick={refresh} disabled={refreshing} aria-label="Aktualisieren" title="Aktualisieren">
      <span class={['glyph', { spin: refreshing || feedRefresh.running }]}><Icon name="refresh" size={21} /></span>
    </button>
    <button
      class="icon-button"
      type="button"
      onclick={() => markAllRead()}
      disabled={markingAllRead}
      aria-label="Alle als gelesen markieren"
      title="Alle als gelesen markieren"
    >
      <Icon name="check" size={21} />
    </button>
    <button
      class="icon-button"
      type="button"
      aria-label="Filter und Ansicht"
      title="Filter und Ansicht"
      onclick={() => (filtering = true)}
    >
      <Icon name="filter" size={22} />
    </button>
  </div>
</header>

<Sheet bind:open={filtering} title="Filter und Ansicht">
  <ul class="menu-list">
    <li>
      <button type="button" aria-pressed={unread} onclick={toggleUnread}>
        <Icon name="read" />Nur ungelesene<span class="state" aria-hidden="true">{unread ? 'An' : 'Aus'}</span>
      </button>
    </li>
    <li>
      <button type="button" aria-pressed={bookmarked} onclick={toggleBookmarked}>
        <Icon name="bookmark" filled={bookmarked} />Nur gemerkte<span class="state" aria-hidden="true">{bookmarked ? 'An' : 'Aus'}</span>
      </button>
    </li>
  </ul>
  <p class="meta view-label">Ansicht für «{TYPES.find((option) => option.value === type)?.label}»</p>
  <div class="segments" role="group" aria-label="Ansicht">
    <button type="button" aria-pressed={layout === 'cards'} onclick={() => setFeedLayout(layoutKey, 'cards')}>Karten</button>
    <button type="button" aria-pressed={layout === 'list'} onclick={() => setFeedLayout(layoutKey, 'list')}>Liste</button>
  </div>
  <ul class="menu-list more">
    <li>
      <button
        type="button"
        onclick={() => {
          filtering = false;
          addingSource = true;
        }}
      >
        <Icon name="plus" />Neue Quelle
      </button>
    </li>
  </ul>
</Sheet>

<Sheet bind:open={addingSource} title="Neue Quelle">
  <SourceForm onadded={sourceAdded} />
</Sheet>

<TaskCreateSheet
  bind:open={taskSheetOpen}
  categories={taskCategories}
  initial={taskSourceItem ? taskDraftFromFeedItem(taskSourceItem) : undefined}
  oncreated={taskCreated}
/>

<div class="tabs" role="group" aria-label="Typ">
  {#each TYPES as option (option.value)}
    <button type="button" aria-pressed={type === option.value} onclick={() => (type = option.value)}>{option.label}</button>
  {/each}
</div>

<!-- A filter set in the sheet stays visible here, so a short list is never a riddle. -->
{#if bookmarked || !unread}
  <div class="chips active-filters">
    {#if bookmarked}
      <button class="chip" type="button" aria-label="Nur gemerkte, Filter aufheben" onclick={toggleBookmarked}>
        Nur gemerkte<Icon name="close" size={15} />
      </button>
    {:else}
      <button class="chip" type="button" aria-label="Auch gelesene, Filter aufheben" onclick={toggleUnread}>
        Auch gelesene<Icon name="close" size={15} />
      </button>
    {/if}
  </div>
{/if}

{#if fresh}
  <button class="fresh" type="button" onclick={showFresh}>
    {fresh === 1 ? '1 neuer Eintrag' : `${fresh === PAGE ? `${PAGE}+` : fresh} neue Einträge`}
  </button>
{/if}

<p class="status" role="status">{refreshing ? 'Wird aktualisiert …' : message}</p>
{#if error}<p class="notice error" role="alert">{error}</p>{/if}

{#if items.length}
  <ul class={['list', 'bleed', 'entries', { cards: layout === 'cards' }]}>
    {#each items as item (item.id)}
      <FeedEntry
        {item}
        {layout}
        bookmarkedView={bookmarked}
        {defaultExpiryDays}
        swipeOpen={openSwipeId === item.id}
        onswipeopen={(isOpen) => (openSwipeId = isOpen ? item.id : openSwipeId === item.id ? null : openSwipeId)}
        onswiperight={swipeToggleRead}
        ontask={openTaskSheet}
        onrelease={releaseBookmark}
        onchange={updated}
      />
    {/each}
  </ul>
  {#if matching < total || showBottomMarkAllRead}
    <div class="list-footer">
      {#if matching < total}
        <button class="button" type="button" onclick={() => load(true)}>Weitere laden ({total - matching})</button>
      {/if}
      {#if showBottomMarkAllRead}
        <button
          class="button primary"
          type="button"
          disabled={markingAllRead}
          data-testid="feeds-bottom-mark-read"
          onclick={() => markAllRead(true)}
        >
          {markAllReadLabel(type, total)}
        </button>
      {/if}
    </div>
  {/if}
{:else if loaded && !loading}
  {#if !hasSources}
    <p class="empty">
      Noch keine Quellen abonniert.
      <button class="text-action" type="button" onclick={() => (addingSource = true)}>Erste Quelle hinzufügen</button>
    </p>
  {:else}
    <p class="empty">{bookmarked ? 'Keine gemerkten Einträge.' : unread ? 'Alles gelesen.' : 'Keine Einträge für diesen Filter.'}</p>
  {/if}
{/if}

{#if undo}
  <UndoToast id={undo.id} message={undo.message} onundo={undo.onundo} ondismiss={() => (undo = undefined)} />
{/if}

<style>
  /* Entries off screen are not laid out or painted until scrolled near; the sizes are typical heights. */
  .entries > :global(.swipe-row) {
    content-visibility: auto;
    contain-intrinsic-size: auto 11rem;
  }

  .entries.cards > :global(.swipe-row) {
    contain-intrinsic-size: auto 26rem;
  }

  .active-filters {
    margin-bottom: 0.85rem;
  }

  .view-label {
    margin: 0.9rem 0 0.5rem;
  }

  .more {
    margin-top: 0.6rem;
  }

  .status {
    margin: 0 0 0.75rem;
    color: var(--soft);
    font-size: var(--text-s);
  }

  .status:empty {
    margin: 0;
  }

  /* Found by a background refresh while reading further down. */
  .fresh {
    position: fixed;
    top: calc(0.75rem + env(safe-area-inset-top, 0px));
    left: 50%;
    z-index: 4;
    min-height: 2.75rem;
    padding: 0 1.1rem;
    border: 0;
    border-radius: 12px;
    background: var(--fill);
    color: var(--fill-on);
    box-shadow: var(--shadow);
    font-size: 0.875rem;
    font-weight: 600;
    translate: -50% 0;
    cursor: pointer;
  }

  .list-footer {
    display: grid;
    gap: 0.6rem;
    margin-top: 1rem;
  }

  .glyph {
    display: inline-flex;
  }

  .spin {
    animation: spin 1s linear infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    .spin {
      animation: none;
      opacity: 0.5;
    }
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
