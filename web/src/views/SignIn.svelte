<script lang="ts">
  import AuthPage from '../components/AuthPage.svelte';
  import CentralSignIn from '../components/CentralSignIn.svelte';
  import SignInForm from '../components/SignInForm.svelte';
  import { inWebView } from '../lib/centralSignIn';
  import { tr } from '../lib/i18n/index.svelte';
  import { session } from '../lib/session.svelte';

  const central = $derived(session.central && !inWebView(navigator.userAgent));
</script>

<!-- `Root` leaves this page once the browser is signed in. -->
<AuthPage title={tr.account.signIn}>
  <SignInForm>
    {#if central}<CentralSignIn />{/if}
  </SignInForm>
</AuthPage>
