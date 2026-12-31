<script lang="ts">
  import AuthPage from '../components/AuthPage.svelte';
  import SignInForm from '../components/SignInForm.svelte';
  import { tr } from '../lib/i18n/index.svelte';
</script>

<!-- `Root` leaves this page once the browser is signed in. -->
<AuthPage title={tr.account.signIn}>
  <SignInForm />
</AuthPage>
