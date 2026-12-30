/* Suggested fingering, for notes an edition leaves unfingered (pure). Each hand is fingered on its own,
   note group by note group (a single note or a chord), choosing the fingers with the least cost over the
   whole line, so a passage is fingered as a whole, not note by note. The costs follow the rules pianists
   and fingering studies use (after Parncutt et al., 1997): each pair of fingers has a span it covers
   comfortably and one it can reach at all; the thumb can pass under (and fingers over it), other fingers
   do not cross; the 4th and 5th are weaker; the thumb and 5th avoid black keys among white ones; one finger
   does not play two different notes in a row. A finger the edition gives is kept, and the line is fingered
   around it. These are suggestions, and the app marks them as such. */

const BLACK = new Set([1, 3, 6, 8, 10]);
const isBlackKey = m => BLACK.has(((m % 12) + 12) % 12);

/* spans for a pair of fingers (lower finger first), in semitones from the lower finger's note to the
   higher finger's, in the right hand: [min practical, min comfortable, min relaxed, max relaxed, max
   comfortable, max practical]. A negative span is a crossing (only with the thumb). */
const SPAN = {
  '1-2': [-5, -3, 1, 5, 8, 10],
  '1-3': [-4, -2, 3, 7, 10, 12],
  '1-4': [-3, -1, 5, 9, 11, 13],
  '1-5': [-1, 1, 7, 10, 13, 15],
  '2-3': [1, 1, 1, 2, 3, 5],
  '2-4': [1, 2, 3, 4, 5, 7],
  '2-5': [2, 4, 5, 6, 8, 10],
  '3-4': [1, 1, 1, 2, 2, 4],
  '3-5': [1, 2, 3, 5, 7, 8],
  '4-5': [1, 1, 1, 2, 3, 5],
};

// the cost of playing note b with finger fb right after note a with finger fa (one hand; LH mirrored).
// legato: b follows a at once in a single line (a melody, not a hand moving from chord to chord)
function fingerStepCost(a, fa, b, fb, lh, legato = true) {
  // the same finger on another note: no legato that way; between chords or after a gap, just a move
  if (fa === fb) return a === b ? 0 : legato ? 9 : 0.5 + Math.abs(b - a) * 0.15;
  let lo = fa;
  let hi = fb;
  let span = lh ? a - b : b - a;
  if (fa > fb) {
    lo = fb;
    hi = fa;
    span = -span;
  }
  const [minP, minC, minR, maxR, maxC, maxP] = SPAN[`${lo}-${hi}`];
  let c = 0;
  if (span < minP || span > maxP) c += 20; // out of reach, or a crossing the fingers cannot make
  if (span > maxC) c += 2 * (span - maxC); // a stretch
  if (span < minC) c += 2 * (minC - span);
  if (span > maxR) c += span - maxR; // larger than relaxed
  if (span < minR && span >= 0) c += (minR - span) * (lo === 1 ? 1 : 2); // (a crossing is costed below)
  // passing the thumb: fine on white keys, harder when the thumb takes a black one
  if (span < 0 && lo === 1) c += isBlackKey(lo === fa ? a : b) ? 3 : 1;
  if (fb === 4) c += 0.2; // the weaker fingers, a little
  if (fb === 5) c += 0.25;
  // a hand in position: about a key per finger (a 3rd between 1 and 3, not 1 and 2)
  c += Math.abs(span - (hi - lo) * 1.75) * 0.15;
  if (fa === 3 && fb === 4) c += 0.5; // 3 and 4 in a row are the least independent
  return c;
}
// a black key for the thumb or the 5th finger
const fingerKeyCost = (m, f) => (isBlackKey(m) && (f === 1 || f === 5) ? (f === 1 ? 2 : 1) : 0);

// the finger choices for a group of notes sounding together (ascending): fingers rising with pitch in the
// right hand and falling in the left, each chord in reach of the hand
function fingerChoices(ms, lh, fixed) {
  const k = ms.length;
  const out = [];
  const rec = (i, start, acc) => {
    if (i === k) return out.push(acc.slice());
    for (let f = start; f <= 5; f++) {
      acc.push(f);
      rec(i + 1, f + 1, acc);
      acc.pop();
    }
  };
  rec(0, 1, []);
  return out
    .map(fs => (lh ? fs.slice().reverse() : fs)) // (left hand: the lowest note takes the highest finger)
    .filter(fs => fs.every((f, i) => !fixed[i] || fixed[i] === f))
    .map(fs => {
      let c = 0;
      for (let i = 0; i + 1 < k; i++) {
        // within a chord, only the reach matters
        const a = Math.min(fs[i], fs[i + 1]);
        const b = Math.max(fs[i], fs[i + 1]);
        const span = ms[i + 1] - ms[i];
        const [, minC, , , maxC, maxP] = SPAN[`${a}-${b}`];
        const [, , minR, maxR] = SPAN[`${a}-${b}`];
        if (span > maxP) c += 20;
        if (span > maxC) c += 2 * (span - maxC);
        if (span < minC) c += 2 * (minC - span);
        if (span > maxR) c += span - maxR;
        if (span < minR) c += minR - span;
        c += Math.abs(span - (b - a) * 1.75) * 0.15; // (a key per finger, as in a melody)
      }
      ms.forEach((m, i) => (c += fingerKeyCost(m, fs[i])));
      return { fs, c };
    });
}

