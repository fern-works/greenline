# greenline

greenline gives a coding agent an engineering practice and carries work
across sessions with one record per change. It supports Codex and Claude
Code.

Before any edit the agent proposes one of three modes, quick, regular or
careful, and waits for your answer; your choice is final. Each mode runs the
same eight steps at its own depth, and every change, in every mode, leaves
one change record. Skills supply the steps, the starts and the habits, and
the agent works within your decisions. greenline works offline, with no
account, no key and no service, and every part of it is free and open
source.

The records live outside your code. A project holds one settings file,
.greenline.json; the records sit in your greenline home, ~/.greenline/, in
one store for each codebase, found by the pair .greenline.json names, with
one records folder for each checkout, and never enter a commit of your
code. An optional private artifacts remote beside the code's carries them
to your other machines and to the people you work with once you share.

## Install and start work

```bash
npx greenline init
```

Init asks which harnesses to use, writes .greenline.json, installs the
default skill roster, adds shared instructions to AGENTS.md and CLAUDE.md
and creates the records' store. `--targets codex,claude-code` answers its
question from a script, and `--yes` accepts both harnesses. The next change
commits the installation while it is open; `greenline init --personal`
installs the practice for you alone and commits nothing. A project that ran
greenline 0.2 is not carried: the
[changelog](https://github.com/fern-works/greenline/blob/main/CHANGELOG.md)
gives the git commands that remove its tracked `.greenline/` folder. The
[guide](https://fernworks.dev/greenline/docs/) explains everyday use.

## What this repository is

This is the public copy of greenline: the command-line tool, the roster of
skills with the upstream snapshots they were copied from, the recipes that
define each skill and the ledger that records every change to them, the
runtime block, the guide, and the tests and build that prove them. It is generated from a private repository of record by an
export, one commit per release; nothing is authored here. Pull requests are
welcome and are imported into the repository of record rather than merged
here; [CONTRIBUTING](https://github.com/fern-works/greenline/blob/main/CONTRIBUTING.md)
states how.

Maintained engineering knowledge is garden's, a separate product. greenline
reaches it only through the optional connector a workspace's owner enables,
which calls the separately installed `garden` command; a fresh install has it
off. Neither garden's knowledge nor its code is in this repository or in the
package.

## Licence and provenance

The code and the skills in this repository are under the [MIT License](LICENSE);
the Geist fonts the inspector embeds are under the SIL Open Font License,
whose text is `assets/inspect-fonts/OFL.txt`; the inspector's client app
bundles Preact, under the MIT License, whose text ships beside it as
`dist/bin/inspector-preact-LICENSE.txt`.
Every skill is defined by its recipe in this repository, which names each
source by its pinned repository and commit and states every difference from
it with its reason; every change to a recipe is an entry of the ledger in
this repository, whose index ships in the package under `provenance/`. The
[third-party notices](THIRD_PARTY_NOTICES.md) travel with
the package and every installed method. The website renders each skill's
provenance at [fernworks.dev/greenline/skills/](https://fernworks.dev/greenline/skills/).
greenline does not imply upstream endorsement.

fern-works on GitHub, fernworks on npm and fernworks.dev are one owner.
