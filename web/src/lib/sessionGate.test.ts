import { describe, expect, it, vi } from 'vitest';
import { SessionGate, type GateState } from './sessionGate';

function setup(signedIn = false) {
  const state: GateState = { expired: false, asking: false, resumed: 0 };
  const server = { signedIn };
  const check = vi.fn(() => Promise.resolve(server.signedIn));
  return { state, server, check, gate: new SessionGate(state, check) };
}

const settled = async (promise: Promise<unknown>) => {
  let done = false;
  void promise.then(() => (done = true));
  await new Promise((resolve) => setTimeout(resolve));
  return done;
};

describe('SessionGate', () => {
  it('asks once for many requests and sends all of them again after signing in', async () => {
    const { gate, state, check } = setup();
    const requests = [gate.refused('write'), gate.refused('read'), gate.refused('write')];
    expect(await settled(Promise.race(requests))).toBe(false);
    expect(state).toEqual({ expired: true, asking: true, resumed: 0 });
    expect(check).toHaveBeenCalledTimes(1);
    gate.signedIn();
    expect(await Promise.all(requests)).toEqual([true, true, true]);
    expect(state).toEqual({ expired: false, asking: false, resumed: 1 });
  });

  it('«Später» gives up what was to be saved; views keep waiting without asking again', async () => {
    const { gate, state } = setup();
    const write = gate.refused('write');
    const read = gate.refused('read');
    await settled(read);
    gate.later();
    expect(await write).toBe(false);
    const nextView = gate.refused('read');
    expect(await settled(Promise.race([read, nextView]))).toBe(false);
    expect(state).toEqual({ expired: true, asking: false, resumed: 0 });
    // Saving again asks again.
    const retry = gate.refused('write');
    await settled(retry);
    expect(state.asking).toBe(true);
    gate.signedIn();
    expect(await Promise.all([read, nextView, retry])).toEqual([true, true, true]);
  });

  it('never asks because of something in the background, and does not keep it waiting', async () => {
    const { gate, state } = setup();
    expect(await gate.refused('background')).toBe(false);
    expect(await gate.refused('background')).toBe(false);
    expect(state).toEqual({ expired: true, asking: false, resumed: 0 });
    gate.ask();
    expect(state.asking).toBe(true);
  });

  it('does not ask when another tab has signed in', async () => {
    const { gate, state, server } = setup(true);
    expect(await gate.refused('write')).toBe(true);
    expect(state).toEqual({ expired: false, asking: false, resumed: 0 });

    server.signedIn = false;
    const write = gate.refused('write');
    await settled(write);
    await gate.lookAgain();
    expect(state.asking).toBe(true);
    server.signedIn = true;
    await gate.lookAgain();
    expect(await write).toBe(true);
    expect(state.asking).toBe(false);
  });

  it('asks the server nothing when the page comes back while signed in', async () => {
    const { gate, check } = setup();
    await gate.lookAgain();
    expect(check).not.toHaveBeenCalled();
  });
});
