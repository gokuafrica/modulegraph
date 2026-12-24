# Instructions for coding agents

This repo is **modulegraph**: module-level code review. People review a change as an interactive diagram that
agents write from the code.

**Before changing anything in this repo, read [ALIGNMENT.md](ALIGNMENT.md) in full**, and again after a compact
or in a new session. It holds the goal, how we work on the tool, what was decided and where it stands, and its
first section says what may be added to it. Using the tool (installing it, running a review) does not need it.

- **Asked to install or set up modulegraph?** Follow [INSTALL.md](INSTALL.md) (in short: clone, `npm run setup`).
- **Asked by name for the module-review skill** (`/module-review <PR link, branch or two commits> <anything to
  check>`)? Follow [.claude/skills/module-review/SKILL.md](.claude/skills/module-review/SKILL.md). The skill is
  explicit: it is not started for a review request that does not name it. It is plain Markdown and works
  for any agent (setup installs it for Claude Code in every project, and writes it to
  `~/.modulegraph/module-review.md` for others). It sends you to [agents/REVIEW.md](agents/REVIEW.md): you work
  out the two commits, start four agents one after the other (entry points, diagram, examples, notes), and serve
  the review page. [agents/README.md](agents/README.md) describes the parts.
- **Never modify the code being reviewed.** Agents read it through git only.
- **Changing the tool** (`agents/`, and the page in `ui/`): there is no checking agent, so a mistake in a
  drawing is fixed in the build (`agents/fill.mjs`), the page, or an instruction file, never by editing a diagram
  file. Samples in the instruction files must be about something made up. After a change, run
  `npm run build --workspace ui` and then `npm run check:page` (the made-up demo in a headless browser: every view
  opens, text fits, the zoom stays put); `npm run check:page -- <id> …` does the same for reviews you have built.
  `npm test` runs the type check and the page check together.
- **Windows and macOS, always both.** Whatever you change must work on both, whichever one you are on, and is
  written for both in the same change: paths through `node:path` and `os.homedir()`, forward slashes in any path
  an agent or a shell will read, programs started without a shell (a `.cmd` file on Windows needs one: see
  `startAgent` in `agents/mga.mjs`), no shell-only commands, line endings split with `/\r?\n/`. A check that only
  runs on one of them is not finished.
