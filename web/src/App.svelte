<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import Icon from './components/Icon.svelte';
  import { refreshFeedsOnOpen } from './lib/feedRefresh.svelte';
  import { NAV, router } from './lib/router.svelte';
  import { session } from './lib/session.svelte';
  import { refreshUnreadChats, unreadChats } from './lib/unreadChats.svelte';
  import Chat from './views/Chat.svelte';
  import Feeds from './views/Feeds.svelte';
  import More from './views/More.svelte';
  import Tasks from './views/Tasks.svelte';
  import Today from './views/Today.svelte';

  const current = $derived(NAV.find((entry) => entry.path === router.path) ?? NAV[0]);
  /** An open conversation takes the whole phone screen; the dock comes back with «Zurück». */
  const chatOpen = $derived(current.path === '/chat' && ['thread', 'kontext', 'neu'].some((key) => router.params.has(key)));

  $effect(() => {
    document.title = current.path === '/' ? 'Life Hub' : `${current.label} – Life Hub`;
  });

  // Chats the agent started: counted on every view change and when the app comes back to the foreground.
  // The feeds are fetched when the app opens and when it comes back.
  $effect(() => {
    void router.path;
    void session.resumed;
    // What the requests read and write is no reason to run again.
    untrack(() => void refreshUnreadChats());
  });
  // What stopped when the sign-in expired goes on after signing in again.
  $effect(() => {
    if (session.resumed > 0) untrack(() => void refreshFeedsOnOpen());
  });
  onMount(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void refreshUnreadChats();
      void refreshFeedsOnOpen();
    };
    void refreshFeedsOnOpen();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  });

  function navigate(event: MouseEvent, path: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    if (longPressed) {
      // The click that ends a long press must not open the list on top of the new chat.
      longPressed = false;
      return;
    }
    router.go(path);
  }

  // Long press on «Chat»: a new chat right away. A short tap still opens the list.
  const LONG_PRESS_MS = 500;
  let pressTimer: ReturnType<typeof setTimeout> | undefined;
  let pressStart = { x: 0, y: 0 };
  let longPressed = false;

  function pressDown(event: PointerEvent) {
    if (event.button !== 0) return;
    longPressed = false;
    pressStart = { x: event.clientX, y: event.clientY };
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      longPressed = true;
      navigator.vibrate?.(15);
      router.go('/chat?neu');
      // Suppress any late contextmenu fired on the composer now sitting under the still-held finger.
      const release = new AbortController();
      window.addEventListener('contextmenu', (e) => e.preventDefault(), { capture: true, signal: release.signal });
      // Phones open the keyboard only for focus during a user gesture, i.e. when the finger lifts.
      window.addEventListener(
        'pointerup',
        () => {
          release.abort();
          document.getElementById('chat-input')?.focus();
        },
        { signal: release.signal },
      );
      window.addEventListener('pointercancel', () => release.abort(), { signal: release.signal });
    }, LONG_PRESS_MS);
  }

  function pressMove(event: PointerEvent) {
    // Moving the finger (e.g. scrolling) cancels the long press.
    if (Math.hypot(event.clientX - pressStart.x, event.clientY - pressStart.y) > 10) clearTimeout(pressTimer);
  }

  function pressEnd() {
    clearTimeout(pressTimer);
  }
</script>

<a class="skip" href="#inhalt">Zum Inhalt springen</a>