/* notes: [{t, d, m, h, f}] (h 0 right hand, 1 left; f the edition's finger or 0). Returns a finger for
   every note (the edition's where it has one, else the suggestion), as an array in the same order, and
   which of them are suggested. */
export function suggestFingers(notes) {
  const fing = notes.map(n => n.f || 0);
  const suggested = notes.map(() => false);
  for (const h of [0, 1]) {
    const lh = h === 1;
    // the hand's note groups, in time order
    const idx = notes.map((n, i) => i).filter(i => notes[i].h === h && notes[i].d > 0);
    idx.sort((x, y) => notes[x].t - notes[y].t || notes[x].m - notes[y].m);
    const groups = [];
    for (const i of idx) {
      const g = groups[groups.length - 1];
      if (g && Math.abs(notes[g.ix[0]].t - notes[i].t) < 1e-3) {
        if (!g.ix.some(j => notes[j].m === notes[i].m)) g.ix.push(i);
        else g.dupes.push(i);
      } else groups.push({ ix: [i], dupes: [] });
    }
    // too many notes for one hand at once (a misplaced voice): leave that group unfingered
    const usable = groups.filter(g => g.ix.length <= 5);
    if (!usable.length) continue;
    // Viterbi over the groups: the cheapest fingering of the whole line
    const layers = usable.map(g => {
      const ms = g.ix.map(i => notes[i].m);
      return {
        g,
        ms,
        opts: fingerChoices(
          ms,
          lh,
          g.ix.map(i => fing[i]),
        ),
      };
    });
    layers.forEach(L => {
      // (an edition's fingers that no shape fits: fall back to any shape)
      if (!L.opts.length)
        L.opts = fingerChoices(
          L.ms,
          lh,
          L.ms.map(() => 0),
        );
    });
    const best = [layers[0].opts.map(o => o.c)];
    const back = [layers[0].opts.map(() => -1)];
    for (let k = 1; k < layers.length; k++) {
      const P = layers[k - 1];
      const L = layers[k];
      // after a rest, or a long note, the hand can move freely: the step counts for less
      const gap = notes[L.g.ix[0]].t - Math.max(...P.g.ix.map(i => notes[i].t + notes[i].d));
      const free = gap > 0.5 ? 0.25 : 1;
      const legato = gap < 0.05 && P.ms.length === 1 && L.ms.length === 1;
      const row = [];
      const from = [];
      L.opts.forEach(o => {
        let bc = Infinity;
        let bj = 0;
        P.opts.forEach((p, j) => {
          // the move from the last group: lowest to lowest and highest to highest note
          const lo = fingerStepCost(P.ms[0], p.fs[0], L.ms[0], o.fs[0], lh, legato);
          const hiP = P.ms.length - 1;
          const hiL = L.ms.length - 1;
          const hi = hiP || hiL ? fingerStepCost(P.ms[hiP], p.fs[hiP], L.ms[hiL], o.fs[hiL], lh, legato) : lo;
          // (with time to move, a leap is the hand moving, not a stretch: it costs little)
          let step = hiP || hiL ? (lo + hi) / 2 : lo;
          if (gap >= 0.2) step = Math.min(step, 1);
          const c = best[k - 1][j] + step * free;
          if (c < bc) {
            bc = c;
            bj = j;
          }
        });
        row.push(bc + o.c);
        from.push(bj);
      });
      best.push(row);
      back.push(from);
    }
    // walk back and write the fingers
    let j = best[best.length - 1].indexOf(Math.min(...best[best.length - 1]));
    for (let k = layers.length - 1; k >= 0; k--) {
      const L = layers[k];
      L.g.ix.forEach((i, q) => {
        if (!fing[i]) {
          fing[i] = L.opts[j].fs[q];
          suggested[i] = true;
        }
      });
      // a note doubled in another voice takes the same finger
      L.g.dupes.forEach(i => {
        const twin = L.g.ix.find(x => notes[x].m === notes[i].m);
        if (!fing[i]) {
          fing[i] = fing[twin];
          suggested[i] = suggested[twin];
        }
      });
      j = back[k][j];
    }
  }
  return { fing, suggested };
}
