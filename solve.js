// Fast drop-in for makefun-diff 1.0.0 (MIT, written for this bounty): run(input) returns
// exactly makefun-diff's patch of { old, new }, but much faster.
//
// How it stays identical: the patch rule is the reference's own (see the kit's
// baselines/makefun-diff/vendor/makefun-diff/index.js header): common line prefix, then
// common suffix, then Myers's greedy search from the first lines, deletion preferred
// when deletion and insertion reach the same point, no edge-diagonal pruning, snakes
// followed as far as they go; the first path to reach both ends is the script; hunks
// hold change runs at most 2*CONTEXT kept lines apart with CONTEXT kept lines around.
//
// How it gets faster: the reference builds one linked-list path object per (depth,
// diagonal) step plus one per snake, and compares line strings on every snake step.
// This version interns every distinct line to a small integer id once (one Map lookup
// per line), then runs the same search over integer ids with a single flat Int32Array
// holding every depth's V row (values stored +1 so 0 means "no path"), and backtracks
// with the same tie-break. No object is allocated inside the search loop.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** Split a text into lines exactly as the reference does, interning each line to an id. */
function tokenize(text, intern, byId) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = [];
  const ids = new Int32Array(parts.length);
  let n = 0;
  for (let i = 0; i < last; i++) {
    const line = parts[i] + '\n';
    lines.push(line);
    let id = intern.get(line);
    if (id === undefined) {
      id = byId.length;
      intern.set(line, id);
      byId.push(line);
    }
    ids[n++] = id;
  }
  if (parts[last] !== '') {
    const line = parts[last];
    lines.push(line);
    let id = intern.get(line);
    if (id === undefined) {
      id = byId.length;
      intern.set(line, id);
      byId.push(line);
    }
    ids[n++] = id;
  }
  return { lines, ids: ids.subarray(0, n) };
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const intern = new Map();
  const byId = [];
  const a = tokenize(input.old, intern, byId);
  const b = tokenize(input.new, intern, byId);
  const aIds = a.ids;
  const bIds = b.ids;
  const n = aIds.length;
  const m = bIds.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  // Myers's greedy search over the middle slices, as Int32Array views (no copies),
  // each with a sentinel past its end (-1 and -2, never equal to a line id or to each
  // other) so the snake loop needs no bounds checks.
  const A = new Int32Array(n - suffix - prefix + 1);
  A.set(aIds.subarray(prefix, n - suffix));
  A[A.length - 1] = -1;
  const B = new Int32Array(m - suffix - prefix + 1);
  B.set(bIds.subarray(prefix, m - suffix));
  B[B.length - 1] = -2;
  const N = A.length - 1;
  const M = B.length - 1;

  // V rows, one flat array: row d starts at d*d and holds 2d+1 entries, index k+d.
  // Values store x+1 (old lines consumed plus one), so 0 means "no path on that diagonal".
  let capD = 4096;
  let V = new Int32Array(capD * capD);
  const grow = (d) => {
    while ((d + 1) * (d + 1) > V.length) {
      capD *= 2;
      const next = new Int32Array(capD * capD);
      next.set(V);
      V = next;
    }
  };

  let foundD = -1;
  let foundK = 0;
  {
    // d = 0: the snake from (0, 0).
    let x = 0;
    let y = 0;
    while (A[x] === B[y]) {
      x++;
      y++;
    }
    V[0] = x + 1;
    if (x >= N && y >= M) {
      foundD = 0;
      foundK = 0;
    }
  }
  const maxEdit = N + M;
  for (let d = 1; foundD < 0 && d <= maxEdit; d++) {
    grow(d);
    const base = d * d;
    const prev = (d - 1) * (d - 1);
    // The insertion candidate of diagonal k is the deletion candidate of diagonal
    // k+2 (same V row entry), so one V read per diagonal serves both, carried in
    // `carry`; a move past the end of either text is no candidate. Deletion wins ties.
    let idx = base;
    let pidx = prev;
    let carry = -1;
    for (let k = -d; k <= d; k += 2) {
      const xDel = k > -d && carry >= 0 && carry < N ? carry : -1;
      let nextCarry = -1;
      if (k < d) nextCarry = V[pidx] - 1;
      const xIns = k < d && nextCarry >= 0 && nextCarry - k - 1 < M ? nextCarry : -1;
      if (xDel < 0 && xIns < 0) {
        V[idx] = 0;
        carry = nextCarry;
        idx += 2;
        pidx += 2;
        continue;
      }
      let x = xDel >= 0 && (xIns < 0 || xDel + 1 >= xIns) ? xDel + 1 : xIns;
      let y = x - k;
      while (A[x] === B[y]) {
        x++;
        y++;
      }
      V[idx] = x + 1;
      if (x >= N && y >= M) {
        foundD = d;
        foundK = k;
        break;
      }
      carry = nextCarry;
      idx += 2;
      pidx += 2;
    }
  }
  if (foundD < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack the winning path with the same tie-break, collecting segments newest-first.
  const segs = [];
  let d = foundD;
  let k = foundK;
  let x = V[d * d + (k + d)] - 1;
  while (d > 0) {
    const prev = (d - 1) * (d - 1);
    let xDel = -1;
    let xIns = -1;
    if (k > -d) {
      const s = V[prev + (k - 1 + d - 1)];
      if (s !== 0) {
        const v = s - 1;
        if (v < N) xDel = v;
      }
    }
    if (k < d) {
      const s = V[prev + (k + 1 + d - 1)];
      if (s !== 0) {
        const v = s - 1;
        if (v - k - 1 < M) xIns = v;
      }
    }
    if (xDel >= 0 && (xIns < 0 || xDel + 1 >= xIns)) {
      const snake = x - xDel - 1;
      if (snake > 0) segs.push([KEEP, snake]);
      segs.push([DELETE, 1]);
      x = xDel;
      k = k - 1;
    } else {
      const snake = x - xIns;
      if (snake > 0) segs.push([KEEP, snake]);
      segs.push([INSERT, 1]);
      x = xIns;
      k = k + 1;
    }
    d--;
  }
  if (x > 0) segs.push([KEEP, x]);

  // The runs of the edit script, in order, same-kind runs merged.
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  for (let i = segs.length - 1; i >= 0; i--) {
    const seg = segs[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === seg[0]) last.count += seg[1];
    else runs.push({ kind: seg[0], count: seg[1] });
  }
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const aLines = a.lines;
  const bLines = b.lines;
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, aLines[at]));
  }
  return out.join('');
}