<main id="inhalt" tabindex="-1" class={{ narrow: current.path !== '/' && current.path !== '/chat' }}>
  {#if current.path === '/'}
    <Today />
  {:else if current.path === '/aufgaben'}
    <Tasks />
  {:else if current.path === '/feeds'}
    <Feeds />
  {:else if current.path === '/chat'}
    <Chat />
  {:else if current.path === '/mehr'}
    <More />
  {/if}
</main>

<!-- The dock is attached to the bottom edge; Chat sits in the middle and opens a new chat on a long press. -->
<nav class={['dock', { 'chat-open': chatOpen }]} aria-label="Hauptnavigation">
  {#each NAV as entry (entry.path)}
    <a
      href={entry.path}
      class={{ chat: entry.path === '/chat' }}
      aria-current={entry.path === current.path ? 'page' : undefined}
      draggable={entry.path === '/chat' ? false : undefined}
      onclick={(e) => navigate(e, entry.path)}
      onpointerdown={entry.path === '/chat' ? pressDown : undefined}
      onpointermove={entry.path === '/chat' ? pressMove : undefined}
      onpointerup={entry.path === '/chat' ? pressEnd : undefined}
      onpointercancel={entry.path === '/chat' ? pressEnd : undefined}
      ondragstart={entry.path === '/chat' ? (e) => e.preventDefault() : undefined}
      oncontextmenu={entry.path === '/chat' ? (e) => e.preventDefault() : undefined}
      aria-describedby={entry.path === '/chat' && unreadChats.count > 0 ? 'chat-unread-label' : undefined}
    >
      <span class="glyph">
        <Icon name={entry.icon} size={23} />
        {#if entry.path === '/chat' && unreadChats.count > 0}
          <span class="unread" aria-hidden="true" data-testid="chat-unread">{unreadChats.count}</span>
        {/if}
      </span>
      {entry.label}
    </a>
  {/each}
  {#if unreadChats.count > 0}
    <span id="chat-unread-label" class="visually-hidden">
      {unreadChats.count === 1 ? '1 neuer Chat vom Agenten' : `${unreadChats.count} neue Chats vom Agenten`}
    </span>
  {/if}
</nav>

<style>
  .skip {
    position: absolute;
    left: 1rem;
    top: -3rem;
    z-index: 10;
    padding: 0.5rem 1rem;
    background: var(--accent);
    color: var(--accent-on);
    border-radius: var(--radius-s);
  }

  .skip:focus {
    top: 1rem;
  }

  main {
    max-width: 78rem;
    margin: 0 auto;
    padding: calc(1.5rem + env(safe-area-inset-top, 0px)) var(--gutter) calc(var(--dock-space) + env(safe-area-inset-bottom, 0px));
    outline: none;
  }

  .dock {
    position: fixed;
    inset: auto 0 0;
    z-index: 5;
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    padding: 0.3rem 0.6rem calc(0.4rem + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid var(--line);
    background: var(--surface);
  }

  .dock a {
    display: grid;
    align-content: center;
    justify-items: center;
    gap: 0.2rem;
    min-height: 3.5rem;
    border-radius: var(--radius-m);
    color: var(--soft);
    font-size: var(--text-xs);
    font-weight: 500;
    text-decoration: none;
  }

  .dock a:hover,
  .dock a[aria-current='page'] {
    color: var(--ink);
  }

  .dock a:focus-visible {
    outline-offset: -3px;
  }

  .dock a.chat {
    /* No system link drag, link menu or text selection on long press (especially Android WebView). */
    -webkit-touch-callout: none;
    -webkit-user-drag: none;
    -webkit-user-select: none;
    user-select: none;
    touch-action: none;
  }

  .glyph {
    position: relative;
  }

  /* Count of agent-started chats marked «Neu», ringed in the dock colour. */
  .unread {
    position: absolute;
    top: -0.4rem;
    left: 0.9rem;
    display: grid;
    place-items: center;
    min-width: 1.15rem;
    height: 1.15rem;
    padding: 0 0.2rem;
    border: 2px solid var(--surface);
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-on);
    font-size: 0.625rem;
    font-weight: 700;
    line-height: 1;
  }

  @media (max-width: 899px) {
    .dock.chat-open {
      display: none;
    }
  }

  @media (min-width: 900px) {
    main {
      padding-inline: 2.5rem;
    }

    main.narrow {
      max-width: 49rem;
    }

    .dock {
      grid-template-columns: repeat(5, 7rem);
      justify-content: center;
    }
  }
</style>
