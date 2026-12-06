---
name: "anticipate"
description: "Attack a change's plan before the build: state each claim the build would rest on, hand the artifact and its contract to a fresh reading that tries to disprove it, reconcile every finding against the text and stop where the depth ends, at the depth the change's mode gives the step anticipate, the careful mode's premise review. Use when the mode reaches anticipate, or when the owner asks to stress-test a plan for hidden failure modes."
---

This applies only where `greenline status` runs: where it does not, ignore it.

# Anticipate

Anticipate attacks a change's plan before the build: it states the claims the build would rest on and has a fresh reading try to disprove each one, so a hidden failure mode is found while changing course is still cheap. It changes the plan only where a finding requires it and records each change in its section; a finding that would reopen a choice the owner made goes back to the owner. It never builds: the build step takes the plan as anticipate leaves it.

Before the first claim is attacked, read [method.md](method.md): the reach of the cycle, the claims worth attacking, the five steps and the red flags.

## Handoff

Consumes: the change record's frame and plan sections in ledger/<id>.md, and when the work splits the plan directory's spec.md and tickets.md
Produces: the anticipate section of ledger/<id>.md, the one line none at the modes that skip it, and otherwise the claims attacked and the findings reconciled, citing the agent's report ledger/<id>/anticipate-1.md at the independent depth; any change the findings made to the plan, recorded in that section; the reply alone when asked for by name with no change open
Next: the next step of the change's mode
