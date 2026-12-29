<script lang="ts">
  import { onMount } from 'svelte';
  import AuthPage from '../components/AuthPage.svelte';
  import FormField from '../components/FormField.svelte';
  import { api, ApiError } from '../lib/api';
  import { router } from '../lib/router.svelte';

  let username = $state('');
  let password = $state('');
  let error = $state('');
  let busy = $state(false);

  onMount(() => {
    api.session().then(
      ({ state }) => {
        if (state === 'setup') router.go('/einrichten', { replace: true });
        if (state === 'signed_in') router.go('/mehr?konto', { replace: true });
      },
      () => undefined,
    );
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error = '';
    try {
      await api.login({ username, password });
      router.go('/mehr?konto', { replace: true });
    } catch (e) {
      error = (e as Error).message;
      // A wrong password is typed again from scratch; without a connection it stays.
      if (e instanceof ApiError && e.code === 'invalid_credentials') password = '';
    } finally {
      busy = false;
    }
  }
</script>

<AuthPage title="Anmelden">
  <form class="account-form" onsubmit={submit}>
    <FormField label="Benutzername" name="username" bind:value={username} autocomplete="username" autocapitalize="none" spellcheck="false" />
    <FormField label="Passwort" name="password" type="password" bind:value={password} autocomplete="current-password" {error} />
    <button class="button primary" type="submit" disabled={busy}>Anmelden</button>
  </form>
</AuthPage>
