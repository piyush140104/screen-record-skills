// Example: Dream College community demo.
//
// Two flows in one video:
//   1. "Priya" lands on the community hub, opens IIT Bombay, and joins as a
//      Student (instant join).
//   2. The video cuts to an account-switch overlay, then "Aarav" applies as
//      a community Head (form → submit → success).
//
// All backend calls are mocked via `routes`, so the demo runs without a
// backend or real auth. The dev server only needs to serve the frontend.
//
// Run:
//   cd .../screen-record-skills
//   npm run demo
//
// Override the target URL if your dev server runs elsewhere:
//   BASE_URL=http://localhost:5173 npm run demo

import { runDemo } from '../engine.mjs';

const BASE_URL = process.env.BASE_URL || 'http://localhost:5174';

// ── Fixtures: what the mocked API returns ───────────────────────────────────
const COMMUNITIES = [
  { slug: 'iit-bombay',  name: 'IIT Bombay',  collegeId: 'iitb', type: 'engineering', memberCount: 1284, threadCount: 412, headCount: 3 },
  { slug: 'iit-delhi',   name: 'IIT Delhi',   collegeId: 'iitd', type: 'engineering', memberCount: 1102, threadCount: 388, headCount: 2 },
  { slug: 'bits-pilani', name: 'BITS Pilani', collegeId: 'bits', type: 'private',     memberCount:  874, threadCount: 245, headCount: 2 },
  { slug: 'nit-trichy',  name: 'NIT Trichy',  collegeId: 'nitt', type: 'engineering', memberCount:  651, threadCount: 178, headCount: 1 },
  { slug: 'vit-vellore', name: 'VIT Vellore', collegeId: 'vit',  type: 'private',     memberCount:  592, threadCount: 164, headCount: 1 },
  { slug: 'iiit-hyd',    name: 'IIIT Hyderabad', collegeId: 'iiith', type: 'engineering', memberCount: 488, threadCount: 142, headCount: 1 },
];
const detail   = (isMember = false) => ({
  community: {
    slug: 'iit-bombay', name: 'IIT Bombay',
    description: 'Real students. Real answers. Ask anything about IIT Bombay — branch change, hostel life, placements.',
    collegeId: 'iitb', type: 'engineering',
    memberCount: 1284 + (isMember ? 1 : 0), threadCount: 412, headCount: 3,
  },
  viewerRole: isMember ? 'student' : 'visitor',
  isMember, headProfiles: [],
});
const threads  = (isMember = false) => ({
  threads: [], page: 1, pages: 1, total: 412,
  joinRequired: !isMember, badges: {}, displayNames: {}, viewerVotes: {}, availableTags: [],
});

const USER_PRIYA = { id: 'demo-priya', email: 'priya.s@iitb.ac.in', name: 'Priya Sharma', verified: true };
const USER_AARAV = { id: 'demo-aarav', email: 'aarav.m@iitb.ac.in', name: 'Aarav Mehta',  verified: true };

// Membership flips after the student join — tracked in a shared closure.
const state = { isMember: false };

