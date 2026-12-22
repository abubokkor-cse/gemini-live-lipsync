# gemini-live-lipsync

[![npm version](https://img.shields.io/npm/v/gemini-live-lipsync)](https://www.npmjs.com/package/gemini-live-lipsync)
[![license](https://img.shields.io/npm/l/gemini-live-lipsync)](https://github.com/abubokkor-cse/gemini-live-lipsync/blob/main/LICENSE)
[![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](https://www.npmjs.com/package/gemini-live-lipsync)
[![live demo](https://img.shields.io/badge/demo-try%20live-6366f1)](https://abubokkor-cse.github.io/gemini-live-lipsync/examples/livliv-demo.html)

Build a **real-time talking AI voice assistant with a 2.5D / 3D lip-synced avatar** in ~10 lines of browser JavaScript — directly on **Gemini Live API**, with **0 dependencies** and **$0 extra platform fees**.

Extracted from [EduMind-AI-Virtual-Teacher](https://github.com/abubokkor-cse/EduMind-AI-Virtual-Teacher).

<p align="center">
  <a href="https://abubokkor-cse.github.io/gemini-live-lipsync/examples/livliv-demo.html">
    <img src="https://raw.githubusercontent.com/abubokkor-cse/gemini-live-lipsync/main/docs/screenshots/desktop-interface.png" alt="gemini-live-lipsync Live Demo — Desktop Interface" width="100%" />
  </a>
</p>

<table>
  <tr>
    <td width="68%" align="center">
      <img src="https://raw.githubusercontent.com/abubokkor-cse/gemini-live-lipsync/main/docs/screenshots/api-key-setup.png" alt="Browser-direct Gemini Live API setup drawer" width="100%" />
      <br /><sub><b>Browser-Direct Gemini Live Setup</b> — paste a free Google AI Studio key or preview instantly in No-Key Mode</sub>
    </td>
    <td width="32%" align="center">
      <img src="https://raw.githubusercontent.com/abubokkor-cse/gemini-live-lipsync/main/docs/screenshots/mobile-interface.png" alt="Responsive Mobile Interface" width="220" />
      <br /><sub><b>Responsive Mobile UI</b> — touch-ready companion dock &amp; live mic</sub>
    </td>
  </tr>
</table>

👉 **[Try the Live Browser Demo](https://abubokkor-cse.github.io/gemini-live-lipsync/examples/livliv-demo.html)** · **[Use Starter Template (`examples/livliv-demo.html`)](examples/livliv-demo.html)**

## Why `gemini-live-lipsync`?

Most real-time AI avatar stacks require extra cloud streaming or video-avatar platforms on top of your LLM API — adding monthly plans, per-minute fees, concurrency caps, and extra server-side latency:

- **Cloud transport / agent hosting** (e.g., LiveKit Cloud, Pipecat Cloud) — adds per-minute session & hosting plans once you pass small free tiers.
- **Cloud video-avatar APIs** (e.g., HeyGen LiveAvatar, Tavus CVI, Simli, D-ID) — adds extra monthly subscriptions and per-minute video rendering charges.

**`gemini-live-lipsync` removes those middleman layers completely:**

- **$0 extra platform fees** — runs 100% client-side directly on Gemini Live API's native 24 kHz PCM16 audio stream. You only pay for Gemini itself.
- **One-call assistant setup** — `createGeminiLiveAssistant()` handles the Gemini Live WebSocket handshake, gapless Web Audio playback, 16 kHz microphone streaming, barge-in interruption, and real-time ARKit/Oculus visemes automatically.
- **Works with any avatar engine** — emits standard ARKit / Oculus viseme weights (`mouthOpen`, `jawOpen`, `viseme_sil`, `viseme_aa`, `viseme_O`, `viseme_E`) for **Three.js**, **Ready Player Me**, **VRM**, **Live2D**, **TalkingHead**, **custom 2D Canvas/SVG**, or **LivLiv 2.5D** — with zero vendor lock-in.

## Install

```bash
npm install gemini-live-lipsync
```

## 10-Line Quick Start (Works With Any Avatar)

No manual WebSocket code, no manual Web Audio scheduling, no manual mic PCM16 encoding:

```js
import { createGeminiLiveAssistant } from 'gemini-live-lipsync';

const assistant = createGeminiLiveAssistant({
  apiKey: 'YOUR_GEMINI_API_KEY', // or pass `wsUrl` to use your own backend proxy
  systemInstruction: 'You are a helpful, friendly AI assistant.',
  onVisemeFrame(weights) {
    // Drive ANY avatar: Three.js / VRM / Ready Player Me / Live2D / SVG / Canvas / LivLiv
    // weights = { mouthOpen, jawOpen, viseme_sil, viseme_aa, viseme_O, viseme_E }
    applyMorphTargets(weights);
  },
});

await assistant.connect();
assistant.sendText('Hello! Introduce yourself in one sentence.');
// await assistant.startMic(); // 1-line live two-way voice chat!
// assistant.interrupt();      // 1-line instant barge-in!
```

👉 **[Try the Live Browser Demo](https://abubokkor-cse.github.io/gemini-live-lipsync/examples/livliv-demo.html)** (hosted on GitHub Pages — click **Simulate Speech** to hear a recorded Gemini Live voice with zero API key, or paste your own free Google AI Studio key to talk live; source in [`examples/livliv-demo.html`](examples/livliv-demo.html)).

---

## Build With AI (1-Prompt Setup for Claude, Gemini, or Codex)

Copy and paste this prompt into **Claude Code**, **Gemini**, **Codex**, or **Cursor** — it uses our ready-to-use [`examples/livliv-demo.html`](examples/livliv-demo.html) as a starter template so your AI builds a working talking assistant immediately:

```text
Run `npm i gemini-live-lipsync` and build a complete browser-based real-time talking AI assistant for my project by using this ready-to-use starter HTML template as the base:
https://raw.githubusercontent.com/abubokkor-cse/gemini-live-lipsync/main/examples/livliv-demo.html

Requirements:
1. Start directly from that `livliv-demo.html` starter template (adapt it into a standalone HTML page or a component in my project's framework — keep its clean UI, live status indicator, Gemini API key input, Connect/Disconnect, text prompt + Send, Talk/Mute mic toggle, and instant Stop barge-in controls).
2. Import `createGeminiLiveAssistant` (and `createLivLivDriver` if using a `.livliv` avatar) from `'gemini-live-lipsync'` (or `'https://esm.sh/gemini-live-lipsync'` for zero-build HTML) instead of the relative `'../src/index.js'` path — do NOT use LiveKit, HeyGen, Tavus, or Simli, and do NOT write custom WebSocket or Web Audio scheduling boilerplate.
3. Keep the built-in EduMind 2.5D avatar (`https://abubokkor-cse.github.io/gemini-live-lipsync/examples/assets/edumind-avatar.livliv`) as default, or swap it for my own avatar ([OPTIONAL: specify your `.livliv` / `.glb` / `.vrm` / Live2D / SVG avatar here]):
   - Built-in EduMind 2.5D avatar (`.livliv`): https://abubokkor-cse.github.io/gemini-live-lipsync/examples/assets/edumind-avatar.livliv
   - Free 3D ARKit/Oculus `.glb` avatar (Three.js / TalkingHead): https://raw.githubusercontent.com/met4citizen/TalkingHead/main/avatars/brunette.glb
   - Free 3D `.vrm` avatar (`@pixiv/three-vrm`): https://pixiv.github.io/three-vrm/packages/three-vrm/examples/models/VRM1_Constraint_Twist_Sample.vrm
4. Customize the assistant's branding, copy, and `systemInstruction` for my use case: [DESCRIBE YOUR ASSISTANT HERE, e.g. "a friendly English tutor" or "a customer support guide for my SaaS"].
```

---

## Avatar Engine Examples

<details>
<summary><strong>React / Next.js Hook (<code>gemini-live-lipsync/react</code>)</strong></summary>

```jsx
import { useGeminiLiveAssistant } from 'gemini-live-lipsync/react';

export function TalkingAssistant({ apiKey }) {
  const { state, isConnected, isMicActive, visemes, connect, disconnect, sendText, startMic, stopMic, interrupt } =
    useGeminiLiveAssistant({
      systemInstruction: 'You are a helpful, friendly AI assistant.',
      // updateVisemeState: false, // optional: drive a 3D mesh via onVisemeFrame with 0 React re-renders
    });

  return (
    <div>
      <p>Status: {state} · Mouth: {visemes.mouthOpen.toFixed(2)}</p>
      <button onClick={() => (isConnected ? disconnect() : connect(apiKey))}>
        {isConnected ? 'Disconnect' : 'Connect'}
      </button>
      <button onClick={() => sendText('Say hello in one sentence!')} disabled={!isConnected}>Send</button>
      <button onClick={() => (isMicActive ? stopMic() : startMic())} disabled={!isConnected}>
        {isMicActive ? 'Mute' : 'Talk'}
      </button>
      <button onClick={interrupt} disabled={!isConnected}>Stop</button>
    </div>
  );
}
```

</details>

<details>
<summary><strong>Three.js / Ready Player Me / VRM (3D Morph Targets)</strong></summary>

```js
import { createGeminiLiveAssistant } from 'gemini-live-lipsync';

const assistant = createGeminiLiveAssistant({
  apiKey: 'YOUR_GEMINI_API_KEY',
  onVisemeFrame(weights) {
    const dict = headMesh.morphTargetDictionary;
    const infl = headMesh.morphTargetInfluences;
    for (const [name, value] of Object.entries(weights)) {
      if (name in dict) infl[dict[name]] = value;
    }
  },
});

await assistant.connect();
assistant.sendText('Hi there!');
```

</details>

<details>
<summary><strong>TalkingHead 3D Avatar Adapter</strong></summary>

```js
import { createGeminiLiveAssistant } from 'gemini-live-lipsync';

const assistant = createGeminiLiveAssistant({
  apiKey: 'YOUR_GEMINI_API_KEY',
  avatar: talkingHeadInstance, // implements streamStart, streamAudio, streamNotifyEnd, streamInterrupt
});

await assistant.connect();
await assistant.startMic();
```

</details>

<details>
<summary><strong>Optional 2.5D Adapter (<code>createLivLivDriver</code>)</strong></summary>

```js
import { createGeminiLiveAssistant, createLivLivDriver } from 'gemini-live-lipsync';

const livliv = createLivLivDriver();
player.use(livliv.driver); // any player exposing frame.params.{mouthOpen, vowel}

const assistant = createGeminiLiveAssistant({
  apiKey: 'YOUR_GEMINI_API_KEY',
  onVisemeFrame: livliv.onVisemeFrame,
});

await assistant.connect();
```

</details>

<details>
<summary><strong>Bring Your Own WebSocket / <code>@google/genai</code> SDK (Low-Level Bridge)</strong></summary>

```js
import { GeminiLiveLipSyncBridge, createPcm16Player } from 'gemini-live-lipsync';

const bridge = new GeminiLiveLipSyncBridge({
  sampleRate: 24000,
  onVisemeFrame(weights, amplitude) {
    // { mouthOpen, jawOpen, viseme_sil, viseme_aa, viseme_O, viseme_E }
  },
});

const audioPlayer = createPcm16Player({ bridge, sampleRate: 24000 });
// audioPlayer.pushBase64Pcm16(part.inlineData.data);
// audioPlayer.endTurn();
// audioPlayer.interrupt();
```

</details>

---

## Free Characters & Create Your Own

**Ready-to-use direct links (download or load straight in the browser):**
- **EduMind AI Tutor (2.5D `.livliv` — built into this repo):** [Download](https://raw.githubusercontent.com/abubokkor-cse/gemini-live-lipsync/main/examples/assets/edumind-avatar.livliv) · [Direct CDN URL](https://abubokkor-cse.github.io/gemini-live-lipsync/examples/assets/edumind-avatar.livliv)
- **3D Humanoid with ARKit/Oculus Visemes (`.glb`):** [Download `brunette.glb`](https://raw.githubusercontent.com/met4citizen/TalkingHead/main/avatars/brunette.glb) *(via TalkingHead)*
- **3D Anime VRM Sample (`.vrm`):** [Download `VRM1_Constraint_Twist_Sample.vrm`](https://pixiv.github.io/three-vrm/packages/three-vrm/examples/models/VRM1_Constraint_Twist_Sample.vrm) · [More free VRMs on VRoid Hub](https://hub.vroid.com/en/models?is_downloadable=1)

**Create your own in minutes:**
- **3D (`.glb` / `.vrm`)**: Export any character with ARKit/Oculus mouth morph targets from **VRoid Studio**, **Avaturn**, or **Blender**, and map `onVisemeFrame(weights)` to `morphTargetInfluences` (or `@pixiv/three-vrm` expressions).
- **2.5D / 2D**: Turn a single front-facing portrait into a rigged `.livliv` avatar on [livliv.ai](https://livliv.ai) (use `createLivLivDriver()`), or animate any custom SVG / Canvas / Live2D mouth with `weights.mouthOpen`.

---

## API Reference

- **React Hook (`v1.2.0+`, optional `react >= 18` peer):**
  - `import { useGeminiLiveAssistant } from 'gemini-live-lipsync/react'`
  - Returns `{ state, isConnected, isSpeaking, isListening, isMicActive, visemes, amplitude, error, connect, disconnect, sendText, startMic, stopMic, interrupt, assistant }`
  - Pass `updateVisemeState: false` when driving a 3D/2.5D avatar directly inside `onVisemeFrame` at 60 FPS to skip per-slice React re-renders.
- **All-in-One Assistant (`v1.1.0+`):**
  - `createGeminiLiveAssistant(options)` → `{ connect, sendText, startMic, stopMic, interrupt, disconnect, isConnected, isMicActive, bridge, audioPlayer }`
    - Supports `apiKey` (or `wsUrl` for a backend proxy), `model`, `systemInstruction`, `voiceName`, `avatar`, `onVisemeFrame`, `onStateChange`, `onText`, `onError`.
- **Browser Helpers (`v1.1.0+`):**
  - `createLivLivDriver(options?)` → `{ driver, onVisemeFrame, reset, getState }`
  - `createPcm16Player({ bridge, sampleRate?, sliceDurationMs?, leadTimeSeconds? })` → `{ ensureContext, pushPcm16, pushBase64Pcm16, endTurn, interrupt, dispose }`
- **Core Bridge & Pure Audio Helpers:**
  - `new GeminiLiveLipSyncBridge({ sampleRate?, lipsyncLang?, smoothing?, gain?, avatar?, onVisemeFrame? })`
  - `base64ToUint8Array(base64)`
  - `pcm16ToFloat32(pcmInput)`
  - `computeRmsAmplitude(samples, gain?)`
  - `computeZeroCrossingRate(samples)`
  - `mapAmplitudeToVisemes(amplitude, zeroCrossingRate?)`

## License

MIT © Md. Abu Bokkor
