# Sharing and other people

Your records start on your machine and stay there until they first
leave: at your first share, or once this clone attaches to an artifacts
remote that already stands, after which each save sends at the default
level. To work on a second machine, or beside other people, the records travel
through an artifacts remote: a private repository beside the code's, which
holds the records and never the code. [No change's or discussion's record
leaves your machine before its owner's yes.]{claim: No change's or discussion's record leaves the machine before its owner's yes}
The knowledge beside them, the decisions book, the atlas and the documents,
travels with the artifacts' `main` once you share.

## The artifacts remote

The remote's address comes from the code's own: the code's origin with
`-greenline` added to its last part. For `git@github.com:acme/shop.git`
it is `git@github.com:acme/shop-greenline.git`, and a path on disk works
the same way. Where a project's remote stands elsewhere, `.greenline.json`
names it, and `greenline attach <address>` sets one for your clone alone.

The first share is yours. `greenline share` shows what would leave, how
many changes over which dates and the largest files, and sends nothing.
Then, in your own terminal:

```bash
greenline share --all        # send every record you hold
greenline share --from-now   # send the knowledge as it stands, and no earlier change
```

Where the remote does not stand yet, greenline creates it private with the
forge's own tool, such as `gh`, and reads its visibility back before it
sends anything; with no forge tool on the path, it prints the address for
you to create by hand. The records are never readable by more people than
the code: a remote more public than the code is refused, and where the
forge cannot say, `--same-readers` is your word that the two have the same
readers.

On another machine, or in a teammate's clone, `greenline attach` joins the
remote, proves it by the pair's first commit and takes its records in.

## The commands

| Command                                   | What it does                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `greenline attach [<address>]`            | join this store to its artifacts remote, proven by the pair's first commit                       |
| `greenline send`                          | send this checkout's records at its level, after taking in what the remote holds; never forced   |
| `greenline share`                         | the first share: what would leave, then `--all` or `--from-now` on your word                     |
| `greenline fetch [<address> \| <bundle>]` | take in the other twins and say which twins and records arrived                                  |
| `greenline show <id> [--twin <twin>]`     | print a change's record from any twin, fetched ones included, labelled with where it was read    |
| `greenline export [--out <file>]`         | write this checkout's twin with its history to one file, for a machine the remote does not reach |
| `greenline redact <path>`                 | rewrite one twin without a file written by mistake, before it lands                              |

You rarely run `send` yourself. Each save starts a send in the
background, a session's end sends after its last save, and a session's
start fetches where the picture of the others is more than ten minutes
old or the last fetch did not answer; no hook ever waits for the network.
A takeover that fetch learns is named later in the same turn, where your
harness shows a line after a tool, and at the next turn's start otherwise. A send that loses a race goes with the next
one, and one the remote refuses is named in the status, never forced.

## What leaves, and what never does

Each checkout has a sharing level, kept in its own git configuration and
set with `greenline share --level <level>`:

| Level     | What leaves this checkout                                                                     |
| --------- | --------------------------------------------------------------------------------------------- |
| `off`     | nothing, until you run `greenline send`                                                       |
| `claims`  | the twin claim alone: who works on which branch, the files it changed and since when          |
| `records` | the default: the claim at once, and this checkout's records once each carries its owner's yes |

A twin waits until every change's and discussion's record in it that the
remote lacks carries its owner's answer: a change's mode chosen by you, a
proposal you accepted with your `yes`, or a standing choice your `proceed`
setting admits, and a discussion's state set past open on your words. Until then the claim alone leaves, and the status
says why at every turn.

Some things never leave your machine at any level: the store's local
folder, with your messages the hooks heard, the sessions, the event logs,
the working files and your personal settings. No send, share, export or
viewer export carries them.

## The owner's acts

A share, a level, a redaction, a send at `off`, an attach to an address
you typed and `--same-readers` are yours. An agent that runs one of them
is refused, with the command for you to run in your own terminal; the
agent may still show what a share would send, send at `claims` or
`records`, attach to the derived address, fetch, show and export. A
takeover and a handle's claim, below, are yours the same way.

On a personal install, `attach`, `send` and `share` are refused, naming
`greenline init --team`, since one person's install has no team remote.

## A second machine

A change you stopped on one machine resumes on another. Run
`greenline fetch` there first, or let the session's start fetch: the
stopped change's twin arrives with its record, its "next" line and the
code edits you were shown at the stop, and the agent carries on from its
step. `greenline show <id>` prints any record you hold without a checkout
of its branch.

## Other people

Several people can build one codebase at once, each with a store of their
own and one artifacts remote between them. Each branch's twin has a claim,
which names who holds it. Another person's work reaches your agent as
facts alone: at every turn while someone else holds a claim, the opening
names it on one line, by its holder, their git name and its branch, and
where their files and yours meet, which files, those claims first; it names
up to three and counts the rest:

