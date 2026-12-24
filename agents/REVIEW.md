# Reviewing a change with modulegraph

For the agent the user is talking to. The diagram is written by agents.

What the review shows: a business-logic change is reached from an entry point (an API route, a message consumer, a
cron, a job). The reviewer sees the path from each entry point to the change, and what the changed code does before
and after, with one or two examples and a few short notes. Anything no agent has read is a "not opened" box; a
click on it starts an agent that reads just that.

`M` is the modulegraph folder, `G` is `node M/agents/mga.mjs`.

**You run the review; you do not write the diagram.** Each step below that says "start an agent" means a fresh
agent with one instruction file and nothing else to do. One agent asked to do all of it gets things wrong.

## What you need from the user

- **What to review:** a PR (link or number), a branch, or two commits. The review reads committed code only: for
  work that is not committed yet, ask the user to commit it first.
- **Which repo:** a PR link names it; the user may also give a repo's name or folder, and with neither it is the
  repo of the folder you are in. Find its checkout on this machine; ask only if you cannot find it.
- **Anything they said about the change:** what they want checked, what worries them, background, instructions, or
  their review comments on an earlier round, however vague. Keep their words. Do not ask for this and do not ask
  them to make it clearer; use it when it is there.

## Rules for you and for every agent you start

- **The review never changes the reviewed repo.** No checkout, stash, merge or edit in it. Code is read with
  `git -C <repo> show <commit>:<path>`, `git diff`, `git grep`, `git ls-tree`, `git log`. The one thing you may do
  yourself is `git fetch`, when a commit is missing; it changes no working file.
- **Agents use no credentials and contact no remote.** Only you look a PR up.
- **Never edit an agent's diagram file to fix it.** Ask the agent that wrote it, or fix the instructions.
- **Never approve a proposed block type yourself.** That is the user's decision.

Say these to each agent you start, together with the paths it needs.

The user may also ask you for things that are not the review: to resolve the PR's conflicts, to make the changes
their review comments ask for, to push. That is your ordinary work with the user, done the way you would do it
without modulegraph, in your own checkout of the branch. The review agents take no part in it. When the code has
changed, run the review again (see "Afterwards").

## Steps

1. **Work out the two commits.**
   - *A PR:* `gh pr view <n> --repo <owner/repo> --json title,baseRefName,headRefOid,mergeable` gives the title, the
     target branch and the head commit. Check the head commit is in the checkout (`git cat-file -t <commit>`);
     fetch only if it is not.
   - *A branch:* the head is its tip; the target is the repo's default branch.
   - *The base* is where the change left the target branch: `git merge-base <target> <head>`. Use the target's
     tip as you have it locally; `gh api repos/<owner/repo>/branches/<target> --jq .commit.sha` tells you
     whether that is still current.
   - *A branch built on another branch.* Look at `git log --oneline <base>..<head>`. If its first commits belong
     to another change that has merged since, the base is the commit before this change's own first commit, so the
     diagram shows only this change. Tell the user you did that.
   - *An old PR:* when it has conflicts, or the target has moved on in the files it touches, also note the
     target's name and current commit for the notes agent (step 6).
   - Pick a short id, such as `pr-123`. The diagram file is `~/.modulegraph/reviews/<id>.diagram.json`. If that
     file is already there and is not an earlier run of this same review, pick another id: another thread may be
     reviewing another change at the same time.
2. **Model and effort.** Every agent of a review, the one a click starts included, runs with the model and effort
   you are running with yourself: what the user picked for this session. Not a cheaper one, not a stronger one.
   - *Your model* is named in your own instructions.
   - *Your effort:* Claude Code puts it in the environment as `CLAUDE_EFFORT` (`echo $CLAUDE_EFFORT`; in
     PowerShell `$env:CLAUDE_EFFORT`). If you cannot tell, leave the effort out and tell the user you did.
   - Name both each time you start an agent (steps 3 to 6) and when you start the server (step 7), in the form
     each takes: a subagent usually takes the model's short family name, `G serve --model` takes the full id.
     Left out, an agent may run with another model.
   - If `~/.modulegraph/settings.json` has `"model"` or `"effort"`, those win: use them for every agent instead.
3. **Start one agent with `M/agents/ENTRY-POINTS.md`.** Give it the repo, base, head, the diagram file path, the id,
   and the PR's title when there is a PR (without it the agent can only use the last commit's subject). If it
   reports "not a code path PR", tell the user that and stop.
4. **Start a second, fresh agent with `M/agents/DIAGRAM.md`.** Give it the diagram file path and the id.
5. **Start a third, fresh agent with `M/agents/EXAMPLES.md`.** Give it the diagram file path and the id. It writes
   the examples and follows them through the steps, and corrects steps its examples prove wrong. Pass every
   correction it lists on to the user.
6. **Start a fourth, fresh agent with `M/agents/NOTES.md`.** Give it the diagram file path and the id, what the
   user said about the change (word for word), and the target branch's name and current commit if the PR is behind
   it. It reads the whole diff and writes a few short notes: answers to what the user asked, what to check before
   approving, and what the change does that the diagram does not show.
7. **Show it:** `G build --diagram <file> --name <id>`, then `G serve <id> --open --model <model> --effort <effort>`
   with your own model and effort (keep it running in the background; a pin in the settings wins over these flags).
   Give the user the link it prints: several reviews can be open at once, each on its own port, so when 5199 is
   taken the server uses the next free one. Say in two sentences what the change does, and repeat the answers to
   what they asked and the notes marked "concern".
8. **Proposed block types.** If the build says a proposed block type is waiting, tell the user its name and what it
   means. They approve or reject it on the review page, or tell you and you run `G kinds approve <name>` or
   `G kinds reject <name>`.

## Afterwards

- **The user says something shown is wrong:** ask the agent that wrote it to correct it and say what the user
  saw (start a fresh one with the same instruction file if you cannot reach it). If a step is added or removed,
  ask the examples agent to correct its `runs` in that function. Do not rewrite the diagram file yourself.

- **The code changed** (the user pushed fixes, or the target branch was merged in): run the review again from
  step 1 with the new commits, under the same id. Give the notes agent the user's review comments as what the user
  said; it answers whether the code now does what each asked.
- **Restart `G serve`** after modulegraph's own code changed: a running server builds the review again
  each time the page is loaded, with the build code it loaded at start.
- **When the user is done with the review**, they click **✓ done** on the review page: the server stops and
  everything saved for the review is deleted. Until then keep the server running, however long the review takes.
  If they tell you they are done instead of clicking it, stop the server and delete this review's two files,
  `<id>.diagram.json` and `<id>.json`, from `~/.modulegraph/reviews/`. Touch no other review's files.

## Settings (`~/.modulegraph/settings.json`)

- `"agent"`: the program a drill-in click starts, as a list of arguments (`["claude", "-p", "{prompt}", …]`). Without
  it, Claude Code is started with permission to read the repo with git, edit the diagram file and run the build (the
  list is at the top of `mga.mjs`).
- `"model"`, `"effort"`: pin the model and effort of every agent of a review, whatever the session uses.
