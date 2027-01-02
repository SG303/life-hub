/** How a central sign-in ended, as the server says in `?oidc=` on the way back. */
const PROBLEMS = ['denied', 'expired', 'not_linked', 'already_linked', 'unreachable', 'failed'] as const;
export type CentralProblem = (typeof PROBLEMS)[number];

export function centralProblem(value: string | null): CentralProblem | undefined {
  return PROBLEMS.find((problem) => problem === value);
}

/**
 * Inside an Android app's web view (such as the Life Hub app) the central sign-in cannot work: the
 * app opens other sites in the browser, which does not have what the web view began, and a web view
 * knows no passkeys by itself. Android marks web views with «; wv)».
 */
export function inWebView(userAgent: string): boolean {
  return /; wv\)/.test(userAgent);
}
