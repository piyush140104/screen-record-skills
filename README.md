# screen-record-skill

A Claude Code skill that takes one paragraph of "I want a video showing X" and turns it into a polished **1920x1080 MP4** with:

- A smooth animated cursor with click pulses
- Natural ElevenLabs voiceover (works on the free tier)
- Soft ambient music in the background
- Subtle click sounds for every UI tap
- Movie style subtitles burned into the video (white text on a soft dark box)
- An optional intro splash with your URL, and account switch overlays when you want to demo two users

It runs on Playwright and ffmpeg. Everything happens on your own laptop. No cloud, no upload, no signup beyond the free ElevenLabs key.

Built by [piyush140104](https://github.com/piyush140104).

---

## What you actually do

You install the skill once. After that, in any Claude Code session you can type:

```
/screen-record record the signup flow on localhost:3000 in a friendly tone, around 45 seconds
```

Claude reads the page, writes a small scene script, runs the pipeline, and hands you back an MP4 file you can drop straight into LinkedIn, Twitter, a Notion doc, anything.

You can also call the engine directly from Node if you want full control. See the examples folder for a complete walkthrough.

---

## Installing it (around 5 minutes)

### 1. Clone this repo

```bash
cd ~/Projects        # or wherever you keep your code
git clone https://github.com/piyush140104/screen-record-skills.git
cd screen-record-skills
```

### 2. Install dependencies

```bash
npm install
```

This also downloads the Chromium build that Playwright uses (about 150 MB, one time only).

### 3. Add your ElevenLabs key

```bash
cp .env.example .env.local
```

Open `.env.local` and paste your key from [ElevenLabs settings](https://elevenlabs.io/app/settings/api-keys). The free tier gives you 10,000 characters a month, which is enough for roughly 15 to 20 short demo videos.

### 4. Tell Claude Code about the skill

```bash
mkdir -p ~/.claude/skills
ln -s "$(pwd)" ~/.claude/skills/screen-record
```

That is it. Open Claude Code, type `/screen-record`, and you can start.

> The symlink means that whenever you `git pull` updates to this repo, your installed skill updates with it. No reinstall needed.

---

## How to use it

### The easy way (through Claude)

```
/screen-record record the community signup on localhost:5174,
have a second user apply as a community head, friendly tone
```

Claude takes it from there. It looks at the page, figures out the selectors, writes a scene file to `/tmp`, runs it, and tells you where the MP4 landed.

### The direct way (write your own scenes in Node)

```javascript
import { runDemo } from './engine.mjs';

const { mp4Path } = await runDemo({
  baseUrl:    'http://localhost:3000',
  outputDir:  './output/demo',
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

console.log('Done', mp4Path);
```

See [`examples/community-demo.mjs`](examples/community-demo.mjs) for a complete two flow, two account walkthrough with mocked API calls.

---

## Voices you can pick (free tier)

Set `ELEVENLABS_VOICE_ID` in your `.env.local`.

| Voice ID                 | Voice    | Vibe                                       |
| ------------------------ | -------- | ------------------------------------------ |
| `TX3LPaxmHKxFdv7VOQHJ`   | Liam     | Energetic American male, modern (default)  |
| `EXAVITQu4vr4xnSDxMaL`   | Sarah    | Mature, reassuring American female         |
| `JBFqnCBsd6RMkjVDRZzb`   | George   | Warm British male storyteller (deep)       |
| `IKne3meq5aSn9XLyUdCD`   | Charlie  | Deep, confident Australian male            |
| `CwhRBWXzGAHq8TQ4Fs17`   | Roger    | Laid back, casual American male            |
| `hpp4J3VqNfWAUOO0d1Us`   | Bella    | Professional, bright, warm American female |
| `FGY2WhTYpPnrIDTdsKH5`   | Laura    | Enthusiastic, quirky American female       |
| `SAz9YHcvj6GT2YYXdXww`   | River    | Relaxed, neutral American                  |

Library voices like Charlotte, Rachel, Adam etc need a paid ElevenLabs plan.

---

## All the config options

```javascript
runDemo({
  baseUrl:       'http://localhost:3000',       // required
  outputDir:     './output/demo',                // required
  outputName:    'demo',                         // becomes demo.mp4, demo.webm, demo.srt, demo.ass

  resolution:    { width: 1920, height: 1080 },  // default 1080p

  voice: {
    id:       'TX3LPaxmHKxFdv7VOQHJ',            // falls back to ELEVENLABS_VOICE_ID env
    model:    'eleven_multilingual_v2',          // or eleven_turbo_v2_5 (faster, slightly less natural)
    settings: { stability: 0.45, similarity_boost: 0.8, style: 0.15, use_speaker_boost: true },
  },

  music:    { enabled: true, volume: 0.40 },     // ambient pad behind narration
  clickSfx: { enabled: true, volume: 0.35 },     // tick on every cursor click

  splash: {
    label:  'Visit us at',                       // small text above the URL bar
    url:    'www.yourapp.com',                   // the URL itself
    footer: 'YourApp - onboarding',              // small text at the bottom
  },

  // Cues drive both subtitles and TTS pacing. One short sentence per cue.
  cues: [
    { id: 'intro',  text: 'Welcome to the app.' },
    { id: 'click',  text: 'Tap the button to start.' },
  ],

  // Optional: mock the backend so the demo runs the same way every time.
  routes: [
    { match: /\/api\/users$/, fulfill: { status: 200, body: { users: [] } } },
    { match: /\/api\/login$/, fulfill: (route) => ({ status: 200, body: { ok: true } }) },
  ],

  // Optional: pre seed a logged in user in localStorage[authStorageKey].
  initialAuth:    { id: 'u1', email: 'demo@x.com', name: 'Demo User' },
  authStorageKey: 'ciq_auth',                    // your app's localStorage key

  // The function that drives the browser. Gets a bunch of helpers.
  scenes: async (helpers) => {
    const { page, speak, awaitCue, clickAt, typeInto, hideSplash, sleep } = helpers;
    speak('intro');
    await hideSplash();
    await sleep(750);
    await awaitCue('intro');
    // and so on
  },
});
```

The function returns `{ mp4Path, webmPath, srtPath, assPath }`.

---

## When things go wrong

**"ELEVENLABS_API_KEY is not set"**
You skipped step 3 above. Run `cp .env.example .env.local` and paste your key in.

**"ElevenLabs rejected the key (HTTP 401 / 402 / 403)"**
Your key is revoked, expired, or out of quota.
1. Go to [ElevenLabs API Keys](https://elevenlabs.io/app/settings/api-keys)
2. Delete the old one, create a new one
3. Update `.env.local`
4. Run it again

**"Free users cannot use library voices via the API"**
You picked a library voice like Charlotte or Rachel. Use one of the free tier voices in the table above, or upgrade your ElevenLabs plan.

**"page.waitForSelector: Timeout"**
Your selector did not match anything. Common fixes:
- Use something more specific like `aria-label`, role, or `button:has-text(...)`
- Check that the element is not hidden behind a modal or your splash overlay
- Make sure you `await hideSplash()` followed by `await sleep(750)` before clicking actual page content

**Subtitles look too big, or wrap off the screen**
Open `engine.mjs`, find `writeAss()`, and drop `Fontsize` from 44 down to 38. Or bump `MarginL` and `MarginR` from 140 up to 200.

**The MP4 plays silently in Finder**
The file has audio, the player is just muted. Confirm with:
```bash
afplay output/demo/demo.mp4
```
Finder Quick Look (spacebar preview) mutes by default. Click the unmute icon, or open the file in QuickTime.

---

## What lives where

```
screen-record-skills/
|-- .env.example           # template for your secrets, copy to .env.local
|-- .gitignore             # makes sure .env.local, node_modules, output videos never get committed
|-- SKILL.md               # the skill manifest that Claude Code reads
|-- README.md              # this file
|-- package.json
|-- engine.mjs             # runDemo() and the whole pipeline in one file
`-- examples/
    `-- community-demo.mjs # a working 60 second two flow demo
```

---

## What the engine does behind the scenes

1. **Text to speech.** Each cue gets posted to ElevenLabs. The MP3 that comes back gets converted to a loudness normalised WAV via ffmpeg.
2. **Music bed.** 60 seconds of layered sine pads in C major (C4, E4, G4, C5), gently low pass filtered with a fade in and out.
3. **Click sound.** A 60 millisecond sine blip with a quick envelope, kept very soft.
4. **Recording.** Headless Chromium at 1920x1080 with Playwright's `recordVideo`. The cursor you see is a fixed position SVG that gets injected via `addInitScript`, since the real OS cursor is not part of the captured video.
5. **Scenes.** Your function drives the browser using Playwright locators plus the engine's smooth move helpers. Every cue start and click is timestamped against the recording clock.
6. **Trim.** The first 1 to 3 seconds of any recording is just blank page load. The engine trims that off and shifts every timestamp to match.
7. **Subtitles.** A proper ASS file gets generated with explicit `PlayResX=1920` so the font size is predictable, plus `BorderStyle=3` for the soft dark box behind the text.
8. **Mux.** One ffmpeg invocation pulls in the video, the music, every narration clip, every click clip, layers them with `adelay` and `amix`, burns the subtitles using the `subtitles` filter, and writes a clean H.264 plus AAC MP4 with `+faststart` so it streams nicely.

---

## Want to add to it?

Open an issue or a PR on [the repo](https://github.com/piyush140104/screen-record-skills). Things people often ask for:

- Vertical 9:16 output for mobile feeds
- TikTok or Reels style captions (per word highlighting)
- Background music swap so you can drop in your own MP3 file
- Indian English ElevenLabs voices (these are paid plan only today)
- A `--probe` mode that reads the target page and suggests a scene script for you

---

## License

MIT. Do whatever you want with it, no warranty.

---

Built and maintained by [piyush140104](https://github.com/piyush140104).
