#!/usr/bin/env node
/**
 * Sets modulegraph up on this machine. Safe to run again: after `git pull`, it is also the update.
 *
 *   node scripts/setup.mjs [--no-skill] [--force-skill]
 *
 * 1. checks Node and git;
 * 2. installs the dependencies and builds the review page;
 * 3. creates your modulegraph home, ~/.modulegraph (MODULEGRAPH_HOME moves it), where reviews are kept. Nothing in
 *    it is part of this repo;
 * 4. installs the module-review skill for agents: ~/.claude/skills/module-review/ (Claude Code, every project) and
 *    ~/.modulegraph/module-review.md (any other agent: point it at that file);
 * 5. checks that the tool starts.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const flags = new Set(process.argv.slice(2));
const home = resolve(process.env.MODULEGRAPH_HOME ?? join(homedir(), '.modulegraph'));
const skillsDir = resolve(process.env.MODULEGRAPH_SKILLS_DIR ?? join(homedir(), '.claude', 'skills'));
const MARKER = '<!-- installed by modulegraph setup: re-run it to update; edits here are overwritten -->';

const step = (n, text) => console.log(`\n[${n}/5] ${text}`);
const fail = (text) => {
  console.error(`\nsetup failed: ${text}`);
  process.exit(1);
};
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: root, stdio: opts.quiet ? 'pipe' : 'inherit', encoding: 'utf8', ...opts });
// npm is a script on Windows (npm.cmd), which needs a shell; the arguments here are fixed, so one command line is safe.
const npm = (line) => spawnSync(`npm ${line}`, { cwd: root, stdio: 'inherit', shell: true });

// 1. Node and git
step(1, 'checking Node and git');
const [major, minor] = process.versions.node.split('.').map(Number);
// Vite 7 (the review page's build) needs Node 20.19+ or 22.12+; Node 21 and 22.0-22.11 are not enough.
if (major < 20 || (major === 20 && minor < 19) || major === 21 || (major === 22 && minor < 12)) {
  fail(`Node ${process.versions.node} is too old: modulegraph needs Node 20.19+ or 22.12+ (22 LTS or newer recommended).`);
}
const gitVersion = run('git', ['--version'], { quiet: true });
if (gitVersion.error?.code === 'ENOENT') fail('git was not found on PATH. Install git and run setup again.');
if (gitVersion.status !== 0) {
  // macOS without the Command Line Tools has a /usr/bin/git that only offers to install them.
  const mac = process.platform === 'darwin' ? ' On macOS, install the Command Line Tools first: xcode-select --install' : '';
  const said = (gitVersion.stderr ?? '').trim().split(/\r?\n/)[0];
  fail(`git did not run (${said || `exit ${gitVersion.status}`}).${mac}`);
}
console.log(`  Node ${process.versions.node}, ${gitVersion.stdout.trim()}`);

// 2. dependencies and the page
step(2, 'installing dependencies and building the review page (a minute or two the first time)');
if (npm('install --no-audit --no-fund').status !== 0) fail('npm install failed (output above).');
if (npm('run build --workspace ui').status !== 0) fail('building the review page failed (output above).');

// 3. modulegraph home
step(3, `creating your modulegraph home: ${home}`);
mkdirSync(join(home, 'reviews'), { recursive: true });
const readme = join(home, 'README.md');
if (!existsSync(readme)) {
  writeFileSync(readme, `# modulegraph home

Private to this machine; not part of the modulegraph repo, and updating modulegraph never touches it.

- \`reviews/\`: one diagram file and one review file per review, kept until the reviewer clicks "done" on the
  review page.
- \`settings.json\` (optional): the model and effort for the agents, when you want to pin them.
- \`module-review.md\`: the review procedure for agents (rewritten by setup).

The modulegraph tool itself: ${root.replace(/\\/g, '/')}
`);
}

// 4. the skill
step(4, 'installing the module-review skill for agents');
const source = readFileSync(join(root, '.claude/skills/module-review/SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
const rootPath = root.replace(/\\/g, '/');
const rendered = source
  .replace(/<!-- modulegraph-path -->[\s\S]*?<!-- \/modulegraph-path -->/g, `\`${rootPath}\``)
  .replace(/^(---\n[\s\S]*?\n---\n)/, `$1\n${MARKER}\n`);
writeFileSync(join(home, 'module-review.md'), rendered);
console.log(`  any agent: ${join(home, 'module-review.md')}`);
if (flags.has('--no-skill')) console.log('  Claude Code skill: skipped (--no-skill)');
else {
  const target = join(skillsDir, 'module-review', 'SKILL.md');
  const ours = !existsSync(target) || readFileSync(target, 'utf8').includes(MARKER);
  if (!ours && !flags.has('--force-skill')) {
    console.log(`  Claude Code skill: ${target} exists and was not installed by modulegraph; left as it is (--force-skill replaces it)`);
  } else {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, rendered);
    console.log(`  Claude Code (every project): ${target}`);
  }
}

// 5. smoke test
step(5, 'checking that the tool starts');
if (!existsSync(join(root, 'ui', 'dist', 'index.html'))) fail('the review page was not built (ui/dist/index.html is missing).');
const kinds = run(process.execPath, [join(root, 'agents', 'mga.mjs'), 'kinds'], { quiet: true });
if (kinds.status !== 0) {
  console.error(`${kinds.stdout ?? ''}${kinds.stderr ?? ''}`);
  fail('`mga kinds` did not run (output above).');
}
console.log('  ok: the review page is built and the tool starts');

console.log(`
modulegraph is ready.

  Ask your agent:   /module-review <PR link, branch or two commits> <anything you want checked>
                    (agents read the code and draw the review; the skill starts only when you name it)
                    Claude Code has the skill in every project; for another agent, point it at
                    ${join(home, 'module-review.md')}
  Check the page:   cd "${root}"   then   npm run check:page   (a made-up demo, in your own Edge or Chrome)
  Update later:     cd "${root}"   then   git pull   and   npm run setup

  Reviews are written to ${join(home, 'reviews')}.
  The tool itself uploads nothing. The agents that read the code are your own coding agent.`);
