# The pipeline

You describe the work. The agent proposes a mode, waits for your answer, and
then runs the steps that mode gives, each at the depth the mode sets.
[Every change, in every mode, leaves one record of why, what and how.]{claim: Every change in every mode leaves one change record}
A fresh session can resume the work from that record alone.

<!-- diagram: pipeline-rail -->

## The mode: proposed, then waited on

A mode is a promise about time and assurance. Reading a skill, running a
step, starting another agent and repeating a round all spend time, so a
more careful mode costs more and catches more. There are three: quick,
regular and careful.

Before its first proposal in a session, the agent reads the situation
`greenline status` prints: the commits, the change records, the knowledge
homes, the languages, the changes stopped on other branches and the
branches cut before greenline was installed
([the status reference](./status.md)). Where your request names files only
such a branch holds and `proceed` lets it go on, the first reply proposes
the merge of the default branch into that branch as its one question, and
once the merge is done your agent opens the change's record with your yes,
a record being no edit of the code, and you start a new session there,
which carries on from that record. While no twin of
the records' store, of this checkout or another on your machine, holds a
change record, your first request's
own change carries the orientation the situation's `orientation` line
names, inside its frame: it takes no record, no proposal and no wait of its
own, so a request that names its mode, or that `proceed` allows, starts at
once. On an empty tree, where the situation shows no commits and no code
or document, it is `groundwork`: the setup is that change's own work, before
the feature you asked for. Otherwise, a tree of documents without code
included, the change reads the documents the repository already keeps and
the code your request touches, and writes what it learned into the
knowledge homes before its close, so later sessions read those. A survey,
`architecture-survey`, runs when you ask for one. Outside a Git repository
the agent offers `git init` and ends its turn: nothing is installed before
your yes. A
question needs no orientation. A session that resumes, or is asked "what
were we doing?", with no open or stopped change says so, proposes nothing
and asks what you want done.

| Mode    | Promise                                                | Typical request                             | Agents, at most |
| ------- | ------------------------------------------------------ | ------------------------------------------- | --------------- |
| quick   | quick, the builder alone                               | a settled one-commit fix                    | 1               |
| regular | one fresh review and one fix pass                      | a bounded change with a clear goal          | 2               |
| careful | the premise attacked, two reviews and a fresh verifier | open decisions, a floor, or several tickets | 6               |

The agents count the one doing the work, the builder, and every fresh agent
the mode's depths start: at careful, one that composes the design where the
change touches an interface, one that attacks the plan's premise before the
build, two reviewers and a verifier. An agent a step's method
starts, such as a research agent reading sources at frame, is named in that
step's section and counted nowhere, and the fresh agent a picture skill
starts for a durable picture is named apart in the status line: both stand
outside the mode's "Agents, at most" whatever the mode, and neither is
listed in the record, in its `starts` or its `agents` count.

