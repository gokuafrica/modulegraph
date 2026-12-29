#!/usr/bin/env node
/**
 * Checks the review page in a real (headless) browser, the way a reviewer uses it. Run it after changing the page
 * (`ui/`), the build (`agents/fill.mjs`) or the server (`agents/mga.mjs`).
 *
 *   node agents/checks/page-check.mjs                    the made-up demo review that ships in agents/checks/demo
 *   node agents/checks/page-check.mjs <id> [<id> …]      reviews already built in your modulegraph home
 *   options: --widths 1700,1150   window widths to try      --port 5189   the port to ask for (the next free one
 *                                                                          is used when it is taken)
 *            --quick              one width, and no selecting of boxes (the views still all open)
 *            --only views,text    only these parts (views, text, use, server), so that the parts can run side by
 *                                 side, each started with its own --port. Without it: all of them
 *
 * For each review it serves the page and checks:
 *   1. every view opens: each traced entry point and each function that has steps, now and before, on every
 *      example. No page error, no empty view, no box taller than the room the layout gave it;
 *   2. text fits, at each window width, with each kind of box selected, the list of changes open, the right-click
 *      menu and the search list: nothing wider than its element, sticking out of its box, under the side panel's
 *      close button, floating over a bar or another panel, or outside the window. Text that is cut on purpose
 *      (and shown in full on hover) is listed in CUT_ON_PURPOSE;
 *   3. the zoom stays where the reviewer put it when a box is selected, the selection is cleared, or the list of
 *      changes is opened;
 *   4. a flow opens at a size that can be read (zoom at least READABLE), with its first box in the window, however
 *      long it is; an arrow leads to every step; every try is drawn as a box, with a "fails" arrow when it
 *      has a catch or ignores a failure; and on the Now tab a step the change removed is drawn after the throws
 *      and returns that ran before it in the old code, in the try or the catch it shared with them; and the Now
 *      tab of a changed function says what changed: a marker on a step, a check, a stop or a try, or else the
 *      function's code change as a box; and no box stands in for a wrapper function that the change itself
 *      added or modified;
 *   7. the list of changes starts with the changes that no other change reaches, and every change that has no
 *      chip then can be reached by following the calls down from one that has; a click on a chip takes no other
 *      chip away; opened, it lists every change;
 *   5. after drilling into a box and pressing Back, the flow is where the reviewer left it, not back at its top;
 *   6. on the demo only (it would delete a real review): two servers started at the same moment for the same port
 *      end up on two ports, and the done button stops the server and deletes the review's files.
 *
 *   8. the summary of the change is shown when the review opens;
 *   9. a double-click opens the box it was made on, in a flow and in the references view;
 *  10. on the demo only: a function that another one calls twice shows the values of each call on its own box;
 *  11. on the demo only: "references" counts the calling functions, not their classes, and the references view draws
 *      each of them as a box of its own, with an arrow only to what it calls itself.
 *
 * Uses the installed Edge or Chrome (playwright-core, no download); skips when there is none (in CI: fails). Works the same on
 * Windows, macOS and Linux. Exit code 1 when a check fails.
 */
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const tool = resolve(here, '../..');
const mga = join(tool, 'agents/mga.mjs');
const { values: opts, positionals: ids } = parseArgs({
  allowPositionals: true,
  options: { widths: { type: 'string' }, port: { type: 'string' }, quick: { type: 'boolean' }, only: { type: 'string' } },
});
const PARTS = ['views', 'text', 'use', 'server'];
const parts = opts.only ? opts.only.split(',') : PARTS;
if (parts.some((p) => !PARTS.includes(p))) {
  console.error(`--only takes ${PARTS.join(', ')}`);
  process.exit(1);
}
const PORT = Number(opts.port ?? 5189);
const widths = opts.quick ? [1700] : (opts.widths ?? '1700,1150').split(',').map(Number);
/** Where the review is served: the address its server printed, since the port asked for may be taken. */
let base = `http://127.0.0.1:${PORT}`;
/** The smallest zoom a flow may open at (the page's own limit is 0.8). */
const READABLE = 0.79;

/** Where text is cut on purpose: the full text is in the hover text or in the side panel. */
const CUT_ON_PURPOSE = [
  '.node-example', // the one-line value preview on a box
  '.ot-line', // a value line on a box (it wraps in the side panel)
  '.search-label', // a name in the search list
  '.review-title', // the top bar's title lines on a narrow window
  '.txgroup', // a transaction box's label
  '.trygroup', // a try box's label
  '.path-chip', // a breadcrumb chip
  '.diff-nav-fn', // a function name in the code-diff list
];

let failures = 0;
const fail = (msg) => { failures++; console.log(`  ✖ ${msg}`); };
const ok = (msg) => console.log(`  ✓ ${msg}`);

/** A page whose script errors are failures of the check, whichever check is running when they happen. */
async function openPage(browser, viewport) {
  const page = await browser.newPage({ viewport });
  page.on('pageerror', (e) => fail(`the page threw an error: ${e.message.split('\n')[0]}`));
  return page;
}

let launchError;
async function launch() {
  for (const channel of ['msedge', 'chrome']) {
    try { return await chromium.launch({ channel, headless: true }); } catch (err) { launchError = err; }
  }
  try { return await chromium.launch({ headless: true }); } catch (err) { launchError = err; return undefined; }
}
// Windows may hold a file for a moment after it was written (a virus scanner): try again instead of failing.
const remove = (dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });

