<script lang="ts">
  import { api, type BookmarkExpiryDays, type FeedItem, type ItemStatePatch } from '../lib/api';
  import type { FeedLayout } from '../lib/feedLayout';
  import { ago } from '../lib/format';
  import { tr } from '../lib/i18n/index.svelte';
  import { linkFor } from '../lib/linkApps.svelte';
  import { askAgent } from '../lib/router.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';
  import SwipeRow from './SwipeRow.svelte';

  let {
    item,
    variant = 'feed',
    layout = 'list',
    bookmarkedView = false,
    defaultExpiryDays = 14,
    swipeOpen = false,
    onswipeopen,
    onswiperight,
    ontask,
    onrelease,
    onchange,
  }: {
    item: FeedItem;
    /** `lead` opens Heute with a large picture, `row` is the short form below it, `feed` is the Feeds list. */
    variant?: 'feed' | 'lead' | 'row';
    layout?: FeedLayout;
    bookmarkedView?: boolean;
    defaultExpiryDays?: BookmarkExpiryDays;
    swipeOpen?: boolean;
    onswipeopen?: (open: boolean) => void;
    onswiperight?: (item: FeedItem) => void;
    ontask?: (item: FeedItem) => void;
    onrelease?: (item: FeedItem) => void;
    onchange: (item: FeedItem) => void;
  } = $props();

  let error = $state('');
  let menuOpen = $state(false);

  /** Pictures narrower than this are shown as a small thumbnail instead of being stretched. */
  const THUMB_BELOW = 480;
  type ImageMode = 'loading' | 'wide' | 'thumb' | 'failed';
  let loadedImage = $state<{ url: string | null; mode: ImageMode }>({ url: null, mode: 'loading' });
  const imageMode = $derived<ImageMode>(loadedImage.url === item.imageUrl ? loadedImage.mode : 'loading');
  const showImage = $derived(layout === 'cards' && item.imageUrl !== null && imageMode !== 'failed');

  function imageLoaded(event: Event) {
    const width = (event.currentTarget as HTMLImageElement).naturalWidth;
    loadedImage = { url: item.imageUrl, mode: width === 0 ? 'failed' : width < THUMB_BELOW ? 'thumb' : 'wide' };
  }

  const link = $derived(linkFor(item));
  const expired = $derived(variant === 'feed' && item.bookmarked && item.bookmarkExpired);
  const showPermanentToggle = $derived(
    bookmarkedView && item.bookmarked && !item.bookmarkExpired && (item.bookmarkExpiresAt !== null || defaultExpiryDays !== null),
  );

  async function update(state: ItemStatePatch) {
    error = '';
    try {
      onchange(await api.updateItem(item.id, state));
    } catch (e) {
      error = (e as Error).message;
    }
  }

  function toggleBookmark() {
    void update({ bookmarked: !item.bookmarked });
  }

  function fromMenu(action: () => void) {
    menuOpen = false;
    action();
  }

  function opened() {
    if (!item.read) void update({ read: true });
  }
</script>

