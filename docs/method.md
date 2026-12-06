# The tuning loop

A local model gets better at your work if every mistake it makes is caught,
traced to a cause and turned into a rule it reads next time. This is the loop
that produced the rules in [../opencode](../opencode).

## Per stage

1. **Write the stage as a plan with numbers.** "Worst frame < 20 ms over a
   200-block walk at walking speed", not "make it smooth". Numbers become
   checks, and checks are what stop "done" from meaning "builds".
2. **Fresh session per stage.** Start with `/new`, not "continue". The model
   reads `PROGRESS.md` (its own handoff note from the last stage) instead of a
   compaction summary, which can invent or revive requirements.
3. **Let it work.** Don't pre-write its code. The point is to find out what it
   gets wrong.
4. **Review against the running app**, not the diff alone. A reviewer (another
   model or you) runs the real thing, measures each target and reads the diff
   for the failure classes below. Reviewing while it works lets you catch a
   wrong turn early.
5. **Score the stage** in [scorecard.md](../opencode/scorecard.md): targets met,
   checks loosened, failing work committed, checks that can't fail, runaway
   thinks, early "done" claims, invented requirements, compactions.
6. **Turn each confirmed miss into a fix in the right place:**
   - a model habit → a rule in `AGENTS.md`, a playbook row, or a line in the
     matching rule pack's "Lessons from reviews" ledger;
   - an ambiguity in your plan → better plan writing (it isn't the model's
     fault);
   - a server or harness failure → a setting (memory ceiling, concurrency,
     thinking budget).
7. **Commit per verified phase**, so any stage rolls back on its own.

The process columns of the scorecard should trend to zero while targets hold.
If a rule doesn't move its column, rewrite or remove it.

## What the rules layer contains

- **`opencode/AGENTS.md`**: global working rules: start-of-task checks, context
  economy (it runs locally, every token costs time), editing discipline, the
  mistake checklist, strict tests, verification, report format, handoff notes,
  git, and **section 11, a playbook**: "when this happens, do this". A playbook
  row replaces deliberation with a lookup, which is what a model that circles
  needs.
- **`opencode/rules/*.md`**: packs per project type (browser, web app, web
  site, games, animation, backend, database, security, art). Each ends with a
  ledger of real mistakes.
- **`bin/oc-rules`**: detects a project's stack and writes the matching packs
  into its `opencode.jsonc` `instructions`.
- **Server guards**: oMLX's thinking budget, memory ceiling and concurrency
  (see [profiles](../profiles/README.md)).

## Failure classes worth checking every review

- Thresholds loosened or measurements shortened to get a pass.
- Checks that can't fail (prove each one fails with the feature disabled).
- Diagnosis from a proxy metric instead of counting the real work.
- Comments that state things nobody measured.
- Requirements that trace only to a compaction summary.
- Seams: two files that must agree (a constant and its use, a layout and its
  test).
- "Done" while a target is still failing.
- A pass on a re-run after a fail, with no code change (a flaky check).
- Tests whose expected values come from the code's own tables or constants.
- Results that depend on order (which chunk, column or file was processed
  first). Test both orders.
- Two numbers compared side by side but measured with different clocks or
  methods.

## Rules reload live

OpenCode re-reads `AGENTS.md` and the rule packs during a session, so a ledger
line written during review can reach the model before you send any message.
Lines that name the exact bad expression, number or file get acted on; lines
that only describe a symptom mostly don't. Write ledger lines as if the model
will read them in the next minute, because it may.

## Why not just a better prompt

Prompts don't remember. The ledger lines are dated, specific and traceable to
an incident, so you can tell which rules earn their place, and the benchmark
(`bin/oc-bench`) tells you whether a change helped or only felt like it did.
