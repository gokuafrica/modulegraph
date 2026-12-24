#!/usr/bin/env node
// modulegraph, agent mode: agents write the diagram file, this builds and serves the review.
//   mga build --diagram <file> [--name <id>]   check the file, write the review the UI draws, print its id
//   mga serve <id> [--port 5199] [--open] [--model m --effort e]
//                                              serve the review; a drill-in click starts an agent on that one box.
//                                              When the port is taken (another review is open), the next free one
//                                              is used: the link printed is the one to give. The page's done button
//                                              stops this server and deletes the review's files
//   mga kinds                                  the block types a diagram may use, and the ones agents have proposed
//   mga kinds approve|reject <name> [--label l --icon i]
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { delimiter, dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { fill, kindsPath, problems, readKinds, repoPath, unwrittenCalls, writeKinds } from './fill.mjs';

const tool = dirname(dirname(fileURLToPath(import.meta.url)));
const home = resolve(process.env.MODULEGRAPH_HOME ?? join(homedir(), '.modulegraph'));
const reviews = join(home, 'reviews');
const diagramPath = (id) => join(reviews, `${id}.diagram.json`);
// A path written into text an agent or a shell reads uses forward slashes: they work on Windows too, where a
// backslash would be eaten by the POSIX shell agents run their commands in.
const fwd = (p) => p.replace(/\\/g, '/');
const PIPES = ['ignore', 'pipe', 'pipe'];

/** A JSON file as an object. A file saved by a Windows editor or PowerShell may start with a byte-order mark. */
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
/** A review's id is part of file names and of a link. */
const validId = (id) => typeof id === 'string' && /^[\w.-]+$/.test(id) && id.toLowerCase() !== 'index' && !/\.diagram$/i.test(id);

/**
 * Where a program is on Windows: an .exe when there is one, else a .cmd or .bat (how npm installs programs). A bare
 * name is looked up on PATH only. Undefined when it is nowhere: cmd.exe would look in the reviewed repo's folder first.
 */
function onPath(bin) {
  const exts = /\.(exe|cmd|bat)$/i.test(bin) ? [''] : ['.exe', '.cmd', '.bat'];
  const dirs = /[\\/]/.test(bin) ? [''] : (process.env.PATH ?? '').split(delimiter).map((d) => d.replace(/^"|"$/g, '')).filter(Boolean);
  for (const ext of exts) {
    for (const dir of dirs) if (existsSync(join(dir, bin + ext))) return join(dir, bin + ext);
  }
  return undefined;
}

// cmd.exe reads a command line as text: these characters act on it unless each has a caret in front.
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
/**
 * One argument for a .cmd file, so that no part of it is read as a command (the text comes from the reviewed code:
 * an entry point's label). In double quotes for the program that receives it, then a caret before every character
 * cmd.exe acts on, twice: a .cmd file passes its arguments on, and cmd.exe reads them a second time there.
 */
function cmdArgument(text) {
  const quoted = `"${String(text).replace(/\r?\n/g, ' ').replace(/(?=(\\+?)?)\1"/g, '$1$1\\"').replace(/(?=(\\+?)?)\1$/, '$1$1')}"`;
  return quoted.replace(CMD_META, '^$1').replace(CMD_META, '^$1');
}

/** Starts the agent program. On Windows a program installed by npm is a .cmd file, which only cmd.exe can start. */
function startAgent(bin, args, cwd) {
  if (process.platform !== 'win32') return spawn(bin, args, { cwd, stdio: PIPES });
  const found = onPath(bin);
  // Not found: started as it is, without a shell, so that the failure is reported as "could not start".
  if (!found || /\.exe$/i.test(found)) return spawn(found ?? bin, args, { cwd, stdio: PIPES, windowsHide: true });
  return spawn(`${normalize(found).replace(CMD_META, '^$1')} ${args.map(cmdArgument).join(' ')}`, { cwd, stdio: PIPES, shell: true, windowsHide: true });
}

/**
 * The agent program a drill-in click starts: one line in ~/.modulegraph/settings.json, `{ "agent": [...] }` (a list
 * of arguments, or one string split on spaces). `{prompt}`, `{reviews}`, `{tool}` and `{repo}` are filled in. The
 * default lets Claude Code read the repo with git, edit files and run modulegraph's own commands; it is told to
 * edit only the diagram file.
 */
const DEFAULT_AGENT = [
  'claude', '-p', '{prompt}', '--permission-mode', 'acceptEdits', '--allowedTools', 'Read', 'Grep', 'Glob', 'Edit', 'Write',
  'Bash(git show:*)', 'Bash(git diff:*)', 'Bash(git grep:*)', 'Bash(git log:*)', 'Bash(node {tool}/agents/mga.mjs:*)',
  // The same with the path in quotes, which a folder name with a space needs.
  'Bash(node "{tool}/agents/mga.mjs":*)',
  '--add-dir', '{reviews}', '{tool}',
];
let settingsWarned = false;
const settings = () => {
  const file = join(home, 'settings.json');
  if (!existsSync(file)) return {};
  try { return readJson(file); } catch (err) {
    if (!settingsWarned) console.error(`${file} is not valid JSON and is ignored: ${err.message}`);
    settingsWarned = true;
    return {};
  }
};
function agentCommand() {
  const { agent } = settings();
  return Array.isArray(agent) ? agent : typeof agent === 'string' ? agent.split(/\s+/).filter(Boolean) : DEFAULT_AGENT;
}
/**
 * The model and effort the click-started agent runs with. `model` / `effort` in settings.json pin them. Without a
 * pin they are what `mga serve --model … --effort …` was given: the chat agent passes the ones it is running with,
 * so a click uses the model the user picked for the session. With no `--effort`, it is the `CLAUDE_EFFORT` that
 * Claude Code sets in the environment of the session that started `serve`. None of these: the agent program's own
 * default.
 */
function modelAndEffort(flags) {
  const s = settings();
  return { model: s.model ?? flags.model, effort: s.effort ?? flags.effort ?? (process.env.CLAUDE_EFFORT || undefined) };
}

/** Proposals in every diagram file here that are neither approved nor turned down yet. */
function pendingKinds() {
  const kinds = readKinds();
  const out = new Map();
  let files = [];
  try { files = readdirSync(reviews).filter((f) => f.endsWith('.diagram.json')); } catch { /* no reviews yet */ }
  for (const file of files) {
    let d;
    try { d = readJson(join(reviews, file)); } catch { continue; }
    for (const p of d.proposedKinds ?? []) {
      const group = p.for === 'entryPoint' ? 'entryPoints' : 'effects';
      if (kinds[group][p.name] || kinds.rejected?.[p.name]) continue;
      const prev = out.get(p.name);
      out.set(p.name, { ...p, reviews: [...(prev?.reviews ?? []), file.replace('.diagram.json', '')] });
    }
  }
  return [...out.values()];
}
/** The user's decision on a proposed kind. Approved: it joins kinds.json, for every later review. */
function decideKind(name, decision, opts = {}) {
  const p = pendingKinds().find((x) => x.name === name);
  if (!p) return `no pending proposal named "${name}"`;
  const kinds = readKinds();
  if (decision === 'approve') kinds[p.for === 'entryPoint' ? 'entryPoints' : 'effects'][name] = { label: opts.label ?? p.label, icon: opts.icon ?? p.icon ?? '◆', means: p.means, custom: true };
  else kinds.rejected = { ...kinds.rejected, [name]: p.means };
  writeKinds(kinds);
  return undefined;
}

/** Builds the review from the diagram file and saves it. Returns the graph, or the file's problems. */
function build(id) {
  // The file may be half written by an agent at this moment, or hold a value of the wrong type.
  try {
    const d = readJson(diagramPath(id));
    const wrong = problems(d);
    if (wrong.length) return { wrong };
    if (d.notCodePath) return { notCodePath: d.notCodePath };
    const graph = fill(d);
    writeFileSync(join(reviews, `${id}.json`), JSON.stringify(graph));
    writeIndex([{ id, title: d.title, generatedAt: graph.generatedAt }, ...readIndex().filter((x) => x.id !== id)]);
    return { graph };
  } catch (err) {
    return { wrong: [`the diagram file could not be read or built: ${err.message}`] };
  }
}

/**
 * The list of saved reviews. Several reviews can be built and ended at the same time, each by its own process, so
 * the list is not trusted to be complete: an entry whose review file is gone is dropped whenever it is written.
 */
function readIndex() {
  try { return JSON.parse(readFileSync(join(reviews, 'index.json'), 'utf8')); } catch { return []; }
}
function writeIndex(index) {
  writeFileSync(join(reviews, 'index.json'), JSON.stringify(index.filter((x) => existsSync(join(reviews, `${x.id}.json`))), null, 1));
}

/** The review is finished: deletes everything saved for it. Returns the names of the files it removed. */
function removeReview(id) {
  const removed = [];
  for (const name of [`${id}.diagram.json`, `${id}.json`]) {
    if (!existsSync(join(reviews, name))) continue;
    rmSync(join(reviews, name), { force: true });
    removed.push(name);
  }
  writeIndex(readIndex().filter((x) => x.id !== id));
  return removed;
}

const { values: v, positionals } = parseArgs({
  options: { diagram: { type: 'string' }, name: { type: 'string' }, port: { type: 'string' }, open: { type: 'boolean' }, model: { type: 'string' }, effort: { type: 'string' }, label: { type: 'string' }, icon: { type: 'string' } },
  allowPositionals: true,
});
const [cmd, arg, arg2] = positionals;

if (cmd === 'build') {
  mkdirSync(reviews, { recursive: true });
  if (!v.diagram) { console.error('mga build needs --diagram <file>'); process.exit(2); }
  // A shell that does not expand ~ (PowerShell) hands it over as it is.
  const file = v.diagram.replace(/^~(?=$|[\\/])/, homedir());
  let d;
  try { d = readJson(file); } catch (err) { console.error(`${file} could not be read as JSON: ${err.message}`); process.exit(1); }
  const id = v.name ?? `review-${String(d.head).replace(/[^\w.-]+/g, '-').slice(0, 40)}`;
  if (!validId(id)) { console.error(`"${id}" cannot be a review's id: use letters, digits, ".", "_" and "-" only, not "index" and not a name ending in ".diagram"`); process.exit(2); }
  if (resolve(file) !== diagramPath(id)) writeFileSync(diagramPath(id), JSON.stringify(d, null, 1));
  const r = build(id);
  if (r.wrong) {
    console.log(`The diagram file needs fixing (${r.wrong.length}):\n${r.wrong.map((w) => `  - ${w}`).join('\n')}`);
    process.exit(1);
  }
  if (r.notCodePath) console.log(`Not a code path PR: ${r.notCodePath}\nNothing to draw.`);
  else {
    const e = Object.values(r.graph.entryPoints);
    const f = Object.values(d.functions ?? {});
    const read = f.filter((x) => Array.isArray(x.steps)).length;
    console.log(`review ${id}: ${e.length} entry point(s), ${e.filter((x) => x.analysis === 'full').length} traced; ${f.length} function(s) listed (handlers included), ${read} read, ${f.length - read} not opened`);
    console.log(`diagram file: ${fwd(diagramPath(id))}\nshow it: node "${fwd(join(tool, 'agents/mga.mjs'))}" serve ${id} --open`);
    const again = unwrittenCalls(d);
    if (again.length) console.log(`example values not written for a repeated call (${again.length}); the page says so on those boxes (FORMAT.md, "atStep"):\n${again.map((w) => `  - ${w}`).join('\n')}`);
    const waiting = (d.proposedKinds ?? []).filter((p) => pendingKinds().some((x) => x.name === p.name));
    if (waiting.length) console.log(`proposed block types waiting for the user's decision: ${waiting.map((p) => p.name).join(', ')}`);
  }
} else if (cmd === 'serve') {
  serve(arg, Number(v.port ?? 5199), !!v.open, { model: v.model, effort: v.effort });
} else if (cmd === 'kinds') {
  if (arg === 'approve' || arg === 'reject') {
    const err = decideKind(arg2, arg, { label: v.label, icon: v.icon });
    console.log(err ?? `${arg2}: ${arg === 'approve' ? `approved, added to ${kindsPath}` : 'rejected'}`);
    process.exit(err ? 1 : 0);
  }
  const kinds = readKinds();
  const list = (group) => Object.entries(kinds[group]).map(([name, k]) => `  ${name.padEnd(10)} ${k.means}${k.custom ? '  (approved by the user)' : ''}`).join('\n');
  console.log(`Side effects (effect.kind):\n${list('effects')}\n\nEntry points (kind):\n${list('entryPoints')}`);
  const rejected = Object.entries(kinds.rejected ?? {});
  if (rejected.length) console.log(`\nTurned down by the user (do not propose again):\n${rejected.map(([n, m]) => `  ${n.padEnd(10)} ${m}`).join('\n')}`);
  const pending = pendingKinds();
  if (pending.length) console.log(`\nProposed, waiting for the user's decision:\n${pending.map((p) => `  ${p.name.padEnd(10)} (${p.for}) ${p.means}  [${p.reviews.join(', ')}]`).join('\n')}\n\nApprove or reject: mga kinds approve|reject <name>`);
} else {
  console.log('usage: mga build --diagram <file> [--name <id>]  |  mga serve <id> [--port 5199] [--open] [--model m --effort e]  |  mga kinds [approve|reject <name>]');
  process.exit(2);
}

function serve(id, port, open, flags) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) { console.error('--port needs a port number'); process.exit(2); }
  if (!validId(id) || !existsSync(diagramPath(id))) { console.error(`no diagram file for "${id}" in ${reviews}: run mga build first`); process.exit(2); }
  const uiDir = join(tool, 'ui/dist');
  if (!existsSync(join(uiDir, 'index.html'))) { console.error('the UI is not built: run `npm run build --workspace ui` in the modulegraph folder'); process.exit(2); }
  const first = build(id);
  let current = first.graph;
  if (!current) {
    const saved = join(reviews, `${id}.json`);
    if (first.notCodePath) { console.error(`Not a code path PR: ${first.notCodePath}\nNothing to draw.`); process.exit(2); }
    if (!existsSync(saved)) { console.error(`The diagram file needs fixing (${first.wrong.length}):\n${first.wrong.map((w) => `  - ${w}`).join('\n')}`); process.exit(2); }
    // The reviewed repo may be gone, or the file may be mid-edit: show the review as it was last built.
    console.log(`The review cannot be built again (${first.wrong[0]}): serving it as it was last built.`);
    current = readJson(saved);
  }
  // Why the review cannot be built now, when it cannot: an agent started on a click could add nothing to it.
  let unbuildable = first.graph ? undefined : first.wrong[0];
  // One agent at a time: two would edit the same diagram file.
  let queue = Promise.resolve();
  let agentsAtWork = 0;
  const runAgent = (what) => new Promise((done, fail) => {
    const d = readJson(diagramPath(id));
    const repo = repoPath(d.repo);
    const prompt = `Read ${fwd(join(tool, 'agents/DRILL-IN.md'))} and do what it says.\nDiagram file: ${fwd(diagramPath(id))}\n${what}`;
    const put = (t) => t.replace('{reviews}', fwd(reviews)).replace('{tool}', fwd(tool)).replace('{repo}', fwd(repo));
    const { model, effort } = modelAndEffort(flags);
    const line = agentCommand();
    const [bin, ...args] = line.map((t) => (t === '{prompt}' ? prompt : put(t).replace('{model}', model ?? '').replace('{effort}', effort ?? '')));
    // Claude Code takes them as flags; another agent program names {model} and {effort} in its own line.
    if (bin === 'claude' && model && !line.includes('--model')) args.push('--model', model);
    if (bin === 'claude' && effort && !line.includes('--effort')) args.push('--effort', effort);
    console.log(`agent (${model ?? 'default model'}${effort ? `, ${effort} effort` : ''}): ${what}`);
    const t = Date.now();
    const child = startAgent(bin, args, repo);
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { out += c; });
    child.on('error', (err) => fail(new Error(`could not start the agent (${bin}): ${err.message}`)));
    child.on('close', (code) => {
      console.log(`agent finished in ${Math.round((Date.now() - t) / 1000)} s (exit ${code})\n${out.trim().split('\n').slice(-6).join('\n')}`);
      if (code !== 0) return fail(new Error(`the agent stopped with an error: ${out.trim().split('\n').slice(-3).join(' ')}`));
      const r = build(id);
      if (r.wrong) return fail(new Error(`the agent left the diagram file with ${r.wrong.length} problem(s): ${r.wrong.slice(0, 3).join('; ')}`));
      current = r.graph;
      done();
    });
  });

  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
  const server = createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
    try {
      const url = new URL(req.url, 'http://localhost');
      // Only the review page may ask. A page of another site reaches this server under another host name, and
      // cannot add a header of its own to a POST without this server's permission, which it never gives.
      if (!['127.0.0.1', 'localhost', '[::1]'].includes((req.headers.host ?? '').replace(/:\d+$/, ''))) return send(403, { error: 'this server answers only as 127.0.0.1 or localhost' });
      if (req.method === 'POST' && !req.headers['x-modulegraph']) return send(403, { error: 'a POST needs the x-modulegraph header' });
      if (url.pathname === '/api/health') return send(200, { graphs: [id] });
      const m = /^\/api\/graphs\/([^/]+)(?:\/(expand|refresh|status|kinds|done))?$/.exec(url.pathname);
      if (m) {
        if (m[1] !== id) return send(404, { error: `this server serves only ${id}` });
        if (req.method === 'POST' && m[2] === 'done') {
          if (req.headers['x-modulegraph'] !== 'done') return send(403, { error: 'done needs the x-modulegraph header' });
          if (agentsAtWork) return send(409, { error: 'an agent is still reading a box for this review: wait until it has finished' });
          const removed = removeReview(id);
          res.on('finish', () => {
            console.log(`the review of ${id} is done: removed ${removed.join(', ') || 'nothing'} from ${reviews}; the server stops`);
            process.exit(0);
          });
          return send(200, { removed });
        }
        if (req.method === 'GET' && !m[2]) {
          // The diagram file may have been edited outside a click (an agent in a chat session): read it again.
          const again = build(id);
          current = again.graph ?? current;
          unbuildable = again.graph ? undefined : again.wrong?.[0];
          return send(200, current);
        }
        if (m[2] === 'status') return send(200, { stale: false });
        if (m[2] === 'refresh') return send(200, { changed: false, files: [], ms: 0, graph: current });
        if (req.method === 'POST' && m[2] === 'kinds') {
          // The user's decision on a proposed block type, from the review page.
          let body = '';
          for await (const c of req) body += c;
          const { name, decision } = JSON.parse(body || '{}');
          if (!['approve', 'reject'].includes(decision)) return send(400, { error: 'expected { name, decision: approve | reject }' });
          const err = decideKind(name, decision);
          if (err) return send(404, { error: err });
          current = build(id).graph ?? current;
          return send(200, current);
        }
        if (req.method === 'POST' && m[2] === 'expand') {
          let body = '';
          for await (const c of req) body += c;
          const { action, id: target } = JSON.parse(body || '{}');
          // Only something this review lists: the text goes into the agent's command line.
          if (action === 'entry' && !Object.hasOwn(current.entryPoints, String(target))) return send(404, { error: `this review lists no entry point "${target}"` });
          if (action === 'op' && !Object.hasOwn(current.operations, String(target))) return send(404, { error: `this review lists no function "${target}"` });
          if (['entry', 'op'].includes(action) && unbuildable) return send(409, { error: `this review cannot be built again, so nothing can be added to it (${unbuildable})` });
          const what = action === 'entry'
            ? `Trace this entry point: ${current.entryPoints[target]?.label ?? target}`
            : action === 'op' ? `Open this function: ${target}` : undefined;
          // Callers are whatever the entry-point agent listed: there is nothing more to load for them.
          if (!what) return send(200, current);
          const job = queue.then(() => runAgent(what));
          queue = job.catch(() => {});
          agentsAtWork++;
          try { await job; } finally { agentsAtWork--; }
          return send(200, current);
        }
        return send(405, { error: 'method not allowed' });
      }
      // Reviews first, then the built UI.
      const g = /^\/graphs\/([^/]+)$/.exec(url.pathname);
      // Of the reviews folder, only this review and the list of reviews.
      if (g && ![`${id}.json`, 'index.json'].includes(g[1])) { res.writeHead(404); return res.end('not found'); }
      const file = g ? join(reviews, g[1]) : normalize(join(uiDir, url.pathname === '/' ? 'index.html' : url.pathname));
      if (!file.startsWith(g ? reviews : uiDir) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      createReadStream(file).pipe(res);
    } catch (err) {
      console.error(err);
      send(500, { error: String(err.message ?? err) });
    }
  });
  // Several reviews can be open at once, each on its own port. The port is not looked at first and then taken (two
  // servers starting together could both see it free): the server asks for it, the system gives it to one process
  // only, and the one that is refused asks for the next.
  const LAST = port + 100;
  const listen = (p) => {
    server.once('error', (err) => {
      // Taken by another program, or (Windows) inside a range the system keeps for itself: EACCES.
      const taken = err.code === 'EADDRINUSE' || err.code === 'EACCES';
      if (taken && p < LAST) return listen(p + 1);
      console.error(taken ? `ports ${port} to ${LAST} are all taken: give another with --port` : `could not serve on port ${p}: ${err.message}`);
      process.exit(1);
    });
    server.listen(p, '127.0.0.1');
  };
  server.on('listening', () => {
    server.removeAllListeners('error');
    const taken = server.address().port;
    if (taken !== port) console.log(`port ${port} is taken (another review is open there): using ${taken}`);
    const link = `http://127.0.0.1:${taken}/#g=${id}`;
    console.log(`serving the review of ${id}: ${link}\nA drill-in click on a "not opened" box starts: ${agentCommand()[0]}, ${(({ model, effort }) => `${model ?? 'its default model'}${effort ? ` at ${effort} effort` : ''}`)(modelAndEffort(flags))} ("agent", "model" and "effort" in ${join(home, 'settings.json')} change it).\nThe page's "done" button stops this server and deletes the review's files; Ctrl+C only stops the server.`);
    if (!modelAndEffort(flags).model) console.log('No model was given: a click will use that program\'s default, which may not be the model of this session. Start again with --model <the session\'s model>.');
    if (open) {
      // `start` takes a window title first: an empty one. Not waited for: on Linux the opener may run until the browser closes.
      const [cmd, ...first] = process.platform === 'darwin' ? ['open'] : process.platform === 'win32' ? ['cmd', '/c', 'start', ''] : ['xdg-open'];
      try { spawn(cmd, [...first, link], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => { /* no browser */ }).unref(); } catch { /* no browser */ }
    }
  });
  listen(port);
}
