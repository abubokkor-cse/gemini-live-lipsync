import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Minimal dependency-free React hooks harness for testing src/react.js in Node
function createFakeReact() {
  let stateSlots = [];
  let refSlots = [];
  let effectCallbacks = [];
  let stateIdx = 0;
  let refIdx = 0;

  return {
    reset() {
      stateSlots = [];
      refSlots = [];
      effectCallbacks = [];
      stateIdx = 0;
      refIdx = 0;
    },
    render(fn) {
      stateIdx = 0;
      refIdx = 0;
      const result = fn();
      const pending = effectCallbacks.splice(0);
      const cleanups = pending.map((cb) => cb()).filter((c) => typeof c === 'function');
      return { result, cleanups };
    },
    useState(initial) {
      const i = stateIdx++;
      if (!(i in stateSlots)) {
        stateSlots[i] = typeof initial === 'function' ? initial() : initial;
      }
      const setState = (next) => {
        stateSlots[i] = typeof next === 'function' ? next(stateSlots[i]) : next;
      };
      return [stateSlots[i], setState];
    },
    useRef(initial) {
      const i = refIdx++;
      if (!(i in refSlots)) {
        refSlots[i] = { current: initial };
      }
      return refSlots[i];
    },
    useCallback(fn) {
      return fn;
    },
    useEffect(cb) {
      effectCallbacks.push(cb);
    },
  };
}

const fakeReact = createFakeReact();
globalThis.__FAKE_REACT__ = fakeReact;

if (typeof registerHooks === 'function') {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'react') {
        return { url: 'virtual:react', shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === 'virtual:react') {
        return {
          format: 'module',
          shortCircuit: true,
          source: `
            const R = globalThis.__FAKE_REACT__;
            export const useState = (...a) => R.useState(...a);
            export const useRef = (...a) => R.useRef(...a);
            export const useCallback = (...a) => R.useCallback(...a);
            export const useEffect = (...a) => R.useEffect(...a);
          `,
        };
      }
      return nextLoad(url, context);
    },
  });
}

class MockWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSED = 3;
  constructor(url) {
    this.url = url;
    this.readyState = 1;
    this.sent = [];
    this.listeners = new Map();
    queueMicrotask(() => {
      this._emit('open', {});
      queueMicrotask(() => {
        this._emit('message', { data: JSON.stringify({ setupComplete: {} }) });
      });
    });
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(type, list.filter((f) => f !== fn));
  }
  _emit(type, event) {
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
  send(data) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
    this._emit('close', { code: 1000, reason: '' });
  }
}

test('useGeminiLiveAssistant manages lifecycle, viseme state, interrupt, and unmount cleanup', {
  skip: typeof registerHooks !== 'function',
}, async () => {
  const { useGeminiLiveAssistant } = await import('../src/react.js');
  fakeReact.reset();

  const seenVisemes = [];
  const seenStates = [];
  const renderOnce = (updateVisemeState = true) =>
    fakeReact.render(() =>
      useGeminiLiveAssistant({
        WebSocket: MockWebSocket,
        AudioContext: null,
        updateVisemeState,
        onVisemeFrame: (w) => seenVisemes.push(w),
        onStateChange: (s) => seenStates.push(s),
      })
    );

  let { result, cleanups } = renderOnce();
  assert.equal(result.state, 'idle');
  assert.equal(result.isConnected, false);
  assert.equal(result.visemes.viseme_sil, 1);

  await result.connect('test-key');
  ({ result } = renderOnce());
  assert.equal(result.state, 'connected');
  assert.equal(result.isConnected, true);

  result.sendText('Hello!');
  const pcm = new Uint8Array(480 * 2);
  new DataView(pcm.buffer).setInt16(0, 12000, true);
  await result.assistant.bridge.pushPcm16(pcm);
  ({ result } = renderOnce());
  assert.ok(seenVisemes.length > 0);
  assert.ok(result.amplitude > 0);

  result.interrupt();
  ({ result } = renderOnce());
  assert.equal(result.visemes.viseme_sil, 1);
  assert.equal(result.amplitude, 0);

  for (const cleanup of cleanups) cleanup();
  assert.ok(seenStates.includes('closed'));
});
