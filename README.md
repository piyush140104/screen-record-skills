# screen-record-skill

A Claude Code skill that turns one paragraph of "I want a video showing X" into a polished **1920×1080 MP4** with:

- Smooth animated cursor + click pulses
- Natural ElevenLabs voiceover (free-tier voice)
- Warm ambient music bed + subtle UI click SFX
- Movie-style burned-in subtitles (white on semi-transparent box)
- Optional URL splash screen + account-switch transitions

Built on Playwright + ffmpeg. Runs entirely on your machine — no cloud, no upload.

---

## What does it look like?

You install it once. Then in any Claude Code session, you type:

```
/screen-record record the signup flow on localhost:3000 in a friendly tone, 45 seconds
```

Claude probes your page, writes a scene script, runs the pipeline, and hands you back an MP4 you can drop straight into LinkedIn.

---

## Install (5 minutes)

### 1. Clone the repo

```bash
cd ~/Desktop/Projects/skill    # or wherever you keep code
git clone https://github.com/<your-username>/screen-record-skills.git
cd screen-record-skills
```

### 2. Install dependencies

```bash
npm install
```

This also downloads the Chromium build Playwright needs (~150 MB, one-time).

### 3. Add your ElevenLabs key

```bash
cp .env.example .env.local
```

Open `.env.local` and paste your key from <https://elevenlabs.io/app/settings/api-keys>.

Free tier gives you 10,000 characters per month — enough for ~15-20 demo videos.

### 4. Make the skill available to Claude Code

```bash
mkdir -p ~/.claude/skills
ln -s "$(pwd)" ~/.claude/skills/screen-record
```

That's it. Open Claude Code, type `/screen-record`, and you're off.

> **Why a symlink instead of a copy?** So `git pull` on the repo automatically updates the installed skill. No re-installs.

---

## Usage

### Via Claude (the normal way)

```
/screen-record record the community signup on localhost:5174,
make Aarav apply as a community head, friendly tone
```

Claude does the rest. It reads `SKILL.md` to understand the engine, probes your page if needed, writes the scene file at `/tmp/screen-record-<name>.mjs`, runs it, and reports back.

### Via Node (write your own scenes)

```javascript
import { runDemo } from './engine.mjs';

const { mp4Path } = await runDemo({
  baseUrl: 'http://localhost:3000',
  outputDir: './output/demo',
  outputName: 'demo',

  cues: [
    { id: 'intro',  text: 'Welcome to our app.' },
    { id: 'action', text: 'Tap the big button to begin.' },
  ],

  scenes: async ({ clickAt, speak, awaitCue }) => {
    speak('intro');
    await awaitCue('intro');

    speak('action');
    await clickAt('button:has-text("Begin")');
    await awaitCue('action');
  },
});

console.log('Done →', mp4Path);
```

See [`examples/community-demo.mjs`](examples/community-demo.mjs) for a complete two-flow, two-account walkthrough.

---

## Voice catalog (free tier)

These work on the ElevenLabs free plan. Set `ELEVENLABS_VOICE_ID` in `.env.local`.

| Voice ID | Voice | Tone |
|---|---|---|
| `TX3LPaxmHKxFdv7VOQHJ` | **Liam** | Energetic American male, modern (default) |
| `EXAVITQu4vr4xnSDxMaL` | **Sarah** | Mature reassuring American female |
| `JBFqnCBsd6RMkjVDRZzb` | **George** | Warm British storyteller male (deep) |
| `IKne3meq5aSn9XLyUdCD` | **Charlie** | Deep confident Australian male |
| `CwhRBWXzGAHq8TQ4Fs17` | **Roger** | Laid-back casual American male |
| `hpp4J3VqNfWAUOO0d1Us` | **Bella** | Professional bright warm American female |
| `FGY2WhTYpPnrIDTdsKH5` | **Laura** | Enthusiastic quirky American female |
| `SAz9YHcvj6GT2YYXdXww` | **River** | Relaxed neutral American |

Library voices (Charlotte, Rachel, Adam, etc.) require a paid plan.

---

## Config reference

