[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/competitions/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/SachinBairagi/diff-speed-01-run-20261126/rank.svg)](https://make.fun/competitions/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/SachinBairagi/diff-speed-01-run-20261126/reward.svg)](https://make.fun/competitions/diff-speed-01-run-20261126)

# Diff two texts faster

A faster drop-in for make.fun's own makefun-diff 1.0.0: `solve.js` answers
every case with exactly the patch makefun-diff returns, and does it with
far less CPU time.

How it works: each case's lines are numbered once through a `Map`, so
equality is an integer compare; the common prefix and suffix are trimmed on
the numbers; the middle is solved with Myers's greedy search over typed
arrays, keeping every depth's V vector in one flat trace so the exact
script (deletion wins ties, no edge diagonal pruned, every equal run
followed to its end) can be walked back out; the patch is emitted with 3
kept lines of context, runs at most 6 kept lines apart sharing a hunk.

`solve.js` is a dependency-free ES module exporting `run(input)`.
`main.ts` is the program the harness runs: it reads `/input/cases.json`,
answers each case with `run`, and writes `/output/answers.json`.

Entry for the make.fun competition
[Diff two texts faster, 27 November 2026](https://make.fun/competitions/diff-speed-01-run-20261126).
