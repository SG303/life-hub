<script lang="ts">
  import { api, ApiError, type SessionInfo } from '../lib/api';
  import { router } from '../lib/router.svelte';
  import ApiKeys from './ApiKeys.svelte';
  import FormField from './FormField.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';

  /** «Mehr → Konto». Signing in is optional for now, and this section says so. */
  let session = $state<SessionInfo>();
  let busy = $state(false);
  let message = $state('');
  let error = $state('');
  let confirmOthers = $state(false);
  let changing = $state(false);
  let current = $state('');
  let password = $state('');
  let repeat = $state('');
  let changeError = $state<{ field: 'current' | 'password' | 'repeat'; message: string }>();

  $effect(() => {
    api.session().then((s) => (session = s), (e: Error) => (error = e.message));
  });

  const errorOf = (field: string) => (changeError?.field === field ? changeError.message : undefined);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    message = '';
    error = '';
    try {
      await action();
    } catch (e) {
      error = (e as Error).message;
      // Signed out from another device in the meantime: show what applies now.
      if (e instanceof ApiError && e.status === 401) session = { state: 'signed_out' };
    } finally {
      busy = false;
    }
  }

  const signOut = () =>
    run(async () => {
      await api.logout();
      session = { state: 'signed_out' };
      message = 'Abgemeldet.';
    });

  const signOutOthers = () =>
    run(async () => {
      session = await api.signOutOthers();
      confirmOthers = false;
      message = 'Die anderen Geräte sind abgemeldet.';
    });

  function openChange() {
    current = password = repeat = '';
    changeError = undefined;
    changing = true;
  }

  async function changePassword(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    changeError = undefined;
    if (password !== repeat) {
      changeError = { field: 'repeat', message: 'Die beiden Passwörter stimmen nicht überein.' };
      return;
    }
    busy = true;
    message = '';
    error = '';
    try {
      session = await api.changePassword({ current, password });
      changing = false;
      message = 'Passwort geändert. Andere Geräte sind abgemeldet, API-Schlüssel gelten weiter.';
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        changing = false;
        session = { state: 'signed_out' };
        error = e.message;
      } else {
        const field = e instanceof ApiError && e.code === 'invalid_password' ? 'password' : 'current';
        changeError = { field, message: (e as Error).message };
      }
    } finally {
      busy = false;
    }
  }

  function navigate(event: MouseEvent, path: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    router.go(path);
  }
</script>

<section aria-labelledby="h-account" data-testid="account">
  <div class="section-head"><h2 id="h-account">Konto</h2></div>
  {#if session?.state === 'setup'}
    <p class="meta">Noch kein Konto. Life Hub ist offen für jedes Gerät, das diese Adresse erreicht.</p>
    <a class="button" href="/einrichten" onclick={(e) => navigate(e, '/einrichten')}>Konto einrichten</a>
  {:else if session?.state === 'signed_out'}
    <p class="meta">Life Hub ist vorerst auch ohne Anmeldung offen für jedes Gerät, das diese Adresse erreicht.</p>
    <a class="button" href="/anmelden" onclick={(e) => navigate(e, '/anmelden')}>Anmelden</a>
  {:else if session?.state === 'signed_in'}
    <p class="meta">Life Hub ist vorerst auch ohne Anmeldung offen für jedes Gerät, das diese Adresse erreicht.</p>
    <dl class="rows"><div><dt>Angemeldet als</dt><dd>{session.username}</dd></div></dl>
    <ul class="rows">
      <li><button type="button" onclick={openChange}>Passwort ändern<Icon name="next" size={18} /></button></li>
      {#if session.otherSessions > 0}
        <li>
          {#if confirmOthers}
            <span class="ask">Alle anderen Geräte abmelden? Auch eine angemeldete Handy-App wird samt Widget abgemeldet.</span>
            <div class="toolbar ask">
              <button class="button danger" type="button" disabled={busy} onclick={signOutOthers}>Abmelden</button>
              <button class="button quiet" type="button" onclick={() => (confirmOthers = false)}>Abbrechen</button>
            </div>
          {:else}
            <button type="button" onclick={() => (confirmOthers = true)}>
              Andere Geräte abmelden<span class="meta">{session.otherSessions === 1 ? '1 weiteres' : `${session.otherSessions} weitere`}</span>
            </button>
          {/if}
        </li>
      {/if}
      <li><button type="button" disabled={busy} onclick={signOut}>Abmelden</button></li>
    </ul>
  {/if}
  {#if message}<p class="status" role="status">{message}</p>{/if}
  {#if error}<p class="notice error" role="alert">{error}</p>{/if}

  <Sheet bind:open={changing} title="Passwort ändern">
    <form class="account-form" onsubmit={changePassword}>
      <!-- Tells password managers which entry to update. -->
      <input class="visually-hidden" type="text" name="username" autocomplete="username" value={session?.state === 'signed_in' ? session.username : ''} readonly tabindex="-1" aria-hidden="true" />
      <FormField label="Bisheriges Passwort" name="current" type="password" bind:value={current} autocomplete="current-password" error={errorOf('current')} />
      <FormField
        label="Neues Passwort"
        hint="Mindestens 10 Zeichen. Andere Geräte werden abgemeldet, auch eine Handy-App samt Widget."
        name="password"
        type="password"
        bind:value={password}
        autocomplete="new-password"
        minlength={10}
        error={errorOf('password')}
      />
      <FormField label="Neues Passwort wiederholen" name="repeat" type="password" bind:value={repeat} autocomplete="new-password" error={errorOf('repeat')} />
      <button class="button primary" type="submit" disabled={busy}>Passwort ändern</button>
    </form>
  </Sheet>
</section>

{#if session?.state === 'signed_in'}
  <ApiKeys onsignedout={() => (session = { state: 'signed_out' })} />
{/if}

<style>
  .meta {
    margin: 0;
  }

  a.button {
    margin-top: 0.9rem;
  }

  .rows {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .rows > * {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 1rem;
    min-height: 3.25rem;
    border-bottom: 1px solid var(--line);
  }

  .ask {
    padding-block: 0.5rem;
  }

  dt {
    color: var(--soft);
  }

  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }

  li > button {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: space-between;
    min-height: 3.25rem;
    padding: 0;
    border: 0;
    background: none;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
  }

  li > button:focus-visible {
    outline-offset: -2px;
  }

  li > button :global(svg) {
    color: var(--soft);
  }

  .status {
    margin: 0.65rem 0 0;
    color: var(--soft);
    font-size: var(--text-s);
  }
</style>
