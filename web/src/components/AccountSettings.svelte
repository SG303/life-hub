<script lang="ts">
  import { api, ApiError, type SessionInfo } from '../lib/api';
  import { centralProblem, inWebView } from '../lib/centralSignIn';
  import { clearDrafts, hasDrafts } from '../lib/chatDrafts';
  import { tr } from '../lib/i18n/index.svelte';
  import { router } from '../lib/router.svelte';
  import { gate, session as browser } from '../lib/session.svelte';
  import ApiKeys from './ApiKeys.svelte';
  import FormField from './FormField.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';

  /** «Mehr → Konto». */
  let session = $state<SessionInfo>();
  let busy = $state(false);
  /** How connecting the central sign-in ended, on the way back from there. */
  const outcome = router.params.get('oidc');
  const problem = centralProblem(outcome);
  /** Functions, so they follow the language. */
  let message = $state<(() => string) | undefined>(outcome === 'linked' ? () => tr.central.linkedNow : undefined);
  let error = $state<(() => string) | undefined>(problem && (() => tr.central.problems[problem]));
  let confirmUnlink = $state(false);
  let linking = $state(false);
  let linkPassword = $state('');
  let linkError = $state<{ field: boolean; text: () => string }>();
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
      (e: Error) => (error = () => e.message),
    );
  });

  const errorOf = (field: string) => (changeError?.field === field ? changeError.message : undefined);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    message = undefined;
    error = undefined;
    try {
      await action();
    } catch (e) {
      error = () => (e as Error).message;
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
      message = () => tr.account.othersSignedOut;
    });

  function openLink() {
    linkPassword = '';
    linkError = undefined;
    linking = true;
  }

  async function link(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    message = undefined;
    error = undefined;
    linkError = undefined;
    try {
      const { url } = await api.beginCentralLink(linkPassword);
      window.location.assign(url);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      const wrong = code === 'wrong_password';
      linkError = { field: wrong || code === 'too_many_attempts', text: () => (wrong ? tr.central.wrongPassword : (e as Error).message) };
      // Connected on another device meanwhile: show the row to disconnect it.
      if (code === 'oidc_already_linked') session = await api.session().catch(() => session);
    } finally {
      busy = false;
    }
  }

  const unlink = () =>
    run(async () => {
      session = await api.unlinkCentral();
      confirmUnlink = false;
      message = () => tr.central.unlinkedNow;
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
      changeError = { field: 'repeat', message: tr.account.different };
      return;
    }
    busy = true;
    message = undefined;
    error = undefined;
    try {
      session = await api.changePassword({ current, password });
      changing = false;
      message = () => tr.account.passwordChanged;
    } catch (e) {
      const field = e instanceof ApiError && e.code === 'invalid_password' ? 'password' : 'current';
      changeError = { field, message: (e as Error).message };
    } finally {
      busy = false;
    }
  }
</script>

<svelte:window onpageshow={(event) => event.persisted && (linking = false)} />