[Before any edit the agent states the mode it would use, why, its cost in agents and rounds, any risk it found, and whether it can start a second agent. Then it waits.]{claim: The agent proposes a mode and waits for the owner's answer}
The proposal also names the change's ground, where its work and its
commits go, read from the repository's local setup with no network
command. Where the repository has a remote and you are on its default
branch, the agent offers the ground two ways and recommends a branch of
its own, a new `greenline/<id>` made from the default branch in this
checkout; in one sentence it names the other, a worktree of its own, a
second checkout of the repository on that branch, which you take by
answering "worktree". It recommends the worktree first only when your
checkout holds unfinished work, another change is open here, or more than
one agent works in the repository. With `ground` set to `branch` or
`worktree` in your own greenline settings, the proposal states your
standing choice instead of asking. Elsewhere the branch you are on holds
the change, when it is not the default branch or the repository has no
remote, and no offer is made. The agent reads the remote's
state only as your repository holds it, its remote list,
`refs/remotes/<remote>/HEAD` and the remote-tracking branches beside it,
and your branch's upstream, and before the proposal it never runs `git ls-remote`, `git fetch`, `git pull` or any
other command that contacts a remote. The default branch is the one
`origin/HEAD` names, else your `init.defaultBranch`, else the branch you
are on when it is no change's branch (a `greenline/<id>` branch, or
another branch a change's proposal named; the default branch is never one); when none can be read, or HEAD is
detached so you are on no branch at all, the agent names no branch and
asks you. A change's commits never go to another
change's branch, a ticket's going to its planning change's: asked for a
new change while you sit on another change's branch, the agent proposes the default branch
where there is no remote, and otherwise a new `greenline/<id>` made from
it. Where a rule of your repository pulls the other way, such as a
contribution guide that wants every change on a branch of its own, the
agent names that rule beside the branch it proposes rather than following
it in its place, and your answer decides. The change's id, a date and a
slug and the four characters `greenline status` names for this checkout,
is chosen with the proposal, so the branch, the working files and the
record share it; a `greenline/` branch whose name holds no such id is no
change's branch, whatever record is open, and the agent's guard refuses
its first commit with the rename that makes it one.
You accept the proposal or name another mode, branch or ground, and your
choice is final; a mode you name above the agent's has its cost in agents
and rounds restated before the work. A request that names a mode, such as
"fix this in quick", a branch or a worktree has chosen it. A worktree of the
change's own is made with your harness's own tool where it has one, as
Claude Code does, and with git under `.worktrees/` otherwise, the folder
kept out of git through `.git/info/exclude` rather than a commit, a write
the hooks let through before your yes since no change is open yet; the
project's setup runs in it and its tests record a clean baseline before the
first edit, and every command of the change runs there. Where the
session itself stays in your main checkout, each command names the
worktree in its own words, such as `cd .worktrees/<id> && npm test`, since
a harness may hand its hooks no directory for a command; a write or a
commit in the worktree is held against the worktree's own branch and
record, never your main checkout's. A push of the worktree's branch, a
forced push or a forced delete of it is held there too, by the branch its
words name, whatever directory the harness gave the hooks, so the landing
words in the worktree's record lift it and another change open in your main
checkout never does. Where your harness's tool names the worktree's
branch itself, such as Claude Code's `worktree-<slug>`, the record's
`ground` line naming the worktree makes that branch the change's own, so
its commits are bound to the change and the landing after done is lifted
by the record's `landing` line, with no reopening of the record. A
worktree is a checkout of its own, with its own records folder, and the
change's facts follow the work there: each tool call the hooks place in
the worktree, by the directory its command runs in, a path it writes or
the change a greenline command names, such as `greenline check --change
<id>`, writes the change's event log, its skill loads and its frame map
beside its record in the worktree's records folder. A
branch cut before greenline was installed holds none of the practice;
the agent is told so at the session's start and at each turn, and
`greenline status` names it with the way back, switching to the default
branch or merging it in. Either brings greenline's files to the tree but
not to a session already running, since a harness loads its hooks when a
session starts, so where the session started on that branch, once the
merge is done the agent opens the change's record with your yes, a record
being no edit of the code, asks you to start a new session, which carries
on from that record, and edits no code until then. Where the harness
or a sandbox refuses the worktree, the agent offers the branch instead and
waits for you. The record's `ground` line names the ground and its `agent`
line the harness and the model, as the harness states the model. The agent goes on without waiting in two cases
only: your request names the mode, or the workspace's `proceed` setting
allows the proposed mode. By default `proceed` allows none. Your yes to a
mode is the mode your request names or your answer to the proposal, which
the record keeps as its `choice` line: a request to commit, to checkpoint, to "go ahead" or to put
a fix straight into a file is not that yes, and neither is "implement
without asking", so under the default the agent still proposes and waits.
Where `proceed` allows the mode, those words start the work, the first
reply saying in one line which mode it took and why: the agent is told so
at the turn's start, before that reply, and a first reply that names no
mode is named to it at the next turn's status; where a floor the
agent read in the code, such as a signing key, raises the mode above what
`proceed` allows, the proposal names the floor and its file and asks that
one yes.
The proposal still comes before the first
edit: the agent states the mode as taken, its reason and where the commits
go, and asks only a choice your request leaves open. Where a rule of your
repository forbids committing on the branch the setup gives and your
request names no branch, the branch is such a choice: the agent asks which,
recommending `greenline/<id>`, and starts once you answer; a branch you
leave to it is one your rules allow, never one they forbid.

A floor is a risk that makes the proposal careful: secrets or
security, a data migration, concurrency, a public contract, or a change in
behavior that no check could catch. A mode you named stays as you named it,
and a floor or a risk the agent finds later is reported and changes
nothing. Under a proposal you accepted, the agent proposes a raise and
waits again before going on. Either way the record names every floor found
and where it came from; where you name a mode below a floor, the record
says `choice: owner`, with the mode the agent proposed and the floor's
reason, so a reader sees that you chose below it.

A question needs no mode and leaves no record. Neither does a step you ask
for by name that changes no file, such as "review this branch", "verify
this" or "grill me", or a start that edits no file. A decision or a term
written only into the knowledge homes, the decisions book, the ADR home or
the glossary, opens a quick record first, as every write does. A follow-up inside an open change joins that change. A
request for another change stops the open change first, so a later session
can resume it from its record.

## How the agent answers you

Every reply follows one shape, set in the managed block, in three parts:
one sentence of what happened, one line of what it waits on, opening
`Waiting on:`, and the address of the page in the
[inspector](inspect.md) the turn's status printed while the inspector
runs, on every reply, a decline and a stop included. The facts, the
change, the mode and its cost, the step and its depth, where the work
goes, and the progress line stay in `greenline status` and the viewer; the
reply copies none of them. Where a reply leaves out the address its turn
printed, the next turn's status names it to the agent. The answer comes
first: the outcome, yes or no, a number, or "I do not know" and how the
agent will find out; where it is unsure it says what it did not check,
never a percentage. Plain words, short sentences, one idea each. It names
a rule only when the rule stops something you asked for, and then in your
terms. It says a thing once. Three stances, which the managed block carries word
for word, stand beside the shape: thorough analysis and bold
recommendations; a high standard kept and demanded of any fresh agent; and
tool calls run together in large batches, never one after another where
they can run in parallel.

```text
The empty list now shows "0 items", and its 3 new tests pass.
Waiting on: nothing; a fresh reviewer reads the change next.
http://127.0.0.1:7433/changes/2026-10-25-empty-count
```

The address names the page the turn calls for: the change's page at the
proposal and the close, the frame map while a question waits for you, the
deal while you pick a direction, a picture the turn kept, the captures at
an interface change's check, your marks while one is open. Where the
inspector is not running there is no address, and the agent offers
`greenline inspect` once in the session.

`greenline status` prints the change's progress line, which names every
step: `✓` written, `▶` the step in hand, a step to come named bare, and `–`
a step the mode does not run. A stopped change's line ends `stopped`, one
waiting on your word `waiting on you`, and a done one reads `✓ empty-count
done · 6 steps`; with no change open there is none.

```text
progress: `empty-count · frame ✓ plan ✓ anticipate – build ✓ review ▶ verify · close`
```

A proposal is one sentence of what would be built, the change's id, the
mode and its cost, where it goes and a floor only where the agent found
one, the open points each with the answer the agent would take, and
"Yes?", ending on the line of what your next word decides: under 120
words, so a plain yes takes it all. When you say yes, the agent quotes your
words in the record's `yes` line, and the hooks hold the work outside the
record until one of your messages they heard holds them. Your messages
are kept once per session in the store's local folder on your machine,
whichever checkout a command runs in, and never sent; a finished fresh
agent's notice, which a harness can hand the hooks as if you had typed it,
is never taken for your words.
Once a save holds the record with your yes, the yes is settled: a change
resumed in a fresh session, a second checkout or on another machine is not
asked for it again, and only a `yes` line rewritten after that save is
held against your messages anew. Questions come at
most three at a time, each answerable in a word, and a note you type in
place of a choice is read as your answer. While a long turn runs, the agent
says in one line per act what it learned or decided, never which page or
tool it is reading. The close's reply has the same three parts; what was
checked and what was not, under `Not probed`, `Not landed` and `Not mine`,
stand in the record's close section. Every commit's subject takes the form
`<type>(<scope>): <summary>`, unless your repository keeps its own. A
picture is drawn in the reply only where its shape decides something, and
a durable one is kept only when you ask for it, never offered, a lost
one's re-keeping included. The agent reads the
web inline where a fact needs it; at careful it may propose research for a
stated question, which you accept, a fresh agent reads, and `greenline
research report` files. A stop and a resume name the change, its step and what
picks it up again; what the change waits on you for, such as your review
of the tests, stays across the stop, and the resumed work goes no further
than it until you answer it. Your words that carry on, go on, continue or
resume, or a yes where the wait asks for one, answer it: the status line
says so, `the owner's words this turn answer it: set state open as the
first write and go on`, and the agent sets the record open and goes on
from the step it names. Where the change waits for your review or your
answer, a plain "carry on" picks the work up and does not answer that
wait: the status line says `the wait on the owner stands`, and the agent
sets the record open, shows you again what you are to review and waits;
your review's words, such as "looks good, go ahead", or a yes answer it,
"Yes, I have read it; go on." among them. Your words answer only the wait
the turn before offered, as each turn's end notes it, or, at a fresh
session's first message, the wait its opening printed; a
wait the agent wrote in the same turn as your message, a card you answered
in it included, waits for your next words. A question round's cards put the answer the agent would take
first, marked "(Recommended)", so a yes takes it. A question about your
code gets the words alone, and the inspector's change strip shows the same
steps as the progress line.

## The line: the steps at the mode's depth

Every change runs the same steps in the same order: frame, design, plan,
anticipate, build, review, verify and close. design runs only where the
change touches an interface; elsewhere its section is the one line
`none, no interface`, or absent from a record with no `interface` line, and
costs nothing, its skill unread. Each step's skill is the
method it runs, taken from its sources, and beside it a page of greenline's
own mechanics, `references/greenline.md`: where the step's work lands in
the record, the section's form at each depth and the commands it runs. The
agent reads both when the mode reaches the step. The mode sets how deep
each one runs:

- **none**: the step is skipped, and its section holds the one line
  `none at <mode>`, so every record keeps every section whatever its mode;
- **inline**: the agent doing the work does it, in one line of the record;
- **written**: that agent writes the step's section;
- **independent**: a fresh agent does it and writes a report the record
  cites.

| Step                 | quick  | regular              | careful               |
| -------------------- | ------ | -------------------- | --------------------- |
| frame                | inline | written              | written               |
| design               | inline | written              | independent, 1 agent  |
| plan                 | inline | written              | written               |
| anticipate           | none   | none                 | independent, 1 agent  |
| build                | inline | written              | written               |
| review               | none   | independent, 1 agent | independent, 2 agents |
| verify               | inline | written              | independent, 1 agent  |
| close                | inline | written              | written               |
| Fix rounds, per step | 0      | 1                    | 2                     |

The fix rounds are per step: review's findings and verify's verdicts each
get their own fix passes, one at regular and up to two at careful, and a fix made after verify is reviewed
again only if you ask. A quick fix still frames, plans, builds, verifies
and closes, each in one line, and its review section says `none at quick`.
What each step does:

- **frame** turns the request into a shared understanding: the intent, what
  is out of scope, the terms and the questions still open. At regular the
  agent answers the open questions from the repository and states each
  answer for you to correct; at careful it puts every open behaviour to you
  in an interview. "Grill me" asks for it alone. "How frame thinks a
  request through", below, gives its nodes, its questions and its
  research.
- **design** settles how an interface change looks before the plan: it
  reads your design home, and where that leaves the direction open it asks
  you once and shows three directions to pick from ([the interface
  practice](./interface.md)).
- **plan** writes the plan before the build: the plan section of the
  change's record, or a plan directory when the work splits into tickets.
- **anticipate** is careful's premise review: before any code, a fresh
  agent takes each claim the build would rest on and tries to disprove it.
  Quick and regular skip it.
- **build** turns the plan into code one tested slice at a time, and records
  each deviation from the plan and each approach tried and dropped. Once per
  change, when the same file has been edited three times with no passing
  recorded check since, the hook asks the agent "are you in a rabbithole duct
  taping custom fixes together? is there a native way of doing this that
  would be cleaner?", and the next turn's status repeats it once, at that
  turn's start alone, never again at a resumed session's start.
- **review** reads the change's commits against the repository's standards
  and the change's acceptance. A fresh reviewer gets the one brief every
  fresh agent gets, with the builder's one paragraph of intent and nothing
  else: never the builder's diagnosis or its other sections, nor an earlier
  reviewer's findings. The builder reads the reviewer's brief only where review runs
  inline, on a harness with no delegation or when you ask for a review by
  name, and reviews its own work; at the independent depth the reviewers
  alone read it. There `greenline brief` writes each
  reviewer's brief from the record into the change's folder, and the
  builder starts the reviewer with the file's path and never opens, copies,
  diffs or derives it.
- **verify** proves each item of the acceptance with a check that could
  fail. The result is verified, not verified, or inconclusive with its
  limit named. A fresh verifier starts from the brief `greenline brief`
  writes, as a reviewer does; its verdicts stand, and each item not
  verified goes back to the build. A baseline at an earlier commit runs in
  a copy of that commit, never over the change's working tree.
- **close** moves the lasting decisions and the new terms into their homes
  before the checks' last run, runs the checks again when `greenline status`
  counts commits of code since the last recorded one, sets the record's
  state, `done` only when the latest run of every check is green, and the
  change's cost, every fresh agent started named in `starts`, and links
  each brief `greenline brief` wrote. At every close, the quick mode's
  included, it removes the working files with `greenline tidy`, which never
  removes a file the record cites, and stops the processes the change's
  sessions started, the inspector first, never one they did not start. On
  Codex, where a server keeps running past the command that started it,
  greenline names the inspector the turn started at the turn's end and
  before that tidy, so the close stops it too.

[A change closes only when every step its mode runs is recorded, and while its latest check ran under the current installation, `greenline status` reports a done change that lacks a section its mode requires or whose checks failed.]{claim: A done change has every step its mode runs recorded and no failed check}
A done change with no check facts at all is read as history and never
judged; it is reported as a notice.

Two other kinds of skill sit beside the line, and each loads only in its
situation, never ahead of it. A start loads once, in one of two cases: when a
request begins in its situation, or when you name it;
it then hands the job to a mode: "what were we doing?" opens the router, a
known failure opens diagnose. A habit, such as tdd or secrets, loads only when its situation
arises, at any step: secrets with a secret in reach, never for a commit
that has none. The skills a change owes are printed for the agent rather
than remembered: the status line's `owes:` line names each, from the
trigger rows every start and habit carries, by your request's own words
for that change, the files the change touched and the files its plan
names, so a settings page that keeps your choice owes domain-and-types and
a planned test owes tdd whole at a regular build, every step its mode runs
and its mode, while the change is open, looser at careful than at
quick and within the mode's reading budget, a loosely owed habit read by its
front until the step that uses it, and `greenline save` refuses `done`
while an owed skill is named by neither a load the hooks recorded nor the
record's `skills` line and your words waive none, or while a skill owed
whole has its `SKILL.md` or a page its recipe names unread or read in part,
one page per read, a page read beside another or cut by the harness
counting as a part. Where the hooks recorded
no load at all, as on a harness without them, the line stays a hint. With
no change open, the line names what your request's words alone owe, so a
question or a simplify request that opens no change still sees the skill
it owes. The record names a start only when it ran.
[The skills](./skills.md) lists them.

## How frame thinks a request through

Frame thinks your request through thirteen subjects, its nodes: purpose,
scope, adjacent, journey, surface, data, behaviour, security,
performance, operations, verification, constraints, and generic for a
question that fits no other. It opens only the nodes your request touches,
and says in one line which it left closed and why, so you can open one; it
never asks a question for a node's sake, and it settles purpose and scope
in the first round. Before that round it reads the code your request
touches and names those files, so it does not ask what the code already
answers.

At careful the questions come in rounds, each with the agent's recommended
answer. Where your harness renders its question tool, as Claude Code does
in a terminal and Codex does in plan mode, each round arrives as cards with
the recommended answer first, in Claude Code's desktop app as in its
terminal; everywhere else, as in Claude Code's print mode, Codex's default
mode and `codex exec`, the round stands
in the agent's reply and the agent waits there. [In the reply each question
is numbered with its answers numbered under it, the recommended one first]{claim: Where no question cards render, a question comes in the reply with numbered answers}
and labelled "(Recommended)" with its reason; you answer in your next
message by number or in words, and "yes" takes every recommended answer.
The surface line of the status mirror says which, `questions cards` or
`questions reply`; under `codex exec` it says `questions reply`, and the
agent calls no question tool there.

