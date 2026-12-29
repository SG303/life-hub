<script lang="ts">
  import { onMount } from 'svelte';
  import AuthPage from '../components/AuthPage.svelte';
  import FormField from '../components/FormField.svelte';
  import { api, ApiError } from '../lib/api';
  import { router } from '../lib/router.svelte';

  let code = $state('');
  let username = $state('');
  let password = $state('');
  let repeat = $state('');
  let busy = $state(false);
  let error = $state<{ field: 'code' | 'username' | 'password' | 'repeat' | 'form'; message: string }>();

  const FIELD_OF: Record<string, 'code' | 'username' | 'password'> = {
    invalid_code: 'code',
    invalid_username: 'username',
    invalid_password: 'password',
  };
  const errorOf = (field: string) => (error?.field === field ? error.message : undefined);

  onMount(() => {
    api.session().then(
      ({ state }) => {
        if (state !== 'setup') router.go('/anmelden', { replace: true });
      },
      () => undefined,
    );
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    error = undefined;
    if (password !== repeat) {
      error = { field: 'repeat', message: 'Die beiden Passwörter stimmen nicht überein.' };
      return;
    }
    busy = true;
    try {
      await api.setup({ code, username, password });
      router.go('/mehr?konto', { replace: true });
    } catch (e) {
      const known = e instanceof ApiError && e.code ? FIELD_OF[e.code] : undefined;
      error = { field: known ?? 'form', message: (e as Error).message };
    } finally {
      busy = false;
    }
  }
</script>

<AuthPage title="Konto einrichten" intro="Aufgaben, Feeds und Chats bleiben, wie sie sind.">
  <form class="account-form" onsubmit={submit}>
    <FormField
      label="Einrichtungscode"
      hint="Steht nur auf deinem Server, in der Datei «setup-code». So kann niemand vor dir ein Konto anlegen."
      name="code"
      bind:value={code}
      placeholder="XXXX-XXXX"
      autocomplete="off"
      autocapitalize="characters"
      spellcheck="false"
      error={errorOf('code')}
    />
    <FormField
      label="Benutzername"
      name="username"
      bind:value={username}
      autocomplete="username"
      autocapitalize="none"
      spellcheck="false"
      error={errorOf('username')}
    />
    <FormField
      label="Passwort"
      hint="Mindestens 10 Zeichen."
      name="password"
      type="password"
      bind:value={password}
      autocomplete="new-password"
      minlength={10}
      error={errorOf('password')}
    />
    <FormField
      label="Passwort wiederholen"
      name="repeat"
      type="password"
      bind:value={repeat}
      autocomplete="new-password"
      error={errorOf('repeat')}
    />
    {#if errorOf('form')}<p class="notice error" role="alert">{errorOf('form')}</p>{/if}
    <button class="button primary" type="submit" disabled={busy}>Konto erstellen</button>
  </form>
</AuthPage>
