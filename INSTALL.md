# Installing modulegraph

Written so a coding agent can do it end to end; a person can follow the same steps. If you are an agent that was
pointed at this file: do steps 1–3, then tell the user what step 5 says.

**Needs:** Node.js 20.19+ or 22.12+ (22 LTS or newer recommended), git, and npm (comes with Node). `gh` (GitHub CLI)
for reviewing a PR by link or number. Windows, macOS and Linux. On macOS, git comes with the Command Line Tools
(`xcode-select --install`) or Homebrew (`brew install git`).

## 1. Get the code

Put it in its own folder, not inside a project and preferably not in a synced folder (OneDrive, Dropbox):

```bash
git clone https://github.com/gokuafrica/modulegraph ~/modulegraph
```

On Windows PowerShell, write `$HOME\modulegraph` instead of `~/modulegraph` (git doesn't expand `~` there).
Already there? Update it instead: `git -C ~/modulegraph pull`.

## 2. Run the setup

```bash
cd ~/modulegraph
npm run setup
```

In Windows PowerShell, `npm` may be refused with "running scripts is disabled on this system". Run
`node scripts/setup.mjs` instead: it is the same thing.

It takes a minute or two the first time and ends with `modulegraph is ready.` It:
- installs the dependencies and builds the review page;
- creates `~/.modulegraph/`, where reviews are kept. It is private to the machine and not part of the repo;
- installs the **module-review** skill for Claude Code in every project (`~/.claude/skills/module-review/`) and
  writes the same procedure to `~/.modulegraph/module-review.md` for other agents;
- checks that the tool starts.

If it fails, the last lines say why. The usual cause is an old Node version.

Re-running it is safe, and `git pull` followed by `npm run setup` is how you update. An existing
`~/.claude/skills/module-review` that setup did not create is left alone (`node scripts/setup.mjs --force-skill`
replaces it); `node scripts/setup.mjs --no-skill` skips the skill entirely.

## 3. Other agents (skip for Claude Code)

Claude Code has the skill as the `/module-review` command. Any other agent needs one line in its standing
instructions. **Ask the user before editing their agent's global instruction file.**

> When I name the module-review skill (for example "module-review PR 123"), follow
> `~/.modulegraph/module-review.md`. Do not use it for a review request that does not name it.

Where that line goes: Codex, `~/.codex/AGENTS.md`; Cursor, a User Rule in its settings; Gemini CLI,
`~/.gemini/GEMINI.md`; others, wherever they read standing instructions. Write the full path, with the home folder
spelled out.

## 4. Check it (optional)

```bash
cd ~/modulegraph
npm run check:page
```

It builds a small made-up review and opens every view of it in a headless browser (your installed Edge or Chrome;
it says "skipped" when there is none). It takes about a minute and ends with `the page checks pass`.

## 5. Using it

- **Name the skill**: `/module-review <PR link>`, `/module-review branch feature/gift-cards in the orders repo`,
  and add anything you want checked, in your own words. The skill is explicit: it starts only when you name it,
  not because you asked for a review. It starts a few agents that read the code and draw the review, and
  gives you a link. This works in a repository of any language, on committed code. How it works:
  [agents/README.md](agents/README.md).
- **Several reviews at once**: start each in its own thread. Each review gets its own link, on its own port.
- **Finished with a review**: click **✓ done** on its page. Its server stops and everything saved for it is
  deleted. Until you do, the server keeps running and the review stays in `~/.modulegraph/reviews/`.

**What stays on your machine.** The tool itself uploads nothing: the reviewed repo is read through git, the review
is a file in `~/.modulegraph/reviews/`, and the review server only accepts connections from this machine. The
agents that read the code are your own coding agent, so the code goes wherever that agent normally sends what it
reads. `gh` is used to look up a PR's commits when you give a PR.

**The reviewed code is never modified.** A review reads it through git only. The one thing it may do in that repo
is `git fetch`, when a commit is missing.

## Uninstalling

Click **✓ done** on any review that is still open (or stop its server with Ctrl+C). Then delete `~/modulegraph`,
`~/.modulegraph` (your reviews and settings) and `~/.claude/skills/module-review`, and remove the line from step 3
if you added it.