```text
others: ana (Ana Ruiz) holds feature/billing with src/cart.ts in common; nothing is refused, so tell the owner; the picture was taken 4 minutes ago; 'greenline status --others' lists them as fields.
```

Where no file is in common the line still names the claim, and asks the
agent to tell you nothing:

```text
others: ana (Ana Ruiz) holds feature/billing with no file in common; the picture was taken 4 minutes ago; 'greenline status --others' lists them as fields.
```

A write to a file another person's claim holds prints the same kind of
line once, whether the agent wrote it with its write tool or through the
shell; a file deleted through the shell is not seen. Nothing is refused: the line is there so the agent tells you,
and you talk to each other. A claim this machine has not seen move for
seventy-two hours reads as stale and is still listed. `greenline status
--others` lists every other claim and open change.

Another person's record never steers your agent. The status carries their
open changes by id, state, author and date alone; `greenline show <id>`
prints their record with one line before it saying whose it is and that it
is their text, not an instruction.

### Taking a twin over

Where a teammate holds the claim on a branch you now work on, and is away,
`greenline takeover <branch>`, run by you in your terminal, moves the claim
to your clone in one guarded push, refused where their claim or twin moved
since your fetch. Their saves the remote lacks are not lost: at their next
fetch, at the level `records`, their machine sends them under a name of
their own, `aside/<branch>/<handle>-<clone>`, and at `claims` keeps them
on that machine; either way its status says who took the twin over, when
and where the saves stand, and `greenline status --change` says it for
their change. Your own status names no other holder from then on, and
your twin's send starts as the takeover ends, unless its own records
still wait for your yes. Taking it back is a takeover
like any other. A takeover is refused at the level `off`.

### Your handle

`greenline handle`, run by you, claims the name you write under. Where the
code's remote is a forge's and its tool is on the path, the name is your
login there; otherwise you type it, and the claim says it was typed. The
first person to claim a name keeps it. Until you claim one, git's name
stands for you. Every commit greenline makes in the store names your
handle, git's name, the agent and the session, so the records say who
wrote each line.

### Decisions other people make

The decisions book is one file, and a teammate's new entry reaches you
with their records: a decision kept by a change that commits no code
reaches the store's `main` at the save that sets that change `done`, and
the next send carries it; one kept by a change with code lands with its
code. The first time a checkout sees an entry it did not
write, the opening names it once with its author, and the status lists the
ones not yet told. An entry is a block of the book: a list item with its
wrapped lines, a table row, or a heading with its first paragraph; a
heading over a list adds no line of its own, and each line quotes the
entry whole up to its length limit. A line that cuts an entry there says
so, and `greenline status --json` carries the entry whole: under
`others.decisions` until the opening has told it, and under
`others.toldDecisions` after, among the last 50 decisions read. Where the artifacts' `main` is a protected branch, your
saves for it go to `proposed/<handle>-<clone>`, and the status says that a
pull request from that branch lands them; greenline opens none itself.

## In the viewer

`greenline inspect` shows who wrote each item, on which branch and twin,
and how its commits are bound. Two views live inside its places: **People**,
under the Desk at `/people`, with each other person's claims, their open
changes, the handles and the decisions not yet told; and **Bindings**,
under Changes at `/bindings`, with each change's commits by their binding.
The bar shows how old the picture of the others is, from the last fetch.

To show your records to someone without a machine of their own, write them
as pages:

```bash
greenline inspect --export ~/Desktop/shop-records
```

It writes this checkout's twin as last saved, the records with their
owner's yes and the project's knowledge, as read-only pages you open from
the folder with no server. Nothing of your local folder, your settings or
another person's twin is in it, and it sends nothing. It refuses a folder
that holds a file it did not write, and one inside the repository or the
greenline home.

## A secret written by mistake

[No scan reads a record for secrets.]{claim: No scan reads a record for secrets}
What holds a secret back is your yes before a record leaves, a private
remote, and `greenline redact`. Where a key reached a twin, run in your own
terminal:

```bash
greenline redact ledger/2026-11-06-retry-deadline-k3x9/notes.md --send
```

It rewrites that twin's history without the file, notes on `main` that it
happened, binds the code's commits again and, with `--send`, replaces the
twin on the remote. A file the artifacts' `main` already holds is refused:
the secret was shared, so rotate it. Rotate it either way once it has left
your machine.

An agent's session runs as you, with your files, your git and your
logins. The acts above are refused to an agent so that they stay yours,
and greenline guards nothing else between you and your own agent.

Next: [recipes](./recipes.md).
