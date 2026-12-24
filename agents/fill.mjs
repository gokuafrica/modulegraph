// The agent's diagram file in, the review the UI draws (modulegraph/v1) out.
//
// The agent writes what needs reading the code: entry points, functions, their steps. This script only copies and
// adds up: the source text and line diff of each function (from git), ids, which steps are new or gone (by comparing
// the two step lists the agent wrote), side effects added up through calls, totals. It reads no code for meaning.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The block types every diagram may use, with the ones the user approved: kinds.json next to this file. */
export const kindsPath = process.env.MODULEGRAPH_KINDS ?? join(dirname(fileURLToPath(import.meta.url)), 'kinds.json');
export const readKinds = () => JSON.parse(readFileSync(kindsPath, 'utf8').replace(/^\uFEFF/, ''));
export const writeKinds = (k) => writeFileSync(kindsPath, `${JSON.stringify(k, null, 2)}\n`);
/** kinds.json groups them as `effects` and `entryPoints`; a proposal says which with `for`. */
const groupOf = (p) => (p.for === 'entryPoint' ? 'entryPoints' : 'effects');

const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });

/** On Windows an agent working in Git Bash may write the repo as `/c/Users/x`; programs outside that shell need `c:/Users/x`. */
export const repoPath = (p) => (process.platform === 'win32' && typeof p === 'string' ? p.replace(/^\/([a-zA-Z])\//, '$1:/') : p);

/** Why git cannot read a revision of the repo, or undefined when it can. Without this, a build would draw boxes with no code. */
function unreadable(repo, rev) {
  try {
    execFileSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', `${rev}^{tree}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    return undefined;
  } catch (err) {
    if (err.code === 'ENOENT') return 'git was not found on PATH';
    return String(err.stderr ?? '').trim().split(/\r?\n/)[0] || 'there is no such revision there (fetch it first)';
  }
}

/** Lines `from`..`to` of a file at a revision; [] when it can't be read. */
function slice(repo, ref, file, from, to, cache) {
  const key = `${ref}:${file}`;
  if (!cache.has(key)) {
    try { cache.set(key, git(repo, ['show', key]).split(/\r?\n/)); } catch { cache.set(key, null); }
  }
  const lines = cache.get(key);
  return lines && from ? lines.slice(from - 1, to ?? from) : [];
}

/** Line diff of two small texts (a function before and after). */
function lineDiff(a, b, aStart, bStart) {
  const n = a.length, m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { out.push({ t: ' ', text: a[i], a: aStart + i, b: bStart + j }); i++; j++; }
    else if (i < n && (j >= m || lcs[i + 1][j] >= lcs[i][j + 1])) { out.push({ t: '-', text: a[i], a: aStart + i }); i++; }
    else { out.push({ t: '+', text: b[j], b: bStart + j }); j++; }
  }
  return out;
}

const effectKey = (e) => `${e.kind} ${e.target}`;
const stepKey = (s) => (s.kind === 'call' ? `call ${s.target}` : s.kind === 'effect' ? `effect ${effectKey(s.effect ?? {})}` : `stop ${s.what ?? s.label ?? ''}`);
const shapes = (list, word) => list.map((x) => ({ change: x.change, text: x[word], ...(x.before ? { before: x.before } : {}) }));
const moduleOf = (id) => (id.includes('.') ? id.split('.')[0] : id);
const nameOf = (id) => (id.includes('.') ? id.split('.').slice(1).join('.') : id);

/** A field that holds one name or a list of names: always as a list. */
const asList = (v) => (v === undefined || v === null || v === '' ? [] : Array.isArray(v) ? v : [v]);
const PARTS = ['try', 'catch', 'finally'];
/** The try, catch and finally blocks a step sits in, as the format's lists (outermost first). */
const blocksOn = (s) => Object.fromEntries(PARTS.filter((p) => asList(s[p]).length).map((p) => [p, asList(s[p])]));

/** The checks a step sits in, outermost first: the ones in `within`, then its own `condition`. */
const checksOf = (s) => [...asList(s.within), s.condition].filter(Boolean);
/** One key per level of nesting: the check a step sits in at that level, if it is that deep. */
const levelsOf = (steps) => Array.from({ length: Math.max(0, ...steps.map((s) => checksOf(s).length)) }, (_, k) => (s) => checksOf(s)[k]);

/** Every try in a list of steps, by name: the places of the steps in its try block, its catch and its finally. */
function tryBlocks(list) {
  const blocks = new Map();
  list.forEach((s, i) => {
    for (const part of PARTS) for (const name of asList(s[part])) {
      if (!blocks.has(name)) blocks.set(name, { try: [], catch: [], finally: [] });
      blocks.get(name)[part].push(i);
    }
  });
  return blocks;
}

/**
 * What is wrong with the try marks of one list of steps. A block is one stretch of steps, the catch comes right
 * after the try block and the finally after that, and two tries overlap only when one sits inside a block of the
 * other. With these rules the drawing never has to guess where a try starts or ends.
 */
function tryProblems(list) {
  const out = [];
  for (const s of list) {
    for (const part of PARTS) {
      if (s[part] !== undefined && !(asList(s[part]).length && asList(s[part]).every((n) => typeof n === 'string' && n.trim()))) out.push(`line ${s.line}: "${part}" is the name of a try (a few words, such as "placing the order"), or a list of names`);
    }
  }
  if (out.length) return out;
  const blocks = tryBlocks(list);
  const all = (b) => [...b.try, ...b.catch, ...b.finally];
  // The steps of a catch say so with "catch": a condition that repeats it would be drawn as a second check.
  for (const s of list) {
    for (const name of asList(s.catch)) {
      if (checksOf(s).includes(`only when ${name} fails`)) out.push(`line ${s.line}: a step with "catch": "${name}" already runs only when that try fails: leave out the condition "only when ${name} fails"`);
    }
  }
  for (const [name, b] of blocks) {
    const q = `the try "${name}"`;
    if (!b.try.length) {
      out.push(`${q} has steps in its ${b.catch.length ? 'catch' : 'finally'} and none in its try block: every step inside the try block carries "try": "${name}". A try block with no step of its own is not written as a try: give the steps of its catch a condition instead ("only when ${name} fails")`);
      continue;
    }
    const twice = b.try.find((i) => b.catch.includes(i) || b.finally.includes(i)) ?? b.catch.find((i) => b.finally.includes(i));
    if (twice !== undefined) out.push(`line ${list[twice].line}: a step sits in one block of ${q}: its try block, its catch or its finally`);
    for (const [part, what] of [['try', 'try block'], ['catch', 'catch'], ['finally', 'finally']]) {
      const at = b[part];
      if (!at.length || at.at(-1) - at[0] + 1 === at.length) continue;
      let gap = at[0];
      while (at.includes(gap)) gap++;
      out.push(`line ${list[gap].line} sits between steps of the ${what} of ${q} and does not carry its name. A step carries the name of every block it sits in; two separate try blocks each get their own name`);
    }
    let end = b.try.at(-1);
    if (b.catch.length) {
      if (b.catch[0] !== end + 1) out.push(`${q}: the steps of its catch come right after the steps of its try block`);
      end = b.catch.at(-1);
    }
    if (b.finally.length && b.finally[0] !== end + 1) out.push(`${q}: the steps of its finally come right after the steps of its ${b.catch.length ? 'catch' : 'try block'}`);
  }
  const names = [...blocks.keys()].filter((n) => blocks.get(n).try.length);
  for (let x = 0; x < names.length; x++) {
    for (let y = x + 1; y < names.length; y++) {
      const [a, b] = [blocks.get(names[x]), blocks.get(names[y])].map((t) => new Set(all(t)));
      if (![...a].some((i) => b.has(i))) continue;
      // One of the two sits, with all its steps, in one block of the other.
      const inside = (inner, outer) => PARTS.some((p) => [...inner].every((i) => outer[p].includes(i)));
      if (!inside(a, blocks.get(names[y])) && !inside(b, blocks.get(names[x]))) out.push(`the tries "${names[x]}" and "${names[y]}" overlap: a try inside another one sits in one of its blocks (its try block, its catch or its finally), and all its steps carry that block's name too`);
    }
  }
  // Two names in one field are listed outermost first: the second try sits in that block of the first.
  for (const s of list) {
    for (const part of PARTS) {
      const here = asList(s[part]);
      for (let k = 1; k < here.length; k++) {
        const [outer, inner] = [blocks.get(here[k - 1]), blocks.get(here[k])];
        if (inner.try.length && outer.try.length && !all(inner).every((i) => outer[part].includes(i))) {
          out.push(`line ${s.line}: "${part}": ["${here[k - 1]}", "${here[k]}"] says that the try "${here[k]}" sits in the ${part === 'try' ? 'try block' : part} of "${here[k - 1]}", but not all its steps carry "${part}": "${here[k - 1]}". Names are listed outermost first`);
          return out;
        }
      }
    }
  }
  return out;
}

/**
 * The steps as the drawing groups them. A check has a yes side and a no ("otherwise") side, with checks inside it to
 * any depth. A try has its block, its catch and its finally; it is taken at the level where it does not sit inside
 * one check as a whole. The review page groups the steps the same way (`walk` in ui/src/graph/model.ts).
 */
function grouped(steps) {
  const has = (i, part, t) => asList(steps[i][part]).includes(t);
  const keys = levelsOf(steps);
  const tree = (list, depth, open) => {
    const key = keys[depth] ?? (() => undefined);
    const nodes = [];
    // Each try that starts in this list and is not open yet: where it starts and where its last step is.
    const spans = new Map();
    list.forEach((i, pos) => {
      for (const part of PARTS) for (const t of asList(steps[i][part])) {
        if (open.has(t)) continue;
        if (part === 'try' && !spans.has(t)) spans.set(t, { start: pos, end: pos + 1 });
        else if (spans.has(t)) spans.get(t).end = pos + 1;
      }
    });
    for (let k = 0; k < list.length;) {
      const cond = key(steps[list[k]]);
      let group = k;
      if (cond && cond !== 'otherwise') {
        while (group < list.length && key(steps[list[group]]) === cond) group++;
        while (group < list.length && key(steps[list[group]]) === 'otherwise') group++;
        // A check does not take half of a try: it ends where a try starts that goes on past it.
        for (const sp of spans.values()) if (sp.start >= k && sp.start < group && sp.end > group) group = sp.start;
      }
      if (group > k) {
        const yes = [];
        let j = k;
        while (j < group && key(steps[list[j]]) === cond) yes.push(list[j++]);
        const no = list.slice(j, group);
        const sub = (side) => tree(side, depth + 1, open);
        // A check that runs once per item: every step under it does.
        nodes.push({ cond, yes: sub(yes), no: sub(no), loops: [...yes, ...no].every((i) => steps[i].loop) });
        k = group;
        continue;
      }
      const t = [...spans].filter(([, sp]) => sp.start === k).sort((a, b) => b[1].end - a[1].end)[0];
      // An "otherwise" that no check before it at this depth owns.
      if (!t) { nodes.push({ i: list[k++], ...(cond === 'otherwise' ? { dangling: depth } : {}) }); continue; }
      const [name, sp] = t;
      const part = (p) => list.slice(k, sp.end).filter((i) => has(i, p, name));
      const inside = new Set([...open, name]);
      const sub = (side) => tree(side, depth, inside);
      nodes.push({ block: name, body: sub(part('try')), handler: sub(part('catch')), fin: sub(part('finally')), hasCatch: part('catch').length > 0, hasFinally: part('finally').length > 0 });
      k = sp.end;
    }
    return nodes;
  };
  return tree(steps.map((_, i) => i), 0, new Set());
}

/** An "otherwise" is the else side of the check written right before it, at the same depth. One that has none. */
function otherwiseProblems(steps) {
  const out = [];
  const look = (nodes) => {
    for (const n of nodes) {
      if (n.block) { look(n.body); look(n.handler); look(n.fin); } else if (n.cond) { look(n.yes); look(n.no); } else if (n.dangling !== undefined) {
        const s = steps[n.i];
        const own = n.dangling === checksOf(s).length - 1;
        out.push(`line ${s.line} ("${s.label}"): the "otherwise" in its ${own ? '"condition"' : `"within" (place ${n.dangling + 1})`} has no check before it. "otherwise" is the else side of the check that the steps right before it carry at the same depth. When that check's yes side has no step of its own, write the negated condition instead ("only when the product is not a gift card")`);
      }
    }
  };
  look(grouped(steps));
  return out;
}

/** Draft steps → the format's steps and exits. `prefix` keeps base-only ids apart from head ids. */
function toSteps(list, file) {
  const steps = [];
  const exits = [];
  // Steps and stops as written, in order: each with the checks and the blocks it sits in.
  const order = [];
  for (const s of list ?? []) {
    const line = Number(s.line) || 0;
    order.push({ checks: checksOf(s), blocks: JSON.stringify(blocksOn(s)), catch: asList(s.catch), step: s.kind === 'stop' ? undefined : steps.length });
    if (s.kind === 'stop') {
      exits.push({ kind: s.returns ? 'return' : 'throw', what: s.what, message: s.label, when: s.condition, at: steps.length, line, file: s.file ?? file, key: stepKey(s), ...(s.within ? { within: s.within } : {}), ...(s.transaction ? { transaction: s.transaction } : {}), ...(s.caughtBy ? { caughtBy: s.caughtBy } : {}), ...blocksOn(s) });
      continue;
    }
    steps.push({
      id: '', kind: s.kind, line, file: s.file ?? file,
      ...(s.kind === 'call' ? { target: s.target } : { effect: { kind: s.effect?.kind, target: s.effect?.target, file: s.file ?? file, line } }),
      ...(s.label ? { label: s.label } : {}), ...(s.condition ? { condition: s.condition } : {}), ...(s.within ? { within: s.within } : {}), ...(s.loop ? { loop: true } : {}),
      ...(s.transaction ? { transaction: s.transaction } : {}), ...(s.note ? { note: s.note } : {}), ...blocksOn(s),
    });
  }
  return { steps, exits, order };
}

/**
 * What is wrong with the file itself (a missing field, a call to a function the file doesn't list), or with reading
 * its repo. Not about what the code does.
 */
export function problems(d) {
  const out = [];
  const need = (ok, msg) => { if (!ok) out.push(msg); };
  need(d.repo && d.base && d.head, 'repo, base and head are required');
  if (d.notCodePath) return out;
  need(typeof d.repo !== 'string' || isAbsolute(repoPath(d.repo)), `repo must be the full path of the checkout, not "${d.repo}"`);
  if (d.repo && d.base && d.head) {
    for (const [name, rev] of [['base', d.base], ['head', d.head]]) {
      const why = unreadable(repoPath(d.repo), rev);
      if (!why) continue;
      out.push(`git cannot read ${name} "${rev}" in ${d.repo}: ${why}`);
      break;
    }
  }
  const fns = d.functions ?? {};
  const kinds = readKinds();
  const proposed = d.proposedKinds ?? [];
  for (const p of proposed) need(p.name && p.means && p.label && ['effect', 'entryPoint'].includes(p.for), `proposedKinds: ${p.name ?? '?'} needs name, for ("effect" or "entryPoint"), label and means`);
  // A kind is one from the list, one this file proposes, or one that was proposed before and turned down.
  const known = (group, name) => !!kinds[group][name] || proposed.some((p) => groupOf(p) === group && p.name === name) || kinds.rejected?.[name];
  const notListed = (name) => `"${name}" is not a listed kind (see \`mga kinds\`): use a listed one that fits, or propose it under proposedKinds with its meaning. Never pick the closest one that doesn't fit`;
  const exampleIds = new Set((d.examples ?? []).map((x) => x.id));
  for (const x of d.examples ?? []) need(x.id && x.label, 'examples: each needs an id and a label');
  for (const x of d.examples ?? []) if (x.entryPoint) need((d.entryPoints ?? []).some((e) => e.label === x.entryPoint), `examples: "${x.id}" enters by "${x.entryPoint}", which is not the label of a listed entry point`);
  need((d.entryPoints ?? []).length > 0, 'no entry points: list them, or set notCodePath with the reason');
  // An entry point is known by its kind and label: two with the same ones would be drawn as one.
  const seenEntries = new Set();
  for (const e of d.entryPoints ?? []) {
    const key = `${e.kind}:${e.label}`;
    need(!seenEntries.has(key), `entryPoints: two are "${e.kind}" with the label "${e.label}": give each its own label (add what tells them apart, such as the consumer's group or class)`);
    seenEntries.add(key);
  }
  for (const e of d.entryPoints ?? []) {
    need(e.kind && e.label && e.file && e.line, `entry point ${e.label ?? '?'}: kind, label, file and line are required`);
    if (e.kind) need(known('entryPoints', e.kind), `entry point ${e.label}: ${notListed(e.kind)}`);
    need(e.handler && fns[e.handler], `entry point ${e.label}: its handler ${e.handler} is not in functions`);
    if (e.traced) need(Array.isArray(fns[e.handler]?.steps), `entry point ${e.label} is traced, so its handler ${e.handler} needs steps`);
    else need((e.reaches ?? []).length > 0, `entry point ${e.label} is not traced: say which changed function it reaches (reaches)`);
    for (const r of e.reaches ?? []) need(fns[r], `entry point ${e.label}: reaches ${r}, which is not in functions`);
    if (e.runsAs !== undefined) {
      need(typeof e.runsAs === 'string' && e.runsAs && (!e.handler || e.runsAs !== moduleOf(e.handler)), `entry point ${e.label}: runsAs names the subclass an entry point runs as, when its handler is a function of a parent class. Its handler ${e.handler} is not: leave runsAs out`);
      // The handler is written once, as the parent's code reads: the build sends its calls to the subclass's functions.
      for (const s of [...(fns[e.handler]?.steps ?? []), ...(fns[e.handler]?.before?.steps ?? [])]) {
        if (s.kind === 'call' && s.target && moduleOf(s.target) === e.runsAs) need(false, `${e.handler} line ${s.line}: it calls ${s.target}, a function of the class that "${e.label}" runs as. Write this call to the parent's own function (${moduleOf(e.handler)}.${nameOf(s.target)}), with no condition about which class or topic runs: for the entry points that run as ${e.runsAs}, the build sends it to ${s.target}`);
      }
    }
    if (e.request) {
      need(Array.isArray(e.request.rules) && e.request.rules.length > 0 && e.request.file && e.request.line, `entry point ${e.label}: request needs file, line and rules (only the rules this change adds, removes or changes; leave request out when there are none)`);
      for (const m of shapeProblems(e.request.rules, 'rule')) need(false, `entry point ${e.label}, request: ${m}`);
    }
  }
  // Tables whose columns changed: drawn on the steps that read or write them, so the name must be one a step uses.
  const dbTargets = new Set(Object.values(fns).flatMap((f) => [...(f.steps ?? []), ...(f.before?.steps ?? [])]).filter((st) => st.kind === 'effect' && /^db\./.test(st.effect?.kind ?? '')).map((st) => st.effect.target));
  for (const [name, t] of Object.entries(d.tables ?? {})) {
    need(dbTargets.has(name), `tables: "${name}" is not the target of a db.read or db.write step in this file. List only tables a step reads or writes, under the same name the step uses`);
    need(Array.isArray(t.columns) && t.columns.length > 0 && t.file && t.line, `tables: "${name}" needs file, line and columns`);
    for (const m of shapeProblems(t.columns, 'column')) need(false, `tables, "${name}": ${m}`);
  }
  // Review notes: few and short, each pointing at a place in the code.
  const notes = d.notes ?? [];
  const own = notes.filter((n) => n.kind !== 'asked');
  need(own.length <= 8, `notes: ${own.length} notes besides the answers; at most 8. Keep the ones a reviewer must not miss`);
  need(notes.length - own.length <= 6, `notes: ${notes.length - own.length} answers; at most 6. One per thing the reviewer asked`);
  for (const n of notes) {
    need(['asked', 'concern', 'not-drawn'].includes(n.kind) && n.text, 'notes: each needs kind ("asked", "concern" or "not-drawn") and text');
    if (n.kind === 'asked') need(n.question && n.question.length <= 140, `notes: "${(n.text ?? '').slice(0, 40)}…" answers the reviewer, so it needs question: what they asked, in 140 characters at most`);
    else need(!n.question, `notes: "${(n.text ?? '').slice(0, 40)}…" has a question, so its kind is "asked"`);
    need(/^[^:\s]+:\d+$/.test(n.where ?? ''), `notes: "${(n.text ?? '').slice(0, 40)}…" needs where, as file:line`);
    need((n.text ?? '').length <= 320, `notes: "${(n.text ?? '').slice(0, 40)}…" is ${(n.text ?? '').length} characters; at most 320 (one or two sentences)`);
    if (n.function) need(fns[n.function], `notes: function ${n.function} is not in functions (leave "function" out when the note is about no listed function)`);
    if (n.entryPoint) need((d.entryPoints ?? []).some((e) => e.label === n.entryPoint), `notes: entryPoint "${n.entryPoint}" is not the label of a listed entry point`);
  }
  for (const [id, f] of Object.entries(fns)) {
    need(f.file && f.line, `${id}: file and line are required`);
    const opened = Array.isArray(f.steps);
    if (opened) need(f.endLine, `${id}: endLine is required for a function that was read`);
    if (opened) need(f.summary, `${id}: a function that was read needs a summary`);
    // A changed function that was read needs its base side too. One that is only listed (no steps yet) does not.
    if ((f.change === 'modified' && opened) || (f.change === 'removed' && f.before)) need(Array.isArray(f.before?.steps) && f.before.line && f.before.endLine, `${id} is ${f.change}: before needs line, endLine and steps (read from the base revision)`);
    for (const s of [...(f.steps ?? []), ...(f.before?.steps ?? [])]) {
      need(['call', 'effect', 'stop'].includes(s.kind), `${id}: a step's kind must be call, effect or stop`);
      need(s.label, `${id} line ${s.line}: every step needs a label (what it does, in a few words)`);
      need(s.line, `${id}: every step needs its line`);
      if (s.kind === 'call') need(s.target && fns[s.target], `${id} line ${s.line}: it calls ${s.target}, which is not in functions (add it; without steps it is drawn as "not opened")`);
      if (s.kind === 'effect') need(s.effect?.kind && s.effect?.target, `${id} line ${s.line}: an effect needs kind and target`);
      if (s.kind === 'effect' && s.effect?.kind) need(known('effects', s.effect.kind), `${id} line ${s.line}: ${notListed(s.effect.kind)}`);
      if (asList(s.within).length) need(s.condition, `${id} line ${s.line}: "within" names the checks around a step that also has its own condition. A step that sits directly in a check just has that check as its condition`);
      need(asList(s.within).every((w) => typeof w === 'string' && w), `${id} line ${s.line}: "within" is the words of one outer check, or a list of them, outermost first`);
    }
    for (const [list, side] of [[f.steps ?? [], ''], [f.before?.steps ?? [], ' (before)']]) {
      const wrong = tryProblems(list);
      for (const m of wrong.length ? wrong : otherwiseProblems(list)) need(false, `${id}${side}: ${m}`);
    }
    // In files written before a try was marked on its steps: a throw the function catches itself names that catch,
    // in the words the catch's steps carry.
    for (const list of [f.steps ?? [], f.before?.steps ?? []]) {
      list.forEach((s, i) => {
        if (s.caughtBy === undefined) return;
        const at = `${id} line ${s.line}`;
        need(s.kind === 'stop' && !s.returns, `${at}: "caughtBy" is only for a stop that throws`);
        need(checksOf(s)[0] !== s.caughtBy, `${at}: "caughtBy" is for a throw inside the try. A throw inside the catch itself is not caught by it`);
        need(list.slice(i + 1).some((t) => checksOf(t)[0] === s.caughtBy), `${at}: "caughtBy" must be, word for word, the condition that the steps of the catch carry. No later step of this function has the condition "${s.caughtBy}"`);
      });
    }
    for (const x of f.examples ?? []) {
      need(exampleIds.has(x.example), `${id}: its example "${x.example}" is not listed under examples at the top of the file`);
      need(x.input && typeof x.input === 'object' && !Array.isArray(x.input), `${id}: an example's input is an object, argument name → value`);
      for (const m of runsProblems(f, x)) need(false, `${id}, example "${x.example}": ${m}`);
      if (x.calledBy) need(fns[x.calledBy]?.steps?.some((st) => st.kind === 'call' && st.target === id), `${id}, example "${x.example}": calledBy ${x.calledBy} is not a listed function with a step that calls ${id}`);
      if (x.atStep !== undefined) {
        const st = fns[x.calledBy]?.steps?.[x.atStep - 1];
        need(x.calledBy, `${id}, example "${x.example}": "atStep" is a place in the steps of the calling function, so it needs "calledBy" too`);
        if (x.calledBy) need(st?.kind === 'call' && st.target === id, `${id}, example "${x.example}": atStep ${x.atStep} of ${x.calledBy} is not a step that calls ${id}`);
        const callers = (fns[x.calledBy]?.examples ?? []).filter((y) => y.example === x.example && Array.isArray(y.runs));
        if (callers.length) need(callers.some((y) => y.runs.includes(x.atStep)), `${id}, example "${x.example}": step ${x.atStep} of ${x.calledBy} does not run in this example (it is not in its "runs")`);
      }
      need((f.examples ?? []).filter((y) => y.example === x.example && (y.calledBy ?? '') === (x.calledBy ?? '') && (y.atStep ?? 0) === (x.atStep ?? 0)).length === 1, `${id}: more than one entry for example "${x.example}"${x.calledBy ? ` called by ${x.calledBy}` : ''}${x.atStep ? ` at step ${x.atStep}` : ''}. One entry per example, or one per call: "calledBy" for another calling function, "atStep" too when the same function calls it more than once`);
    }
  }
  return out;
}

/**
 * Calls an example makes that no entry gives the values of: a function called more than once from the same function
 * needs an entry per call that runs. Not an error: the page then says the values of that call are not written.
 */
export function unwrittenCalls(d) {
  const out = [];
  const fns = d.functions ?? {};
  for (const [caller, f] of Object.entries(fns)) {
    for (const x of f.examples ?? []) {
      const run = (f.steps ?? []).map((s, i) => ({ ...s, place: i + 1 })).filter((s) => s.kind === 'call' && (!Array.isArray(x.runs) || x.runs.includes(s.place)));
      for (const s of run) {
        const same = run.filter((y) => y.target === s.target);
        if (same[0] === s || !fns[s.target]?.steps) continue;
        if (!(fns[s.target].examples ?? []).some((y) => y.example === x.example && y.calledBy === caller && y.atStep === s.place)) out.push(`${s.target}, example "${x.example}": ${caller} calls it again at step ${s.place}`);
      }
    }
  }
  return [...new Set(out)];
}

/** A list of changed rules or columns: each says what the change did to it and reads as one plain line. */
function shapeProblems(list, word) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (!['added', 'removed', 'changed'].includes(x.change) || !x[word]) out.push(`each entry needs change ("added", "removed" or "changed") and ${word} (one plain line)`);
    else if (x.change === 'changed' && !x.before) out.push(`"${x[word]}" is changed: say what it was in "before"`);
  }
  return out;
}

