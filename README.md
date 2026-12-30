# Last-Line Deduper — fastest Node 22 dedup

[![Competition](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133.svg)](https://make.fun/c/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![Rank](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/mojizaizai/last-line-deduper-node/rank.svg)](https://make.fun/c/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![Reward](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/mojizaizai/last-line-deduper-node/reward.svg)](https://make.fun/c/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)

Entry for the make.fun bounty "Last-Line Deduper: fastest Node 22 dedup":
collapse duplicate lines keeping each line's **last** occurrence, in the
order of those last occurrences, byte-exact, with the least CPU time.

## How it works

`main.ts` (plain JavaScript, Node.js built-ins only) reads the one file in
`/input` and writes the deduplicated text to `/output`:

- **Backwards walk.** Scanning from the end, the first time a line is met
  is its last occurrence, so one pass decides every line.
- **SWAR line scan.** LF bytes are found four at a time over a `Uint32`
  view of the buffer (with the classic borrow false-positive — a `0x0B`
  byte after an LF — verified away byte-exactly).
- **Custom hash table.** Distinct lines live in an open-addressing table
  (quadratic probing, `Int32Array`) storing the end offset of each kept
  copy. Short lines are hashed over all their bytes (FNV-1a); long lines
  by length plus five sampled 4-byte windows. Every candidate match is
  confirmed by comparing **all** bytes, so planted 32-bit hash collisions
  and same-length/same-ends lines cannot change the answer.
- **In-place compaction.** Kept lines are moved together towards the end
  of the input buffer; a line already in place is not copied at all. The
  buffer tail is written out as the answer — no output allocation, no
  string decoding (a BOM or any other bytes pass through untouched).
- The table is sized from a sampled line count and rehashes from the kept
  copies if it ever fills past 3/4.

## Local check

All six public examples (including the 4.1 MB practice file, 739,500
lines) reproduce the reference output byte for byte, as do fuzz cases
with tiny alphabets (heavy duplication/collisions), vertical-tab/form-feed
bytes inside lines, BOM, combining accents, 5,000-byte lines, and
300,000 distinct lines. On the practice file the whole process runs in
roughly 45% of the wall time of a `split('\n')` + `Set` implementation
on the same machine (net of Node startup, about 2.3x faster).
