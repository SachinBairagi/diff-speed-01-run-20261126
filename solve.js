// A faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns make.fun's own patch of input { old, new }, two texts, as
// one JSON string: exactly what makefun-diff 1.0.0 returns for the same input.
// The method is my own: lines are numbered once per case through a Map, the
// common head and tail are trimmed on the numbers, and the middle is solved
// with Myers's greedy search over typed arrays, keeping every depth's V
// vector in one flat trace so the script can be walked back out exactly.
//
// The search follows the rule makefun-diff states: for each depth d and each
// diagonal k, the furthest point is the deletion's when the deletion and the
// insertion reach the same point into the old text, a move past either
// text's end is no candidate, no edge diagonal is pruned, and every run of
// equal lines is followed as far as it goes. The first path to reach both
// ends is the script. The patch is then emitted with 3 kept lines of
// context around each change run, runs at most 6 kept lines apart sharing
// a hunk, deletions before insertions, and a "%" line after a line that
// ends its text with no newline.
//
// No dependencies, no I/O, no clock reads, no randomness: the same input
// always returns the same string.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** Cut a text after every "\n" (the only separator); a last line with no "\n" is a line too. */
function splitLines(text) {
  const lines = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      if (start < text.length) lines.push(text.slice(start));
      return lines;
    }
    lines.push(text.slice(start, nl + 1));
    start = nl + 1;
  }
}

/**
 * The edit script of the middle slice, as runs { kind, count } in order.
 * a and b hold line ids, n and m their lengths. The caller has already
 * trimmed the common prefix and suffix, so neither slice is a prefix of
 * the other in a way the search would trivially finish at depth 0... in
 * general the search still starts at depth 0 and may finish there.
 */
function middleRuns(a, b, n, m) {
  const total = n + m;
  // The trace: one V vector per depth, so backtracking can walk the exact
  // depths the forward search took. Row d is an Int32Array of length
  // 2d+1, diagonal k at index k+d, holding the furthest old lines
  // consumed (-1 where no path of that depth reaches the diagonal).
  // Every slot a depth visits is written, value or -1, so no row needs
  // filling and no later read can see a stale entry.
  const trace = [];

  // Depth 0: the snake from the first lines.
  let x = 0;
  while (x < n && x < m && a[x] === b[x]) x++;
  const row0 = new Int32Array(1);
  row0[0] = x;
  trace[0] = row0;
  let depth = 0;
  let finalK = 0;
  if (x !== n || x !== m) {
    let done = false;
    for (let d = 1; d <= total && !done; d++) {
      const P = trace[d - 1];
      const row = new Int32Array(2 * d + 1);
      trace[d] = row;
      // j = k + d runs 0, 2, ..., 2d. The deletion comes from diagonal
      // k-1 of the row before, at index j-2; the insertion from diagonal
      // k+1, at index j (both one step out at the row's ends, hence -1).
      for (let j = 0; j <= 2 * d; j += 2) {
        const k = j - d;
        const vDel = j >= 2 ? P[j - 2] : -1;
        const vIns = j < 2 * d ? P[j] : -1;
        const canDel = vDel !== -1 && vDel < n;
        const canIns = vIns !== -1 && vIns - k <= m;
        if (!canDel && !canIns) {
          row[j] = -1;
          continue;
        }
        // The deletion's point into the old text is vDel; the insertion's
        // is vIns - 1 (its old position). The deletion wins ties.
        let xx;
        if (canDel && (!canIns || vDel + 1 >= vIns)) xx = vDel + 1;
        else xx = vIns;
        let y = xx - k;
        while (xx < n && y < m && a[xx] === b[y]) {
          xx++;
          y++;
        }
        row[j] = xx;
        if (xx === n && y === m) {
          depth = d;
          finalK = k;
          done = true;
          break;
        }
      }
    }
    if (!done) throw new Error('diff: the search ended without reaching both ends');
  }

  // Walk the trace back out: at each depth the step that was taken and
  // the snake that followed it. Segments come out deepest-first.
  const segs = [];
  let k = finalK;
  let cx = n;
  for (let d = depth; d >= 1; d--) {
    const P = trace[d - 1];
    const j = k + d;
    const vDel = j >= 2 ? P[j - 2] : -1;
    const vIns = j < 2 * d ? P[j] : -1;
    const canDel = vDel !== -1 && vDel < n;
    const canIns = vIns !== -1 && vIns - k <= m;
    const isDel = canDel && (!canIns || vDel + 1 >= vIns);
    const xPrev = isDel ? vDel : vIns;
    const xStart = isDel ? vDel + 1 : vIns;
    segs.push({ keep: cx - xStart, edit: isDel ? DEL : INS });
    k = isDel ? k - 1 : k + 1;
    cx = xPrev;
  }
  segs.push({ keep: cx, edit: -1 });

  // Forward order, coalescing runs of one kind. At each depth the edit
  // comes first (the step from the previous depth) and the snake after
  // it; depth 0 is only its opening snake.
  const runs = [];
  const push = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  for (let i = segs.length - 1; i >= 0; i--) {
    if (segs[i].edit !== -1) push(segs[i].edit, 1);
    push(KEEP, segs[i].keep);
  }
  return runs;
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff: the input is { old, new }, two strings');
  }
  const oldLines = splitLines(input.old);
  const newLines = splitLines(input.new);
  const n = oldLines.length;
  const m = newLines.length;

  // Number the lines once, old and new through one Map, so equal lines
  // (their "\n", or its absence, included) share an id. Fresh per case:
  // nothing carries from one case to the next.
  const ids = new Map();
  const a = new Int32Array(n);
  const b = new Int32Array(m);
  let next = 0;
  for (let i = 0; i < n; i++) {
    let id = ids.get(oldLines[i]);
    if (id === undefined) {
      id = next++;
      ids.set(oldLines[i], id);
    }
    a[i] = id;
  }
  for (let j = 0; j < m; j++) {
    let id = ids.get(newLines[j]);
    if (id === undefined) {
      id = next++;
      ids.set(newLines[j], id);
    }
    b[j] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const runs = [];
  const push = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  push(KEEP, prefix);
  if (n - prefix - suffix > 0 || m - prefix - suffix > 0) {
    for (const r of middleRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix), n - prefix - suffix, m - prefix - suffix)) {
      push(r.kind, r.count);
    }
  }
  push(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between
  // two kept lines, at old line o and new line p.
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
    if (r.kind === DEL) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 6 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * 3) h.push(c);
    else hunks.push([c]);
  }

  // Emit: the header, then each hunk with its lines. A line that ends
  // its text with no newline is written with one and followed by "%".
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const written = (op, line) => (line.endsWith('\n') ? op + line : op + line + '\n%\n');
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', oldLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', oldLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', newLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', oldLines[at]));
  }
  return out.join('');
}
