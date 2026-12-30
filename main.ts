// Last-Line Deduper — fastest Node 22 dedup (make.fun bounty entry).
//
// Keep one copy of every distinct line: the copy at its LAST occurrence,
// in the order of those last occurrences, byte-exact.
//
// Method: walk the file backwards so the first time a line is met is its
// last occurrence. Line boundaries are found four bytes at a time with a
// SWAR scan for LF over a Uint32 view. Met lines live in a custom
// open-addressing table (quadratic probing) that stores, per distinct
// line, the end offset of its kept copy; a candidate match is always
// confirmed by comparing every byte, so hash collisions (planted or not)
// cannot change the answer. Kept lines are compacted in place towards
// the end of the input buffer — a kept line whose copy is already in
// place is not copied at all — and the tail of the buffer is the output.
//
// Short lines are hashed over all their bytes (FNV-1a); long lines by
// length plus five sampled 4-byte windows, with the full byte compare
// deciding equality. The table is sized from a sampled line count and
// grows (rehashing from the kept copies) if it ever fills past 3/4.

import fs from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || process.env.INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || process.env.OUTPUT_DIR || '/output';
const names = fs.readdirSync(inDir);
let name = names[0];
for (const nm of names) if (nm.endsWith('.in')) { name = nm; break; }
const b = fs.readFileSync(inDir + '/' + name);
const n = b.length;

function hashLine(s, e) {
  const len = e - s;
  if (len <= 12) {
    let h = 0x811c9dc5 | 0;
    for (let j = e - 1; j >= s; j--) h = Math.imul(h ^ b[j], 0x01000193);
    return h ^ len;
  }
  let h = len ^ Math.imul(b[s] | b[s + 1] << 8 | b[s + 2] << 16 | b[s + 3] << 24, 0x9e3779b1);
  h ^= Math.imul(b[e - 4] | b[e - 3] << 8 | b[e - 2] << 16 | b[e - 1] << 24, 0x85ebca6b);
  const m = s + (len >> 1);
  h ^= Math.imul(b[m - 2] | b[m - 1] << 8 | b[m] << 16 | b[m + 1] << 24, 0xc2b2ae35);
  const q = s + (len >> 2);
  h ^= Math.imul(b[q] | b[q + 1] << 8 | b[q + 2] << 16 | b[q + 3] << 24, 0x27d4eb2f);
  const r = s + ((len * 3) >> 2);
  h ^= Math.imul(b[r - 4] | b[r - 3] << 8 | b[r - 2] << 16 | b[r - 1] << 24, 0x165667b1);
  return h ^ len;
}

// Size the table from a sampled line count (distinct <= lines).
let size = 1024;
if (n > 0) {
  const sampleLen = Math.min(n, 65536);
  const sampleStart = (n - sampleLen) >> 1;
  let lf = 0;
  for (let i = sampleStart; i < sampleStart + sampleLen; i++) if (b[i] === 10) lf++;
  const estLines = lf * n / sampleLen;
  while (size < estLines * 1.35 + 16 && size < 4194304) size <<= 1;
}
let mask = size - 1;
let limit = (size * 3) >> 2;
let pos = new Int32Array(size); // per slot: end+1 of the kept copy, 0 = empty
let inserts = 0;
let w = n; // start of the compacted output region [w, n)

function grow() {
  const old = pos;
  size <<= 1; mask = size - 1; limit = (size * 3) >> 2;
  pos = new Int32Array(size);
  for (let i = 0; i < old.length; i++) {
    const p = old[i];
    if (p === 0) continue;
    const ce = p - 1;
    let cs = ce;
    while (cs > w && b[cs - 1] !== 10) cs--;
    let idx = hashLine(cs, ce) & mask, step = 1;
    while (pos[idx] !== 0) { idx = (idx + step) & mask; step++; }
    pos[idx] = p;
  }
}

// Line content is b[s..e), its LF is at e. Keep it iff not seen yet
// (scanning backwards, "not seen" means this is its last occurrence).
function processLine(s, e) {
  if (inserts >= limit) grow();
  const len = e - s;
  let idx = hashLine(s, e) & mask, step = 1, dup = false;
  for (;;) {
    const p = pos[idx];
    if (p === 0) { pos[idx] = w; inserts++; break; }
    const ce = p - 1, cs = ce - len;
    // The kept copy must really start at cs: either it is the first line
    // of the output region, or the byte before it is its predecessor's LF.
    // (A shorter candidate is caught by the byte compare hitting that LF;
    // a longer one by this start check.)
    if (cs >= w && (cs === w || b[cs - 1] === 10) &&
        (len === 0 || (b[cs] === b[s] && b[ce - 1] === b[e - 1]))) {
      let eq = true;
      for (let j = 1; j < len - 1; j++) {
        if (b[cs + j] !== b[s + j]) { eq = false; break; }
      }
      if (eq) { dup = true; break; }
    }
    idx = (idx + step) & mask; step++;
  }
  if (!dup) {
    if (w !== e + 1) {
      let d = w - 1;
      for (let j = e; j >= s; j--) b[d--] = b[j];
    }
    w -= len + 1;
  }
}

if (n > 0) {
  let e = n - 1; // LF ending the current line
  if (n >= 8192 && b.byteOffset % 4 === 0) {
    // Tail bytes past the last whole word first.
    const wordEnd = n & ~3;
    for (let i = n - 2; i >= wordEnd; i--) {
      if (b[i] === 10) { processLine(i + 1, e); e = i; }
    }
    const u32 = new Uint32Array(b.buffer, b.byteOffset, n >> 2);
    for (let wi = (n >> 2) - 1; wi >= 0; wi--) {
      const x = u32[wi] ^ 0x0a0a0a0a;
      let found = (x - 0x01010101) & ~x & 0x80808080;
      while (found !== 0) {
        const bit = 31 - Math.clz32(found);
        const p = wi * 4 + (bit >> 3);
        // The SWAR test can flag a 0x0B byte after an LF (borrow); verify.
        if (p < e && b[p] === 10) { processLine(p + 1, e); e = p; }
        found &= ~(0x80 << (bit & 24));
      }
    }
    processLine(0, e);
  } else {
    for (let i = n - 2; i >= 0; i--) {
      if (b[i] === 10) { processLine(i + 1, e); e = i; }
    }
    processLine(0, e);
  }
}

const outPath = outDir + '/' + name.replace(/\.in$/, '') + '.out';
try {
  fs.writeFileSync(outPath, b.subarray(w, n));
} catch {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outPath, b.subarray(w, n));
}
