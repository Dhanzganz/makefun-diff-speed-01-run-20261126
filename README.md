# diff-speed — make.fun entry (27 November 2026)

[![diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![Rank](https://make.fun/badge/diff-speed-01-run-20261126/Dhanzganz/makefun-diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![Reward](https://make.fun/badge/diff-speed-01-run-20261126/Dhanzganz/makefun-diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

This repository is the entry for **Diff two texts faster, 27 November 2026** on [make.fun](https://make.fun/bounty/diff-speed-01-run-20261126)
($100, top 10 at $10 each, closes Sunday 29 November 2026 at 13:07 WIB / 06:07 UTC).

## What it does

`solve.js` is a drop-in replacement for makefun-diff 1.0.0: `run(input)` returns
exactly makefun-diff's patch of `{ old, new }` for every input — same lines, same
Myers greedy search with the deletion-preferring tie-break, same hunks — but much
faster. `main.ts` is the kit's driver (reads `/input/cases.json`, writes
`/output/answers.json`).

How it gets faster, without changing a single answer:

1. Every distinct line is interned once to a small integer id (one `Map` lookup per
   line), so the search compares integers instead of strings.
2. The Myers search runs over integer ids with a single flat `Int32Array` holding
   every depth's V row (values stored +1, so 0 means "no path") — no path object
   is allocated inside the search loop. The insertion candidate of one diagonal is
   carried over as the next diagonal's deletion candidate, so the loop does one V
   read per diagonal.
3. Each id array carries a sentinel past its end, so the snake loop needs no
   bounds checks.
4. Backtracking follows the same tie-break to recover the reference's exact edit
   script, then the patch is built with the reference's own hunk logic.

Pure Node stdlib, no dependencies, no network, deterministic: the same input
always yields the same bytes.

## Local validation

- Kit's own grader (`grade-local --driver process`): **4/4 cases identical,
  passed 1**, regrade reproduced byte for byte.
- Practice set, CPU time (median of 7 runs, same machine): **~625,000 µs** for the
  4 cases vs **~1,392,000 µs** for the house baseline makefun-diff 1.0.0 —
  about **2.2× faster**.
- Stress-tested against the reference on 80 freshly generated cases (20 random
  seeds × 4 cases, same generator as the competition) plus 28 edge cases
  (empty texts, identical texts, bare final lines, CRLF, all-deleted,
  all-inserted, swaps, repeated lines, non-ASCII): **identical output on every
  one**.

## License

MIT — see [LICENSE](LICENSE).