<section aria-labelledby="h-account" data-testid="account">
  <div class="section-head"><h2 id="h-account">{tr.account.title}</h2></div>
  {#if session?.state === 'signed_in'}
    <dl class="rows"><div><dt>{tr.account.signedInAs}</dt><dd>{session.username}</dd></div></dl>
    <ul class="rows">
      <li><button type="button" onclick={openChange}>{tr.account.changePassword}<Icon name="next" size={18} /></button></li>
      {#if session.centralSignIn === 'linked' || session.centralSignIn === 'linked_elsewhere'}
        <li>
          {#if confirmUnlink}
            <span class="ask">{tr.central.unlinkAsk}</span>
            <div class="toolbar ask">
              <button class="button danger" type="button" disabled={busy} onclick={unlink}>{tr.central.disconnect}</button>
              <button class="button quiet" type="button" onclick={() => (confirmUnlink = false)}>{tr.common.cancel}</button>
            </div>
          {:else}
            <button type="button" onclick={() => (confirmUnlink = true)}>
              {tr.central.unlink}<span class="meta">{session.centralSignIn === 'linked' ? tr.central.linked : tr.central.linkedElsewhere}</span>
            </button>
          {/if}
        </li>
      {:else if session.centralSignIn && inWebView(navigator.userAgent)}
        <li><span class="ask">{tr.central.title}</span><span class="meta">{tr.central.onlyInBrowser}</span></li>
      {:else if session.centralSignIn}
        <li>
          <button type="button" onclick={openLink}>{tr.central.link}<span class="meta">{tr.central.unlinked}</span></button>
        </li>
      {/if}
      {#if session.otherSessions > 0}
        <li>
          {#if confirmOthers}
            <span class="ask">{tr.account.signOutOthersAsk}</span>
            <div class="toolbar ask">
              <button class="button danger" type="button" disabled={busy} onclick={signOutOthers}>{tr.account.signOut}</button>
              <button class="button quiet" type="button" onclick={() => (confirmOthers = false)}>{tr.common.cancel}</button>
            </div>
          {:else}
            <button type="button" onclick={() => (confirmOthers = true)}>
              {tr.account.signOutOthers}<span class="meta">{tr.account.others(session.otherSessions)}</span>
            </button>
          {/if}
        </li>
      {/if}
      <li>
        {#if confirmSignOut}
          <span class="ask">{tr.account.signOutAsk}</span>
          <div class="toolbar ask">
            <button class="button danger" type="button" disabled={busy} onclick={signOut}>{tr.account.signOut}</button>
            <button class="button quiet" type="button" onclick={() => (confirmSignOut = false)}>{tr.common.cancel}</button>
          </div>
        {:else}
          <button type="button" disabled={busy} onclick={askSignOut}>{tr.account.signOut}</button>
        {/if}
      </li>
    </ul>
  {/if}
  {#if message}<p class="status" role="status">{message()}</p>{/if}
  {#if error}<p class="notice error" role="alert">{error()}</p>{/if}

  <!-- Closed on the way back with the browser's own button, so the password does not stay in it. -->
  <Sheet bind:open={linking} title={tr.central.link}>
    <form class="account-form" onsubmit={link}>
      <input class="visually-hidden" type="text" name="username" autocomplete="username" value={session?.state === 'signed_in' ? session.username : ''} readonly tabindex="-1" aria-hidden="true" />
      <FormField
        label={tr.account.password}
        hint={tr.central.linkHint}
        name="current"
        type="password"
        bind:value={linkPassword}
        autocomplete="current-password"
        error={linkError?.field ? linkError.text() : undefined}
      />
      <button class="button primary" type="submit" disabled={busy}>{tr.central.connect}</button>
      {#if linkError && !linkError.field}<p class="notice error" role="alert">{linkError.text()}</p>{/if}
    </form>
  </Sheet>

  <Sheet bind:open={changing} title={tr.account.changePassword}>
    <form class="account-form" onsubmit={changePassword}>
      <!-- Tells password managers which entry to update. -->
      <input class="visually-hidden" type="text" name="username" autocomplete="username" value={session?.state === 'signed_in' ? session.username : ''} readonly tabindex="-1" aria-hidden="true" />
      <FormField label={tr.account.currentPassword} name="current" type="password" bind:value={current} autocomplete="current-password" error={errorOf('current')} />
      <FormField
        label={tr.account.newPassword}
        hint={tr.account.newPasswordHint}
        name="password"
        type="password"
        bind:value={password}
        autocomplete="new-password"
        minlength={10}
        error={errorOf('password')}
      />
      <FormField label={tr.account.repeatNewPassword} name="repeat" type="password" bind:value={repeat} autocomplete="new-password" error={errorOf('repeat')} />
      <button class="button primary" type="submit" disabled={busy}>{tr.account.changePassword}</button>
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
    gap: 1rem;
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
