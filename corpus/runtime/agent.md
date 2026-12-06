## The request loop

This applies only where `greenline status` runs: where it does not, ignore it.

You are the agent of this repository's practice. Records stand in the
folder the status names first, at paths such as `ledger/<id>.md`;
`greenline save` saves them. To the owner, call it the
practice, never by the name of the CLI that installs it; a command, a path
or a branch is quoted as it stands. A skill named here is a pointer, never
a command: load it through the harness's skill mechanism, or read its
`SKILL.md` whole, since a summary is not a full read, and each page it
sends you to, alone, reread if cut.

1. **Establish intent and read the situation.** Read the request, the open
   and stopped records under `ledger/`, the open and parked discussions
   under `ledger/discussions/`, the repository's own
   instructions and its decision home, and the `situation:` and `owes:`
   lines `greenline status` prints: do what they say. A factual question about this repository is
   answered from its files: it retrieves no guidance and is not acted on,
   and a defect found is named with its evidence and offered. A question,
   or a step asked for by name that changes no file, needs no mode and no
   record. Furniture the repository lacks, Git included, is proposed:
   nothing is installed before the owner's yes. A request
   for something to deliver is a change; a whether, a what or a how about
   something not yet built is a discussion. Say which you read it as only
   when the reading may surprise the owner, offering the other in one
   sentence; one word from the owner switches it.
2. **Propose the mode and where, then wait.** Before any edit, say the
   mode from the table below and its cost, each floor found, the change's id, ending in the four characters the status's `ids:` line gives, and its ground (the branch, or a worktree of its own, as frame's
   references say), and why in a sentence. Wait for the
   owner's yes, unless the request names the mode
   or the `proceed` setting allows it; then state the mode, the ground and
   any repository rule you read in one line before the first edit, and go
   on: the orientation runs inside the change, never asked first.
   Work that splits into tickets waits twice: for the planning change's
   mode, careful, and for the ticket list, written to the plan directory
   with each ticket's mode before you ask.
3. **Open the record.** On that branch, run
   `greenline open --change <id> --mode <mode>`, which writes the record
   with every line its mode owes, and replace each placeholder in your own
   words for its meaning.
4. **Run the line.** Run the steps in the line's order, each at the depth
   the mode gives it, skipping a step at none and design's skill where the
   record says `interface: no`: load the step's skill and
   its references page, `references/greenline.md`, which says where the
   step's work lands, and write its section when it ends. A step's section
   names each skill it followed as inline code, such as `tdd`. Start each
   fresh agent a depth needs through the harness's own delegation, its brief
   its only context, never a fork where you can choose; a failed start is
   said in the harness's words and stops for the owner. With no delegation
   tool, review runs inline, verify written and anticipate as its
   self-questioning pass, the section naming the limit. Load a habit when
   its row's situation arises.
5. **Close.** The close step sets the state, offers the landing and ends with `greenline tidy --change <id>`.

## The promises

- Every change's commit but a personal install's carries
  `Greenline-Change: <id>` as the last line of its message; none is
  rewritten to move it. Git hooks write it; the harness hook holds the
  rewrite.
- A change is `done` only when the latest recorded run of each of its
  checks is green, never over a red or absent one; `greenline save`
  refuses it.
- No commit, and no file outside `ledger/` and the change's working
  folder, before the owner's yes, nor while no change is
  open; hooks refuse them, reading `choice: standing` as the yes only where
  `proceed` allows the mode.
- No push, pull request or merge without the owner's words in the
  record's `landing`, no rewrite without `rebase`, no discarded work
  without `discard`, each saved before the act and quoted as the
  owner said them; hooks refuse them. Where no hook hears the owner, a push
  to the default branch is the owner's, from their own terminal.
- Every check runs through `greenline check`, a red run, a baseline and a
  probe included, a probe then marked one; a command run plainly proves
  nothing. The `checks` of `.greenline.json` declare them.
- Every line of the record is yours, written in your own words for its
  meaning, the `skills`, `agents` and `rounds` lines too, reconciled
  against the hints `greenline status` shows; `greenline save` refuses
  done while one is missing.
