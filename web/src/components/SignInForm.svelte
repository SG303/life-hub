<script lang="ts">
  import type { Snippet } from 'svelte';
  import { api, ApiError } from '../lib/api';
  import FormField from './FormField.svelte';

  /** User name and password, on the sign-in page and in the sheet over an open page. */
  let { username = '', onsignedin, children }: { username?: string; onsignedin?: () => void; children?: Snippet } = $props();

  // svelte-ignore state_referenced_locally
  let name = $state(username);
  let password = $state('');
  let error = $state('');
  let busy = $state(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error = '';
    try {
      await api.login({ username: name, password });
      onsignedin?.();
    } catch (e) {
      error = (e as Error).message;
      // A wrong password is typed again from scratch; without a connection it stays.
      if (e instanceof ApiError && e.code === 'invalid_credentials') password = '';
    } finally {
      busy = false;
    }
  }
</script>

<form class="account-form" onsubmit={submit}>
  <FormField label="Benutzername" name="username" bind:value={name} autocomplete="username" autocapitalize="none" spellcheck="false" />
  <FormField
    label="Passwort"
    name="password"
    type="password"
    bind:value={password}
    autocomplete="current-password"
    autofocus={username !== ''}
    {error}
  />
  <button class="button primary" type="submit" disabled={busy}>Anmelden</button>
  {@render children?.()}
</form>
