# modulegraph: review modules, not lines

A business-logic change always starts at an entry point: an API route, a message consumer, a cron, a job. If you
can see the whole path from the entry point down to the change, and what the change does on that path, the change
makes sense. modulegraph shows a PR or a branch that way, as an interactive diagram that agents write from the
code.

You name the `module-review` skill in your coding agent and say what to review:

```
/module-review https://github.com/acme/orders/pull/123 does a retry create a second order?
```

A few agents read the code, each with one narrow job, and you get a link to the review page.

## What the review shows

- **Which entry points reach the changed code,** existing ones included. Up to three are traced at first; the
  others are listed and open on a click.
- **The path from each entry point to the change,** as a numbered chain of steps: calls, side effects (database,
  Kafka, HTTP, queue, outbox, events, metrics, logs, cache, file storage), early returns and errors. An `if` is a
  flowchart check with yes and no arrows; a try is a box with a "fails" arrow to its catch; steps that commit
  together sit in one transaction box.
- **Before and Now** on everything the change touched: new, removed and changed steps and checks, a call that
  moved, and the code diff of each changed function.
- **One or two made-up examples per entry point,** which you can follow step by step: what goes in, what comes
  out, which steps run.
- **A few short review notes:** answers to what you asked, what to check before approving, and what changed that
  a diagram cannot show.
- **"Not opened" boxes** for everything no agent has read. A click starts an agent that reads just that one.

The bar it is held to: accurate for what the agents have read. Nothing is guessed, and what was not read says so.

It works on committed code in a repository of any language an agent can read. A change that is only
infrastructure, configuration or YAML has no code path, and the review says so and stops.

**The reviewed code is never modified.** It is read through git only.

## Install

Needs Node.js 20.19+ or 22.12+, git, and a coding agent (Claude Code has the skill as a command; any other agent
can follow the same procedure). `gh` for reviewing PRs by link or number. Windows, macOS and Linux.

```bash
git clone https://github.com/gokuafrica/modulegraph ~/modulegraph
```

```bash
cd ~/modulegraph
npm run setup
```

[INSTALL.md](INSTALL.md) has every step, written so that an agent can do it for you.

## Use it

- `/module-review <PR link or number>`, `/module-review branch feature/gift-cards in the orders repo`, or two
  commits. Add anything you want checked, in your own words.
- The skill is explicit: it starts only when you name it, never because you asked for a review.
- Several reviews can be open at once, each in its own thread, on its own link.
- Click **✓ done** on the page when you have finished. The review's server stops and everything saved for it is
  deleted.
- When the code changes, run the review again.

## How it works

Five agents, each a fresh agent with one instruction file in [agents/](agents/README.md):

| Agent | Job |
|---|---|
| Entry points | Finds which entry points reach the changed functions. |
| Diagram | Traces up to three of them and writes the steps and descriptions, before and now. |
| Examples | Writes the examples and follows each through the steps. |
| Notes | Reads the whole diff and what you asked, and writes the review notes. |
| Drill-in | Started by a click on a "not opened" box: reads that one function. |

They write one diagram file. A small build (`agents/fill.mjs`) checks it, adds source and diffs from git, and
writes the review file that the page (`ui/`) reads. The build reads no code for meaning: what the diagram says
comes from the agents, and a diagram file that cannot be right is rejected.

## Layout

| Path | What it is |
|---|---|
| `agents/` | The instruction files, the diagram file's format, the build, the server, the page check and its made-up demo. |
| `ui/` | The review page. |
| `schema/modulegraph.ts` | The types of the review file. |
| `.claude/skills/module-review/` | The skill. Setup installs it. |
| `scripts/setup.mjs` | `npm run setup`. |
| `ALIGNMENT.md` | For whoever works on the tool: the goal, the rules, how it works, where it stands. Read it first. |

## Working on the tool

Read [ALIGNMENT.md](ALIGNMENT.md) first, then [AGENTS.md](AGENTS.md).

```bash
npm run check
```

```bash
npm run check:page
```

The first checks types. The second builds a small made-up review and opens every view of it in a headless
browser (your installed Edge or Chrome). `npm test` runs both.

## Limits

- Committed code only.
- The diagram is as good as the agents' reading. What they have not read is marked; what they have read can
  still be wrong, and the page says which parts an agent wrote.
- So far it has been used on TypeScript services. [ALIGNMENT.md](ALIGNMENT.md) lists what has and has not been
  seen in a real run, and the known weak spots.
- A local tool: no accounts, and the review server accepts connections from this machine only.

MIT license.
