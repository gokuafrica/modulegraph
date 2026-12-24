---
name: module-review
description: "Module-level review of a PR or branch as an interactive diagram. Agents read the code and draw, for each entry point (API route, message consumer, cron, job), the path of functions down to the change, what the changed code does before and now, one or two examples, and a few short review notes. Never edits the reviewed code."
argument-hint: "<PR link or number | branch | two commits> [repo] [anything you want checked]"
disable-model-invocation: true
---

# Module-level review

Plain Markdown: any coding agent can follow it, not only Claude Code.

A business-logic change always starts at an entry point. The review shows the whole path from each entry point to
the change and what the change does on it, so the reviewer can understand it without reading the diff first. The
diagram is written by agents that read the code in small steps; you run them.

## When to use it

Only when the user named this skill: `/module-review …` in Claude Code, or "module-review" in words in an agent
that has no such command. A request to review a change that does not name the skill is not a request for it: do
that review the ordinary way, and do not offer or start this one.

## Where things are

- **modulegraph** is installed at <!-- modulegraph-path -->the root of this repository (the modulegraph checkout)<!-- /modulegraph-path -->.
- **The procedure** is `agents/REVIEW.md` in that folder. Read it now and follow it from start to end: it says how
  to work out the two commits, which agents to start in which order, what to give each, and how to show the
  result.
- **Reviews** are written to `~/.modulegraph/reviews/`: `<id>.diagram.json` (what the agents write) and
  `<id>.json` (what the page reads). Settings are in `~/.modulegraph/settings.json`.
- Not set up yet (no `node_modules`, or the page does not load)? Run `npm run setup` in the modulegraph folder once.

## What to take from the user's request

Everything the user wrote with the skill's name is the request. It has up to three parts, in any order:

- **What to review:** a PR link or number, a branch name, or two commits. Committed code only. If none is there,
  ask what to review, and nothing else.
- **Which repo:** a PR link names it. Otherwise the user may give a repo's name or folder; with neither, it is
  the repo of the folder you are in. Find its checkout on this machine, and ask only if you cannot find it.
- **Everything else:** questions, worries, background, instructions, or review comments on an earlier round,
  however vague. Keep their words and do not ask the user to make them clearer; `REVIEW.md` says which agent gets
  them. There may be none.

## Hard rules

- **The review never modifies the reviewed code.** No checkout, stash, merge or edit in that repo by you or by any
  agent you start for the review. It is read through git. Changes the user asks you to make to the code are
  separate, ordinary work; afterwards, run the review again.
- **You run the review; you do not write the diagram.** Start each agent `REVIEW.md` names as a fresh agent with
  its one instruction file. Do not do their work yourself in one go, and do not edit their diagram file.
- **Never approve a proposed block type yourself.** Tell the user; they decide.
- **An infra, config or YAML-only change is not a code path change.** Say so and stop.
