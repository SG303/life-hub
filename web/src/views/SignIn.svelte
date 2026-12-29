<script lang="ts">
  import AuthPage from '../components/AuthPage.svelte';
  import SignInForm from '../components/SignInForm.svelte';
</script>

<!-- `Root` leaves this page once the browser is signed in. -->
<AuthPage title="Anmelden">
  <SignInForm />
</AuthPage>
