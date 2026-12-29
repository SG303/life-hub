/**
 * What happens to requests when the server no longer finds this browser signed in. It has done
 * nothing with such a request, so the same one can be sent again after signing in.
 *
 * - `write` (something the user did): asks to sign in and waits. «Später» ends the waiting, so the
 *   form shows an error and keeps what was typed.
 * - `read` (a view loading): asks too, but only until «Später»; then it waits silently for the
 *   next sign-in, and the view keeps what it shows.
 * - `background` (nobody asked for it: counters, the live reply): never asks and never waits.
 */
export type RequestKind = 'write' | 'read' | 'background';

export interface GateState {
  /** The sign-in has expired; a bar says so while nobody is asked. */
  expired: boolean;
  /** The sheet is open. */
  asking: boolean;
  /** Counts sign-ins after an expiry, so views can pick up what they had to stop. */
  resumed: number;
}

export class SessionGate {
  private readonly state: GateState;
  private readonly isSignedIn: () => Promise<boolean>;
  private waiting: { kind: RequestKind; resolve: (again: boolean) => void }[] = [];
  private postponed = false;
  private checking: Promise<boolean> | undefined;

  /** `isSignedIn` asks the server; false also when it does not answer. */
  constructor(state: GateState, isSignedIn: () => Promise<boolean>) {
    this.state = state;
    this.isSignedIn = isSignedIn;
  }

  /** The server refused a request. Resolves with whether to send it again. */
  async refused(kind: RequestKind): Promise<boolean> {
    // Another tab may have signed in already: the cookie is the same.
    if (await this.check()) return true;
    this.state.expired = true;
    if (kind === 'background') return false;
    if (kind === 'write' || !this.postponed) this.state.asking = true;
    return new Promise((resolve) => this.waiting.push({ kind, resolve }));
  }

  /** From the bar. */
  ask(): void {
    this.state.asking = true;
  }

  /** Signed in again, here or in another tab. */
  signedIn(): void {
    if (this.state.expired) this.state.resumed++;
    this.state.expired = false;
    this.state.asking = false;
    this.postponed = false;
    this.release(() => true, true);
  }

  /** «Später» */
  later(): void {
    if (!this.state.asking) return;
    this.state.asking = false;
    this.postponed = true;
    this.release(({ kind }) => kind === 'write', false);
  }

  /** When the page gets the focus back: closes the sheet if another tab has signed in. */
  async lookAgain(): Promise<void> {
    if (this.state.expired) await this.check();
  }

  /** One question to the server at a time, however many requests were refused together. */
  private check(): Promise<boolean> {
    this.checking ??= this.isSignedIn()
      .then((yes) => {
        if (yes) this.signedIn();
        return yes;
      })
      .finally(() => (this.checking = undefined));
    return this.checking;
  }

  private release(which: (entry: { kind: RequestKind }) => boolean, again: boolean): void {
    const free = this.waiting.filter(which);
    this.waiting = this.waiting.filter((entry) => !which(entry));
    for (const { resolve } of free) resolve(again);
  }
}