```typescript
runDemo({
  baseUrl:       'http://localhost:3000',       // required
  outputDir:     './output/demo',                // required
  outputName:    'demo',                         // → demo.mp4, demo.webm, demo.srt, demo.ass

  resolution:    { width: 1920, height: 1080 },  // default 1080p

  voice: {
    id:       'TX3LPaxmHKxFdv7VOQHJ',            // defaults to ELEVENLABS_VOICE_ID env
    model:    'eleven_multilingual_v2',          // or eleven_turbo_v2_5 (faster, less natural)
    settings: { stability: 0.45, similarity_boost: 0.8, style: 0.15, use_speaker_boost: true },
  },

  music:    { enabled: true, volume: 0.40 },     // ambient pad behind the narration
  clickSfx: { enabled: true, volume: 0.35 },     // click tick per cursor click

  splash: {
    label:  'Visit us at',                       // text above the URL bar
    url:    'www.yourapp.com',                   // shown in the URL bar (you can typeSplashUrl later)
    footer: 'YourApp — onboarding',              // small text at the bottom
  },

  // Cues are subtitle + narration units. One sentence each.
  cues: [
    { id: 'intro',  text: 'Welcome to the app.' },
    { id: 'click',  text: 'Tap the button to start.' },
  ],

  // Optional: mock backend so the demo is deterministic.
  routes: [
    { match: /\/api\/users$/, fulfill: { status: 200, body: { users: [] } } },
    { match: /\/api\/login$/, fulfill: (route) => ({ status: 200, body: { ok: true } }) },
  ],

  // Optional: pre-seed an authed user in localStorage[authStorageKey].
  initialAuth:    { id: 'u1', email: 'demo@x.com', name: 'Demo User' },
  authStorageKey: 'ciq_auth',                    // your app's localStorage key

  // The driver function. Receives helpers; runs scene by scene.
  scenes: async (helpers) => {
    const { page, speak, awaitCue, clickAt, typeInto, hideSplash, sleep } = helpers;
    speak('intro');
    await hideSplash();
    await sleep(750);
    await awaitCue('intro');
    // ...
  },
});
```

Returns `{ mp4Path, webmPath, srtPath, assPath }`.

---

## Troubleshooting

**"ELEVENLABS_API_KEY is not set"**
You forgot step 3 above. `cp .env.example .env.local` and paste your key.

**"ElevenLabs rejected the key (HTTP 401/402/403)"**
The key is revoked, expired, or out of quota.
1. Go to <https://elevenlabs.io/app/settings/api-keys>
2. Delete the old key, create a new one
3. Update `.env.local`
4. Re-run

**"Free users cannot use library voices via the API"**
You picked a library voice (Charlotte/Rachel/Adam/etc.). Switch to one of the free-tier voices above or upgrade your ElevenLabs plan.

**"page.waitForSelector: Timeout"**
Your selector didn't match. Common fixes:
- Use a more specific selector (`aria-label`, `role`, `button:has-text(...)`)
- Check that the element isn't hidden behind a modal or splash overlay
- Make sure you `await hideSplash()` and `await sleep(750)` before clicking page content

**Subtitles too big / wrap off-screen**
Edit `engine.mjs` `writeAss()` — drop `Fontsize` from 44 to 38, or bump `MarginL/MarginR` from 140 to 200.

**Audio is silent in the player**
- Run `afplay output/demo/demo.mp4` directly to confirm
- macOS Finder Quick Look (spacebar) mutes by default — click the unmute icon
- File contains audio if `ffprobe` shows a stream

---

## Project layout

```
screen-record-skills/
├── .env.example           # template for your secrets
├── .gitignore             # excludes .env.local, node_modules, generated videos
├── SKILL.md               # Claude Code skill manifest + instructions
├── README.md              # you are here
├── package.json
├── engine.mjs             # runDemo() — the whole pipeline in one file
└── examples/
    └── community-demo.mjs # working 60s two-flow demo (see Dream College)
```

---

## How it works under the hood

1. **TTS** — POSTs each cue's text to ElevenLabs, writes MP3, then converts to loudnorm'd WAV via ffmpeg.
2. **Music** — Generates 60s of C-major sine pads (C4-E4-G4-C5) with low-pass + fade in/out.
3. **Click SFX** — 60ms sine blip with quick envelope.
4. **Recording** — Headless Chromium at 1920×1080 with `recordVideo`. Cursor is a fixed-position SVG injected via `addInitScript` (the real OS cursor isn't captured).
5. **Scenes** — Your function drives the browser using Playwright locators + the engine's smooth-move helpers. Cue start/end timestamps are tracked relative to recording start.
6. **Trim** — The first ~1-3s of recording is page-load (blank). The engine trims this off and shifts all timestamps.
7. **Subtitles** — A proper ASS file with explicit `PlayResX=1920` and `BorderStyle=3` semi-transparent box.
8. **Mux** — Single ffmpeg invocation: input video + music + N narration clips + M click clips, layered with `adelay` and `amix`, then subtitles burned via the `subtitles` filter, output H.264/AAC MP4 with `+faststart`.

---

## Contributing

Open an issue or PR. Things people commonly want to add:
- Vertical 9:16 output for mobile feeds
- TikTok/Reels-style captions (per-word highlighting)
- Background-music swap (drop in your own `.mp3`)
- Indian-English ElevenLabs voices (require paid plan)
- A `--probe` mode that reads the target page and suggests a scene script

---

## License

MIT — do whatever, no warranty.
