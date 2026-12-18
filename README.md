# gemini-live-lipsync

[![npm version](https://img.shields.io/npm/v/gemini-live-lipsync)](https://www.npmjs.com/package/gemini-live-lipsync)
[![license](https://img.shields.io/npm/l/gemini-live-lipsync)](https://github.com/abubokkor-cse/gemini-live-lipsync/blob/main/LICENSE)
[![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](https://www.npmjs.com/package/gemini-live-lipsync)

Zero-dependency **Gemini Live API** PCM16 audio → **3D / 2.5D Avatar Lip-Sync** bridge for **Three.js**, **Ready Player Me**, **TalkingHead**, **LivLiv Player (`@livliv-dev/player`)**, and custom WebGL morph-target renderers.

Extracted from [EduMind-AI-Virtual-Teacher](https://github.com/abubokkor-cse/EduMind-AI-Virtual-Teacher).

## Why `gemini-live-lipsync`?

Most real-time AI avatar stacks require extra cloud streaming or video-avatar platforms on top of your LLM API — adding monthly plans, per-minute fees, concurrency caps, and extra server-side latency:

- **Cloud transport / agent hosting** (e.g., LiveKit Cloud, Pipecat Cloud) — adds per-minute session & hosting plans once you pass small free tiers.
- **Cloud video-avatar APIs** (e.g., HeyGen LiveAvatar, Tavus CVI, Simli, D-ID) — adds extra monthly subscriptions and per-minute video rendering charges.

**`gemini-live-lipsync` removes those middleman layers completely:**

- **$0 extra platform fees** — runs 100% client-side in the browser directly on Gemini Live API's native 24 kHz PCM16 audio stream. You only pay for Gemini itself.
- **No external toolkit lock-in** — works straight with raw WebSockets or `@google/genai`, with any WebGL / 3D / 2.5D avatar renderer.
- **Ultra-low latency** — no server-side video encoding/decoding round-trip; visemes update in milliseconds directly from audio frames.

## Features

- **Zero dependencies** — pure ES module with bundled TypeScript declarations (`.d.ts`), works in browsers and Node.js 18+.
- **Direct Gemini Live API support** — feed raw `ArrayBuffer` / `Uint8Array` chunks (`pushPcm16`) or base64 PCM16 strings (`pushBase64Pcm16`) straight from `serverContent.modelTurn.parts[].inlineData.data`.
- **Real-time ARKit / Oculus viseme weights** — computes smoothed RMS loudness + zero-crossing rate (vowel vs. fricative balance) into `{ mouthOpen, jawOpen, viseme_sil, viseme_aa, viseme_O, viseme_E }`.
- **Race-safe streaming lifecycle**:
  - Buffers chunks arriving while `avatar.streamStart()` initializes.
  - Handles **user barge-in (`interrupt()`)** mid-startup without leaking stale buffered audio.
  - Handles **short utterances** where `endTurn()` arrives before `avatar.streamStart()` finishes resolving.
  - Recovers cleanly if `avatar.streamStart()` rejects.

## Install

```bash
npm install gemini-live-lipsync
```

## Quick Start (Three.js / Ready Player Me / Custom Avatar)

```js
import { GeminiLiveLipSyncBridge } from 'gemini-live-lipsync';

const bridge = new GeminiLiveLipSyncBridge({
  sampleRate: 24000,
  smoothing: 0.3,
  gain: 4,
  onVisemeFrame(weights) {
    // Apply ARKit / Oculus blendshapes directly to your 3D mesh morph targets
    const dict = headMesh.morphTargetDictionary;
    const infl = headMesh.morphTargetInfluences;
    for (const [name, value] of Object.entries(weights)) {
      if (name in dict) {
        infl[dict[name]] = value;
      }
    }
  },
});

// Inside your Gemini Live WebSocket / @google/genai Live callback:
function onGeminiLiveMessage(message) {
  const serverContent = message.serverContent;
  if (!serverContent) return;

  if (serverContent.interrupted) {
    bridge.interrupt();
    return;
  }

  for (const part of serverContent.modelTurn?.parts ?? []) {
    if (part.inlineData?.data) {
      bridge.pushBase64Pcm16(part.inlineData.data);
    }
  }

  if (serverContent.turnComplete) {
    bridge.endTurn();
  }
}
```

## Quick Start (TalkingHead Adapter)

```js
import { GeminiLiveLipSyncBridge } from 'gemini-live-lipsync';

const bridge = new GeminiLiveLipSyncBridge({
  sampleRate: 24000,
  lipsyncLang: 'en',
  avatar: talkingHeadInstance, // implements streamStart, streamAudio, streamNotifyEnd, streamInterrupt
});

await bridge.pushPcm16(pcm16Uint8Array);
bridge.endTurn();
```

## Quick Start (LivLiv 2.5D Anime Player — `@livliv-dev/player`)

With `createLivLivDriver` and `createPcm16Player` (built-in since `v1.1.0`), you get gapless audio playback + 60fps audio-synced lip-sync in just a few lines:

```js
import { Player } from '@livliv-dev/player';
import {
  GeminiLiveLipSyncBridge,
  createLivLivDriver,
  createPcm16Player,
} from 'gemini-live-lipsync';

const player = new Player(document.querySelector('canvas'));
await player.load('https://livliv-dev.github.io/player/characters/v05.livliv');

const livliv = createLivLivDriver();
player.use(livliv.driver);

const bridge = new GeminiLiveLipSyncBridge({
  sampleRate: 24000,
  onVisemeFrame: livliv.onVisemeFrame,
});

// Gapless Web Audio playback synchronized with avatar lip-sync:
const audioPlayer = createPcm16Player({ bridge, sampleRate: 24000 });

// Inside your Gemini Live WebSocket message handler:
// audioPlayer.pushBase64Pcm16(part.inlineData.data);
// audioPlayer.endTurn();
// audioPlayer.interrupt(); // instant barge-in cleanup
```

See the runnable browser demo in [`examples/livliv-demo.html`](examples/livliv-demo.html).

## API

- `new GeminiLiveLipSyncBridge(options?)`
  - `sampleRate?: number` (default `24000`)
  - `lipsyncLang?: string` (default `'en'`)
  - `smoothing?: number` (default `0.3`, clamped to `[0, 1]`)
  - `gain?: number` (default `4`, must be `>= 0`)
  - `avatar?: AvatarStreamAdapter | null`
  - `onVisemeFrame?: (weights: VisemeWeights, amplitude: number) => void`
- `bridge.pushBase64Pcm16(base64Chunk): Promise<void>`
- `bridge.pushPcm16(pcmChunk): Promise<void>`
- `bridge.endTurn(): void`
- `bridge.interrupt(): void`
- High-level browser helpers (`v1.1.0+`):
  - `createLivLivDriver(options?)` → `{ driver, onVisemeFrame, reset, getState }`
  - `createPcm16Player({ bridge, sampleRate?, sliceDurationMs?, leadTimeSeconds? })` → `{ ensureContext, pushPcm16, pushBase64Pcm16, endTurn, interrupt, dispose }`
- Low-level pure helpers:
  - `base64ToUint8Array(base64)`
  - `pcm16ToFloat32(pcmInput)`
  - `computeRmsAmplitude(samples, gain?)`
  - `computeZeroCrossingRate(samples)`
  - `mapAmplitudeToVisemes(amplitude, zeroCrossingRate?)`

## License

MIT © Md. Abu Bokkor
