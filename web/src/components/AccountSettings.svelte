<script lang="ts">
  import { api, ApiError, type SessionInfo } from '../lib/api';
  import { clearDrafts, hasDrafts } from '../lib/chatDrafts';
  import { gate, session as browser } from '../lib/session.svelte';
  import ApiKeys from './ApiKeys.svelte';
  import FormField from './FormField.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';

  /** «Mehr → Konto». */
  let session = $state<SessionInfo>();
  let busy = $state(false);
  let message = $state('');
  let error = $state('');
  let confirmOthers = $state(false);
  let confirmSignOut = $state(false);
  let changing = $state(false);
  let current = $state('');
  let password = $state('');
  let repeat = $state('');
  let changeError = $state<{ field: 'current' | 'password' | 'repeat'; message: string }>();

  $effect(() => {
    void browser.resumed; // again after signing in over this page
    api.session().then(
      (s) => {
        session = s;
        if (s.state !== 'signed_in') void gate.refused('background'); // shows the bar
      },
      (e: Error) => (error = e.message),
    );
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
    } finally {
      busy = false;
    }
  }

  /** Leaves the page completely, so nothing of the app stays in memory. */
  const leave = () => window.location.assign('/anmelden');

  const signOut = () =>
    run(async () => {
      await api.logout();
      clearDrafts();
      leave();
    });

  function askSignOut() {
    if (hasDrafts()) confirmSignOut = true;
    else void signOut();
  }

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
      const field = e instanceof ApiError && e.code === 'invalid_password' ? 'password' : 'current';
      changeError = { field, message: (e as Error).message };
    } finally {
      busy = false;
    }
  }
</script>

<section aria-labelledby="h-account" data-testid="account">
  <div class="section-head"><h2 id="h-account">Konto</h2></div>
  {#if session?.state === 'signed_in'}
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
      <li>
        {#if confirmSignOut}
          <span class="ask">Abmelden? Nicht gesendete Chat-Entwürfe auf diesem Gerät werden gelöscht.</span>
          <div class="toolbar ask">
            <button class="button danger" type="button" disabled={busy} onclick={signOut}>Abmelden</button>
            <button class="button quiet" type="button" onclick={() => (confirmSignOut = false)}>Abbrechen</button>
          </div>
        {:else}
          <button type="button" disabled={busy} onclick={askSignOut}>Abmelden</button>
        {/if}
      </li>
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
  <ApiKeys onsignedout={leave} />
{/if}

<style>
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