/** Not every example runs every step of such a function: it has a check, an early return or a try. */
const branches = (steps) => steps.some((s) => s.condition || s.kind === 'stop' || PARTS.some((p) => asList(s[p]).length));

/**
 * `runs`: which of the function's steps run in one example, by their place in `steps` (1 = the first). The checks
 * here are the ones the list itself can fail: a step listed after the example ended, one side of a check half taken.
 */
function runsProblems(f, x) {
  const steps = f.steps ?? [];
  if (x.runs === undefined) return branches(steps) ? ['say which steps run in it: "runs": [1, 2, …], the places in steps of the steps that run (this function has a condition, an early return or a try)'] : [];
  const runs = x.runs;
  if (!Array.isArray(runs) || runs.some((n, i) => !Number.isInteger(n) || n < 1 || n > steps.length || (i > 0 && n <= runs[i - 1]))) return [`runs must be places in steps (1 to ${steps.length}), in rising order`];
  const out = [];
  const on = new Set(runs);
  const name = (i) => `step ${i + 1} ("${steps[i].label}")`;
  const anyRuns = (nodes) => nodes.some((n) => (n.block ? anyRuns(n.body) || anyRuns(n.handler) || anyRuns(n.fin) : n.cond ? anyRuns(n.yes) || anyRuns(n.no) : on.has(n.i + 1)));
  // A run of steps of which at least one runs whenever the run is reached: a step directly in it (not once per
  // item), or a check in it with such a step on both of its sides.
  const always = (nodes) => nodes.some((n) => (n.block ? false : n.cond ? n.no.length > 0 && always(n.yes) && always(n.no) : !steps[n.i].loop));
  let ended = false;
  // Set while the example is between a throw the function catches and that catch: the words of the catch (in a
  // file written before a try was marked on its steps).
  let caught;
  /** The try, this one or one around it, that the example has already left by a failure. */
  const failedTry = (t) => { for (let at = t; at; at = at.parent) if (at.failed) return at; return undefined; };
  /** The example leaves this try by a failure. True when a try handles it: this one, or one around it. */
  const fail = (t) => {
    const passed = [];
    for (let at = t; at; at = at.parent) {
      at.failed = true;
      if (at.handles) return true;
      passed.push(at);
    }
    // Nothing catches it: the example ends once the finally of each of these tries has run.
    for (const at of passed) at.passesOn = true;
    return false;
  };
  // `inTry`: the try block being walked, when there is one.
  const walk = (nodes, active, inTry) => {
    for (const n of nodes) {
      if (n.block) { walkTry(n, active, inTry); continue; }
      const dead = failedTry(inTry);
      if (!n.cond) {
        const st = steps[n.i];
        const runsHere = on.has(n.i + 1);
        if (runsHere && ended) out.push(`${name(n.i)} is listed, but the example already ended at an earlier return or throw`);
        else if (runsHere && dead) out.push(`${name(n.i)} is listed, but the try "${dead.name}" already failed at an earlier step in this example: after that, only the steps of its catch and its finally run`);
        else if (runsHere && caught) out.push(`${name(n.i)} is listed, but the example threw at an earlier step and goes on in the catch ("${caught}")`);
        else if (!runsHere && active && !ended && !caught && !st.loop && !dead) {
          // Inside a try, a step that does not run means the try failed before it. That is allowed when the example
          // can go on from there: in the catch, after an ignored failure, or to its end with an "error".
          if (inTry?.mayFail) fail(inTry);
          else if (!x.error) out.push(`${name(n.i)} runs in every example that gets this far (it has no condition of its own there): list it, or give the example an "error" if it stops before`);
        }
        if (runsHere && st.kind === 'stop') {
          if (st.caughtBy) caught = st.caughtBy;
          else if (!st.returns && fail(inTry)) { /* a throw inside a try that handles it: the example goes on there */ }
          else ended = true;
        }
        continue;
      }
      const yes = anyRuns(n.yes);
      const no = anyRuns(n.no);
      if (caught && n.cond === caught) {
        // The catch that handles the throw: the example goes on here.
        caught = undefined;
        if (!yes && !ended) out.push(`the example throws at a step that the catch "${n.cond}" handles, so it goes on there: list the steps of that catch it runs`);
      }
      if (yes && no && !n.loops) out.push(`steps on both sides of the check "${n.cond}" are listed: an example takes one side`);
      if (active && !ended && !caught && !yes && !no && always(n.yes) && always(n.no) && n.no.length && !n.loops && !dead) {
        if (inTry?.mayFail) fail(inTry);
        else if (!x.error) out.push(`the check "${n.cond}" has an "otherwise" side, so one of its two sides runs: list the steps of the side this example takes`);
      }
      walk(n.yes, active && yes, inTry);
      walk(n.no, active && no && !yes, inTry);
    }
  };
  const walkTry = (n, active, parent) => {
    const before = ended;
    const handlerRuns = anyRuns(n.handler);
    // The example gets to this try.
    let reached = active && !ended && !caught && !failedTry(parent);
    // Nothing of it runs although something always does: the try around it failed before this one started.
    if (reached && !anyRuns([n]) && (always(n.body) || always(n.fin)) && (parent?.mayFail || x.error)) {
      fail(parent);
      reached = false;
    }
    // With no catch and no finally, the code ignores the failure and goes on.
    const handles = n.hasCatch || !n.hasFinally;
    // The example can leave the try by a failure without listing more: its catch runs, or the catch has no step that
    // always runs, or the failure is ignored, or it is passed on to a try around this one or ends the example.
    const mayFail = n.hasCatch ? handlerRuns || !always(n.handler) : !n.hasFinally || !!parent?.mayFail || !!x.error;
    const t = { name: n.block, parent, failed: false, handles, mayFail };
    walk(n.body, active, t);
    if (t.failed && n.hasCatch && !handlerRuns && always(n.handler) && !ended) out.push(`the example fails inside the try "${n.block}", so it goes on in its catch: list the steps of that catch it runs`);
    if (handlerRuns && ended && !before) out.push(`steps of the catch of "${n.block}" are listed, but the example already ended at a return inside the try`);
    walk(n.handler, active && handlerRuns, parent);
    // A finally runs whatever happened in the try and in the catch, also when a try around this one has failed by
    // then. It does not run when the example never got to this try.
    const after = ended;
    const around = [];
    for (let at = parent; at; at = at.parent) around.push([at, at.failed]);
    if (reached) {
      ended = false;
      for (const [at] of around) at.failed = false;
    }
    walk(n.fin, active, parent);
    for (const [at, was] of around) at.failed = at.failed || was;
    ended = ended || after || !!t.passesOn;
  };
  walk(grouped(steps), true, undefined);
  return out;
}

