# The records

Every change leaves a record, and the record is yours to read. [greenline
keeps your records outside the code's repository, in a folder of your own,
and never in a commit of your code.]{claim: The records live outside the code's repository and never in a commit of the code}
Your repository holds one settings file, `.greenline.json`, beside the files
the install wrote; everything a change writes about itself goes to its
records folder and is saved there with `greenline save`.

## Where they live

All of greenline's records on your machine sit in one greenline home,
`~/.greenline/`. Set `GREENLINE_HOME` to move it; a home inside a code
repository is refused.

```text
~/.greenline/settings.json                    your own settings: a default, and an entry per codebase where it differs
~/.greenline/stores/<project>-<signature>/repo.git   the records' history, one store per codebase
~/.greenline/stores/<project>-<signature>/records/   one records folder per checkout of the code
~/.greenline/stores/<project>-<signature>/local/     the working files, the sessions and the indexes; never sent anywhere
```

Every checkout of one codebase on your machine shares its store, found by
the pair `.greenline.json` names: an id drawn at your first `greenline
init`, and the signature built from it. Each checkout writes in a records
folder of its own, `records/<checkout>/`. Inside it:

```text
ledger/<id>.md               the change's record, one per change
ledger/<id>/                 what the record cites: reports, briefs, check facts, skill loads, the frame map
ledger/discussions/<id>.md   a discussion's record, and its folder beside it
ledger/receipts/             the garden connector's receipts, while you have it enabled
plans/<id>/                  a plan's documents and tickets.md, named by the planning change's id
visuals/                     the durable pictures, the atlas, the map and the documents' index
DECISIONS.md                 the decisions book: your lasting choices and root statements
policy-changes.json          the latest inspector save of each file
```

You never need the path by heart. `greenline status` opens with it, whole,
on its first line, and so does every session's start:

```text
greenline: the records folder is /Users/you/.greenline/stores/shop-3f9a1c2b7d40/records/shop-k3x9; every record is written there by its path in it, such as ledger/<id>.md, and greenline save saves it.
working files: /Users/you/.greenline/stores/shop-3f9a1c2b7d40/local/work/<id>/, one folder for each change by its id, never committed.
ids: a change's id here is <date>-<slug>-k3x9, its date, a slug and this checkout's four characters, named so at the proposal.
```

`greenline status --json` carries the same as `recordsFolder` and
`localFolder`. A change's id ends in the four characters of this checkout's
name, such as `2026-11-06-retry-deadline-k3x9`, so two checkouts never draw
the same id. `status --change`, `check`, `brief`, `tidy`, `picture keep`,
`research report`, `check interface`, `connectors call` and `show` take any
prefix only one record starts with; `greenline open` takes the whole id.

The working files, a change's scratch and each fresh agent's, stand in the
store's `local/work/<id>/`. They are never saved and never sent, and
`greenline tidy` removes a finished change's.

## Saving

The agent writes every line of a record with its own tools, and greenline
commits what was written. `greenline save` commits every file the records
folder changed, each changed record checked first, and prints what it
saved:

```text
saved 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b on twin/feature-x in /Users/you/.greenline/stores/shop-3f9a1c2b7d40/records/shop-k3x9: ledger/2026-11-06-retry-deadline-k3x9.md
```

A save that a record's form or its facts refuse exits 2 with one line,
what is wrong first and the rule last, `...; done-checks, greenline's
writer`, and commits nothing: a record set `done` over a red check, a
state or a yes your messages do not hold, a stop without your words, or an
edit of a finished record. The agent corrects the record and saves again.

While the folder holds unsaved edits, the status says so on its own line,
`unsaved: the records folder differs from its last save in 2 files, ...;
run greenline save to save them`. A session's end saves what is left with
`greenline save --snapshot`, which keeps a record whose checks fail at its
last good save. A stop takes one more file: the code's uncommitted edits
you were shown, such as tests before their review, kept as the stop's
`shown.patch` in the change's folder, so a resume elsewhere has them. The
stop's save is what any branch and any clone of the store find it by: on
main, or in a second clone of the code on this machine, the status names
the stopped change from its twin, and each turn's start names it with what
it waits on you for. While a session's start is still laying a records
folder, the hooks read the records as last saved, so no save is asked of a
record the stop saved.

Only greenline's writer commits in the store. The store's own git hooks
refuse any commit or branch move that is not the writer's, so a record's
history is the writer's alone.

## The twins

The records follow the code's branch. Each branch of the code has a twin in
the store: `main` for the default branch, `twin/<branch>` for any other.
When you switch branches, the records folder switches to that branch's
twin at the next command, so a change on a feature branch keeps its record
on the feature's twin and nowhere else.

A new branch's twin starts where the branch does. A branch made from the
default branch, with no commit of its own yet, starts its twin from the
store's `main`, so its records begin from what the team holds and no other
change's record rides along, whatever branch you came from; records you
wrote and did not save come with you. A branch made from another branch
starts its twin from the twin your records are on, the branch you came
from, with its records.

The folder is saved on its twin before it switches. Where that save is
refused, as for a record that does not parse, the folder stays where it
is, and the status and each turn's start say so and why until the record
is corrected and saved:

```text
twin: the records folder stays on twin/feature-x and does not move to main, since its save before the switch was refused: the change record '2026-11-06-retry-deadline-k3x9' does not parse: ...; once that save passes, greenline save commits on twin/feature-x and the folder follows the code's branch.
```

A checkout with no branch, a detached HEAD, writes on a twin of its own,
`detached/<checkout>`. So does a second checkout of the same branch on
your machine, such as a second clone or a worktree on the branch another
checkout holds: it reads the branch's records as last saved, saves on its
own twin, and its status says so:

```text
twin: this checkout's records are on its own twin detached/shop-p7q2, since the checkout at /Users/you/work/shop holds twin/feature-x, the twin of this branch; greenline save commits here.
```

Its saves rejoin the branch's twin once the other checkout lets go of it.
A checkout you delete loses nothing: the next command in a checkout that
remains saves what the deleted one left, joins its saves to the branch's
twin, and names any file it could not save under `released:`. Where both
changed one record apart, its twin stays, and a checkout on the branch
names the pair and settles it, as [Settling a pair](#settling-a-pair) shows.

## Bindings: a commit and its record

A code commit and the record it was made under are tied by a binding.
While a change is open on your branch, every commit, yours or the agent's,
gets three trailers at the end of its message:

```text
Greenline-Agent: claude-code/claude-opus-4-5
Greenline-Record: 9c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d
Greenline-Change: 2026-11-06-retry-deadline-k3x9
```

`Greenline-Record` names the record's commit in the store at the moment
the code commit was made. The binding never stops a commit: where it
cannot run, the commit goes through and the next command binds it late.
Seen from the code, a commit is bound, late, raw (no binding ties it, and
that is allowed) or loose (its record's commit has not reached this store
yet). A commit this checkout did not make, such as one a pull brought, is
only a guess, which counts for nothing until it is bound by hand: `greenline
bind <commit> --change <id>`.

`greenline bindings --check` proves every binding and writes no binding
line: it reads the lines from the store's twins, lays its local index again
from them, and checks for each bound commit that the code's tree is the
one its record's line named. It exits 1 and names each fault.

## The landing

A change lands when the code's default branch takes its commits, by a
merge, a rebase or a squash. greenline finds the landing at the next
command, by the commits, the change's id in a message, the tree or the
patch, and merges the change's twins into the store's `main`, with one
`landed` line naming the commit. The status says it:

```text
landed: change 2026-11-06-retry-deadline-k3x9 landed on main at 6594a00, found by its own commits there
```

Where greenline does not find it, a landing made by hand perhaps, tell the
agent which commit landed the change, and it runs `greenline land <commit>
--change <id>` on your word. A landed change whose twin gained saves later,
or whose landing commit the default branch no longer holds, is named on a
`landed:` line with the step that settles it; `greenline land` on your word
lands it again.

A change that commits no code, a picture, a map or a decision kept on its
own, has nothing for the code's branch to take, so the save that sets it
`done` lands its twin into the store's `main` itself, with a `landed` line
that names no commit, and the save and the status say it:

```text
landed: change 2026-11-28-loan-picture-k3x9 made no code commit, so its records landed on the artifacts' main at the save that set it done
```

A change with code commits keeps its records on its twin until its code
lands, and the status's `landing:` line says they wait on that landing.
Where a records-only change's branch was made from another branch, so its
twin also holds the record of such a change, or its branch holds code the
default branch lacks, its records wait for that landing too, named on the
same line, and reach `main` with it. On the default branch, the status
names each done change on another branch whose records have not landed,
and each turn's start says it too:

```text
done on other branches, not landed: 2026-11-30-find-by-year-k3x9 on greenline/2026-11-30-find-by-year-k3x9, its records wait on its code's landing to reach the artifacts' main
```

It names each change still open on another branch the same way, such as
one a deleted second clone left there:

```text
open on other branches: 2026-12-02-find-by-year-k3x9 on greenline/2026-12-02-find-by-year-k3x9, its record saved on that branch's twin; it resumes on greenline/2026-12-02-find-by-year-k3x9, switched to first
```

While a second clone on this machine still holds the branch, the record as
that clone holds it decides, open or done, never a stop it moved past, and
the line names its folder rather than a switch to the branch:

```text
open on other branches: 2026-12-02-find-by-year-k3x9 on greenline/2026-12-02-find-by-year-k3x9, open in the clone at /work/shelf-2, which holds greenline/2026-12-02-find-by-year-k3x9; it goes on in that clone
```

## Settling a pair

Two twins merge as the code merges. A page greenline can draw again, an
atlas page, the map, a journey, a document's entry or an interface home's
entry, takes the landing side's version and is marked to be drawn again.
Where both changed an authored file apart, a record or the decisions book,
greenline does not choose: the twins are left unmerged and the status
names the file, the command that prints the other side's text and the
step:

```text
twin: twin/feature-x and main are left unmerged: both changed ledger/2026-11-06-retry-deadline-k3x9.md; git --git-dir "/Users/you/.greenline/stores/shop-3f9a1c2b7d40/repo.git" show main:ledger/2026-11-06-retry-deadline-k3x9.md prints main's text; ...
```

To settle it, the agent writes the file in this checkout's records folder
as it should stand, saves it, and runs `greenline settle <file>`. The text
this checkout saved stands for that file; the other side's text stays in
the merge's history, and the command prints how to read it. An ordinary
save settles nothing.

## A personal install

On a team's repository where you alone use greenline, `greenline init
--personal` installs the same practice without tracking a file: each file
it writes is untracked, named in the clone's own exclude file, and never
committed or sent. Claude Code reads the block from
`.claude/rules/greenline.md` and its hooks from
`.claude/settings.local.json`, so a team's own `AGENTS.md` and
`.claude/settings.json` are untouched. Codex is installed only where the
repository tracks neither its `AGENTS.md` nor `.codex/hooks.json`; a harness
whose install would touch a tracked file is left out and named. The status
says `install: personal` on a line of its own, commits carry no trailer,
and the bindings are kept in the store alone. A `Greenline-` line typed
into a commit's or a merge's message, by you or by the agent, is taken out
by the commit hook, which says so in one line; a message typed in the
editor under `--no-verify`, which skips that hook, keeps it.

When the team takes greenline up, `greenline init --team` turns your
install into the team's: it writes the team's files and takes the personal
ones out. It commits nothing; you commit what it names and open the pull
request. It names each file it wrote, `update` for one the repository
already tracks, and then, by folder with their counts, the installed files
it left as they were that `git status` now lists, so the list holds every
file the commit takes.

## What greenline does not do

[No scan reads a record for secrets.]{claim: No scan reads a record for secrets}
The agent writes into a record what the work needs, and a key pasted into
a conversation can end up there. Keep secrets out of the work you
describe, and where one was written by mistake, see
[sharing](./sharing.md#a-secret-written-by-mistake) for how a twin is
rewritten without it.

An agent's session runs as you: with your files, your git and your
logins. greenline refuses some acts to an agent, the owner's acts on
[the sharing page](./sharing.md) among them, but it does not stand between
you and your own agent.

## Taking greenline out

`greenline remove` takes the practice out of the project: the files the
install lists, the block, `.greenline.json`, greenline's entries in each
harness's settings and the git hooks' registration. A file you edited is
listed and left. The records stay in your greenline home, and `remove`
prints where. `greenline unpair` takes the pair out of `.greenline.json`
alone, for a template that should ship without one, so the first
`greenline init` in a copy draws its own.

Next: [sharing and other people](./sharing.md).
