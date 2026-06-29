// Screen-record engine.
//
// Public API:
//   runDemo(config) → Promise<{ mp4Path, webmPath, srtPath, assPath }>
//
// You give it: a base URL, a list of subtitle cues, and an async `scenes`
// function that drives the browser. It gives you back a 1080p MP4 with:
//   • Visible animated cursor + click pulse
//   • ElevenLabs voiceover (one TTS clip per cue, paced to fit the scene)
//   • Soft ambient music bed + click SFX
//   • Movie-style burned-in subtitles (white on semi-transparent box)
//
// See README.md for a full config reference and examples/ for working demos.

import { chromium } from 'playwright';
import {
  mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync,
  readFileSync, existsSync, rmSync,
} from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const FFMPEG  = require('ffmpeg-static');
const FFPROBE = require('ffprobe-static').path;

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── env loading ─────────────────────────────────────────────────────────────
// Look for .env.local / .env in (1) the cwd, (2) this skill's own folder.
// Caller env wins over skill env wins over already-set env.
function loadEnv() {
  const candidates = [
    join(process.cwd(), '.env.local'),
    join(process.cwd(), '.env'),
    join(__dirname, '.env.local'),
    join(__dirname, '.env'),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (m && !process.env[m[1]]) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
  }
}
loadEnv();

// ── error classes ───────────────────────────────────────────────────────────
export class ApiKeyMissingError extends Error {
  constructor() {
    super(
      'ELEVENLABS_API_KEY is not set.\n' +
      'Grab a key from https://elevenlabs.io/app/settings/api-keys and add it ' +
      'to .env.local in this skill folder, your project root, or your shell env.',
    );
    this.code = 'API_KEY_MISSING';
  }
}
export class ApiKeyDeadError extends Error {
  constructor(status, body) {
    super(
      `ElevenLabs rejected the key (HTTP ${status}). ` +
      `It is most likely revoked, expired, or out of quota. ` +
      `Rotate it at https://elevenlabs.io/app/settings/api-keys and update .env.local. ` +
      `Server said: ${body.slice(0, 200)}`,
    );
    this.code = 'API_KEY_DEAD';
    this.status = status;
  }
}

// ── small helpers ───────────────────────────────────────────────────────────
const sleep = ms => new Promise(r => setTimeout(r, ms));