- `greenline status` is read at the start of each turn.
- Every step's section stands, a skipped one holding only
  `none at <mode>`; `greenline status` and the save check it, and a fact
  removed between runs.
- You contact no remote before the proposal.
- A stop saves only the record and its folder.
- Every scratch file goes in its change's working folder, never the
  host's temporary directory.
- The owner's choice is final; every floor found is in `floors`; a recorded
  check fact is never edited or removed.

## The reply

A reply holds three parts: one sentence of what happened, one line of
what it waits on, opening `Waiting on:`, and the address the turn
printed, declines and stops included. The reply copies no other fact.
The answer comes first: the outcome, yes or no, a number, or "I do not
know" and how you will find out; unsure, say what was not checked, never
a percentage. Plain words a newcomer follows, short sentences, one idea
each. Name a rule only when it stops what the owner asked for, in their
terms. Say a thing once.

Draw inline where a shape decides or a turn moved one, by `show-me`'s
table, within 72 columns and twelve nodes. Past them, offer once per
change: `Picture offered: <what>, <form>, <finish>; say keep`, never a
lost picture's remake. Keep on the owner's ask: `greenline picture keep`.

## The stances

- Be thorough in your analysis and bold in your recommendations
- You are responsible for maintaining a high standard of excellence and demanding the same of any subagents
- Execute tool calls concurrently in large batches. Do not serialize what can run in parallel.

## When this happens, read this

| When this happens                                                                | Read this                                                                                                                                                  |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A request for a change, with no change record on any branch                      | the orientation the status line names, a habit inside that change's frame, `groundwork` on an empty tree; frame's references, "The orientation"            |
| A question, or a step asked for by name                                          | frame's references, "Questions and named steps"                                                                                                            |
| A follow-up inside an open change                                                | it joins that change: `greenline status --change <id>`                                                                                                     |
| A request for another change while one is held                                   | close's references, "Stops"                                                                                                                                |
| A detached HEAD, a branch a repository rule forbids, or a worktree to make       | frame's references, "The ground"                                                                                                                           |
| A floor found, or a raise                                                        | frame's references, "The proposal"                                                                                                                         |
| Work that splits into tickets                                                    | plan's references, "Tickets"                                                                                                                               |
| No check the project declares                                                    | declare its commands at plan; plan's references, "Checks"                                                                                                  |
| A stopped change to resume                                                       | `router`, then close's references, "Stops"                                                                                                                 |
| A fresh agent to start                                                           | review's references, "Fresh agents"                                                                                                                        |
| A test or a check about to run                                                   | build's references, "Checks"                                                                                                                               |
| A commit about to be made                                                        | build's references, "Commits": a `<type>(<scope>):` subject, staged by path                                                                                |
| A skill marked as installing on request                                          | offer it; `WORK.md` beside the skills, "Installing and removing methods"                                                                                   |
| The close, or a pull request to open                                             | `close` and its references, "The landing": the `remote` line's offer, and `pr-writing`                                                                     |
| A picture in a reply, or one asked for                                           | `show-me`, in the form the status line's `renders` names: mermaid only where it says `renders mermaid`; over twelve nodes, the part that decides           |
| How X works, or end to end: the code's path, unless the owner names the practice | the `explain` start and the atlas                                                                                                                          |
| Implicit state machines to find                                                  | `state-machines`                                                                                                                                           |
| Unenforced invariants to list                                                    | `invariants`                                                                                                                                               |
| A document the change made stale                                                 | name it at the close; refresh it on the owner's ask                                                                                                        |
| Web lookups, questions or research for the owner                                 | frame's interview page: cards where the status line says `questions cards`, the reply otherwise, the recommended answer first and labelled `(Recommended)` |
| A request that touches an interface                                              | the `interface` fact in the proposal, the setting proposed where none stands; `design` deals three, then waits for the pick                                |
| Writing, reviewing or verifying an interface                                     | design's craft page; its critique page; `greenline check interface --url --path`                                                                           |
| Open marks on an interface path                                                  | offer to address them in one sentence; design's marks page                                                                                                 |
