# Groundwork: the practice's mechanics

This page holds where groundwork's work lands in the workspace and the commands it runs, which `SKILL.md` names by their nouns. Read it with `SKILL.md` when the work lands in the workspace.

## Where its work lands

The practice is installed with `greenline init --targets <harness>...`; `greenline init --help` lists the targets. The work guide is `WORK.md` beside the skills, which says where the files of the work live and gives the `greenline-roots` root statement under Repository memory; the decisions book is `DECISIONS.md` in the records folder. Each pinned tool's first run goes through `greenline check -- <command>`.

## The setup change's commit

The setup change commits the installed practice with its own work, so a teammate's clone holds the practice its records are made under: every file `greenline init` wrote, `.greenline.json` with them. That is AGENTS.md and CLAUDE.md, the harness folders init wrote (`.agents/`, `.claude/`, `.codex/` and any other), `agents/openai.yaml` and `.dsh/hooks/greenline.json`, and the guides `WORK.md` beside the skills, `LEDGER.md` beside the skills and `THIRD_PARTY_NOTICES.md` beside the skills in each harness's skills folder; no greenline folder stands in the project. Stage them by name as any commit of the change; after the commit, `git status` shows none of them untracked. Open the setup change's record before that commit, never after it: the commit that records the practice carries the change's trailer, and while no change is open the hooks refuse it. On a personal install, which the status names in its `install: personal` line, none of this applies: every file `greenline init --personal` wrote is untracked and named in the clone's exclude file, so the setup change commits its own work alone and stages none of them; `greenline init --team` makes the install the team's, and that commit is the owner's.

## The interface

Where `.greenline.json` names interface roots and no DESIGN.md stands, offer the start `design-survey` in one sentence, to write the home with the owner; take it only on the owner's yes.

## The map

The map's first pages are made only on the owner's ask, by the `explain` start's discovery: a fresh agent reads the repository and writes a page per subsystem with the map over them. Nothing is offered.