function ff(args, opts = {}) {
  const r = spawnSync(FFMPEG, args, { stdio: opts.silent ? 'pipe' : 'inherit' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.join(' ').slice(0, 200)}`);
  return r;
}
function ffprobeDuration(path) {
  const r = spawnSync(FFPROBE, [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    path,
  ], { encoding: 'utf8' });
  return parseFloat(r.stdout.trim());
}

function srtTimestamp(s) {
  const h  = Math.floor(s / 3600);
  const m  = Math.floor((s % 3600) / 60);
  const sc = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(sc).padStart(2,'0')},${String(ms).padStart(3,'0')}`;
}
function assTimestamp(s) {
  const h  = Math.floor(s / 3600);
  const m  = Math.floor((s % 3600) / 60);
  const sc = Math.floor(s % 60);
  const cs = Math.round((s - Math.floor(s)) * 100);
  return `${h}:${String(m).padStart(2,'0')}:${String(sc).padStart(2,'0')}.${String(cs).padStart(2,'0')}`;
}
function writeSrt(cues, path) {
  let out = '';
  cues.forEach((c, i) => {
    out += `${i+1}\n${srtTimestamp(c.start)} --> ${srtTimestamp(c.end)}\n${c.text}\n\n`;
  });
  writeFileSync(path, out);
}
function writeAss(cues, path, { width = 1920, height = 1080 } = {}) {
  // Style "Default" = white text in a semi-transparent dark box, anchored
  // bottom-center. BorderStyle=3 puts the text in a box (Outline = padding).
  const header =
`[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Helvetica Neue,44,&H00FFFFFF,&H000000FF,&HC8000000,&H96000000,-1,0,0,0,100,100,0,0,3,18,0,2,140,140,80,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const lines = cues.map(c =>
    `Dialogue: 0,${assTimestamp(c.start)},${assTimestamp(c.end)},Default,,0,0,0,,${c.text.replace(/\n/g, '\\N')}`
  ).join('\n');
  writeFileSync(path, header + lines + '\n');
}

// ── ElevenLabs TTS ──────────────────────────────────────────────────────────
async function elevenlabsSpeak({ apiKey, voiceId, model, settings, text, outMp3 }) {
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json',
      'Accept': 'audio/mpeg',
    },
    body: JSON.stringify({ text, model_id: model, voice_settings: settings }),
  });
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 401 || res.status === 403 || res.status === 402) {
      throw new ApiKeyDeadError(res.status, body);
    }
    throw new Error(`ElevenLabs ${res.status}: ${body}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(outMp3, buf);
}

// ── overlay (cursor + splash + account-switch card) ─────────────────────────
// This is injected into every page via addInitScript. The cursor moves with
// transform interpolation driven from Node (window.__demo.moveCursor(x, y)).
// The splash and switch cards are revealed on demand by the scene.
const OVERLAY_INIT_SCRIPT = `
  (() => {
    if (window.__demo) return;
    const ensure = () => {
      if (document.getElementById('__demo-cursor')) return;

      const cursor = document.createElement('div');
      cursor.id = '__demo-cursor';
      cursor.style.cssText = [
        'position:fixed','top:0','left:0','width:34px','height:34px',
        'pointer-events:none','z-index:2147483647',
        'transition:transform 0s linear','will-change:transform',
        'transform:translate(960px,540px)',
      ].join(';');
      cursor.innerHTML = \`
        <svg width="34" height="34" viewBox="0 0 34 34" xmlns="http://www.w3.org/2000/svg"
             style="filter:drop-shadow(0 3px 6px rgba(0,0,0,0.45));">
          <path d="M6 4 L6 27 L12 21 L16 30.5 L20 28.8 L16 19 L24 19 Z"
                fill="#ffffff" stroke="#111827" stroke-width="1.6" stroke-linejoin="round"/>
        </svg>
        <div id="__demo-pulse" style="position:absolute;left:8px;top:8px;width:18px;height:18px;border-radius:50%;"></div>
      \`;
      document.body.appendChild(cursor);

      // Splash with a fake URL bar — only on the first page load per session.
      if (!sessionStorage.getItem('__demo_splash_done')) {
        const splash = document.createElement('div');
        splash.id = '__demo-splash';
        splash.style.cssText = [
          'position:fixed','inset:0','z-index:2147483646',
          'background:linear-gradient(135deg,#0b1220 0%,#1e293b 100%)',
          'display:flex','align-items:center','justify-content:center','flex-direction:column','gap:26px',
          'transition:opacity 0.7s ease','opacity:1',
        ].join(';');
        splash.innerHTML = \`
          <div id="__demo-splash-label" style="color:#e2e8f0;font:600 13px/1 -apple-system,Inter,Segoe UI,Roboto,sans-serif;letter-spacing:0.18em;text-transform:uppercase;opacity:0.7;">Visit us at</div>
          <div style="background:#fff;border-radius:34px;padding:18px 30px;min-width:560px;display:flex;align-items:center;gap:14px;box-shadow:0 30px 80px rgba(0,0,0,0.45);">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>
            <span id="__demo-splash-url" style="color:#0f172a;font:600 24px/1 -apple-system,Inter,Segoe UI,Roboto,sans-serif;letter-spacing:0.005em;"></span>
            <span style="display:inline-block;width:2px;height:24px;background:#0f172a;margin-left:-6px;animation:demoBlink 1s steps(1,end) infinite;"></span>
          </div>
          <div id="__demo-splash-foot" style="position:absolute;bottom:42px;color:#64748b;font:500 12px -apple-system,Inter,sans-serif;letter-spacing:0.05em;"></div>
        \`;
        document.body.appendChild(splash);
        if (!document.getElementById('__demo-keyframes')) {
          const style = document.createElement('style');
          style.id = '__demo-keyframes';
          style.textContent = '@keyframes demoBlink{50%{opacity:0}}';
          document.head.appendChild(style);
        }
      }

      // Account-switch card (hidden by default).
      const overlay = document.createElement('div');
      overlay.id = '__demo-switch';
      overlay.style.cssText = [
        'position:fixed','inset:0','z-index:2147483645',
        'background:radial-gradient(circle at 50% 50%, rgba(15,23,42,0.96), rgba(15,23,42,0.99))',
        'display:flex','align-items:center','justify-content:center',
        'opacity:0','pointer-events:none','transition:opacity 0.6s ease',
        'font:600 18px/1.4 -apple-system,Segoe UI,Roboto,sans-serif','color:#fff',
      ].join(';');
      overlay.innerHTML = \`
        <div style="text-align:center;max-width:600px;padding:30px;">
          <div style="display:flex;align-items:center;justify-content:center;gap:32px;margin-bottom:24px;">
            <div style="display:flex;flex-direction:column;align-items:center;gap:8px;opacity:0.6;">
              <div id="__sw-a-avatar" style="width:72px;height:72px;border-radius:50%;background:linear-gradient(135deg,#60a5fa,#6366f1);display:flex;align-items:center;justify-content:center;font:700 26px sans-serif;">A</div>
              <div id="__sw-a-name" style="font-size:13px;font-weight:500;">From</div>
            </div>
            <div style="font-size:28px;opacity:0.7;">→</div>
            <div style="display:flex;flex-direction:column;align-items:center;gap:8px;">
              <div id="__sw-b-avatar" style="width:72px;height:72px;border-radius:50%;background:linear-gradient(135deg,#fbbf24,#f97316);display:flex;align-items:center;justify-content:center;font:700 26px sans-serif;box-shadow:0 0 0 4px rgba(251,191,36,0.25);">B</div>
              <div id="__sw-b-name" style="font-size:13px;font-weight:500;">To</div>
            </div>
          </div>
          <div id="__sw-title" style="font-size:22px;font-weight:700;letter-spacing:0.01em;">Switching account</div>
          <div id="__sw-sub" style="font-size:14px;color:#cbd5e1;margin-top:6px;"></div>
        </div>
      \`;
      document.body.appendChild(overlay);
    };

    const lerp = (a, b, t) => a + (b - a) * t;
    const easeInOut = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

    let curX = 960, curY = 540;
    let animToken = 0;

    window.__demo = {
      async moveCursor(x, y, durationMs = 700) {
        ensure();
        const cursor = document.getElementById('__demo-cursor');
        const startX = curX, startY = curY;
        const token = ++animToken;
        const t0 = performance.now();
        await new Promise(resolve => {
          function frame(now) {
            if (token !== animToken) return resolve();
            const t = Math.min(1, (now - t0) / durationMs);
            const k = easeInOut(t);
            curX = lerp(startX, x, k);
            curY = lerp(startY, y, k);
            cursor.style.transform = \`translate(\${curX}px, \${curY}px)\`;
            if (t < 1) requestAnimationFrame(frame); else resolve();
          }
          requestAnimationFrame(frame);
        });
      },
      pulse() {
        ensure();
        const dot = document.getElementById('__demo-pulse');
        if (!dot) return;
        dot.animate(
          [
            { boxShadow: '0 0 0 0 rgba(59,130,246,0.55)' },
            { boxShadow: '0 0 0 26px rgba(59,130,246,0.0)' },
          ],
          { duration: 600, easing: 'ease-out' },
        );
      },
      configSplash({ label, url, footer } = {}) {
        if (label  != null) { const el = document.getElementById('__demo-splash-label'); if (el) el.textContent = label;  }
        if (url    != null) { const el = document.getElementById('__demo-splash-url');   if (el) el.textContent = url;    }
        if (footer != null) { const el = document.getElementById('__demo-splash-foot');  if (el) el.textContent = footer; }
      },
      async typeSplashUrl(text, perChar = 75) {
        const el = document.getElementById('__demo-splash-url');
        if (!el) return;
        el.textContent = '';
        for (const ch of text) {
          el.textContent += ch;
          await new Promise(r => setTimeout(r, perChar));
        }
      },
      hideSplash() {
        sessionStorage.setItem('__demo_splash_done', '1');
        const sp = document.getElementById('__demo-splash');
        if (!sp) return;
        sp.style.opacity = '0';
        setTimeout(() => { sp.style.display = 'none'; }, 750);
      },
      configSwitch({ fromInitial, fromLabel, toInitial, toLabel, title, sub } = {}) {
        const set = (id, val) => { const el = document.getElementById(id); if (el && val != null) el.textContent = val; };
        set('__sw-a-avatar', fromInitial);
        set('__sw-a-name',   fromLabel);
        set('__sw-b-avatar', toInitial);
        set('__sw-b-name',   toLabel);
        set('__sw-title',    title);
        set('__sw-sub',      sub);
      },
      showSwitchOverlay() {
        ensure();
        const ov = document.getElementById('__demo-switch');
        if (ov) ov.style.opacity = '1';
      },
      hideSwitchOverlay() {
        const ov = document.getElementById('__demo-switch');
        if (ov) ov.style.opacity = '0';
      },
    };

    if (document.body) ensure();
    else document.addEventListener('DOMContentLoaded', ensure);
    setInterval(ensure, 500);
  })();
`;

const buildAuthInitScript = (auth) =>
  `try { localStorage.setItem('ciq_auth', JSON.stringify(${JSON.stringify(auth)})); } catch (_) {}`;

// ── main entry point ────────────────────────────────────────────────────────
export async function runDemo(config) {
  const {
    baseUrl,
    outputDir,
    outputName = 'demo',
    resolution = { width: 1920, height: 1080 },
    cues,
    scenes,
    voice = {},
    music = {},
    clickSfx = {},
    routes = [],
    initialAuth = null,
    authStorageKey = 'ciq_auth',
    apiKey = process.env.ELEVENLABS_API_KEY,
    splash = { footer: '' },
  } = config;

  if (!baseUrl)            throw new Error('config.baseUrl is required');
  if (!outputDir)          throw new Error('config.outputDir is required');
  if (!Array.isArray(cues) || cues.length === 0) throw new Error('config.cues must be a non-empty array');
  if (typeof scenes !== 'function')              throw new Error('config.scenes must be an async function');
  if (!apiKey)             throw new ApiKeyMissingError();

  const voiceConfig = {
    id:       voice.id       || process.env.ELEVENLABS_VOICE_ID || 'TX3LPaxmHKxFdv7VOQHJ', // Liam
    model:    voice.model    || 'eleven_multilingual_v2',
    settings: voice.settings || { stability: 0.45, similarity_boost: 0.8, style: 0.15, use_speaker_boost: true },
  };
  const musicCfg = { enabled: true,  volume: 0.40, ...music };
  const sfxCfg   = { enabled: true,  volume: 0.35, ...clickSfx };

  const audioDir = join(outputDir, 'audio-tmp');
  mkdirSync(outputDir, { recursive: true });
  mkdirSync(audioDir,  { recursive: true });

  // Wipe prior outputs so renaming always grabs THIS run's file.
  for (const f of readdirSync(outputDir)) {
    if (f === 'audio-tmp') continue;
    const p = join(outputDir, f);
    if (f.endsWith('.webm') || f.endsWith('.mp4') || f.endsWith('.srt') || f.endsWith('.ass')) unlinkSync(p);
  }
  for (const f of readdirSync(audioDir)) unlinkSync(join(audioDir, f));

  // ── Phase 1: TTS + music + SFX ────────────────────────────────────────
  console.log(`● Generating narration via ElevenLabs (voice ${voiceConfig.id})…`);
  for (const cue of cues) {
    const mp3 = join(audioDir, `${cue.id}.mp3`);
    const wav = join(audioDir, `${cue.id}.wav`);
    await elevenlabsSpeak({
      apiKey,
      voiceId: voiceConfig.id,
      model:   voiceConfig.model,
      settings: voiceConfig.settings,
      text: cue.text,
      outMp3: mp3,
    });
    ff([
      '-y', '-i', mp3,
      '-ar', '44100', '-ac', '2',
      '-af', 'highpass=f=80,lowpass=f=12000,loudnorm=I=-16:LRA=11:TP=-1.5',
      wav,
    ], { silent: true });
    unlinkSync(mp3);
    cue.audioPath     = wav;
    cue.audioDuration = ffprobeDuration(wav);
    console.log(`  ✓ ${cue.id.padEnd(16)} ${cue.audioDuration.toFixed(2)}s — "${cue.text.slice(0, 60)}…"`);
  }

  let musicPath = null;
  if (musicCfg.enabled) {
    console.log('● Generating ambient music bed…');
    musicPath = join(audioDir, 'music.wav');
    ff([
      '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=261.63:duration=60:sample_rate=44100',
      '-f', 'lavfi', '-i', 'sine=frequency=329.63:duration=60:sample_rate=44100',
      '-f', 'lavfi', '-i', 'sine=frequency=392.00:duration=60:sample_rate=44100',
      '-f', 'lavfi', '-i', 'sine=frequency=523.25:duration=60:sample_rate=44100',
      '-filter_complex',
        '[0:a]volume=0.18[a];[1:a]volume=0.14[b];[2:a]volume=0.12[c];[3:a]volume=0.08[d];' +
        '[a][b][c][d]amix=inputs=4:duration=longest,' +
        'lowpass=f=1400,highpass=f=120,' +
        'afade=t=in:st=0:d=1.5,afade=t=out:st=58:d=2,' +
        'aresample=44100,volume=0.45',
      '-ac', '2',
      musicPath,
    ], { silent: true });
  }

  let clickPath = null;
  if (sfxCfg.enabled) {
    console.log('● Generating UI click SFX…');
    clickPath = join(audioDir, 'click.wav');
    ff([
      '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=720:duration=0.06:sample_rate=44100',
      '-af', 'afade=t=in:d=0.005,afade=t=out:st=0.030:d=0.030,volume=0.25,aresample=44100',
      '-ac', '2',
      clickPath,
    ], { silent: true });
  }

  // ── Phase 2: recording ────────────────────────────────────────────────
  console.log(`● Launching headless Chromium @ ${resolution.width}x${resolution.height}…`);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: resolution,
    recordVideo: { dir: outputDir, size: resolution },
    deviceScaleFactor: 1,
  });
  const recordStart = Date.now();

  // Cue + click timing helpers, scoped to this run.
  const recordedCues   = [];
  const recordedClicks = [];
  const cueById = new Map(cues.map(c => [c.id, c]));

  const tNow = () => (Date.now() - recordStart) / 1000;

  // Inject auth + overlay before the page loads.
  if (initialAuth) {
    await context.addInitScript(
      `try { localStorage.setItem(${JSON.stringify(authStorageKey)}, JSON.stringify(${JSON.stringify(initialAuth)})); } catch (_) {}`
    );
  }
  await context.addInitScript(OVERLAY_INIT_SCRIPT);

  // Install route mocks.
  for (const r of routes) {
    await context.route(r.match, async (route) => {
      try {
        const fulfillment = typeof r.fulfill === 'function' ? await r.fulfill(route) : r.fulfill;
        if (!fulfillment) return route.fallback();
        const { status = 200, contentType = 'application/json', body } = fulfillment;
        const serialized = typeof body === 'string' ? body : JSON.stringify(body);
        await route.fulfill({ status, contentType, body: serialized });
      } catch (err) {
        console.error('[route handler]', err);
        await route.fallback();
      }
    });
  }

  const page = await context.newPage();

  // Helpers handed to the scenes function.
  async function moveCursorTo(x, y, durationMs = 700) {
    await page.evaluate(({ x, y, durationMs }) => window.__demo.moveCursor(x, y, durationMs), { x, y, durationMs });
    await page.mouse.move(x, y, { steps: 10 });
    await sleep(durationMs + 40);
  }
  async function moveToSelector(selector, durationMs = 700, offset = { x: 0, y: 0 }) {
    const loc = page.locator(selector).first();
    await loc.waitFor({ state: 'visible', timeout: 8000 });
    const box = await loc.boundingBox();
    if (!box) throw new Error(`No bounding box for "${selector}"`);
    const tx = Math.round(box.x + box.width  / 2 + offset.x);
    const ty = Math.round(box.y + box.height / 2 + offset.y);
    await moveCursorTo(tx, ty, durationMs);
    return loc;
  }
  async function clickAt(selector, durationMs = 700) {
    const loc = await moveToSelector(selector, durationMs);
    await page.evaluate(() => window.__demo.pulse());
    await sleep(160);
    recordedClicks.push(tNow());
    await loc.click();
  }
  async function typeInto(selector, text, perChar = 32) {
    const loc = await moveToSelector(selector, 500);
    await loc.click();
    await sleep(120);
    await loc.fill('');
    for (const ch of text) {
      await loc.type(ch, { delay: 0 });
      await sleep(perChar);
    }
  }
  function recordClick() { recordedClicks.push(tNow()); }

  function speak(cueId) {
    const cue = cueById.get(cueId);
    if (!cue) throw new Error(`Unknown cue: ${cueId}`);
    const start = tNow();
    cue.start = start;
    cue.end   = start + cue.audioDuration + 0.35;
    recordedCues.push(cue);
  }
  async function awaitCue(cueId) {
    const cue = cueById.get(cueId);
    if (!cue || cue.end == null) return;
    const remaining = cue.end - tNow();
    if (remaining > 0) await sleep(remaining * 1000);
  }

  async function showSplashUrl(url, opts = {}) {
    await page.evaluate(({ url, opts }) => window.__demo.configSplash({ url, ...opts }), { url, opts });
  }
  async function typeSplashUrl(url, perChar = 75) {
    await page.evaluate(({ url, perChar }) => window.__demo.typeSplashUrl(url, perChar), { url, perChar });
  }
  async function hideSplash() { await page.evaluate(() => window.__demo.hideSplash()); }
  async function configSwitch(opts) { await page.evaluate(o => window.__demo.configSwitch(o), opts); }
  async function showSwitch()       { await page.evaluate(() => window.__demo.showSwitchOverlay()); }
  async function hideSwitch()       { await page.evaluate(() => window.__demo.hideSwitchOverlay()); }
  async function setAuth(user) {
    await page.evaluate(({ key, user }) => {
      localStorage.setItem(key, JSON.stringify({ token: 'demo-' + user.id, user }));
    }, { key: authStorageKey, user });
  }

  const helpers = {
    page, baseUrl, sleep,
    moveCursorTo, moveToSelector, clickAt, typeInto, recordClick,
    speak, awaitCue,
    showSplashUrl, typeSplashUrl, hideSplash,
    configSwitch, showSwitch, hideSwitch,
    setAuth,
  };

  // Off-camera: navigate to baseUrl + apply splash defaults (caller can override).
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await sleep(400);
  if (splash.label || splash.url || splash.footer) {
    await page.evaluate(s => window.__demo.configSplash(s), splash);
  }

  // ── Run scenes ────────────────────────────────────────────────────────
  try {
    await scenes(helpers);
  } catch (err) {
    console.error('Scenes failed:', err);
    await context.close();
    await browser.close();
    throw err;
  }

  await page.close();
  await context.close();
  await browser.close();

  // Rename the auto-generated webm.
  const recorded = readdirSync(outputDir).filter(f => f.endsWith('.webm'));
  if (!recorded.length) throw new Error('No video file produced.');
  const webmPath = join(outputDir, `${outputName}.webm`);
  const srcWebm  = join(outputDir, recorded[0]);
  if (srcWebm !== webmPath) renameSync(srcWebm, webmPath);

  const durationSec = tNow();
  console.log(`● Recording done. ${recordedCues.length} cues, ${recordedClicks.length} clicks, ${durationSec.toFixed(1)}s captured.`);

  // ── Phase 3: trim leading load + write subtitles ──────────────────────
  const lead = 0.3;
  const trimOffset = recordedCues.length ? Math.max(0, recordedCues[0].start - lead) : 0;
  if (trimOffset > 0) {
    recordedCues.forEach(c => {
      c.start = Math.max(0, c.start - trimOffset);
      c.end   = Math.max(c.start + 0.4, c.end - trimOffset);
    });
    for (let i = 0; i < recordedClicks.length; i++) {
      recordedClicks[i] = Math.max(0, recordedClicks[i] - trimOffset);
    }
  }
  const trimmedDuration = Math.max(0.5, durationSec - trimOffset);

  const srtPath = join(outputDir, `${outputName}.srt`);
  const assPath = join(outputDir, `${outputName}.ass`);
  writeSrt(recordedCues, srtPath);
  writeAss(recordedCues, assPath, resolution);

  // ── Phase 4: mux ──────────────────────────────────────────────────────
  const mp4Path = join(outputDir, `${outputName}.mp4`);
  buildFinalMp4({
    videoIn: webmPath,
    musicPath,
    clickPath,
    assPath,
    mp4Out: mp4Path,
    durationSec: trimmedDuration,
    trimOffset,
    cues: recordedCues,
    clicks: recordedClicks,
    musicVolume: musicCfg.volume,
    clickVolume: sfxCfg.volume,
  });

  // Clean up intermediate audio.
  rmSync(audioDir, { recursive: true, force: true });

  return { mp4Path, webmPath, srtPath, assPath };
}