{#snippet picture()}
  <img
    class="picture"
    src={item.imageUrl}
    alt=""
    loading="lazy"
    decoding="async"
    draggable="false"
    onload={imageLoaded}
    onerror={() => (loadedImage = { url: item.imageUrl, mode: 'failed' })}
  />
{/snippet}

{#snippet more()}
  <button class="icon-button" type="button" onclick={() => (menuOpen = true)} aria-label={tr.common.actionsFor(item.title)}>
    <Icon name="more" size={20} />
  </button>
{/snippet}

{#snippet inner()}
  <div class={['body', { 'with-image': showImage }]} data-image={showImage ? imageMode : undefined}>
    {#if showImage}{@render picture()}{/if}
    <div class="meta-line">
      <p class="meta">
        {#if expired}<span class="expired-note">{tr.feeds.expired}</span>{/if}{expired ? ', ' : ''}{item.sourceTitle}, {ago(item.publishedAt ?? item.fetchedAt)}
      </p>
      {#if variant === 'row'}{@render more()}{/if}
    </div>
    {#if link}
      <a
        class="title"
        href={link.href}
        target={link.app ? undefined : '_blank'}
        rel="noopener noreferrer"
        onclick={opened}
        onauxclick={opened}>{item.title}</a
      >
    {:else}
      <p class="title">{item.title}</p>
    {/if}
    {#if item.summary && variant !== 'row'}<p class="summary">{item.summary}</p>{/if}
    {#if error}<p class="notice error" role="alert">{error}</p>{/if}
  </div>
  {#if expired}
    <div class="review-actions">
      <button
        class="text-action"
        type="button"
        title={defaultExpiryDays ? tr.feeds.extendBy(defaultExpiryDays) : tr.feeds.keep}
        onclick={() => update({ bookmarkExpiry: 'extend' })}
      >
        {tr.feeds.extend}
      </button>
      <button class="text-action" type="button" onclick={() => update({ bookmarkExpiry: 'permanent' })}>{tr.feeds.permanent}</button>
      <button
        class="text-action"
        type="button"
        onclick={() => (onrelease ? onrelease(item) : void update({ bookmarked: false, read: true }))}
      >
        {tr.feeds.release}
      </button>
    </div>
  {/if}
  {#if variant !== 'row'}
    <div class="actions">
      {#if !expired}
        <button class="icon-button" type="button" aria-label={tr.feeds.bookmark} aria-pressed={item.bookmarked} onclick={toggleBookmark}>
          <Icon name="bookmark" size={20} filled={item.bookmarked} />
        </button>
      {/if}
      {#if showPermanentToggle}
        <button
          class="icon-button"
          type="button"
          aria-label={tr.feeds.permanent}
          title={tr.feeds.keep}
          aria-pressed={item.bookmarkExpiresAt === null}
          onclick={() => update({ bookmarkExpiry: item.bookmarkExpiresAt === null ? 'extend' : 'permanent' })}
        >
          <Icon name="pin" size={20} />
        </button>
      {/if}
      <button class="icon-button" type="button" aria-label={tr.common.askAgent} onclick={() => askAgent('feed_item', item.id)}>
        <Icon name="chat" size={20} />
      </button>
      {@render more()}
    </div>
  {/if}
  <Sheet bind:open={menuOpen} title={item.title}>
    <ul class="menu-list">
      {#if variant === 'row'}
        <li>
          <button type="button" aria-pressed={item.bookmarked} onclick={() => fromMenu(toggleBookmark)}>
            <Icon name="bookmark" filled={item.bookmarked} />{tr.feeds.bookmark}
          </button>
        </li>
        <li>
          <button type="button" onclick={() => fromMenu(() => askAgent('feed_item', item.id))}><Icon name="chat" />{tr.common.askAgent}</button>
        </li>
      {/if}
      <li>
        <button type="button" onclick={() => fromMenu(() => void update({ read: !item.read }))}>
          <Icon name="read" />{item.read ? tr.feeds.markUnread : tr.feeds.markRead}
        </button>
      </li>
      {#if ontask}
        <li>
          <button type="button" onclick={() => fromMenu(() => ontask(item))}><Icon name="tasks" />{tr.feeds.toTask}</button>
        </li>
      {/if}
    </ul>
  </Sheet>
{/snippet}

<SwipeRow
  testid="feed-item"
  dataType={item.type}
  enabled={!menuOpen}
  open={swipeOpen}
  onopen={onswipeopen}
  right={{
    label: item.read ? tr.feeds.unread : tr.feeds.read,
    icon: 'read',
    onclick: () => (onswiperight ? onswiperight(item) : void update({ read: !item.read })),
  }}
  left={[
    {
      label: tr.feeds.bookmark,
      icon: 'bookmark',
      tone: 'neutral',
      pressed: item.bookmarked,
      filled: item.bookmarked,
      onclick: toggleBookmark,
    },
    ...(ontask
      ? [
          {
            label: tr.common.task,
            icon: 'tasks',
            tone: 'accent' as const,
            onclick: () => ontask(item),
          },
        ]
      : []),
  ]}
>
  <div class={['entry', variant, layout, { read: item.read }]} data-entry={item.id} data-expired={expired ? 'true' : undefined}>
    {@render inner()}
  </div>
</SwipeRow>

<style>
  .entry {
    padding: 0 var(--gutter) 1.1rem;
  }

  .list {
    padding-block: 0.95rem 0.2rem;
    border-bottom: 1px solid var(--line);
  }

  .meta {
    margin: 0;
  }

  .expired-note {
    color: var(--warn);
    font-weight: 600;
  }

  .title {
    display: block;
    margin: 0.25rem 0 0.4rem;
    color: var(--ink);
    font-size: 1.3438rem;
    font-weight: 600;
    letter-spacing: -0.045em;
    line-height: 1.2;
    text-decoration: none;
    overflow-wrap: anywhere;
  }

  .list .title,
  .row .title {
    font-size: var(--text-row);
    line-height: 1.28;
  }

  a.title:hover {
    text-decoration: underline;
    text-decoration-color: var(--accent);
    text-decoration-thickness: 2px;
  }

  .read .title {
    color: var(--soft);
    font-weight: 500;
  }

  .summary {
    margin: 0;
    max-width: 68ch;
    color: var(--soft);
    font-size: var(--text-s);
    white-space: pre-line;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .read .summary {
    opacity: 0.8;
  }

  /* The picture runs to the screen edges above the text; a small one becomes a thumbnail beside the title. */
  .with-image {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  .picture {
    display: block;
    width: calc(100% + 2 * var(--gutter));
    aspect-ratio: 16 / 9;
    margin: 0 calc(-1 * var(--gutter)) 0.95rem;
    background: var(--surface-2);
    object-fit: cover;
    user-select: none;
  }

  .read .picture {
    filter: grayscale(1);
    opacity: 0.5;
  }

  [data-image='thumb'] {
    grid-template-columns: minmax(0, 1fr) 5.25rem;
    grid-template-rows: auto 1fr;
    column-gap: 1rem;
    padding-top: 0.95rem;
  }

  [data-image='thumb'] > * {
    grid-column: 1;
  }

  [data-image='thumb'] .picture {
    grid-column: 2;
    grid-row: 1 / span 2;
    width: 5.25rem;
    aspect-ratio: 1;
    margin: 0.2rem 0 0;
    border-radius: 4px;
  }

  [data-image='thumb'] .summary {
    grid-column: 1 / -1;
  }

  /* Heute: the first story opens the reading part with a large picture and headline. */
  .lead {
    padding-bottom: 0.4rem;
  }

  .lead .title {
    margin-block: 0.4rem 0.55rem;
    font-size: var(--text-lead);
    line-height: 1.17;
  }

  .lead [data-image='wide'] .picture,
  .lead [data-image='loading'] .picture {
    aspect-ratio: 4 / 3;
    margin-bottom: 1.1rem;
  }

  /* Heute: the stories below it, with the picture as a square on the right. */
  .row {
    margin-inline: var(--gutter);
    padding: 0.95rem 0 0.25rem;
    border-bottom: 1px solid var(--line);
  }

  .row .body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  .row .title {
    margin: 0;
  }

  /* Headline first, then source and time with the ⋯ menu at the end of the line. */
  .row .meta-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    order: 1;
  }

  .row .meta-line > .icon-button {
    margin-right: -0.7rem;
  }

  .row .with-image .meta-line > .icon-button {
    margin-right: 0;
  }

  .row .body.with-image {
    grid-template-columns: minmax(0, 1fr) 5.25rem;
    grid-template-rows: auto 1fr;
    column-gap: 1rem;
    padding: 0;
  }

  .row .with-image > * {
    grid-column: 1;
  }

  .row .with-image .title {
    grid-row: 1;
  }

  .row .with-image .meta-line {
    grid-row: 2;
    align-self: end;
  }

  .row .with-image .picture {
    grid-column: 2;
    grid-row: 1 / span 2;
    width: 5.25rem;
    aspect-ratio: 1;
    margin: 0.2rem 0 0.7rem;
    border-radius: 4px;
  }

  .actions {
    display: flex;
    margin: 0.35rem 0 0 -0.75rem;
  }

  .review-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0 1.4rem;
    margin-top: 0.2rem;
  }

  @media (min-width: 900px) {
    .picture {
      border-radius: var(--radius-m);
    }
  }
</style>