export function fill(d) {
  d = { ...d, repo: repoPath(d.repo) };
  const cache = new Map();
  const fns = d.functions ?? {};
  const handlers = new Set((d.entryPoints ?? []).map((e) => e.handler));
  const graph = {
    schema: 'modulegraph/v1', service: basename(d.repo), generatedAt: new Date().toISOString(),
    source: { repo: d.repo, base: d.base, head: d.head, title: d.title, ...(d.summary ? { intent: d.summary } : {}), files: [] },
    modules: {}, operations: {}, entryPoints: {}, scopes: {},
    review: { changedModules: [], changedOperations: [], changes: [], queue: [], stats: { files: 0, linesAdded: 0, linesRemoved: 0, entryPointsAffected: 0 } },
  };

  // Kinds beyond the built-in ones: approved ones carry their label, proposed ones are marked so.
  const kinds = readKinds();
  const extra = {};
  const noteKind = (group, name) => {
    const p = (d.proposedKinds ?? []).find((x) => groupOf(x) === group && x.name === name);
    const approved = kinds[group][name];
    if (approved?.custom) extra[name] = { for: group === 'effects' ? 'effect' : 'entryPoint', label: approved.label, icon: approved.icon, means: approved.means };
    else if (!approved && p) extra[name] = { for: p.for, label: p.label, icon: p.icon, means: p.means, where: p.where, ...(kinds.rejected?.[name] ? {} : { proposed: true }) };
  };
  for (const e of d.entryPoints ?? []) noteKind('entryPoints', e.kind);
  for (const f of Object.values(fns)) for (const st of [...(f.steps ?? []), ...(f.before?.steps ?? [])]) if (st.kind === 'effect') noteKind('effects', st.effect?.kind);
  if (Object.keys(extra).length) graph.kinds = extra;
  // Examples the agent wrote to illustrate a path: made-up or taken from a test, never recorded from a run.
  if ((d.examples ?? []).length) {
    graph.source.examples = { kind: 'agent', operationsCovered: Object.values(fns).filter((f) => f.examples?.length).length, cases: d.examples.map((x) => { const e = (d.entryPoints ?? []).find((y) => y.label === x.entryPoint); return { id: x.id, label: x.label, ...(e ? { entryPoint: `${e.kind}:${e.label}` } : {}) }; }) };
  }
  // `runs` (places in the function's steps) → the ids the steps get below: `s<n>` for a call or effect, `exit:<n>` for a stop.
  const idsOf = (f) => {
    let calls = 0;
    let stops = 0;
    return (f?.steps ?? []).map((s) => (s.kind === 'stop' ? `exit:${stops++}` : `s${++calls}`));
  };
  const reachedOf = (f, x) => {
    const all = (f.steps ?? []).map((_, i) => i + 1);
    const runs = Array.isArray(x.runs) ? x.runs : branches(f.steps ?? []) ? undefined : all;
    if (!runs) return {};
    const ids = idsOf(f);
    return { reached: runs.map((n) => ids[n - 1]).filter(Boolean) };
  };
  // A handler is not a function of the review: a call from it is a call from its entry point.
  const callerId = (fid) => { const e = (d.entryPoints ?? []).find((y) => y.handler === fid); return e ? `${e.kind}:${e.label}` : fid; };
  // An example's error is shown as one line of text; an agent may write it as { exception, message }.
  const errorText = (e) => (typeof e === 'string' ? e : [e.exception ?? e.name ?? e.what, e.message].filter(Boolean).join(': ') || JSON.stringify(e));
  const examplesOf = (f) => (f.examples?.length ? f.examples.map((x) => ({ cases: [x.example], input: x.input, ...(x.error ? { error: errorText(x.error), ...(x.status ? { status: x.status } : {}) } : { output: x.output }), ...reachedOf(f, x), ...(x.calledBy ? { calledBy: callerId(x.calledBy) } : {}), ...(x.atStep ? { atStep: idsOf(fns[x.calledBy])[x.atStep - 1] } : {}) })) : undefined);
  const paramsOf = (f) => Object.keys(f.examples?.[0]?.input ?? {}).map((name) => ({ name }));
  /** The entry point each example enters by (its label), by example id. */
  const exampleEntry = new Map((d.examples ?? []).map((x) => [x.id, x.entryPoint]));

  // An entry point that runs as a subclass of the class its handler is defined in (`runsAs`): the handler's steps
  // are written once, as the parent's code reads. In this entry point's flow, a call the handler makes to a function
  // of its own class goes to the subclass's function of that name, when the file lists one that exists on that
  // side. The flow is built from a copy of the handler with those calls; an entry point without `runsAs` uses the
  // handler as it is.
  const flows = {};
  const flowOf = (e) => {
    if (!e.runsAs || !fns[e.handler]) return e.handler;
    const id = `${e.handler} as ${e.runsAs}`;
    if (!flows[id]) {
      const f = fns[e.handler];
      const gone = { head: 'removed', base: 'added' };
      const own = (target, side) => {
        const t = `${e.runsAs}.${nameOf(target)}`;
        return moduleOf(target) === moduleOf(e.handler) && fns[t] && fns[t].change !== gone[side] ? t : target;
      };
      const sent = (steps, side) => steps.map((s) => (s.kind === 'call' ? { ...s, target: own(s.target, side) } : s));
      flows[id] = { ...f, of: e.handler, ...(Array.isArray(f.steps) ? { steps: sent(f.steps, 'head') } : {}), ...(Array.isArray(f.before?.steps) ? { before: { ...f.before, steps: sent(f.before.steps, 'base') } } : {}) };
      handlers.add(id);
    }
    return id;
  };
  for (const e of d.entryPoints ?? []) flowOf(e);

  // Each function: its steps on head and on base, with ids. A base step that is still there keeps the head step's id.
  const built = {};
  for (const [id, f] of Object.entries({ ...fns, ...flows })) {
    const change = f.change ?? 'unchanged';
    const opened = Array.isArray(f.steps) || (change === 'removed' && Array.isArray(f.before?.steps));
    const head = toSteps(f.steps, f.file);
    head.steps.forEach((s, i) => { s.id = `s${i + 1}`; });
    let before;
    if (Array.isArray(f.before?.steps)) {
      const base = toSteps(f.before.steps, f.before.file ?? f.file);
      const free = new Set(head.steps);
      let gone = 0;
      // A step of a catch or a finally is not the same step as one outside it: a call that moved into a catch is
      // drawn as removed where it was and new in the catch.
      const sameHandler = (h, b) => JSON.stringify([h.catch ?? [], h.finally ?? []]) === JSON.stringify([b.catch ?? [], b.finally ?? []]);
      // The same call under the same condition is the same step. Only what is left over is matched by the call
      // alone, as a step whose condition changed: two calls to one function on two sides of a check stay apart.
      const fits = [
        (h, b) => (h.condition ?? '') === (b.condition ?? '') && JSON.stringify(asList(h.within)) === JSON.stringify(asList(b.within)) && sameHandler(h, b),
        (h, b) => (h.condition ?? '') === (b.condition ?? '') && sameHandler(h, b),
        sameHandler,
      ];
      const pair = new Map();
      for (const fit of fits) {
        for (const b of base.steps) {
          if (pair.has(b)) continue;
          const same = [...free].find((h) => stepKey(h) === stepKey(b) && fit(h, b));
          if (same) { free.delete(same); pair.set(b, same); }
        }
      }
      // A call left over on both sides with the same name and condition is the same step, made to another
      // function now (the code moved): not a removed call next to a new one.
      for (const b of base.steps) {
        if (pair.has(b) || b.kind !== 'call') continue;
        const same = [...free].find((h) => h.kind === 'call' && (h.label ?? '') === (b.label ?? '') && fits[0](h, b));
        if (same) { free.delete(same); pair.set(b, same); same.targetBefore = b.target; }
      }
      for (const b of base.steps) {
        const same = pair.get(b);
        if (same) {
          b.id = same.id;
          if ((same.condition ?? '') !== (b.condition ?? '')) same.conditionBefore = b.condition ?? '';
        } else { b.id = `rm:${++gone}`; b.delta = 'removed'; }
      }
      if (change === 'modified') for (const h of free) h.delta = 'added';
      // A stop that was there before with another condition is a changed check, not a new stop.
      const left = new Set(base.exits);
      const take = (x, sameWhen) => { const b = [...left].find((y) => y.key === x.key && (!sameWhen || (y.when ?? '') === (x.when ?? ''))); if (b) left.delete(b); return b; };
      // Where a stop that is still there sat in the old order, kept for the removed steps: one that ran after it
      // is drawn after it.
      const was = (x, b) => { if (gone) x.atBefore = b.at; };
      const unmatched = head.exits.filter((x) => { const b = take(x, true); if (b) was(x, b); return !b; });
      for (const x of unmatched) {
        const b = take(x, false);
        if (b) { x.whenBefore = b.when ?? ''; was(x, b); }
        else if (change === 'modified') x.delta = 'added';
      }
      before = base;
    }
    const strip = (xs) => xs.map(({ key, ...x }) => x);
    const scope = {
      id, params: paramsOf(f), steps: head.steps,
      ...(head.exits.length ? { exits: strip(head.exits) } : {}),
      ...(before ? { before: { steps: before.steps, ...(before.exits.length ? { exits: strip(before.exits) } : {}) }, removedSteps: before.steps.filter((s) => s.delta === 'removed') } : {}),
    };
    // The function's text and its line diff, copied from git.
    const headLines = opened && change !== 'removed' ? slice(d.repo, d.head, f.file, f.line, f.endLine, cache) : [];
    const baseLines = f.before?.line ? slice(d.repo, d.base, f.before.file ?? f.file, f.before.line, f.before.endLine, cache) : [];
    let changes;
    if (change !== 'unchanged' && (headLines.length || baseLines.length)) {
      const diff = lineDiff(change === 'added' ? [] : baseLines, change === 'removed' ? [] : headLines, f.before?.line ?? f.line, f.line);
      changes = [{ name: nameOf(f.of ?? id), role: handlers.has(id) ? 'handler' : 'operation', file: f.file, line: f.line, status: change, added: diff.filter((l) => l.t === '+').length, removed: diff.filter((l) => l.t === '-').length, diff }];
    }
    built[id] = { f, opened, change, scope, baseSteps: before?.steps, order: head.order, baseOrder: before?.order, source: (change === 'removed' ? baseLines : headLines).join('\n'), changes };
  }

  // Side effects added up through calls, each with the conditions on the way down. A function that was not opened
  // adds nothing: nothing is known about it.
  const memo = new Map();
  const and = (a, b) => (a && b ? `${a} and ${b}` : a || b);
  const roll = (id, side, stack = new Set()) => {
    const k = `${side}:${id}`;
    if (memo.has(k)) return memo.get(k);
    const b = built[id];
    if (!b || stack.has(id)) return [];
    stack.add(id);
    const onBase = side === 'base' && b.baseSteps;
    const list = onBase ? b.baseSteps : side === 'base' && b.change === 'added' ? [] : b.scope.steps;
    // The steps with the stops between them, as written: a stop's check counts for an "otherwise" after it.
    const order = onBase ? b.baseOrder : side === 'base' && b.change === 'added' ? [] : b.order;
    const merged = new Map();
    const put = (e, when) => {
      const prev = merged.get(effectKey(e));
      if (!prev) merged.set(effectKey(e), { e, whens: when ? [when] : null });
      else if (!prev.whens || !when) prev.whens = null;
      else if (!prev.whens.includes(when)) prev.whens.push(when);
    };
    // "otherwise" is the other side of the check before it at the same depth, in the same block of a try.
    const last = [];
    let block;
    const other = (words, of) => (words === 'otherwise' && of ? `not (${of})` : words);
    for (const o of order) {
      if (o.blocks !== block) last.length = 0;
      block = o.blocks;
      // The checks the step sits in, outermost first.
      const conds = o.checks.map((words, depth) => other(words, last[depth]));
      o.checks.forEach((words, depth) => { if (words !== 'otherwise') last[depth] = words; });
      // A check deeper than this step is over.
      last.length = Math.max(1, o.checks.length);
      const s = o.step === undefined ? undefined : list[o.step];
      if (!s) continue;
      // A step of a catch runs only when its try fails.
      const cond = [...o.catch.map((name) => `only when ${name} fails`), ...conds].reduce((a, c) => and(a, c), undefined);
      if (s.kind === 'effect') put(s.effect, cond);
      else if (s.kind === 'call') for (const e of roll(s.target, side, stack)) { const { when, ...rest } = e; put(rest, and(cond, when)); }
    }
    stack.delete(id);
    const out = [...merged.values()].map(({ e, whens }) => (whens ? { ...e, when: whens.join(' | ') } : e));
    memo.set(k, out);
    return out;
  };
  const containsChanges = (id, seen = new Set()) => {
    const b = built[id];
    if (!b || seen.has(id)) return false;
    if (b.change !== 'unchanged') return true;
    seen.add(id);
    return b.scope.steps.some((s) => s.kind === 'call' && containsChanges(s.target, seen));
  };
  const deltaOf = (id) => {
    const b = built[id];
    const now = b.change === 'removed' ? [] : roll(id, 'head');
    const was = b.change === 'added' ? [] : roll(id, 'base');
    return { now, added: now.filter((e) => !was.some((x) => effectKey(x) === effectKey(e))), removed: was.filter((e) => !now.some((x) => effectKey(x) === effectKey(e))) };
  };

  for (const [id, b] of Object.entries(built)) {
    if (handlers.has(id)) continue;
    const f = b.f;
    const cls = moduleOf(id);
    const mod = (graph.modules[cls] ??= { id: cls, name: cls, className: cls, file: f.file, line: f.line, operations: [], change: 'unchanged' });
    mod.operations.push(id);
    if (b.change !== 'unchanged') mod.change = 'modified';
    const { now, added, removed } = deltaOf(id);
    const callsOf = (steps) => [...new Set((steps ?? []).filter((s) => s.kind === 'call').map((s) => s.target))];
    const calls = callsOf(b.scope.steps);
    const callsBefore = callsOf(b.baseSteps ?? b.scope.steps);
    // A removed function is only ever drawn as it was: its effects and calls are the ones it had.
    const gone = b.change === 'removed';
    const shown = gone ? b.baseSteps ?? [] : b.scope.steps;
    graph.operations[id] = {
      id, moduleId: cls, name: nameOf(id), file: f.file, line: f.line, endLine: f.endLine ?? f.line,
      ...(f.summary ? { summary: f.summary, summarySource: 'agent' } : {}),
      params: paramsOf(f),
      ...(examplesOf(f) ? { examples: examplesOf(f) } : {}),
      directEffects: shown.filter((s) => s.kind === 'effect').map((s) => s.effect), effects: gone ? removed : now, calls: gone ? callsBefore : calls,
      change: b.change, containsChanges: containsChanges(id), source: b.source,
      ...(b.changes ? { changes: b.changes, diff: b.changes[0].diff } : {}),
      // An unchanged function whose callees gained or dropped a side effect carries that too: its box says what changed under it.
      ...(b.change !== 'unchanged' || added.length || removed.length ? { delta: { effectsAdded: added, effectsRemoved: removed, callsAdded: calls.filter((c) => !callsBefore.includes(c)), callsRemoved: callsBefore.filter((c) => !calls.includes(c)) } } : {}),
      // `calleesLoaded: false` is how the format says "not opened".
      lazy: { calleesLoaded: b.opened },
    };
    graph.scopes[id] = b.scope;
    if (b.change !== 'unchanged') {
      graph.review.changedOperations.push(id);
      if (!graph.review.changedModules.includes(cls)) graph.review.changedModules.push(cls);
    }
  }

  // Entry points. A traced one is drawn with its handler's steps. One that is only listed gets a single step to the
  // changed function it reaches, marked as not opened, so it still shows among that function's callers.
  for (const e of d.entryPoints ?? []) {
    const id = `${e.kind}:${e.label}`;
    const h = built[flowOf(e)];
    const traced = !!e.traced && !!h?.opened;
    const { now, added, removed } = h && traced ? deltaOf(flowOf(e)) : { now: [], added: [], removed: [] };
    const scope = traced
      ? { ...h.scope, id }
      : { id, params: [], steps: (e.reaches ?? []).map((r, i) => ({ id: `s${i + 1}`, kind: 'call', target: r, line: e.line, file: e.file, label: `reaches ${r}`, note: 'The path from this entry point to here is not opened yet.' })) };
    // An entry point shows the examples written for it. Entry points that share a handler each have their own, and
    // one nobody wrote an example for shows none. An example that names no entry point goes to each of them.
    const own = h ? examplesOf({ ...h.f, examples: (h.f.examples ?? []).filter((x) => (exampleEntry.get(x.example) ?? e.label) === e.label) }) : undefined;
    graph.entryPoints[id] = {
      id, kind: e.kind, label: e.label, ...(e.summary ?? h?.f.summary ? { summary: e.summary ?? h.f.summary, summarySource: 'agent' } : {}),
      ...(own ? { examples: own } : {}),
      readOnly: e.kind === 'api' && /^GET\b/.test(e.label), file: e.file, line: e.line,
      effects: now, change: traced ? h.change : 'unchanged', containsChanges: traced ? containsChanges(flowOf(e)) : (e.reaches ?? []).some((r) => containsChanges(r)),
      ...(traced && h.change !== 'unchanged' ? { effectsAdded: added, effectsRemoved: removed } : {}),
      ...(traced && h.changes ? { changes: h.changes } : {}),
      analysis: traced ? 'full' : 'reached',
      ...(e.request ? { request: { ...(e.request.label ? { label: e.request.label } : {}), ...(e.request.onFail ? { onFail: e.request.onFail } : {}), file: e.request.file, line: e.request.line, rules: shapes(e.request.rules, 'rule') } } : {}),
    };
    if (e.request) graph.entryPoints[id].containsChanges = true;
    graph.scopes[id] = scope;
    if (graph.entryPoints[id].containsChanges) graph.review.stats.entryPointsAffected++;
  }

  if (Object.keys(d.tables ?? {}).length) graph.tables = Object.fromEntries(Object.entries(d.tables).map(([name, t]) => [name, { file: t.file, line: t.line, columns: shapes(t.columns, 'column') }]));
  if ((d.notes ?? []).length) {
    graph.notes = d.notes.map((n) => {
      // A note on a handler is a note on its entry point.
      const e = (d.entryPoints ?? []).find((y) => (n.entryPoint ? y.label === n.entryPoint : y.handler === n.function));
      return { kind: n.kind, ...(n.question ? { question: n.question } : {}), text: n.text, where: n.where, ...(e ? { entryPoint: `${e.kind}:${e.label}` } : n.function ? { operation: n.function } : {}) };
    });
  }

  // The changed functions, in the order the code reaches them: each entry point is followed from its handler down,
  // step by step, and a function is listed where it is first met. Entry points the change added come first, then
  // the other traced ones, then the ones that are only listed. A changed function no step calls goes last.
  const reach = (id, seen = new Set()) => {
    const out = new Set();
    for (const [sid, sc] of Object.entries(graph.scopes)) {
      if (!sc.steps.some((s) => s.target === id) || seen.has(sid)) continue;
      seen.add(sid);
      if (graph.entryPoints[sid]) out.add(sid);
      else for (const x of reach(sid, seen)) out.add(x);
    }
    return out;
  };
  // The functions whose side effects changed come first.
  const sideEffectsChanged = (op) => { const dl = graph.operations[op].delta; return dl.effectsAdded.length > 0 || dl.effectsRemoved.length > 0; };
  graph.review.queue = graph.review.changedOperations
    .map((op) => ({ operation: op, reason: sideEffectsChanged(op) ? 'side effects added or removed' : 'steps or code inside changed', reach: reach(op).size }))
    .sort((a, b) => Number(sideEffectsChanged(b.operation)) - Number(sideEffectsChanged(a.operation)));
  // A changed handler is listed too, right before what its entry point reaches. It is drawn as its entry point, so
  // its change stands for that entry point's flow: the first traced one when several entry points share it.
  const changed = new Set(graph.review.changedOperations);
  const met = new Set();
  const inOrder = [];
  const follow = (sid) => {
    for (const s of graph.scopes[sid]?.steps ?? []) {
      if (s.kind !== 'call' || met.has(s.target)) continue;
      met.add(s.target);
      if (changed.has(s.target)) inOrder.push(s.target);
      follow(s.target);
    }
  };
  const handlerOf = new Map((d.entryPoints ?? []).map((e) => [`${e.kind}:${e.label}`, e.handler]));
  const handlerChanges = new Map();
  const place = (e) => (e.analysis !== 'full' ? 2 : e.change === 'added' ? 0 : 1);
  for (const e of Object.values(graph.entryPoints).sort((a, b) => place(a) - place(b))) {
    const hid = handlerOf.get(e.id);
    if (['added', 'modified'].includes(built[hid]?.change) && ![...handlerChanges.values()].includes(hid)) {
      handlerChanges.set(e.id, hid);
      inOrder.push(e.id);
    }
    follow(e.id);
  }
  const at = (id) => (inOrder.includes(id) ? inOrder.indexOf(id) : inOrder.length);
  graph.review.changes = [
    ...graph.review.queue.map((q) => ({ root: q.operation, reach: q.reach })),
    ...[...handlerChanges].map(([eid, hid]) => ({ root: eid, handler: hid, reach: [...handlerOf.values()].filter((x) => x === hid).length })),
  ].sort((a, b) => at(a.root) - at(b.root));

  // Changed files and line counts, from git.
  try {
    for (const row of git(d.repo, ['diff', '--numstat', d.base, d.head]).trim().split('\n').filter(Boolean)) {
      const [a, r, path] = row.split('\t');
      const modules = Object.values(graph.modules).filter((m) => m.file === path).map((m) => m.id);
      graph.source.files.push({ path, added: Number(a) || 0, removed: Number(r) || 0, modules });
      graph.review.stats.linesAdded += Number(a) || 0;
      graph.review.stats.linesRemoved += Number(r) || 0;
    }
  } catch { /* a base or head git can't diff: the file list stays empty */ }
  graph.review.stats.files = graph.source.files.length;

  const entries = Object.values(graph.entryPoints);
  const ops = Object.values(graph.operations);
  graph.lazy = {
    seeds: entries.filter((e) => e.analysis === 'full').map((e) => ({ id: e.id, reason: 'reaches the change' })),
    stats: { entryPointsKnown: entries.length, entryPointsAnalyzed: entries.filter((e) => e.analysis === 'full').length, entryPointsReached: entries.filter((e) => e.analysis !== 'full').length, operationsKnown: ops.length, operationsAnalyzed: ops.filter((o) => o.lazy.calleesLoaded).length },
  };
  return graph;
}