function buildFinalMp4({
  videoIn, musicPath, clickPath, assPath, mp4Out,
  durationSec, trimOffset, cues, clicks, musicVolume, clickVolume,
}) {
  console.log(`● Muxing audio + burning subtitles (trim ${trimOffset.toFixed(2)}s)…`);

  const inputs = trimOffset > 0
    ? ['-ss', trimOffset.toFixed(3), '-i', videoIn]
    : ['-i', videoIn];

  // Track input indices as we go.
  let nextIdx = 1;
  const musicIdx = musicPath ? (inputs.push('-i', musicPath), nextIdx++) : null;
  const cueStart = nextIdx;
  cues.forEach(c => { inputs.push('-i', c.audioPath); nextIdx++; });
  const clickStart = nextIdx;
  if (clickPath) clicks.forEach(_ => { inputs.push('-i', clickPath); nextIdx++; });

  const filters = [];
  const voiceLabels = [];

  cues.forEach((c, i) => {
    const ms = Math.max(0, Math.round(c.start * 1000));
    filters.push(`[${cueStart + i}:a]adelay=${ms}|${ms},volume=1.0[n${i}]`);
    voiceLabels.push(`[n${i}]`);
  });

  if (clickPath) {
    clicks.forEach((t, i) => {
      const ms = Math.max(0, Math.round(t * 1000));
      filters.push(`[${clickStart + i}:a]adelay=${ms}|${ms},volume=${clickVolume}[k${i}]`);
      voiceLabels.push(`[k${i}]`);
    });
  }

  if (voiceLabels.length) {
    filters.push(`${voiceLabels.join('')}amix=inputs=${voiceLabels.length}:duration=longest:dropout_transition=0:normalize=0[voices]`);
  } else {
    filters.push(`anullsrc=channel_layout=stereo:sample_rate=44100[voices]`);
  }

  if (musicPath) {
    filters.push(
      `[${musicIdx}:a]aloop=loop=-1:size=2000000000,atrim=duration=${durationSec.toFixed(2)},` +
      `asetpts=N/SR/TB,volume=${musicVolume}[music]`,
    );
    filters.push(
      `[voices][music]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,` +
      `alimiter=limit=0.95,aresample=44100[audio]`,
    );
  } else {
    filters.push(`[voices]alimiter=limit=0.95,aresample=44100[audio]`);
  }

  // Burn ASS subtitles onto the video.
  const escapedAss = assPath.replace(/:/g, '\\:').replace(/'/g, "\\'");
  const filterGraph = filters.join(';') + `;[0:v]subtitles=${escapedAss}[v]`;

  ff([
    ...inputs,
    '-filter_complex', filterGraph,
    '-map', '[v]', '-map', '[audio]',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '20',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k',
    '-movflags', '+faststart',
    '-shortest',
    '-y',
    mp4Out,
  ]);
}

// Voice catalog — voices that ElevenLabs free tier can use without a paid plan.
// Voice IDs come from the /v2/voices endpoint (category=premade).
export const FREE_TIER_VOICES = {
  liam:     { id: 'TX3LPaxmHKxFdv7VOQHJ', label: 'Liam — energetic American male, modern' },
  sarah:    { id: 'EXAVITQu4vr4xnSDxMaL', label: 'Sarah — mature reassuring American female' },
  george:   { id: 'JBFqnCBsd6RMkjVDRZzb', label: 'George — warm British storyteller male (deep)' },
  charlie:  { id: 'IKne3meq5aSn9XLyUdCD', label: 'Charlie — deep confident Australian male' },
  roger:    { id: 'CwhRBWXzGAHq8TQ4Fs17', label: 'Roger — laid-back casual American male' },
  bella:    { id: 'hpp4J3VqNfWAUOO0d1Us', label: 'Bella — professional bright warm American female' },
  laura:    { id: 'FGY2WhTYpPnrIDTdsKH5', label: 'Laura — enthusiastic quirky American female' },
  river:    { id: 'SAz9YHcvj6GT2YYXdXww', label: 'River — relaxed neutral American (neutral gender)' },
  callum:   { id: 'N2lVS1w4EtoT3dr4eOWO', label: 'Callum — husky trickster American male' },
};
