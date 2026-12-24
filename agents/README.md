# How a review is made

The review is written by agents that read the code. It works for any language an agent can read, and needs no
setup for the repo being reviewed.

**What it shows.** A business-logic change is reached from an entry point: an API route, a message consumer, a
cron, a job. For a PR or a branch the review shows which entry points reach the changed code, the path of functions
from each one down to the change, and what the changed code does before and now. Each traced entry point has one or
two made-up examples that can be followed step by step, and the review has a few short notes: answers to what the
reviewer asked, what to check before approving, and what the change does that a diagram cannot show. Anything no
agent has read is drawn as "not opened"; a click on it starts an agent that reads just that.

**How to run one.** Name the `module-review` skill, then say what to review (a PR link or number, a branch, or two
commits; a repo's name if it is not the one you are in) and anything you want checked, in your own words. In
Claude Code:

```
/module-review https://github.com/acme/orders/pull/123 does a retry create a second order?
/module-review branch feature/gift-cards in the orders repo
```

The skill is explicit: it starts only when you name it, never on its own because you asked for a review. It sends
the agent to [REVIEW.md](REVIEW.md), which is the procedure. Nothing in the reviewed repo is changed.

## The agents

Each is a fresh agent with one instruction file and one narrow job.

| Agent | File | Job |
|---|---|---|
| Entry points | [ENTRY-POINTS.md](ENTRY-POINTS.md) | Finds which entry points reach the changed functions and starts the diagram file. Or says "not a code path PR". |
| Diagram | [DIAGRAM.md](DIAGRAM.md) | Traces up to three entry points: reads the path and the changed functions on both sides, writes steps and descriptions, changed request rules and table columns. |
| Examples | [EXAMPLES.md](EXAMPLES.md) | Writes the examples and follows each through every function that has steps. May correct a step its example proves wrong. |
| Notes | [NOTES.md](NOTES.md) | Reads the whole diff and what the reviewer said, and writes the review notes. |
| Drill-in | [DRILL-IN.md](DRILL-IN.md) | Started by a click on a "not opened" box: reads that one function and adds it. |

## The other files

- [FORMAT.md](FORMAT.md): the diagram file the agents write (`~/.modulegraph/reviews/<id>.diagram.json`).
- [kinds.json](kinds.json): the kinds of side effect and entry point, with their meanings. An agent may propose a
  new one; the reviewer approves or rejects it on the review page.
- `fill.mjs`: the build. Turns the diagram file into the review file the page reads. It copies source and line
  diffs from git and adds up side effects; it reads no code for meaning, and rejects a diagram file that cannot be
  right.
- `mga.mjs`: the commands.

```bash
node agents/mga.mjs build --diagram <file> --name <id>   # check the diagram file and build the review
node agents/mga.mjs serve <id> [--port 5199] [--open]    # serve the review page; a click starts the drill-in agent
node agents/mga.mjs kinds [approve|reject <name>]        # proposed block types
```

Several reviews can be open at once: when the port is taken, `serve` uses the next free one and prints the link.
The page's **✓ done** button stops that review's server and deletes everything saved for it.

`MODULEGRAPH_HOME=<folder>` in front of a command uses another home than `~/.modulegraph`.

## Checking the page

```bash
npm run check:page                    # the made-up demo review in agents/checks/demo
npm run check:page -- <id> [<id> …]   # reviews already built in your modulegraph home
```

`checks/page-check.mjs` serves the review and opens it in a headless browser (the installed Edge or Chrome; it
skips when there is none; in CI that is a failure). It checks that every view opens with no page error and no box taller than its room,
that text fits at two window widths with boxes selected and the menus open, and that the zoom stays where it was
put. It runs the same on Windows, macOS and Linux. The demo is two source states of a tiny made-up service, as
plain files, and a diagram file for the change between them; the check turns them into a throwaway git repo.
Run it after changing the page, `fill.mjs` or `mga.mjs`.

## Settings (`~/.modulegraph/settings.json`)

- `"agent"`: the program a drill-in click starts, as a list of arguments. Without it, Claude Code is started with
  permission to read the repo with git, edit files and run modulegraph's own commands; its instructions tell it to
  edit only the diagram file.
- `"model"`, `"effort"`: pin the model and effort of every agent of a review. Without them, every agent uses the
  model and effort of the session that was asked to do the review.

The page is in `ui/`; after changing it, `npm run build --workspace ui`. `schema/modulegraph.ts` holds the types of
the review file the build writes and the page reads.