const { mp4Path, srtPath } = await runDemo({
  baseUrl:   BASE_URL,
  outputDir: './output/community-demo',
  outputName: 'community-demo',

  // Optional splash defaults — overridden by typeSplashUrl below.
  splash: {
    label:  'Visit us at',
    url:    'www.dreamcollege.in',
    footer: 'Dream College — communities',
  },

  initialAuth:    USER_PRIYA,
  authStorageKey: 'ciq_auth',

  // ── Cues drive both subtitles and TTS pacing ────────────────────────────
  cues: [
    { id: 'url_card',      text: 'It all starts at Dream College dot in.' },
    { id: 'nav_to_hub',    text: 'Open the Community tab from the menu.' },
    { id: 'intro',         text: 'Real answers, from real seniors. Inside Dream College communities.' },
    { id: 'filters',       text: 'Browse by your stream — engineering or medical.' },
    { id: 'open',          text: 'Pick your college, and step inside.' },
    { id: 'two_ways',      text: 'There are two ways to join a community.' },
    { id: 'student_pitch', text: 'Join as a student to read, ask, and reply.' },
    { id: 'student_done',  text: 'One tap, and you are in. Instantly.' },
    { id: 'switch',        text: 'Now meet Aarav. He wants to lead his college community.' },
    { id: 'head_arrive',   text: 'Heads are the senior students who run each community.' },
    { id: 'head_pitch',    text: 'Apply as a head — share a few details about yourself.' },
    { id: 'head_fill',     text: 'LinkedIn, college email, graduation year. We verify each one.' },
    { id: 'head_submit',   text: 'Submit. Our team reviews every single application.' },
    { id: 'head_success',  text: 'Once approved, your Head badge appears across the community.' },
    { id: 'outro',         text: 'Real students. Real answers. Join Dream College today.' },
  ],

  // ── Route mocks ─────────────────────────────────────────────────────────
  routes: [
    { match: /\/api\/community(\?.*)?$/,                  fulfill: () => ({ status: 200, body: { communities: COMMUNITIES } }) },
    { match: /\/api\/community\/[^/?]+(\?.*)?$/,          fulfill: (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/threads') || url.pathname.endsWith('/join') ||
            url.pathname.endsWith('/leave')   || url.pathname.endsWith('/head-application')) return null;
        return { status: 200, body: detail(state.isMember) };
      } },
    { match: /\/api\/community\/[^/]+\/threads(\?.*)?$/,  fulfill: () => ({ status: 200, body: threads(state.isMember) }) },
    { match: /\/api\/community\/[^/]+\/join$/,            fulfill: () => { state.isMember = true;  return { status: 200, body: { ok: true, viewerRole: 'student', isMember: true } }; } },
    { match: /\/api\/community\/[^/]+\/head-application$/,fulfill: () => ({ status: 200, body: { ok: true, status: 'pending' } }) },
    { match: /posthog\.com|i\.posthog\.com|app\.posthog\.com/, fulfill: { status: 204, contentType: 'text/plain', body: '' } },
  ],

  // ── Scenes ─────────────────────────────────────────────────────────────
  scenes: async ({
    page, baseUrl, sleep,
    moveCursorTo, clickAt, typeInto,
    speak, awaitCue,
    typeSplashUrl, hideSplash,
    configSwitch, showSwitch, hideSwitch, setAuth,
  }) => {

    // Engine already navigated to BASE_URL ("/") — splash is on screen.

    // Scene 0a: URL splash
    speak('url_card');
    await typeSplashUrl('www.dreamcollege.in');
    await awaitCue('url_card');
    await sleep(250);

    // Scene 0b: drop splash, click Community tab
    speak('nav_to_hub');
    await hideSplash();
    await sleep(750);
    await clickAt('button:has-text("Community")', 850);
    await page.waitForLoadState('networkidle');

    // Hide the "Private" filter for this recording.
    await page.evaluate(() => {
      const hide = () => document.querySelectorAll('button').forEach(b => {
        if (b.textContent && b.textContent.trim() === 'Private') b.style.display = 'none';
      });
      hide();
      setInterval(hide, 300);
    });

    await awaitCue('nav_to_hub');

    // Scene 1: hub intro
    speak('intro');
    await moveCursorTo(960, 380, 1000);
    await awaitCue('intro');

    // Scene 2: filter chips
    speak('filters');
    await page.locator('button:has-text("Engineering")').first().waitFor({ state: 'visible' });
    await moveCursorTo(380, 178, 700);
    await sleep(350);
    await moveCursorTo(465, 178, 600);
    await awaitCue('filters');

    // Scene 3: open IIT Bombay
    speak('open');
    await clickAt('button[aria-label="Open IIT Bombay community"]', 800);
    await page.waitForLoadState('networkidle');
    await awaitCue('open');

    // Scene 4: open Join modal
    speak('two_ways');
    await clickAt('button:has-text("Join community")', 800);
    await awaitCue('two_ways');

    // Scene 5: hover student choice
    speak('student_pitch');
    await page.locator('text=Join as a student').first().waitFor({ state: 'visible' });
    await moveCursorTo(770, 460, 700);
    await page.evaluate(() => window.__demo.pulse());
    await awaitCue('student_pitch');

    // Scene 6: click student → success
    speak('student_done');
    await clickAt('text=Join as a student', 600);
    await sleep(800);
    try { await page.locator('button:has-text("Joined")').first().waitFor({ state: 'visible', timeout: 2000 }); } catch {}
    await awaitCue('student_done');

    // Scene 7: account switch
    await configSwitch({
      fromInitial: 'P', fromLabel: 'Priya',
      toInitial:   'A', toLabel:   'Aarav',
      title:       'Switching account',
      sub:         'Signing in as Aarav, a senior at IIT Bombay',
    });
    speak('switch');
    await showSwitch();
    await sleep(800);
    await setAuth(USER_AARAV);
    state.isMember = false;
    await awaitCue('switch');
    await hideSwitch();
    await sleep(400);

    // Scene 8: Aarav lands on community
    speak('head_arrive');
    await page.goto(`${baseUrl}/community/iit-bombay`, { waitUntil: 'networkidle' });
    await sleep(400);
    await moveCursorTo(960, 400, 900);
    await awaitCue('head_arrive');

    // Scene 9: open Join modal, pick Head
    speak('head_pitch');
    await clickAt('button:has-text("Join community")', 700);
    await sleep(400);
    await clickAt('text=Join as a head', 700);
    await awaitCue('head_pitch');

    // Scene 10: fill the form
    speak('head_fill');
    await typeInto('input[placeholder^="https://linkedin.com"]', 'https://linkedin.com/in/aarav-mehta-iitb', 22);
    await sleep(220);
    await typeInto('input[placeholder^="Start typing"]', 'IIT Bombay', 30);
    await sleep(220);
    await typeInto('input[type="number"]', '2026', 50);
    await sleep(180);
    await typeInto('input[type="tel"]', '+91 98765 43210', 26);
    await sleep(220);
    await typeInto('input[type="email"]', 'aarav.m@iitb.ac.in', 28);
    await awaitCue('head_fill');

    // Scene 11: submit
    speak('head_submit');
    await clickAt('button:has-text("Submit application")', 700);
    await sleep(900);
    await awaitCue('head_submit');

    // Scene 12: success
    speak('head_success');
    await moveCursorTo(1280, 540, 900);
    await awaitCue('head_success');

    // Scene 13: outro
    speak('outro');
    await moveCursorTo(960, 540, 900);
    await awaitCue('outro');
    await sleep(500);
  },
});

console.log(`\n✓ MP4 → ${mp4Path}`);
console.log(`✓ SRT → ${srtPath}`);
