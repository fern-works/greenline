# Close: the method

It runs where the change's mode reaches the close step, at the depth the mode gives it, and when the work stops before it is done. Loaded mid-work by one of the situations its description names, or asked for by name to record a decision or to write a term down, it does that part alone; with no change open, a write into the knowledge homes (the decisions book, the ADR home, the glossary) opens a quick record first. It reads the whole change record first, with the change's commits and checks.

Capture why a decision made sense with the constraints and evidence available at the time. Keep the record useful after those constraints change.

## Closing the record

Close the change in this order:

1. Distil what the change's working files hold worth keeping into the record's sections.
2. Evaluate the change for durable decisions, and write each ADR it calls for ("Evaluate the change" and "Write the ADR", below).
3. Write down the terms the change settled ("The terms", below).
4. Once the decisions and the terms are written, record again each check whose code they moved: an ADR or a glossary entry in the project moves the code a check last ran on, and the change's status names each such check. Record again, too, each check whose last run came before the change's last code commit, so the code the close commits has a run of its own. On a team install that last code commit carries the files the install wrote that git still lists, which the change's status names, so the checks' last run and the landing take them with the change's work. No write to the code follows that run but the landing's merge, whose checks run on the merged result, and, where the code landed before the install was committed, the install's own commit after the landing, the one commit after it, which the done save follows.
5. Audit the record against what happened ("The audit", below).
6. Offer the landing's choice in one line, by the status line's remote: push the branch and open a pull request where it names a forge, merge it into its base branch locally where it names no forge, or leave the branch; a close that names no choice, such as "ready for review", has offered none. Each push, pull request and merge is done only on the owner's word. State the repository's review rule in the offer where its contribution guide or its like holds one, beside the choice and never in its place; where it forbids merging your own branch, recommend leaving the branch for the review it asks, and merge only on the owner's words that say to merge despite it. The local merge's offer names its base branch first: the default branch where the change's branch was made from it at its proposal, and otherwise ask the owner which, in the offer's own line. Confirm before merging: merging into the wrong base is expensive to undo. Make the merge in the order close's references give, then record the change's checks on the merge commit, so their facts name the merge they checked; a failed merge or a red result stops the landing and is told as it stands, the merge left local and recoverable for the owner to keep or undo. A rejected push is reported, never forced. Where the commits already sit on the base branch and no remote is a forge, there is nothing to land: offer nothing, and the close section says, word for word, "nothing to land: the commits are on <branch>". A ticket's close offers none: the planning change's close offers the landing for the whole plan, its tickets' commits included.
7. Write the close section, with what the landing did and the name of each brief the change's status lists, taken from that listing and never by opening one, and never a link, since the tidy removes the working folder that holds them, and set the record's state, its "next" line, its cost and its outcome line, and every other line the record still lacks, in your own words, as close's references page says. The state is done only when the latest run of every check of the change is green: run a red check again on the final code once its cause is fixed, and while one stays red, the merged result's included, the change stays open, the "next" line names that check, and the owner hears why. A probe never enters the checks: verify's "Checks and probes" tells the two apart.
8. Remove the working files at every close, as close's references page says, once the state is done or dropped; the removal refuses while a record links to a file in them, and it stops the processes the session started: stop what you started, never what you did not.

When the work stops before it is done, close stops the change as close's references page says, keeps the working files, and leaves the rest to the close that finishes the change. A wait for the owner within the session is no stop.

## Evaluate the change

