# Quickstart

Install greenline in a Git repository, then describe the work to your agent.
You need no account, no key and no service.

## Install

greenline 0.3.1 is on npm and needs Node.js 24 or newer. In a Git repository:

```bash
npx greenline@0.3.1 init --targets codex,claude-code
```

The git hooks init registers run `greenline` from the `PATH`, so install it
there too, `npm install --global greenline@0.3.1`; while it is missing they
let every commit through, and `greenline status` says so. The source of
the tool and the skills is public at https://github.com/fern-works/greenline
under the MIT licence.

At an interactive terminal, `greenline init` asks which harness trees to
install: choose Codex, Claude Code, or both. `--targets codex,claude-code`
answers from a script, and `--yes` accepts both harnesses. Run in a
directory that is no Git repository, init first asks whether to run
`git init` there, and the answer is yours: `--yes` answers yes, and a no
stops init with nothing written. Where no terminal answers, init refuses
with GL0105, and an agent offers you `git init` and waits for your word
before it runs `greenline init --yes`.

Init writes one settings file, `.greenline.json`, at the root of the
repository, installs the default skill roster, adds a shared managed
instruction block to AGENTS.md and CLAUDE.md, writes the adapter of each
harness the repository shows, and registers its git hooks in the clone's
own git configuration, which no commit carries. It creates your records'
store in your greenline home, `~/.greenline/`, and this checkout's records
folder there ([the records](./records.md)). It reads the project's own
files for the commands that run its checks, a package script, a make
target, a Cargo, Python or Go project, writes the ones it finds into the
settings' `checks` and prints them: a proposal your agent confirms or
corrects in the first change. It asks nothing else.
[The pipeline](./pipeline.md#the-hooks-the-promises-held) says what the
hooks and the adapters do.

Codex loads a project's own hooks only once you trust the project's
`.codex` layer and its hooks, which Codex asks the first time you use it
there. Until then the Codex adapter's event hooks do not run: no status
reaches the agent at a request, so it reads `greenline status` itself, and
no write is refused. Trust the project when Codex asks, and the event hooks
start then.

To use greenline alone on a team's repository without tracking a file, run
`greenline init --personal` instead: every file it writes stays untracked,
and `greenline init --team` turns it into the team's install later
([a personal install](./records.md#a-personal-install)).

Two skills are extras that install only on request: product-description,
with a large set of support files, and interface-catalog, the catalog of
design directions the agent deals from when a change touches an interface
([the catalog](./interface-catalog.md)); the visual skills, diagram-design,
architecture-map and anatomy, are defaults. Where init finds an interface
(a web app, a site, a native or cross-platform app), it writes its roots
into the settings and offers the design home
([the interface practice](./interface.md)). Include one by name in
`.greenline.json`'s `skills.include` list, then run `greenline sync`; init
and sync refuse unknown names in either list before writing. Explicit
`skills.exclude` entries override inclusion. Removing a method from
availability does not delete its files. Sync reports orphans; inspect
`greenline sync --dry-run --json`, then ask your agent to collect the
desired exact file paths from its orphan effects and pass them together as
repeated `--force-managed` arguments. A directory or glob is not a
supported target. Preserve edited files unless their deletion is
explicitly intended. Sync reports the orphan classification even for
files removed by an authorized force; check the files or run status to
confirm the result. A removed skill file takes with it the directories its
removal leaves empty, the skill's own folder included; a directory that
still holds a file, yours among them, stays.

The next change commits the installed practice while it is open, best in
its last code commit before the landing, your setup work where you have it:
`.greenline.json`, AGENTS.md and CLAUDE.md, the harness folders
(`.agents/`, `.claude/`, `.codex/` and any other init wrote) and
`agents/openai.yaml`. `greenline init` names each of them in its closing
text. While no change is open on the branch HEAD names, the harness hook
holds the agent's commit, and in a strict clone pre-commit refuses every
commit. Until they are committed `greenline
status` and the change's own `greenline status --change <id>` name them in
GL0115, and `greenline save` refuses to set the change done: the change's
last code commit carries them, before its checks' last run and its landing. A teammate's clone then holds the
practice its records were made under. greenline never commits a file of
your code; the next command after that commit records it as the pair's
anchor. The records themselves never enter the code's
commits.

## Your first conversation

- **"What were we doing?"** The agent reads the open and stopped change
  records and explains where each stands. With none to resume, it says so,
  proposes nothing and asks what you want done.
- **Your first request for a change, while no branch holds a change
  record,** carries the orientation `greenline status` names on its
  `orientation` line, inside that change's frame, with no record, proposal
  or wait of its own: on an empty tree the change runs `groundwork`, which
  sets up only what the purpose needs, before the feature you asked for;
  otherwise, even where the tree holds only documents, it reads the
  documents your repository already keeps and writes what it learns into
  their homes before it closes. A question needs no orientation.
- **"Fix the empty-list count."** The agent proposes a mode, likely quick,
  with its reason and cost, and where the work goes: on a repository with a
  remote, a branch of its own, `greenline/<id>`, recommended, and a
  worktree of its own named in one sentence, which you take by answering
  "worktree". It waits for your yes, which greenline quotes in the record
  from your own words, so "just write the code now" is no yes; then it
  opens one change record and runs the mode's steps: at quick, frame,
  plan, build, verify and close, each in one line, with no review, the
  record keeping a review section that says `none at quick`. While it
  works, `greenline status` and the viewer show a one-line progress bar on
  those steps; each reply holds one sentence of what happened, the line of
  what it waits on and the viewer's address.
- **"Fix the empty-list count in quick."** A request that names a mode has
  chosen it: the agent states the mode, its floors, which the record's
  `floors` line holds from the open, a list or `none`, and where the work
  goes in one line, then starts without waiting for a yes or putting an
  orientation question first, asking only a choice your request leaves
  open.
- **"Commit it" and "open the PR."** Each slice is committed once its
  checks are green, its files staged by name, in one message form; the
  git hooks bind each commit to the change's record with three trailers,
  `Greenline-Agent`, `Greenline-Record` and `Greenline-Change`. The close
  offers one pull request for the change, its body written for a reviewer,
  and pushes and opens it only on your word.
- **"Build a booking feature."** The agent proposes careful and waits.
  Once you agree, it plans; when the work splits into tickets, it lists
  them with a mode beside each and waits again on that list.
  [The pipeline](./pipeline.md) shows every step.
- **"Explain this endpoint; don't change files."** A question needs no mode
  and no record; the answer stays read-only.

## Where the records go

Each change's record, its reports, its check facts, the plans, the
pictures and the decisions book live in this checkout's records folder in
your greenline home, never in the repository. `greenline status` prints
the folder's whole path on its first line, the agent writes there, and
`greenline save` commits what it wrote on the twin of your current branch.
When the code lands on the default branch, the change's records land with
it. [The records](./records.md) says where each file lives, how a commit
is bound to its record and how two branches' records merge.

The records stay on your machine until they first leave: at your first
share, `greenline share --all` or `--from-now` run in your own terminal,
which creates a private artifacts remote beside the code's and sends them
there, or once this clone attaches to a remote that already stands, with
`greenline attach`, after which each save sends. `greenline share` alone
only shows what would leave. A second machine or a teammate takes the
records in from that remote, and a change's record leaves only with its
owner's yes.
[Sharing and other people](./sharing.md) covers the remote, its commands
and working beside other people.

## Your repository's choices

Your agent reads settled repository choices and actual constraints. Separate
roots can have different languages, purposes and exceptions. A new install
invents no toolchain.

[Without garden, the same agent uses installed skills and repository evidence.]{claim: Work without garden uses the same methods with no guidance calls}
That is the default: no command contacts a service, and questions about your
repository alone consult nothing. Nothing runs while the agent is idle.

garden, a separate product of maintained engineering knowledge, is reached
only through its optional connector, which a repository's owner enables with
`greenline connectors`. [The garden connector](./connector.md) explains what
enabling it changes and what a consultation leaves behind.

## Useful commands

```bash
greenline status
greenline status --change <id>
greenline status --json
greenline save
greenline sync
greenline tidy
```

Status is the one diagnosis: it opens with the records folder's path,
prints the situation your agent reads before its first proposal, checks
the installation, reports the connectors offline and shows the changes,
and it exits nonzero for an error or a finding. It changes no file and
judges no engineering choice. `--change <id>` shows one change's resume
view. Save commits the records folder's changes on its twin. Sync
reconciles installed methods and instructions from the CLI you are
running. Your agent runs each check of a change through
`greenline check -- <command>`, which takes the open change and the step
its record is in, records the facts of the run beside the change's record
and stores none of its output; a recorded fact is never removed, and a
change is done only when every check's latest run is green. A check the
project lacks is declared once with `greenline check --declare --
<command>`, so a hook can tell its runs from other commands without
guessing. Set `"fileTokens": {}` in `.greenline.json` and the plan
declares a cap on authored files, 5,000 tokens unless you name another:
`greenline check files` refuses a file over it with how to split it,
lockfiles, generated files, vendored trees and data left out.
`greenline tidy` removes the working files of done and dropped changes,
and never a file a record cites; the close runs it for its change at every
mode, and on your word `--worktree` removes a done change's own worktree
too, its records folder saved first.

## Taking a new version

Install the new version on the `PATH`, where the hooks find it, then run
`greenline sync` in your repository, in your own terminal:

```bash
npm install --global greenline
greenline sync
```

greenline never commits your code. Sync rewrites the block, the skills,
the guides and the settings' version, then counts the installed files that
differ from HEAD in one warning, GL0115, which `git status` lists.
`greenline status` and `greenline status --change <id>` give the same
warning while any stands. They travel with the repository in your next
commit, the change that is open or the next one, and on a team install
`greenline save` refuses to set that change done until they do.

The files sync writes are never the code a check ran on: `.greenline.json`
and every file the install renders are left out of the tree a check
records, so a sync does not ask for a check again.

### A project that ran greenline 0.2

greenline 0.2 kept its records in a folder inside the project. This
version neither reads nor moves that folder, and converts nothing. To take
a project from 0.2: finish or drop its open changes where you can, keep the
old folder, `.greenline/`, as it last stood in a commit, then remove it and
install this version:

```bash
git add -A .greenline
git commit -m "Keep greenline 0.2's records" -- .greenline
git rm -r .greenline
git commit -m "Remove greenline 0.2's folder" -- .greenline
rm -rf .greenline
greenline init --force-managed-all
git status
git add -A
git commit -m "Install greenline"
```

The first commit keeps greenline 0.2's records as they last stood: the
edits a change open at its build left unsaved and the records 0.2 never
committed both enter git's history with it, so `git rm -r` finds no file
with local modifications. Where the folder holds nothing new, git answers
that commit with "nothing to commit", "no changes added to commit" or
"nothing added to commit"; go on. Each of the two commits names the folder,
so a file you staged elsewhere stays out of both; git refuses a commit that
names a path during a merge, so finish the merge first.
`rm -rf .greenline` then deletes what the folder still holds on disk:
greenline 0.2's working files, which 0.2 never committed and nothing
reads. Once the removal takes the folder's ignore file away, git would list
them as new files; the old records stay in git's history with the first
commit.

0.2 left its skills, its block in AGENTS.md and CLAUDE.md and its entries
in the harnesses' settings, and this version reads none of them as its
own, so a plain `greenline init` refuses with GL0107, one GL0111 for each
file whose bytes this version changed. `--force-managed-all` takes every
one: a skill file is overwritten, and AGENTS.md, CLAUDE.md and the settings
keep your text outside greenline's block and entries. On a tree with
nothing else uncommitted, `git status` then lists init's files alone and
`git add -A` takes them; read `git diff --cached` before the commit. The
old records stay in git's history.

## What lives where

In the repository:

```text
.greenline.json                the pair, the version, the digest of the install's file list the store keeps, the targets, the skills, the trials, the checks, the hooks, the file token cap, the interface and the connectors
AGENTS.md / CLAUDE.md          shared instructions inside managed markers
.claude/settings.json, .codex/hooks.json  a harness's adapter, greenline's entries beside yours; other harnesses' adapters sit in their own folders
.agents/skills/                Codex methods and their support files, with the work guide WORK.md, the ledger guide LEDGER.md and THIRD_PARTY_NOTICES.md
.claude/skills/                Claude Code methods and their support files, with the same guides
.agents/skills/*/agents/openai.yaml  per-method Codex discovery metadata
agents/openai.yaml             generated installed-method catalog for Codex
DESIGN.md                      your interface's design system, where you keep one
```

In your greenline home, `~/.greenline/`:

```text
settings.json                  your own settings: proceed, ground, the garden executable and your handle, a default and an entry per codebase
stores/<project>-<signature>/  the records of one codebase: their history, one records folder per checkout, and the local working files
```

Your own settings never enter the repository. `proceed` and `ground`
belong to you, not to the project: `greenline inspect` edits them, and a
`proceed` written into `.greenline.json` is refused.

Only the chosen harness trees and their metadata are installed. The policy
files initially contain managed content; write optional House rulings
outside the markers using WORK.md's format. [Existing user text outside those markers stays unchanged.]{claim: Managed regions preserve surrounding user text; whole-file outputs require explicit conflict resolution} The Codex catalog
`agents/openai.yaml` is owned as a whole file: greenline cannot merge house
entries into it. An existing user catalog causes a conflict. Preserve it in a
user-owned location before explicitly forcing replacement; keep house skills
available through their own harness-supported discovery files.
No engineering knowledge is stored in this tree; a receipt keeps what a
consultation received, never its text. Authored records are yours;
generated methods and managed regions reconcile through sync.

## Removing greenline

`greenline remove` takes the practice out of the project: every file the
install lists, the block in AGENTS.md and CLAUDE.md, `.greenline.json`,
greenline's entries in each harness's settings file and the git hooks'
registration in this clone. A file you edited is listed and left for you.
Run `greenline remove --dry-run` first to see the list. Your records stay
in your greenline home, and `remove` prints where; delete that folder
yourself once you no longer want them. Then commit what is left, and
uninstall the command with `npm uninstall --global greenline`. Each other
clone of the repository keeps its own hooks' registration until
`greenline remove` runs there too.

Next: [the pipeline](./pipeline.md).