At careful the frame covers every node but generic: each is asked, or
closed in the record with the agent's reason, one line closing several
that share it, and `greenline status` names a node neither asked nor
closed until it is. Once the frame is whole, the agent puts its
restatement to you, what it now understands you want with what is out of
scope, by a card or in its reply, and waits. Your words that confirm it,
a yes or plain words such as "that's correct" or "exactly" said first,
with no question and no "but" or "not" in them, are quoted in
the record's `confirmed` line, and only words you say after
the restatement was put count: your yes to the proposal or an answer to
an earlier question never does. Until they stand, the guard refuses every
write and commit outside the change's record and working folder, each
refusal saying what is missing, so a careful change cannot go from frame
to code in one turn. A refinement or a no sends the agent back to the
frame, and it puts the restatement again.

A fact the agent can look up, the web included, it reads itself and names
its source in the frame section. At careful, a question that needs a
reading of its own is proposed as research at any round: the topic, its
node, where it would look (papers, the web, or other projects' code) and
what the answer would change. The agent writes each topic in the change
record's frame section and your words that accept it beside it, and
[a fresh research agent reads only a topic you accepted]{claim: Research runs only on a topic the owner accepted}. Each topic you accept goes to one fresh agent working by the
`research` skill, one at a time, each report awaited before the next
starts. [The agent calls services anonymously, pays for nothing, writes to
no one, and reports what other code does in its own words, never copying
it.]{claim: Research calls services anonymously and copies no code} Its report, filed with `greenline research report` as
`frame-research-<n>.md` in the change's folder, is cited by the questions
it informed.

The frame section records each question in one list form, with its node,
the answer proposed, the answer taken and whether you or the agent decided
it, and the hooks derive the frame map from it, `frame-map.json` in the
change's folder, after any tool that wrote it, a shell command included,
until the record is saved closed, so the map holds the answers the closing
write left, which [the inspector](./inspect.md) draws on
the change's page.

## One agent at a time

Agents run one after another, never in parallel, and all in the change's one
checkout, this one or the change's worktree, never a worktree of their own. A depth that needs a fresh agent starts it
through the harness's own delegation, on Codex as on Claude Code, waits for
its report, and only then goes on. Each starts with its brief as its only
context, never a fork of the builder's conversation where the harness lets
the builder choose; a forked start is said in the step's section. Where the
harness shows the spawn's parent, the hooks record each start as fresh or
forked, and status shows it as a hint beside the record's `agents` line,
which stays the agent's to write. Every fresh agent gets one brief, which
opens on the standard it keeps, a sentence greenline carries as written: "You are
responsible for maintaining a high standard of excellence and demanding the
same of any subagents"; then the record's front matter, the
acceptance, the change's id, the path of its report, its scratch folder and
the skill it works by, then its step's extras; an agent a step's method
starts gets the same brief with the extras its page names. The brief of
every step that starts a fresh agent, design's, anticipate's, review's and
verify's, is a file greenline writes, never the builder:
`greenline brief` writes it from the record into the change's working
folder, `local/work/<id>/brief-<step>-<n>.md` in the store, which no save
commits, its first line marking it as the command's, and `greenline
status` reports a brief file there that the command did not write. The brief names no model, and carries a nonce the
report cites on its first line, so a report that does not cite it shows as
a hint where the harness shows no spawn's parent, and the hook names after
the tool that wrote it, as it names a report with no brief the command
wrote; the hints read each brief in the working folder, so a change the
tidy has cleared gets none. Anticipate's brief carries the artifact and its contract, never the
claim. A fresh agent starts no agent of its
own, and its report is `ledger/<id>/<step>-<n>.md`, such as
`review-1.md`. Every working file it writes goes in its scratch folder,
`<step>-<n>/` in the change's working folder, `local/work/<id>/` in the
store, or where its skill names under that folder, never the host's
temporary directory, and
`greenline check`, given the `--step` and the `--round <n>` its brief
names, runs its checks with `TMPDIR` set to that folder. Each start is
counted: a fresh agent restarted is one more agent, and the record names
each start in `starts`. The agent tells whether it can start a fresh agent
from the delegation tool the harness gives the session, says so in its
proposal, and never starts one to find out.
A start that fails is said in the harness's own words, and the agent
stops for you: it never reviews inline in the fresh agent's place and
calls the change done. Only where the session has no delegation tool at all does
every independent depth run without a fresh agent: review inline, verify at the
written depth, anticipate as a self-questioning pass the agent marks
degraded. The step's
section says so; nothing is skipped silently.

## The change record

A change's record is one Markdown file, `ledger/<id>.md` in this
checkout's records folder, outside the repository
([the records](./records.md)). Its id is the date it was chosen, a slug and
this checkout's four characters, such as `2026-10-08-retry-deadline-k3x9`.
The agent opens it before the first edit with
`greenline open --change <id> --mode <mode>`, which writes the skeleton for
its mode, every line the mode owes named with a placeholder in each, saves
it and prints the record's whole path; the agent then replaces each
placeholder in its own words for its meaning, but the
`yes`: the agent writes that line too, and what it holds is the owner's
words that answered the proposal, quoted where the session heard them and
asked for where it did not, since a yes in the agent's own words is no yes.
No command writes a line of the record: while the change is open, `greenline status`
and the status line name the lines it still lacks, `record lacks: why now;
skills, outcome by the close; write each in your own words for its meaning;
the yes now, the owner's words that answered your proposal, never yours`,
and show what the hooks saw beside them,
the skills loaded, each helper's start as fresh or forked from the builder,
as hints the agent reconciles; `greenline save` refuses `done` while a
line is missing or still holds its placeholder, or a section holds a word
left in its place, such as `Pending.`. The `agent` line names the model the
harness reports, such as `codex/gpt-6.1-terra`, never a family alone such
as `codex/GPT-6`: the record's first save and its `done` are refused while
it does, the refusal naming the line to write.

```markdown
---
mode: regular
choice: accepted
yes: "Yes, go ahead."
why: "Keep the caller's deadline across retries."
state: stopped
next: "review: start the reviewer on the change's commits"
ground: branch
agent: claude-code/claude-opus-4-5
---

## frame

Retries reset the deadline; the caller's deadline must hold for the whole call.

## plan

Carry the deadline in the retry context and stop retrying once it passes.

## anticipate

none at regular

## build

The context now holds the deadline; a test covers three retries.
```

The front matter holds the mode and how it was chosen (`owner` when you
named it, `accepted` when you accepted the proposal, `standing` when the
agent went on without waiting because `proceed` allowed the mode), under
`accepted` your words that answered the proposal, quoted in `yes` as you
said them, why the change exists, its state (`open`,
`stopped`, `done` or `dropped`) and the "next" line; at close it states the
`skills` the change used, by name, in the agent's words beside the loads
the hooks noted, and, where the mode may start a fresh agent or run a round,
the cost, `agents` and `rounds`, with `starts` naming the starts of the
line's steps alone, `"review 1"` or `"review 1 restarted"`, a method's agent,
a picture's helper among them, named in the section it serves and listed
nowhere, and `greenline status` reports an
`agents` below the builder and those starts. The cost stays as it ran:
where it passes the mode's count and you accept that, the agent quotes
your words in `overrun`, `greenline status` reads the cost as accepted,
and the change's facts name the acceptance in `Mode`. At close it also states
`outcome`, one sentence under 200 characters in the agent's own words
saying what landed, which the viewer's change page opens on; the save
that sets `done` is refused without it. Three more lines carry your
word to the agent's guard, each quoted as you said it, and where the hooks
heard your messages a line lifts an act only when one of them holds its
words whole, words joined from two of your messages lifting nothing:
`landing`, written at close with your words for a
push, a pull request or a merge, and `rebase`, with your words for
rewriting the change's branch, and `discard`, with your words for
throwing work away; while one is absent, the guard refuses the agent that
act. Where no hook heard you, a push to the default branch is yours, from
your own terminal. When you answer the landing offer with no act, "leave the branch" or
"not now", the agent writes that answer too, as `landing: "declined: <your
words>"`, which lifts nothing, so the record says what you decided. Your
words are read for the act they ask and the one they refuse: "Merge it
locally; no push." is the merge with no push, and "Don't merge it." or "No
push." declines. Your answer is read against the offer only right after a
reply that offered the landing, in the session that closed the change, so
a bare "Yes, go ahead." to another proposal is never a merge, though an
earlier reply offered the landing; after any other reply, only words that
name the merge, the push or the landing answer it. A declined answer holds
words of yours that decline: "Your call.", a bare yes or the words of an
act are refused there, and the agent asks you again; and words of yours
that refuse an act, "merge it" inside "Don't merge it.", lift none, nor a
merge into a base other than the branch your words name. The "next" line names
the step reached and the action that resumes it. A wait for your answer
within the session, at a proposal, a question or a review, is no stop: the
record stays `open`. A stop is your word: when you say "stop there for
today", or ask for another change, the agent quotes your words in the
record's `stopped` line, and `greenline save` refuses a stop written
without them, so a wait for your review is never recorded as a stop; if a
record still reads stopped at your next message in the same session, the
status line tells the agent to set it open. Every stop sets
the state to `stopped`, rewrites the "next" line and saves the record and
its folder, the check facts under it, with `greenline save`, so a session
on any branch, in another checkout or, once shared, on another machine can
find the change; a step stopped midway keeps its section as written so
far. The save is made in the stop's own turn, since a fresh session reads
saves alone: after the write that sets `stopped`, the status line says
`stopped: ledger/<id>.md reads stopped and is not saved; save it now with
greenline save, the stop's save, ...` until the save stands. Uncommitted
edits of the code you were shown, such as the tests before their review,
are kept by that save as `shown.patch` in the record's folder, so a
second checkout or machine has them: the status line names the edits
before the save, and where the checkout lacks them, the patch to apply
before the review. The stop commits no code: the change's uncommitted
edits stay in the tree for its resume, working edits you ask to commit are
a commit of their own, and while the stopped change's edits are in the
tree the agent proposes no new change but says so and waits for you. The
session that resumes the change sets it to `open` again as its first
write, before any edit of its record or its code; where its first write
leaves the record `stopped`, the hooks say so and the agent writes the
state itself. Several changes may be
open at once, a planning change while its tickets run among them, but one
session holds one change at a time. The body has one section per step of
the line, written when the step ends; a step the mode does not run holds
the one line `none at <mode>`.

Beside the record, its folder `ledger/<id>/` holds what it cites: each fresh
agent's report, the briefs `greenline brief` wrote, and under `checks/`
the facts of every check run through `greenline check`: the arguments, the
outcome, the duration, the commit and the tree it ran on. A check stores no output.
A done record links what its folder keeps: its pictures once, as
`[visuals](<id>/visuals.json)`, wherever that file lists one, and the
interface check's runs under `interface/`, each by its path or all at once
as `[interface check](<id>/interface/)`, from the verify section beside the
fresh agents' reports a careful verify cites, the link read as the
check's evidence and never as a report; on an interface change, the design
section's `components:` line names only the closed list's components,
comma-separated, on a line of its own. `greenline save` refuses `done`
while one is missing and `greenline status` names it, so the record never closes
with its evidence unlinked. The files the commands write there are theirs:
the agent links them and never edits, moves or removes them. Every check of the change's
code runs through `greenline check`, its red runs and a reviewer's or a
verifier's included, and so does a rerun made only to read why a test
failed; the same command run plainly proves nothing to the record. Its
short form, `greenline check -- <command>`, takes the one open change and
the step its record is in. A probe, a run whose green the change never
claims, such as a mutation run or a baseline at an earlier commit, runs
through it too and is then marked with
`greenline check --change <id> --probe <fact>`, which keeps it out of the
change's checks, so no run the record cites stays plain. A
recorded fact is never removed or edited: a rerun records a new one. The
build commits the code once for each slice that leaves the checks green,
each slice's files staged by name, in one form:
`<type>(<scope>): <imperative subject>`, 50 characters the aim and 72 the
cap, a body only where the subject is not enough and always for a breaking
change, a security fix, a migration or a revert, and no attribution in the
subject. The record is never in a code commit: the git hooks bind every
commit made while the change is open to its record, a binding line
committed on the record's twin first and three trailers written into the
message as the last lines of
its last paragraph, beside any trailer the harness adds there such as
`Co-Authored-By`: `Greenline-Agent: <harness>/<model>`, the record's
`agent` line; `Greenline-Record`, the record's commit in the store; and
`Greenline-Change: <id>` last. A local landing's merge into the base
carries the agent's and the change's lines alone, since its change's
binding is its own commits. So greenline finds the change's commits
without the record naming them, and no commit is reset, amended or
rewritten to move a trailer ([the records](./records.md#bindings-a-commit-and-its-record)).
A slice that breaks is fixed forward with a new commit; throwing work away
is your word, written in the record's `discard` line.

The session holding the change writes its record, one session at a time; a
fresh session that resumes a stopped change writes on in the same record. A
fresh reviewer or verifier writes only its own report in the folder.
Resuming starts from `greenline status`, which lists each open and stopped
change with its "next" line beside its state, and names by id each change
stopped on the store's twin of another `greenline/<id>` branch in the
situation it prints first, read from the store's twins whatever branches
this clone holds, local, remote-tracking or none, with the path of the worktree that holds a change's branch where
one does; `greenline status --change <id>` is one change's resume view
([the status reference](./status.md) says what each prints). A stopped
change resumes on its branch, in its worktree where it has one, with no
second yes, since its saved record carries yours. On another machine,
`greenline fetch` brings the stopped change's twin first
([sharing](./sharing.md#a-second-machine)).

## Plans and tickets

A mode says how sure; a plan says how big. A change of any mode may stand
alone, its plan in its own record. A plan directory exists only when the
plan step splits the work into tickets: `plans/<id>/` in the records
folder, named by the planning change's id, such as
`plans/2026-10-08-login-k3x9/`, holding the plan documents the work needs,
`spec.md`, `decisions.md`, `map.md`, `tickets.md` and research and prototype
notes, each marked draft or complete.

`tickets.md` is one file with one short entry per ticket: its intent, scope,
acceptance, the tickets it comes after, and its own mode. Work that splits
waits twice: once at the start, for the planning change's mode, careful,
unless your request names it; and once after ticketing, on the ticket
list with a mode beside each ticket, which stands written in `tickets.md`
before the agent asks you to approve it. A mode you name while the list waits
edits that ticket's entry. When you approve the list, the agent marks
`tickets.md` complete, which records your approval. The agent then opens
each ready ticket's own change record in turn under its approved mode, or
under a mode you name as it opens, with no further wait, your approval of
the list its yes: `greenline status` and the turn's opening name each
ready ticket so, and you may ask for a ticket by its id. A mode you name as
a ticket opens is an override recorded on the ticket's record as your
choice, and `greenline status` marks the difference (GL0406). The careful
mode's premise review comes back to you only where its finding changes an
approved ticket's mode; one that changes only a ticket's order or its words
is written into `tickets.md`, and the list stays approved. The planning record holds the frame,
plan and anticipate sections; each ticket's record holds build and review;
both hold verify and close, each only where its mode runs the step.
Progress is never written by hand: `greenline status` derives each ticket as
not started, in progress or done, and lists the tickets ready to start. The
planning change opens first, closes last, and checks the whole result
against the spec. Every ticket commits on the planning change's branch,
each commit bound to the ticket's own record, one ticket's per commit, and
the planning change's close offers the landing for the whole. The tickets'
records ride the planning branch's twin and land with it.

## Three lifetimes

| Kind      | What it is                                                                                                                   | Lifetime                                            |
| --------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Working   | each fresh agent's scratch folder, relay notes, round detail, probes, raw output, under the store's `local/work/<id>/`       | removed by `greenline tidy` when the change is done |
| Record    | the change record, its check facts, the briefs `greenline brief` wrote and the reports it cites, saved in the records folder | permanent                                           |
| Knowledge | the decision home, decision records, the glossary and the plan documents                                                     | permanent and kept current                          |

The working files are never saved, never sent and never cited. A file
one agent hands another lives as long as its reader needs it: a report the
record cites is permanent, and so is every fresh agent's brief, which
greenline writes into the change's folder, while a relay note between two
rounds is a working file. What a record
relies on is copied into the change's folder first, and the record cites
that copy.

## Close, and what lasts

At close, a change's
[lasting product decisions are retained in the decisions book, DECISIONS.md in the records folder]{claim: The decisions book records lasting choices; House rulings record the owner's instructions}
with references to their sources, or in the decision home your repository
already keeps, and its new terms in the glossary, `GLOSSARY.md`. The next
agent reads them before reopening settled ground. Engineering choices and
root statements live in the same decisions book.

The close also offers the landing's choice in one line, never "ready for
review" in its place, the one your repository's
setup calls for, as the status line's `remote` names it: push the branch
and open a pull request where the remote is a forge such as GitHub, merge
the branch into its base branch locally where the remote is no forge, a
local path for one, or there is none, or leave the branch as it is. The agent pushes,
opens a pull request or merges only on your word, which it writes into the
record's `landing` line, and the close section records what was done. Where your repository holds a review rule, in its contribution guide or its
like, the agent states it beside the choice; where it says nobody merges
their own branch, the agent recommends leaving the branch for that review
and merges only when your words say to merge despite it. A local merge's offer names the base branch first:
the default branch when the agent made the change's branch from it at the
proposal, and otherwise the one you name when it asks. On your word it
saves the record, makes the merge with its commit, bound to the change,
and then runs the change's checks on the merge commit through `greenline
check`, so their facts name the merge, and saves them with the record. The
merge lands the change, and its records reach the store's `main` with it
([the landing](./records.md#the-landing)). It acts on your words for the merge in the turn they come: whether
to merge is your word, so a conflict or a red it foresees from reading the
code, your base's newest commit among them, is no reason to hold the merge
back or to ask you again, and a red is told from the check on the merge
commit. The status mirror reads your words after the offer against fixed
lists of words that ask for the merge, the push or neither, and says at
every turn what they ask and what comes next until the `landing` line
holds them; a reply that merged nothing on your merge words is named at
the next turn, a notice and never a refusal. Before you answer, the same
`landing:` line names the offer in that order, with the act the remote
and the base decide, or, where a contribution guide stands, its path, and
the agent recommends the choice in its reply from those facts or from its
reading of the guide; and before the offer, only words that name the merge, the
push or the landing answer it, so your yes to a proposal or a review is
no merge. The close section states what the landing did only once you have
answered; until then it states the offer. A red result stops the landing, keeps the change `open`, and
leaves the merge local, for you to keep or undo; a merge that fails is
reported as it stands. A refusal by greenline's guard or git hooks is
answered by the line it names, and the agent never offers `--no-verify`,
which stays your bypass. A rejected
push is reported, never forced. Your `landing` words carry the landing
itself, the branch's push, the push to the base and the branch's delete
after it, and nothing else: a forced push needs your words for that push,
written anew, and the words you gave for a push earlier in the change, or
before a resume, do not stand for it. Where the commits already sit on the base
branch and no remote is a forge, there is nothing to land, the status line
says `landing: nothing to land: the commits are on main`, and the close
section says so; a ticket's close offers no landing, since its planning
change's close offers it for the whole. A change that made no code
commit, a picture, a map or a decision kept on its own, has nothing to land
either: the save that sets it `done` lands its records into the store's
`main`, the status line says `landing: nothing to land: change <id> made no
code commit`, and no landing is offered. A change with code commits lands
its records with its code, and until then the line says they wait on that
landing.

A forge's landing is one pull request per change, and one for a planning
change with its tickets' commits grouped in it, its body written to be
reviewed: a TL;DR that matches the diff, the core files apart from the
mechanical ones, the risks, how to verify and a link to the record. A
change over about 500 changed lines says so with the split the plan should
have made, a note and never a gate. The commits are regrouped before the
pull request only when you ask and the record's `rebase` line holds your
words, the tree compared before and after so the code stays the code the
checks ran on. Once the landing is done the agent offers the cleanup in the
same line: the branch deleted and a worktree of the change's own removed
with `greenline tidy --change <id> --worktree`, each on your word, the
worktree's records folder saved first, a file a door refused to save named
with its refusal, and a worktree holding uncommitted work never removed.

## The hooks: the promises held

A promise the record makes is held by a mechanism wherever one can hold it,
so it does not rest on the agent remembering. greenline installs three
kinds: the agent's guard in each harness's adapter, the git hooks, and the
writer behind `greenline save`.

**One adapter per harness, where the harness has hooks of its own.** Every
entry of an adapter runs the same command, `greenline event`, with the
harness's event on its input, and greenline does the rest, so the behaviour
is the same on every harness. Init writes Claude Code's and Codex's into
their settings files beside your own entries, and the adapters of Droid,
Gemini, Cursor, OpenCode, Amp, Pi, Kiro and Copilot where the repository
shows their folders; Hermes and dsh read hooks only from your own
configuration, which greenline never writes, so init prints their lines.
Each entry exits quietly where greenline is not on the `PATH`, so a
teammate without greenline never meets it. At a session's start and at
each request the adapter puts the status mirror into the agent's context:
the records folder's path, the open change with its mode and its "next"
line, each declared check's latest run, the fresh agents counted beside
the record's `agents`, the `remote` line the landing's offer reads, other
people's claims, and any git hook that is absent. It records every command
the harness reports in the change's working folder, and a command whose
text is a declared check's as that check's run, which `greenline status`
shows and the close never counts: only a run through `greenline check`
proves a check, and a run of the interface check through it carries the
check's name. A file a shell command writes under the records folder's
`ledger/` or `visuals/` feeds the same facts a write tool's does: the
change a record names, a picture's maker where none stands in the map's
and the atlas's folders, never in a change's folder, whose maker the keep
reads, and the frame map.

**The guard: the agent's acts, before they run.** Before a tool runs, the
adapter reads the shell command or the file write the agent is about to
make and refuses the acts the record does not allow yet, on Claude Code
and Codex and on every harness whose events let a hook refuse a tool. It
refuses:

- a `git commit` while no change is open on the branch HEAD names, before
  the record's `choice` line holds your answer to the proposal, under a
  `choice: standing` the `proceed` setting does not allow, or, at careful,
  before your words confirm the frame;
- an amend, a reset to another commit, a rebase or a forced move of the
  change's branch unless the record's `rebase` line holds your words;
- a push of the change's branch while the record has no `landing` line, a
  forced push unless its `rebase` line holds your words too, and a merge
  that lands the change into a base its `landing` line does not name: the
  landing's offer names the base and asks once, and the agent writes the
  base before your words, `merge into main: yes`, the base set aside
  before your words are matched to your messages. A planning change's
  branch, its tickets' commits on it, is the planning change's: it pushes
  on the planning record's `landing` line, never a ticket's, and a push
  whose commits belong to no one change, tickets of two plans among them,
  is refused as one no change was found for. The merge's change is read
  from its message, given with `-m` or in the file `-F` names, which the
  guard reads before the merge runs, so the file is written first, in a
  step of its own;
- a push to the default branch of a commit that carries a change still
  open or stopped, whatever its `landing` line holds, so the review, the
  verify and the close come first;
- a git command that throws work away or rewrites a branch, `git reset
--hard`, `git clean -f`, `git checkout .`, `git restore .`, `git branch
-D`, `git push --force` and a push to a branch other than the change's,
  until the record's `discard` or `landing` line holds your words, reading
  the command's words, never a string inside a message; and a kill by name
  or pattern, `pkill`, `killall`, `fuser -k` or a `kill` with no literal
  pid, since a pattern reaches your own processes as well, naming the pid
  form instead;
- a write outside the records folder and the change's working folder
  before the record holds your yes, and outside the records folder while
  no change is open, a shell command's redirection, copy, move or removal
  among them, read from its words as a write tool's path is;
- a write by hand to the files greenline's commands own: your marks,
  `marks.jsonl`, which only `greenline mark` and the viewer write; a
  change's `visuals.json`, frame map and skill loads, which the hooks
  keep; its `checks/`, which `greenline check` writes; its `interface/`
  runs, the interface home's entries and a capture's `.boxes.json`, which
  `greenline check interface` writes; your pick of a direction; and the
  connector's receipts; and a picture written under `ledger/`, which
  belongs in the visual home, `visuals/<id>/`, written by `greenline
picture keep` alone;
- a write into another checkout's records folder;
- the owner's acts of [sharing](./sharing.md#the-owners-acts), a takeover
  and a handle's claim, with the command for you to run in your own
  terminal; and `greenline sync` in a clone whose git hooks are not
  installed yet, until you have answered the agent's ask, since the sync
  writes into your clone's git configuration.

A command that names a branch a worktree of the repository has checked out
is judged in that worktree, by its change and its record, wherever the
command ran from. Each refusal says first what stopped and the way forward,
in words the agent can pass on to you, and names the rule last. A path a
script only quotes, as an argument of a text replacement or in backquoted
prose, is no write. The guard reads what the command's words say; it is no
sandbox, and a script kept in a file, or a path a script builds from
pieces, is beyond it before the tool: after it, a write into a change's
folder the words hid is named to the agent, so the practice still asks the
agent to leave the files to their commands.

The change, its state and the lines that lift an act are read from the
record as last saved: a stopped change set open but not saved lifts
nothing. A line lifts its act only in your own words: where the hooks
heard your messages in the session, a line whose words none of them holds
lifts nothing (`owned-words`), and a push to the default branch with no
message of yours heard is yours to run from your own terminal
(`push-from-terminal`). Your words go into the line, the record is saved,
and only then does the act run. Asking for the act, such as "start over",
is not those words: the agent asks you for them. A line lifts only the act
you gave it for, once: the guard keeps what each line's words lifted in
the repository's git folder, where no reset or clean reaches, so the words
you gave for one hard reset lift no second one, and the words you gave
for a push lift no forced push, after a resume too. The landing's own
steps share your words, the branch's push, the push to the base and the
branch's delete after it, and new words lift the next act. The refusal
names the command your words were spent on, so the agent can ask you for
this one. `greenline status` names the processes the session started that
still run, and a `kill` of a pid goes on when the session started that
process or your words in the request name the pid.

**Git hooks, on every harness.** `greenline init` registers them in the
clone's own git configuration, which no commit carries, and writes no
file into the project: as config-based hooks on git 2.54 or later, which
run beside your own; through `core.hooksPath` pointed at
`~/.greenline/hooks/` on an older git that holds no hooks of its own; and
otherwise not at all, printing the line to add to your hooks, with
`greenline status` saying they are absent. Every worktree of the clone
runs them. A fresh clone runs none until `greenline sync` registers them,
and `greenline status` says so on one line, `hooks not installed here:
...`; its commits are raw until then. Each hook runs `greenline` from the
`PATH` git gives it and lets git go on where none is there, so `greenline
status` says beside the registration when greenline is not on the `PATH`,
as after `npx greenline init` alone.

Outside a strict clone the git hooks bind and never refuse. While a change is open on the branch
HEAD names, `prepare-commit-msg`, which git runs for every commit,
`--no-verify` included, commits a binding line on the record's twin first
and then writes the three trailers into the message ([the records](./records.md#bindings-a-commit-and-its-record));
the other hooks note each commit a branch gains and each rewrite, so an
amend or a rebase keeps every commit tied to its own change, and
`post-checkout` moves the records folder to the new branch's twin. Your own
commit, push or rebase goes on: a commit made with no change open is raw,
and `greenline status` names a change's raw commits in one line, `raw
commits: 1 on feature/x is bound to no change, 1a2b3c4; a raw commit is
legal, and it is not tied to change <id>`.

**A strict clone.** A clone where only agents commit, or whose harness
cannot refuse a tool before it runs, can hold every act the guard's list
names at git itself: `git config greenline.strict true` in that clone, a
setting no commit carries. Its git hooks then refuse a commit, a rewrite,
a push and a merge on the same record facts, as earlier versions of
greenline did in every clone, and git's own `--no-verify` stays your
bypass. Where a harness has no hooks and the clone is not strict, the
agent's acts are unguarded: the agent reads `greenline status` at the start
of each turn, as its instructions say, and the writer still holds the
record's own promises.

**The writer: the record's promises.** `greenline save` checks every
changed record before it commits it, so a record never closes on a
promise it did not keep. It refuses a record that does not parse; `done`
over a red, unfinished or absent check, or while a line the mode owes is
missing, holds its placeholder or breaks its form, an owed skill is
unloaded, a page the change touched has no capture or an atlas page it
rewrote is not named in `refreshes`, or while `greenline status` would
raise an error on the record, a section its mode keeps missing (GL0402)
among them, each named in the status's words; a `yes`, a `stopped` or a
lifting line whose words no one message of yours holds; `choice: accepted`
with no `yes` line, since a deferral such as "Your call, either is fine."
is no yes, and a yes said before the reply that proposed the change is
another change's; a
discussion's state moved without your words; and an edit to a finished
record, its landing lines aside, with its `outcome` line and the close
section's sentences on the landing in the save that writes the `landing`
line, each read whole to its full stop, "unmerged" and "unlanded" words of
the landing too. A finished record set back to `open` saves, to be mended, and is
held to every promise again when it is set done; the save that writes your
answer to the landing holds the record to its form and the status's errors
again, and a declined answer to words of yours that decline the landing. The store's own hooks refuse any commit in the store that is not
the writer's.

**What `greenline status` checks, and what no mechanism holds.**
`greenline status` checks that the record states who chose the mode and
has a section for every step, which the writer holds at done too, and names a check fact removed from between
two runs, each with its code. No mechanism holds the rest, and the agent
keeps them: nothing contacts a remote before the proposal, a stop saves
the record and its folder and commits no code, scratch files go under the
change's own working folder, never an earlier change's, so `greenline
tidy` at the close leaves no working folder of a done change, your choice
of mode is final, and a recorded check fact is never edited or removed.
The record's `floors` line is owed from the open in every mode: a list or
`none` answers it, the `record lacks:` line names it until then and the
save that sets `done` is refused without it; which floor is the right one
stays the agent's judgment, and a floor the hooks saw that the line leaves
out is named on the `situation:` line, never refused. Where the owner chose
a mode below a floor the line names, the record owes `proposed`, the mode
the agent proposed, named on the `record lacks:` line and refused absent at
`done`. A list or a number is written with no quotes, `floors:
[security]` or `agents: 2`, and a save that meets one in quotes names the
form to write.

**What the agent does its own way.** The hooks hold what the work comes
to: the record's lines, the acts they allow and refuse, the checks a close
counts. How the agent carries itself between those is its own, and it
varies with the model and the harness: the form a reply takes and how soon
it gives the outcome, when it reads a skill's page, whole before it acts
or as it goes, and whether it draws a picture on a turn where a shape
would help. The managed block asks the same of every agent in one text,
and greenline enforces none of these, since a rule fitted to one model's
habits pulls another model off its own. Two agents on two harnesses reach
the same outcomes and differ here; greenline's behavioural tests measure
these differences per harness and model, and a change to the block's words
that they call for is written once, for every model. One residual stands
among them: after your yes to a complete ticket list, an agent may still put
a premise finding that changes no ticket's mode to you and wait on your
answer, though the plan's page sends only a changed mode back to you and
the status names the ready ticket as opening under its approved mode with
no wait. The tests record it in the model's profile, and no hook holds the
turn's end on it.

**The declared checks.** No hook guesses which command is a test. The
settings' `checks` names the project's checks, each a name, a command and
a directory: `greenline init` proposes them from the project's files, the
agent confirms or corrects them in the first change, in a new repository as
it creates them and in an existing one from how the project already runs
its tests, lint and build, and `greenline check --declare -- <command>`
adds one, `--dir <dir>` naming its directory. The agent declares at the
plan each command the plan names that the settings do not hold yet,
before the build runs any, so status never says that no check is declared
after one has run. A check declared in a
directory runs there: `greenline check -- <command>` runs a command a
declared check matches in that check's directory, from anywhere in the
repository, or from the directory meant where several declare the same
command, and the close reads each check by its name, its command and its
directory, so only a run recorded there counts. A command no declaration matches is recorded and nothing more;
with no check declared, `greenline status` says so.

`hooks.git` and `hooks.adapters` in `.greenline.json` turn each kind off;
both are on by default. `greenline hook <name>` is what each git hook
runs and `greenline event` what each adapter runs; you never need to run
either yourself.

## The loop

A review finding, a bug or a changed assumption re-enters the work at the
step it affects, and the record says where. The record holds why, the
commits hold what, and the check facts hold how it was proved; the store
keeps the records' history and git the code's, a binding tying each commit
to its record.
