# Agent 5: open one box

The reviewer clicked a box that nobody has read yet. You are given the diagram file and one request. Read only what
the request needs, add it to the diagram file, and change nothing else in it.

Read `FORMAT.md` (next to this file) first. The repo (`R`), base (`B`) and head (`H`) are in the diagram file.

You start in the repo folder. Read code with git, from that folder: `git show H:path`, `git show B:path`,
`git diff B H -- path`, `git grep -n 'name' H`. Don't read the files on disk: the checkout may be on another branch.
Never change anything in the repo.

## "Open this function: X"

1. Find `X` under `functions`: it has `file` and `line`. Read the whole function at head (`git show H:path`).
2. Write its `endLine`, a `summary` and its `steps`, in the order they run.
3. Every function it calls that the file does not list yet: add it under `functions` with only `file` and `line`. It
   stays "not opened".
   - The exception: when `X` turns out to be abstract, a method of an interface, or a few lines that only pass the
     work on to one other function, open what it passes the work on to as well, the same way (for an abstract
     method: the implementation that runs in production; `FORMAT.md`, "An abstract method"). Go on until you reach
     a side effect or code that does more than pass the work on. The reviewer clicked to see what happens there,
     and a box that only points at another unread box does not tell them.
4. If the file has `examples` at the top: for each example that reaches this function, add an entry under the
   function's `examples`: what it is called with, what it returns and which of its steps run, with the same values
   its caller passes (`FORMAT.md`, "Examples"). An example reaches this function when a caller's entry for that
   example lists, in its `runs`, the step that calls it. When a caller calls it at two steps that both run, write an
   entry for each, with `calledBy` and `atStep`.
5. If the function's own code differs between base and head (`git diff B H -- path`), set `change` and write
   `before` from the base code.

## "Trace this entry point: L"

1. Find the entry point with that label. Read its handler and every function between it and the changed function it
   `reaches`, at head.
2. Write `endLine`, `summary` and `steps` for each function you read, and set `"traced": true` on the entry point.
3. Functions you did not read stay listed without `steps`.
4. When the entry point has `runsAs`, its handler's steps stay as the parent's code reads; list the functions its
   class replaces (`FORMAT.md`, "An entry point that runs as a subclass").

## Kinds

Use only the listed kinds of side effect (`node <this folder>/mga.mjs kinds`). If none fits, propose one in the
file's `proposedKinds` (`FORMAT.md`, "Kinds"); never pick the closest.

## Then

Run `node <this folder>/mga.mjs build --diagram <file> --name <id>` (the id is the file name without
`.diagram.json`) and fix what it reports. Reply with one line saying what you added.