1. At close, review the conversation, the change record (its build section's deviations and the approaches it tried and dropped), the change's checks, and the diff of the change's commits, found by the change's trailer, for durable decisions.
2. Write an ADR when the work:
   - chose among meaningful alternatives;
   - abandoned a preferred design because evidence exposed a constraint;
   - established a convention, dependency, interface, data model, deployment pattern, or operational policy;
   - accepted a trade-off that a future maintainer may otherwise undo without understanding it; or
   - changes a decision documented by an existing ADR.
3. Skip an ADR for routine maintenance, implementation details, straightforward bug fixes, and choices already dictated by an accepted ADR. A deferral is not a decision: a choice put off is a line inside the decision it defers from, never an ADR or a decisions-book entry of its own. A shaping ruling that scoped the work belongs in the change record's frame section, or the plan directory's decisions file when the work splits, not in an ADR; an ADR holds the durable technical reasoning the work itself surfaced, such as a constraint discovered or an approach abandoned.
4. If no ADR is needed, state that explicitly in the close section.

## Write the ADR

1. Find the repository's existing decision home: a decisions document, or an ADR directory of its own. When one exists, write there in that home's format. Only when the repository keeps no decisions anywhere, seed `docs/adr/` on first use from this skill's `adr/README.md` and `adr/template.md`, then read `docs/adr/README.md` and `docs/adr/template.md` completely. If what the repository shows of its decision home conflicts, two homes or two naming schemes, surface the conflict to the owner rather than silently introducing another scheme.
2. In `docs/adr/`, create `docs/adr/YYYY-MM-DD-short-title.md`; in another home, add the entry in that home's own form. Use a specific, durable title and avoid sequential numbers that conflict across concurrent branches.
3. Preserve the facts from the work:
   - the need or problem;
   - the constraints encountered;
   - concrete evidence such as failed approaches, validation results, limits, or links;
   - the chosen approach and meaningful rejected alternatives;
   - positive and negative consequences; and
   - conditions under which the decision should be reconsidered.
4. Keep the ADR terse and scannable:
   - Default to one or two concise bullets under each template heading.
   - Use paragraphs only when bullets would obscure necessary reasoning.
   - Combine closely related alternatives and consequences instead of cataloging every detail.
   - Preserve the decision, evidence, trade-off, and reconsideration trigger without narrating the implementation.
5. Include the ADR in the change's commits whenever possible, and link a lasting choice from the decisions book rather than copying it there.

A decision that spans modules is recorded where a developer must stand to extend it: the ADR lives at, or is pointed at from, the extension point, and it carries an explicit checklist of the other places that must change in step, because that is the moment the reader is already committed to the change (Ousterhout, 2021). The ADR is still a dated file in the decision home; what stands at the extension point is the record's pointer and the in-step checklist the extending reader must act on. Duplicating the explanation into every dependent site drifts apart, and parking it in one dependent site hides it; where no obvious central location exists, the decision home is the fallback and the extension point gains the pointer.

## Preserve history

- Do not rewrite a landed ADR to make the old decision appear current.
- Add a new ADR when a decision changes, and link the earlier record under `Supersedes`.
- Do not add approval or status metadata. Landing with the reviewed change records acceptance; an unmerged ADR remains a proposal in its branch.

## The terms

Write down each term the change settled, the frame section's terms and any the work sharpened since, in `GLOSSARY.md` or the repository's existing glossary in its own format, when the change's scope covers that file; otherwise offer the entry in one line and write it on the owner's word. Asked for by name mid-work, write the term down right there, by the same rule.

Create files lazily: only when you have something to write. An existing glossary or vocabulary document is the home for terms, whatever its name; if the repository has none, create `GLOSSARY.md` when the first term is resolved, in the form [references/GLOSSARY-FORMAT.md](references/GLOSSARY-FORMAT.md) gives, which also says where each glossary lives in a repository of several contexts.

`GLOSSARY.md` should be totally devoid of implementation details. Do not treat `GLOSSARY.md` as a spec, a scratch pad, or a repository for implementation decisions. It is a glossary and nothing else.

### Offer ADRs sparingly

Only offer an ADR for a term change when all three are true:

1. **Hard to reverse**: the cost of changing your mind later is meaningful
2. **Surprising without context**: a future reader will wonder "why did they do it this way?"
3. **The result of a real trade-off**: there were genuine alternatives and you picked one for specific reasons

If any of the three is missing, skip the ADR. When all three hold, record it as an ADR by the steps above.

## The audit

Before the change is called done, check that its record tells the truth. Read the change's commits, found by their bindings, its recorded checks and the files it changed, which the change's status lists, and walk every claim the record makes of what was done or checked against them:

- Every claim maps to an action that happened: a commit of the change, or a check that ran.
- Each claim's evidence resolves and shows what the claim says.
- A pivot, a deviation or an abandoned approach that shaped the work and is not in the record is a gap: add it to the build section.
- Count the commits and checks as they stand at the close's end: a number the close section states is read from the change's status when the section is written, after the landing, and the save that carries the section adds no commit of the code; a statement of what holds of every commit, such as each carrying the trailer, needs no number.
- The change's status counts the commits since the last recorded check: above zero, they may hold code no recorded check saw, so record the change's checks again on the final code before it is done, and a result the record cites from a plain run is named in the close section as not recorded.
- Each part close's references page names for the audit is read before the close section says the record was audited.
- Every code commit of the change is among those its status lists. One made before the change's record opened, in a repository's first change, carries no change's trailer and is counted for no change: name it in the close section by its short hash, and leave it as it is.

Correct the record, not the story: a claim nothing backs is rewritten to say what happened, and a check the record claims that no run backs is named in the close section as not run. The audit reads the change's commits, checks and files, never a harness transcript, and no other agent runs for it.