/** The demo: two source states as plain files, made into a git repo with two trees and no commit. */
function demoHome() {
  const dir = mkdtempSync(join(tmpdir(), 'mg-page-'));
  const repo = join(dir, 'gift-orders');
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  mkdirSync(repo, { recursive: true });
  git('init', '--quiet');
  // The same bytes on every machine, whatever its line-ending setting.
  git('config', 'core.autocrlf', 'false');
  const tree = (state) => {
    remove(join(repo, 'src'));
    cpSync(join(here, 'demo', state, 'src'), join(repo, 'src'), { recursive: true });
    git('add', '-A');
    return git('write-tree');
  };
  const d = JSON.parse(readFileSync(join(here, 'demo/demo-gift-cards.diagram.json'), 'utf8'));
  d.repo = repo.replace(/\\/g, '/');
  d.base = tree('base');
  d.head = tree('head');
  mkdirSync(join(dir, 'reviews'), { recursive: true });
  writeFileSync(join(dir, 'reviews/demo-gift-cards.diagram.json'), JSON.stringify(d, null, 1));
  return dir;
}

function run(args, env) {
  return execFileSync(process.execPath, [mga, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Starts a review server. Returns it with the address it printed. */
async function serve(id, env) {
  const child = spawn(process.execPath, [mga, 'serve', id, '--port', String(PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { out += c; });
  for (let i = 0; i < 60; i++) {
    const at = /serving the review of \S+: (http:\/\/127\.0\.0\.1:\d+)\//.exec(out)?.[1];
    try { if (at && (await fetch(`${at}/api/health`)).ok) return { child, at }; } catch { /* not up yet */ }
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error(`the review server did not start (asked for port ${PORT}): ${out.trim().split('\n').slice(-2).join(' ')}`);
}

/** Two servers started at the same moment, both asking for the same port: each must end up on its own. */
async function checkTwoServers(id, env) {
  const both = await Promise.allSettled([serve(id, env), serve(id, env)]);
  const up = both.filter((b) => b.status === 'fulfilled').map((b) => b.value);
  try {
    if (up.length < 2) fail(`two servers started together: ${both.find((b) => b.status === 'rejected').reason.message}`);
    else if (up[0].at === up[1].at) fail(`two servers started together both say they serve on ${up[0].at}`);
    else ok(`two servers started together took two ports (${up.map((u) => u.at.split(':').pop()).join(' and ')})`);
  } finally {
    for (const u of up) u.child.kill();
    await new Promise((r) => setTimeout(r, 300));
  }
}

/** The done button: the server stops and nothing of the review is left in the reviews folder. */
async function checkDone(browser, id, home, child) {
  const page = await openPage(browser, { width: 1700, height: 1000 });
  try {
    await open(page, `g=${id}`);
    page.once('dialog', (d) => void d.accept());
    await page.locator('button.done').click({ timeout: 4000 });
    await page.getByText('Review ended').waitFor({ timeout: 5000 });
    for (let i = 0; i < 20 && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 100));
    const left = readdirSync(join(home, 'reviews')).filter((f) => f.startsWith(`${id}.`));
    const listed = JSON.parse(readFileSync(join(home, 'reviews/index.json'), 'utf8')).some((x) => x.id === id);
    if (child.exitCode === null) fail('the done button did not stop the review server');
    else if (left.length || listed) fail(`the done button left ${[...left, ...(listed ? ['its entry in index.json'] : [])].join(', ')}`);
    else ok('the done button stops the server and deletes the review\'s files');
  } catch (err) {
    fail(`the done button: ${String(err.message ?? err).split('\n')[0]}`);
  } finally {
    await page.close();
  }
}

/** Every view of a review: the landing view, then each traced entry point and each function with steps. */
function viewsOf(g, id) {
  const hash = (trail, before) => new URLSearchParams({ g: id, v: 'flow', t: trail.join('|'), ...(before ? { b: '1' } : {}) }).toString();
  const trails = new Map();
  const queue = [];
  // Entry points that share a handler are drawn the same: one of each is enough.
  const seen = new Set();
  for (const entry of Object.keys(g.entryPoints)) {
    const steps = g.scopes[entry]?.steps;
    if (!steps?.length) continue;
    const same = JSON.stringify(steps.map((s) => [s.label, s.target]));
    if (seen.has(same)) continue;
    seen.add(same); trails.set(entry, [entry]); queue.push([entry]);
  }
  while (queue.length) {
    const trail = queue.shift();
    const sc = g.scopes[trail.at(-1)];
    for (const s of [...(sc?.steps ?? []), ...(sc?.before?.steps ?? [])]) {
      if (s.kind !== 'call' || !s.target || trails.has(s.target)) continue;
      const t = g.scopes[s.target];
      if (!t || !(t.steps?.length || t.before?.steps?.length)) continue;
      trails.set(s.target, [...trail, s.target]); queue.push([...trail, s.target]);
    }
  }
  const views = [{ name: 'landing', hash: `g=${id}` }];
  // The functions the change added, modified or removed, by the name a box gives them.
  const touched = Object.values(g.operations).filter((o) => o.change && o.change !== 'unchanged').map((o) => `${g.modules[o.moduleId]?.name ?? o.moduleId}.${o.name}`);
  for (const [target, trail] of trails) {
    const removed = g.operations[target]?.change === 'removed';
    for (const before of removed ? [true] : g.scopes[target]?.before ? [false, true] : [false]) {
      // Throws that the function catches itself (in a review written before a try was marked on its steps): each
      // is drawn with an arrow to its catch.
      const side = before ? g.scopes[target]?.before : g.scopes[target];
      const exits = side?.exits ?? [];
      // Each try is one box. It has a "fails" arrow when it has a catch, or when it ignores a failure.
      const tries = new Map();
      for (const x of [...(side?.steps ?? []), ...exits]) {
        for (const part of ['try', 'catch', 'finally']) for (const t of x[part] ?? []) tries.set(t, { ...tries.get(t), [part]: true });
      }
      const fails = [...tries.values()].filter((t) => t.catch || !t.finally).length;
      // A step the change removed ran after the throws and returns that came before it in the old code. Those
      // that are still there, between the same two steps as it, must not be drawn after it.
      const after = [];
      // Such a removed step and stop that sat in the same try or catch, when that try is still there: [step, part, try].
      const blocks = [];
      if (!before && !removed) {
        const live = new Set([...(side.steps ?? []), ...exits].flatMap((x) => x.try ?? []));
        const old = side.before?.steps ?? [];
        const kept = new Set((side.steps ?? []).map((s) => s.id));
        for (const gone of side.removedSteps ?? []) {
          const ran = old.findIndex((s) => s.id === gone.id);
          const prev = old.slice(0, Math.max(ran, 0)).reverse().find((s) => kept.has(s.id));
          const place = prev ? side.steps.findIndex((s) => s.id === prev.id) + 1 : 0;
          exits.forEach((x, i) => {
            if (ran < 0 || x.atBefore === undefined || x.atBefore > ran || x.at !== place) return;
            after.push([gone.id, `__stop${i}`]);
            for (const part of ['try', 'catch']) {
              for (const t of gone[part] ?? []) if (live.has(t) && (x[part] ?? []).includes(t) && !blocks.some((b) => b[0] === gone.id && b[1] === part && b[2] === t)) blocks.push([gone.id, part, t]);
            }
          });
        }
      }
      // The function or the entry point's handler was changed: its Now tab must say what the change did.
      const changed = !before && (g.operations[target] ?? g.entryPoints[target])?.change === 'modified';
      views.push({ name: `${target}${before ? ' [before]' : ''}`, hash: hash(trail, before), flow: true, before, changed, touched, caught: exits.filter((x) => x.caughtBy && !x.try?.length).length, tries: tries.size, fails, after, blocks, trail });
    }
  }
  return views;
}

/** Runs in the page: boxes drawn, and boxes whose content is taller than the room the layout gave them. */
const drawn = () => {
  const nodes = [...document.querySelectorAll('.react-flow__node')];
  const tall = nodes.filter((n) => { const i = n.firstElementChild; return i && !/txgroup|trygroup/.test(n.className) && i.scrollHeight > n.clientHeight + 3; }).map((n) => n.dataset.id);
  const transform = document.querySelector('.react-flow__viewport')?.style.transform ?? '';
  const zoom = Number(/scale\(([\d.]+)\)/.exec(transform)?.[1] ?? 1);
  // The page fits every view when it opens. A view still at the library's starting place was never fitted.
  const fitted = !/^translate\(0px, 0px\) scale\(1\)$/.test(transform);
  const stage = document.querySelector('.react-flow')?.getBoundingClientRect();
  const first = document.querySelector('.react-flow__node-entry')?.getBoundingClientRect();
  const firstInView = !first || !stage || (first.bottom > stage.top && first.top < stage.bottom && first.right > stage.left && first.left < stage.right);
  const caught = document.querySelectorAll('.react-flow__edge[data-id^="e:caught:"], [data-testid^="rf__edge-e:caught:"]').length;
  // Boxes that no arrow leads to. The input has none by design, a box around other boxes is not a step, and the
  // end of a function that always throws is not reached.
  const into = new Set([...document.querySelectorAll('.react-flow__edge')].map((e) => (e.getAttribute('aria-label') ?? '').split(' to ').pop()));
  const loose = nodes.filter((n) => !/react-flow__node-(entry|exit|txgroup|trygroup|entrygroup|resource)\b/.test(n.className) && !into.has(n.dataset.id)).map((n) => n.dataset.id);
  const tries = document.querySelectorAll('.react-flow__node-trygroup').length;
  const fails = document.querySelectorAll('.react-flow__edge[data-id^="e:then:__try"], [data-testid^="rf__edge-e:then:__try"]').length;
  const arrows = [...document.querySelectorAll('.react-flow__edge')].map((e) => /^Edge from (.+) to (.+)$/.exec(e.getAttribute('aria-label') ?? '')?.slice(1)).filter(Boolean);
  const rects = Object.fromEntries(nodes.map((n) => { const r = n.getBoundingClientRect(); return [n.dataset.id, [r.left, r.top, r.right, r.bottom]]; }));
  const tryBoxes = [...document.querySelectorAll('.react-flow__node-trygroup')].map((n) => ({ id: n.dataset.id, name: n.querySelector('.tx-what')?.textContent ?? '' }));
  // What says that the change touched something here: a marker on a step, a check or a stop, a removed step, a
  // new try, or the box with the function's code change.
  const marks = document.querySelectorAll('.react-flow__node .step-delta, .react-flow__node .trygroup.added').length;
  const codeChange = document.querySelectorAll('.react-flow__node-code .fn-diff').length;
  // Boxes that show the function a same-class wrapper passes the work on to, with the wrapper named in small print.
  const skipped = [...document.querySelectorAll('.react-flow__node .via')].map((e) => /^through (.+)\(\)$/.exec(e.textContent ?? '')?.[1]).filter(Boolean).flatMap((t) => t.split(' › '));
  return { marks, codeChange, skipped, boxes: nodes.length, tall, tabs: document.querySelectorAll('.example-tabs button').length, zoom, fitted, firstInView, caught, tries, fails, loose, arrows, ids: nodes.map((n) => n.dataset.id), rects, tryBoxes };
};

/** Runs in the page: text that does not fit. */
const audit = () => {
  const out = [];
  const path = (el) => { const p = []; for (let e = el; e && p.length < 4 && e !== document.body; e = e.parentElement) p.unshift(e.className && typeof e.className === 'string' ? `.${e.className.trim().split(/\s+/).slice(0, 2).join('.')}` : e.tagName.toLowerCase()); return p.join(' > '); };
  const text = (el) => (el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 70);
  const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const zones = '.react-flow__node, .inspector, .topbar, .review-bar, .crumbs, .notes-panel, .notes-pill, .legend, .diff-drawer, .node-menu, .search-results, .busy, .toast';
  // Text wider than its element. Text can sit in child spans (a button, a chip, a value line), so every element
  // with text is tested and the innermost one that overflows is reported.
  const wide = new Set();
  for (const zone of document.querySelectorAll(zones)) {
    for (const el of [zone, ...zone.querySelectorAll('*')]) {
      if (el.clientWidth === 0 || !(el.innerText ?? '').trim()) continue;
      if (el.closest('.react-flow__viewport') && !el.closest('.react-flow__node')) continue;
      // The wrapper React Flow puts around a box is wider than its content by the connection dots on the border.
      if (el.classList.contains('react-flow__node')) continue;
      if (el.scrollWidth > el.clientWidth + 2 && !['auto', 'scroll'].includes(getComputedStyle(el).overflowX)) wide.add(el);
    }
  }
  for (const el of wide) {
    if ([...wide].some((o) => o !== el && el.contains(o))) continue;
    const cs = getComputedStyle(el);
    const dots = cs.textOverflow === 'ellipsis' || [...el.children].some((c) => getComputedStyle(c).textOverflow === 'ellipsis');
    out.push({ kind: dots ? 'cut with …' : cs.overflowX === 'hidden' ? 'cut off' : 'wider than its element', where: path(el), text: text(el) });
  }
  // A box's content sticking out of the box sideways.
  for (const node of document.querySelectorAll('.react-flow__node')) {
    if (/txgroup|trygroup/.test(node.className)) continue;
    const box = node.getBoundingClientRect();
    for (const el of node.querySelectorAll('*')) {
      if (el.className?.includes?.('react-flow__handle')) continue;
      let cut = false;
      for (let a = el.parentElement; a && a !== node; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') { cut = true; break; }
      const r = el.getBoundingClientRect();
      if (!cut && r.width && (r.right > box.right + 2 || r.left < box.left - 2)) { out.push({ kind: 'sticks out of its box', where: path(el), text: text(el) }); break; }
    }
  }
  // Text under the side panel's close button.
  const close = document.querySelector('.inspector .close');
  if (close) {
    const c = close.getBoundingClientRect();
    for (const el of document.querySelectorAll('.inspector *')) {
      if (el === close || !([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))) continue;
      const range = document.createRange(); range.selectNodeContents(el);
      if ([...range.getClientRects()].some((r) => hit(r, c))) { out.push({ kind: 'under the close button', where: path(el), text: text(el) }); break; }
    }
  }
  // Floating panels over the bars or over each other; menus outside the window; a page wider than the window.
  const rect = (s) => { const e = document.querySelector(s); return e ? { s, r: e.getBoundingClientRect() } : null; };
  const floats = ['.notes-panel', '.notes-pill', '.legend', '.react-flow__controls'].map(rect).filter(Boolean);
  const bars = ['.topbar', '.review-bar', '.crumbs'].map(rect).filter(Boolean);
  for (const f of floats) for (const b of bars) if (hit(f.r, b.r)) out.push({ kind: 'floats over a bar', where: `${f.s} over ${b.s}`, text: '' });
  for (let i = 0; i < floats.length; i++) for (let j = i + 1; j < floats.length; j++) if (hit(floats[i].r, floats[j].r)) out.push({ kind: 'floating panels overlap', where: `${floats[i].s} and ${floats[j].s}`, text: '' });
  for (const sel of ['.node-menu', '.search-results', '.checks-pop']) {
    const e = document.querySelector(sel);
    if (!e) continue;
    const r = e.getBoundingClientRect();
    if (r.right > innerWidth + 1 || r.left < -1 || r.bottom > innerHeight + 1) out.push({ kind: 'outside the window', where: sel, text: `${Math.round(r.left)}..${Math.round(r.right)} of ${innerWidth}` });
  }
  if (document.documentElement.scrollWidth > innerWidth + 2) out.push({ kind: 'page wider than the window', where: 'html', text: `${document.documentElement.scrollWidth} > ${innerWidth}` });
  return out;
};

/** Whether following the arrows from one box leads to another. */
function leadsTo(arrows, from, to) {
  const seen = new Set([from]);
  const todo = [from];
  while (todo.length) {
    const at = todo.pop();
    for (const [a, b] of arrows) {
      if (a !== at || seen.has(b)) continue;
      if (b === to) return true;
      seen.add(b); todo.push(b);
    }
  }
  return false;
}

async function open(page, hash) {
  await page.goto('about:blank');
  await page.goto(`${base}/#${hash}`);
  await page.waitForSelector('.react-flow__node', { timeout: 12000 }).catch(() => {});
  await page.waitForTimeout(900);
}

async function checkViews(browser, views) {
  // An ordinary laptop window, so that a long flow does not fit in it.
  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } });
  let errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let bad = 0;
  let count = 0;
  const look = async (label, v) => {
    await page.waitForTimeout(500);
    let r = await page.evaluate(drawn);
    // The page measures its boxes once they are drawn and corrects their heights, which takes longer on a busy
    // machine. A box that stays too tall is the problem, not one that is about to be corrected.
    for (let i = 0; i < 6 && r.tall.length; i++) { await page.waitForTimeout(500); r = await page.evaluate(drawn); }
    count++;
    // Drawn before a stop means: the arrows lead from the removed step to that stop.
    const early = (v.after ?? []).filter(([gone, stop]) => r.ids.includes(gone) && r.ids.includes(stop) && leadsTo(r.arrows, gone, stop));
    const undrawn = [...new Set((v.after ?? []).map(([gone]) => gone))].filter((gone) => r.boxes && !r.ids.includes(gone));
    // It stays in the block it shared with that stop. A step of the try is inside the try's box. A step of the
    // catch is outside it, and no arrow leads to it straight from a box inside: only the box's "fails" arrow does.
    const within = (id, box) => { const a = r.rects[id]; const b = r.rects[box]; return !!a && !!b && a[0] >= b[0] - 2 && a[1] >= b[1] - 2 && a[2] <= b[2] + 2 && a[3] <= b[3] + 2; };
    const strayed = (v.blocks ?? []).filter(([gone, part, name]) => {
      const boxes = r.tryBoxes.filter((b) => b.name === name).map((b) => b.id);
      if (!boxes.length || !r.ids.includes(gone)) return false;
      if (part === 'try') return !boxes.some((b) => within(gone, b));
      return boxes.some((b) => within(gone, b)) || r.arrows.some(([a, to]) => to === gone && boxes.some((b) => a !== b && within(a, b)));
    });
    const problems = [
      r.boxes ? '' : 'nothing drawn',
      r.tall.length ? `boxes taller than their room: ${r.tall.join(', ')}` : '',
      errors.length ? `page error: ${errors.join(' | ')}` : '',
      r.boxes && !r.fitted ? 'the picture was not fitted to the window when the view opened' : '',
      v.flow && r.boxes && r.zoom < READABLE ? `opens too small to read (zoom ${r.zoom.toFixed(2)})` : '',
      v.flow && r.boxes && !r.firstInView ? 'opens with its first box outside the window' : '',
      v.flow && r.caught !== v.caught ? `${v.caught} throw(s) caught by their own function, ${r.caught} arrow(s) to a catch drawn` : '',
      v.flow && r.loose.length ? `no arrow leads to ${r.loose.join(', ')}` : '',
      v.flow && r.tries !== v.tries ? `${v.tries} try block(s), ${r.tries} try box(es) drawn` : '',
      v.flow && r.fails !== v.fails ? `${v.fails} try block(s) with a catch or an ignored failure, ${r.fails} "fails" arrow(s) drawn` : '',
      early.length ? `a removed step is drawn before a throw or return that ran before it in the old code: ${early.map(([gone, stop]) => `${gone} before ${stop}`).join(', ')}` : '',
      undrawn.length ? `a removed step is not drawn: ${undrawn.join(', ')}` : '',
      v.changed && r.boxes && !r.marks && !r.codeChange ? 'the function was changed, but nothing drawn says what changed: no marker on a step, a check, a stop or a try, and no box with its code change' : '',
      (v.touched ?? []).some((t) => r.skipped.includes(t)) ? `a function the change added or modified is skipped as a pass-through wrapper: ${v.touched.filter((t) => r.skipped.includes(t)).join(', ')}` : '',
      strayed.length ? `a removed step is drawn outside the block it ran in: ${strayed.map(([gone, part, name]) => `${gone} (the ${part} of "${name}")`).join(', ')}` : '',
    ].filter(Boolean);
    if (problems.length) { bad++; fail(`${label}: ${problems.join('; ')}`); }
    errors = [];
    return r;
  };
  for (const v of views) {
    await open(page, v.hash);
    const r = await look(v.name, v);
    if (v.flow && !v.before) {
      for (let t = 2; t <= r.tabs; t++) {
        await page.locator('.example-tabs button').nth(t - 1).click().catch(() => {});
        await look(`${v.name} [example ${t}]`, v);
      }
    }
  }
  await page.close();
  if (!bad) ok(`all ${count} views open: no page error, no empty view, no box taller than its room; flows open readable, from their first box; an arrow leads to every step; each try is a box with its "fails" arrow; a removed step comes after the throws and returns that ran before it, in the same try or catch; every changed function says what changed, and none is skipped as a wrapper`);
}

async function checkText(browser, views) {
  const found = new Map();
  const note = (w, view, state, list) => {
    for (const i of list) {
      if (i.kind === 'cut with …' && CUT_ON_PURPOSE.some((s) => i.where.includes(s))) continue;
      const k = `${i.kind} | ${i.where} | ${i.text}`;
      const e = found.get(k) ?? { ...i, at: `${w}px, ${view}${state}`, n: 0 };
      e.n++; found.set(k, e);
    }
  };
  for (const w of widths) {
    const page = await openPage(browser, { width: w, height: 1100 });
    for (const v of views) {
      await open(page, v.hash);
      note(w, v.name, '', await page.evaluate(audit));
      if (opts.quick) continue;
      const toggle = page.locator('.bar-toggle');
      if (await toggle.count()) {
        await toggle.click(); await page.waitForTimeout(300);
        note(w, v.name, ', list of changes open', await page.evaluate(audit));
        await toggle.click();
      }
      for (const kind of ['module', 'effect', 'entry', 'decision', 'stop', 'exit', 'request']) {
        const box = page.locator(`.react-flow__node-${kind}`).first();
        if (!(await box.count())) continue;
        await box.click({ position: { x: 12, y: 8 }, timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(350);
        note(w, v.name, `, ${kind} selected`, await page.evaluate(audit));
        await page.keyboard.press('Escape');
      }
      await page.locator('.react-flow__pane').click({ position: { x: 20, y: 400 } }).catch(() => {});
      // The right-click menu on the box nearest the right edge.
      const boxes = page.locator('.react-flow__node-module');
      let best; let right = -1;
      for (let i = 0; i < await boxes.count(); i++) {
        const b = await boxes.nth(i).boundingBox();
        if (b && b.x + b.width < w - 5 && b.x + b.width > right && b.y > 150 && b.y < 1000) { right = b.x + b.width; best = b; }
      }
      if (best) {
        await page.mouse.click(best.x + best.width - 6, best.y + 6, { button: 'right' });
        await page.waitForTimeout(300);
        note(w, v.name, ', right-click menu', await page.evaluate(audit));
        await page.keyboard.press('Escape');
        await page.locator('.react-flow__pane').click({ position: { x: 20, y: 400 } }).catch(() => {});
      }
      if (v.name === 'landing') {
        await page.locator('.search input').fill('e');
        await page.waitForTimeout(300);
        note(w, v.name, ', search list', await page.evaluate(audit));
        await page.locator('.search input').fill('');
      }
    }
    await page.close();
  }
  for (const f of found.values()) fail(`${f.kind}: ${f.where} "${f.text}" (${f.n} time${f.n > 1 ? 's' : ''}, first at ${f.at})`);
  if (!found.size) ok(`text fits at ${widths.join(' and ')} px${opts.quick ? '' : ', with boxes selected, the list of changes, the right-click menu and the search list'}`);
}

async function checkZoom(browser, views) {
  const view = views.find((v) => v.flow && !v.before);
  if (!view) return;
  const page = await openPage(browser, { width: 1700, height: 1100 });
  await open(page, view.hash);
  const zoom = () => page.locator('.react-flow__viewport').evaluate((el) => el.style.transform);
  // Until the page has fitted the picture: twice the same, a second apart.
  for (let i = 0, last; i < 6 && (await zoom()) !== last; i++) { last = await zoom(); await page.waitForTimeout(1000); }
  await page.locator('.react-flow__controls-zoomin').click(); await page.waitForTimeout(400);
  await page.locator('.react-flow__controls-zoomin').click(); await page.waitForTimeout(600);
  const set = await zoom();
  const moved = [];
  const box = page.locator('.react-flow__node-module, .react-flow__node-effect').first();
  if (await box.count()) {
    await box.click({ position: { x: 12, y: 8 } }).catch(() => {}); await page.waitForTimeout(1000);
    if ((await zoom()) !== set) moved.push('selecting a box');
    await page.locator('.react-flow__pane').click({ position: { x: 20, y: 400 } }).catch(() => {}); await page.waitForTimeout(1000);
    if ((await zoom()) !== set) moved.push('clearing the selection');
  }
  const toggle = page.locator('.bar-toggle');
  if (await toggle.count()) {
    await toggle.click(); await page.waitForTimeout(700);
    if ((await zoom()) !== set) moved.push('opening the list of changes');
  }
  await page.close();
  if (moved.length) fail(`the zoom changed on ${moved.join(', ')}`);
  else ok('the zoom stays put when a box is selected, the selection is cleared, or the list of changes is opened');
}

/** What the change does, in the diagram file's words, is on the page when it opens. */
async function checkSummary(browser, g, id) {
  if (!g.source.intent) return;
  const page = await openPage(browser, { width: 1700, height: 1000 });
  await open(page, `g=${id}`);
  const shown = await page.locator('.notes-summary .note-text').allTextContents();
  await page.close();
  if (shown.join('') !== g.source.intent) fail('the summary of the change is not shown when the review opens');
  else ok('the summary of the change is shown when the review opens');
}

/**
 * Two clicks as a person makes them, on the place where the box was at the first one. Returns what each press and
 * click landed on, to say so when nothing opens.
 */
async function doubleClick(page, box, gap) {
  // A person clicks a box that stands still: until the page has fitted the picture, it does not.
  let b = await box.boundingBox();
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(500);
    const now = await box.boundingBox();
    if (b && now && b.x === now.x && b.y === now.y && b.width === now.width) break;
    b = now;
  }
  if (!b) throw new Error('the box to double-click is not on the page');
  await page.evaluate(() => {
    window.landed = [];
    for (const kind of ['mousedown', 'mouseup', 'click', 'dblclick']) {
      window.addEventListener(kind, (e) => {
        const at = e.target.closest?.('.react-flow__node')?.dataset.id ?? e.target.closest?.('[class]')?.getAttribute('class') ?? e.target.tagName;
        window.landed.push(`${kind} ${e.detail} on ${String(at).slice(0, 40)}`);
      }, true);
    }
  });
  await page.mouse.move(b.x + b.width / 2, b.y + 8);
  await page.mouse.down({ clickCount: 1 }); await page.mouse.up({ clickCount: 1 });
  await page.waitForTimeout(gap);
  await page.mouse.down({ clickCount: 2 }); await page.mouse.up({ clickCount: 2 });
  await page.waitForTimeout(1200);
  return page.evaluate(() => window.landed.join(', '));
}

/**
 * A double-click opens a function's box in a flow and an entry point's box in the references view, with the side
 * panel closed before it: the first click opens that panel, which can move the picture under the second.
 */
async function checkDoubleClick(browser, views, g, id) {
  const problems = [];
  let tried = 0;
  const attempt = async (what, hash, selector, want) => {
    for (const gap of [40, 200]) {
      const page = await openPage(browser, { width: 1700, height: 1000 });
      await open(page, hash);
      const landed = await doubleClick(page, page.locator(selector).first(), gap);
      const at = new URLSearchParams((await page.evaluate(() => location.hash)).slice(1));
      await page.close();
      tried++;
      if (at.get('v') !== 'flow' || at.get('t')?.split('|').at(-1) !== want) problems.push(`${what} (${gap} ms between the clicks) left the page at ${at.get('v')} ${at.get('t') ?? at.get('op')} (${landed})`);
    }
  };
  const flow = views.find((v) => v.flow && !v.before && v.trail.length === 1);
  const step = flow && g.scopes[flow.trail[0]].steps.find((s) => s.kind === 'call' && g.scopes[s.target]?.steps.length > 1);
  if (step) await attempt(`a double-click on ${step.target} in a flow`, flow.hash, `.react-flow__node[data-id="${step.id}"]`, step.target);
  const root = g.review.changes.find((c) => !c.handler)?.root;
  const caller = Object.keys(g.entryPoints).find((e) => g.scopes[e]?.steps.some((s) => s.target === root));
  if (root && caller) await attempt(`a double-click on ${caller} in the references view`, new URLSearchParams({ g: id, v: 'impact', op: root, d: '1' }).toString(), `.react-flow__node[data-id="${caller}"]`, caller);
  if (problems.length) fail(problems.join('; '));
  else if (tried) ok('a double-click opens the box it was made on');
}

/**
 * The demo's bundle places two orders through the same function. Each of the two boxes shows the values of its own
 * call, the second one opened shows them too, and below it, where nobody wrote them, the page says so.
 */
async function checkRepeatedCall(browser, id) {
  const page = await openPage(browser, { width: 1700, height: 1000 });
  const problems = [];
  const text = (nodeId) => page.locator(`.react-flow__node[data-id="${nodeId}"]`).textContent();
  await open(page, new URLSearchParams({ g: id, v: 'flow', t: 'api:POST /bundles' }).toString());
  if (!/BOOK"/.test(await text('s1'))) problems.push('the first call does not show its own values');
  if (!/BOOKMARK/.test(await text('s2'))) problems.push('the second call does not show its own values');
  await page.locator('.react-flow__node[data-id="s2"]').getByText('drill in').click({ timeout: 4000 });
  await page.waitForTimeout(1200);
  if (!/BOOKMARK/.test(await text('__entry'))) problems.push('the second call, opened, does not show its own values');
  if (!/values of this repeated call are not written/.test(await text('s1'))) problems.push('a call below the second one shows values that belong to the first');
  // The same view from its link, as after a reload or when the link is shared.
  await page.reload(); await page.waitForTimeout(2000);
  if (!/BOOKMARK/.test(await text('__entry'))) problems.push('the second call, opened from its link, does not show its own values');
  await page.close();
  if (problems.length) fail(`a function called twice: ${problems.join('; ')}`);
  else ok('a function called twice shows the values of each call on its own box');
}

/**
 * In the demo, two functions of OrdersService call FraudClient.check, and a third one calls the first of these: the
 * count is of the two, each has its own box, and the third is one level further up, with an arrow to the first only.
 */
async function checkReferences(browser, id) {
  const page = await openPage(browser, { width: 1700, height: 1000 });
  const problems = [];
  const direct = ['OrdersService.checkBundle to FraudClient.check', 'OrdersService.place to FraudClient.check'];
  for (const [depth, want] of [[1, direct], [2, [...direct, 'OrdersService.placeAgain to OrdersService.place']]]) {
    await open(page, new URLSearchParams({ g: id, v: 'impact', op: 'FraudClient.check', d: String(depth) }).toString());
    const count = /references ⤴ \((\d+)\)/.exec(await page.locator('.react-flow__node[data-id="FraudClient.check"]').textContent())?.[1];
    if (count !== '2') problems.push(`two functions of one class call it, "references" says ${count ?? 'nothing'}`);
    const arrows = await page.locator('.react-flow__edge').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? '').replace('Edge from ', '')));
    // The entry points that call these functions are drawn too; only the arrows between functions matter here.
    const got = arrows.filter((a) => /^(OrdersService|mod:)/.test(a)).sort();
    if (got.join(' | ') !== want.join(' | ')) problems.push(`${depth} level(s) up, the arrows between functions are ${got.join(' | ') || 'missing'} instead of ${want.join(' | ')}`);
  }
  await page.close();
  if (problems.length) fail(`references: ${[...new Set(problems)].join('; ')}`);
  else ok('"references" counts the calling functions, and each has its own box, with an arrow only to what it calls');
}

/** The list of changes: what it starts with, and what it lists when opened. */
async function checkChanges(browser, g, id) {
  const all = g.review.changes.map((c) => c.root);
  if (all.length < 2) return;
  const page = await openPage(browser, { width: 1700, height: 1000 });
  await open(page, `g=${id}`);
  const chips = () => page.locator('.change-chip').evaluateAll((els) => els.map((e) => e.dataset.root));
  const toggle = page.locator('.bar-toggle');
  const problems = [];
  const closed = (await toggle.count()) && (await toggle.textContent()).trim().startsWith('▸');
  const first = await chips();
  if (closed && (await toggle.getAttribute('data-closed')) === 'top') {
    // The review opens on one of these changes, so that a click on another one takes no chip away.
    for (const root of first) {
      await page.locator(`.change-chip[data-root=${JSON.stringify(root)}]`).click(); await page.waitForTimeout(400);
      const now = await chips();
      if (now.join('|') !== first.join('|')) { problems.push(`a click on ${root} changes the list from ${first.length} to ${now.length} chips`); break; }
    }
  }
  if (closed) { await toggle.click(); await page.waitForTimeout(300); }
  const opened = await chips();
  if (opened.join('|') !== all.join('|')) problems.push(`opened, the list shows ${opened.length} of the ${all.length} changes`);
  if (closed && (await toggle.getAttribute('data-closed')) === 'top') {
    // Every change without a chip is reached from one with a chip, through the calls of functions that were read.
    const callsOf = (x) => [...(g.scopes[x]?.steps ?? []), ...(g.scopes[x]?.before?.steps ?? [])].filter((s) => s.kind === 'call' && s.target).map((s) => s.target);
    const reached = new Set(first);
    const todo = [...first];
    while (todo.length) for (const t of callsOf(todo.pop())) if (!reached.has(t)) { reached.add(t); todo.push(t); }
    const lost = all.filter((c) => !reached.has(c));
    if (lost.length) problems.push(`no chip and no way down to it from a change that has one: ${lost.join(', ')}`);
    if (first.length >= all.length) problems.push('the list starts with every change, though some are reached from others');
  }
  await page.close();
  if (problems.length) fail(`the list of changes: ${problems.join('; ')}`);
  else ok(`the list of changes ${closed ? `starts with ${first.length} of ${all.length}, each of the others reached from one of them, and` : 'has nothing to leave out and'} lists all ${all.length} when opened`);
}

/** Move the picture, drill into a box, press Back: the flow must be where it was left. */
async function checkBack(browser, views, g) {
  // A flow with a box that can be drilled into: a view whose trail is this one's plus one function.
  const inner = views.find((v) => v.flow && !v.before && v.trail.length > 1 && views.some((o) => o.flow && !o.before && o.trail.join('|') === v.trail.slice(0, -1).join('|')));
  if (!inner) return;
  const outer = views.find((o) => o.flow && !o.before && o.trail.join('|') === inner.trail.slice(0, -1).join('|'));
  const page = await openPage(browser, { width: 1700, height: 1000 });
  const at = () => page.locator('.react-flow__viewport').evaluate((el) => el.style.transform);
  try {
    await open(page, outer.hash);
    // Bring the box to drill into to the middle of the window, as a reviewer who scrolled down to it would.
    const method = g.operations[inner.trail.at(-1)]?.name ?? inner.trail.at(-1);
    const box = page.locator('.react-flow__node-module', { hasText: `.${method}()` }).first();
    const b = await box.boundingBox();
    if (!b) return;
    const pane = { x: 20, y: 500 };
    await page.mouse.move(pane.x, pane.y); await page.mouse.down();
    await page.mouse.move(pane.x + 60, pane.y + (500 - (b.y + b.height / 2)), { steps: 10 }); await page.mouse.up();
    await page.waitForTimeout(500);
    const left = await at();
    await box.getByText('drill in').click({ timeout: 4000 });
    await page.waitForTimeout(1500);
    const inside = await page.evaluate(() => location.hash);
    await page.locator('.crumbs button', { hasText: 'back' }).click();
    await page.waitForTimeout(1500);
    const back = await at();
    if (!decodeURIComponent(inside).includes(inner.trail.at(-1))) fail(`drilling into ${inner.trail.at(-1)} did not open it`);
    else if (back !== left) fail(`Back after drilling into ${inner.trail.at(-1)} did not return to where the flow was left (left at ${left}, back at ${back})`);
    else ok('Back after a drill-in returns to where the flow was left');
  } finally {
    await page.close();
  }
}

const browser = await launch();
if (!browser) {
  const why = String(launchError?.message ?? launchError ?? '').split(/\r?\n/)[0];
  // In CI a check that did not run must not pass.
  if (process.env.CI) {
    console.error(`no browser could be started, so nothing was checked: ${why}`);
    process.exit(1);
  }
  console.log(`skipped: no Edge or Chrome could be started (playwright-core uses the installed browser)${why ? `: ${why}` : ''}`);
  process.exit(0);
}
const demo = ids.length ? undefined : demoHome();
const env = { ...process.env, ...(demo ? { MODULEGRAPH_HOME: demo } : {}) };
const home = resolve(env.MODULEGRAPH_HOME ?? join(homedir(), '.modulegraph'));
try {
  for (const id of ids.length ? ids : ['demo-gift-cards']) {
    console.log(`\n${id}${demo ? ' (the demo in agents/checks/demo)' : ''}`);
    let child;
    try {
      const built = run(['build', '--diagram', join(home, 'reviews', `${id}.diagram.json`), '--name', id], env);
      ok(built.trim().split('\n')[0]);
      if (demo && parts.includes('server')) await checkTwoServers(id, env);
      ({ child, at: base } = await serve(id, env));
      const graph = JSON.parse(readFileSync(join(home, 'reviews', `${id}.json`), 'utf8'));
      const views = viewsOf(graph, id);
      if (parts.includes('views')) await checkViews(browser, views);
      if (parts.includes('text')) await checkText(browser, views);
      if (parts.includes('use')) {
        await checkZoom(browser, views);
        await checkBack(browser, views, graph);
        await checkChanges(browser, graph, id);
        await checkSummary(browser, graph, id);
        await checkDoubleClick(browser, views, graph, id);
        if (demo) await checkRepeatedCall(browser, id);
        if (demo) await checkReferences(browser, id);
      }
      if (demo && parts.includes('server')) await checkDone(browser, id, home, child);
    } catch (err) {
      fail(String(err.stderr || err.message || err).trim().split('\n').slice(-3).join(' '));
    } finally {
      child?.kill();
      await new Promise((r) => setTimeout(r, 300));
    }
  }
} finally {
  await browser.close();
  if (demo) try { remove(demo); } catch { /* a temp folder left behind is not a failed check */ }
}
console.log(failures ? `\n${failures} problem${failures > 1 ? 's' : ''}` : '\nthe page checks pass');
process.exit(failures ? 1 : 0);
