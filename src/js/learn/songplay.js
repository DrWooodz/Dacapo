/* Playing along with a whole piece: the clock that moves through it, at your tempo.
   Two ways:
     wait  the music moves on its own and stops at each note of yours until you play it (no hurry, no score)
     play  the music keeps time; each of your notes is caught if you play it near its moment, and scored
   Each hand is yours, played for you by DaCapo, or off (silent and hidden). Tempo in percent of the piece's,
   a metronome, a loop of bars, and moving anywhere in the piece. The view (views/songplay.js) draws it.

   Time is in the piece's quarter-note beats (pos); the clock turns wall time into beats at bpm × pct. */
import { Log } from '../core/log.js';
import { clamp } from '../core/util.js';
import { AudioEngine } from '../core/audio.js';
import { Input, sameNote } from '../core/input.js';
import { nameOf, spellAcc } from '../music/theory.js';
import { Library } from '../music/library.js';

const HAND_OF = h => (h ? 'lh' : 'rh');

// the notes of a piece, ready to play along with: each with its name, hand and finger
function songNotes(pid) {
  const p = Library.get(pid);
  const bars = Library.bars(pid);
  const notes = Library.fingered(pid)
    .filter(n => n.d > 0) // (grace notes are left to the score)
    .map((n, i) => ({
      i,
      t: n.t,
      d: n.d,
      m: n.m,
      hand: HAND_OF(n.h),
      f: n.f || 0,
      fs: !!n.fs, // a finger DaCapo suggests (the edition gives none)
      full: nameOf(spellAcc(n.m, n.acc)),
      name: nameOf(spellAcc(n.m, n.acc)).replace(/\d+$/, ''),
    }))
    .sort((a, b) => a.t - b.t || a.m - b.m || b.d - a.d)
    // the same key struck twice at once (two voices sharing a note) is one note, the longer
    .filter((n, i, l) => !(i && l[i - 1].m === n.m && Math.abs(l[i - 1].t - n.t) < 1e-3));
  notes.forEach((n, i) => (n.i = i));
  const end = Math.max(bars[bars.length - 1], ...notes.map(n => n.t + n.d));
  return { p, bars, notes, end };
}

// the bar a beat falls in
export function barAt(bars, t) {
  let lo = 0;
  let hi = bars.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bars[mid] <= t + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}

/* the clock and the judging. opts: {mode, hands: {rh, lh}: 'you'|'auto'|'off', pct, metro, loop: {a, b}
   bars or null}. on: {hit(n), miss(n), wrong(m), done(recap), change()} */
export function createSongPlayer(pid, opts = {}, on = {}) {
  const S = songNotes(pid);
  const { bars, notes } = S;
  const meter = bar => Library.meter(pid, bar);
  const o = {
    mode: 'wait',
    hands: { rh: 'you', lh: 'you' },
    pct: 100,
    metro: false,
    loop: null,
    ...opts,
  };
  const st = {
    status: 'stopped', // stopped | countin | running | done
    pos: bars[0],
    t0: 0, // wall time (ms) at pos0
    pos0: bars[0],
    held: false, // wait mode: holding at a note of yours
    holdSince: 0,
    waited: 0, // ms spent holding, this run
    gi: 0, // wait mode: the next group of your notes
    got: new Set(),
    sched: 0, // the next note (index) to sound for an auto hand
    click: 0, // the next metronome beat to sound
    res: new Map(), // note index -> {ok, dev} (play mode) | {ok, tries} (wait mode)
    wrong: [], // [{t, m}]
    lit: new Map(), // midi -> 'ok' | 'bad' | 'auto', for the keyboard (with when it was set)
    startPos: bars[0],
    t: 0,
    passes: 0,
  };
  const P = {
    S,
    o,
    st,
    role: n => o.hands[n.hand],
    get bpm() {
      return (Library.tempoAt(pid, barAt(bars, st.pos)) || S.p.bpm) * (o.pct / 100);
    },
    msBeat() {
      return 60000 / this.bpm;
    },
  };
  const mine = () => notes.filter(n => P.role(n) === 'you');
  // your notes in chords: the notes starting together (wait mode waits for all of them)
  let groups = [];
  const regroup = () => {
    groups = [];
    for (const n of mine()) {
      const g = groups[groups.length - 1];
      if (g && Math.abs(g.t - n.t) < 1e-3) g.notes.push(n);
      else groups.push({ t: n.t, notes: [n] });
    }
  };
  regroup();
  const loopEnd = () => (o.loop ? bars[Math.min(o.loop.b, bars.length - 1)] : S.end);
  const loopStart = () => (o.loop ? bars[o.loop.a] : bars[0]);
  // how far from its moment a note of yours still counts, in play mode
  const tolMs = () => clamp(P.msBeat() * 0.35, 140, 260);

  /* ---------- moving ---------- */
  function setPos(t, now = performance.now()) {
    st.pos = st.pos0 = t;
    st.t0 = now;
    st.sched = notes.findIndex(n => n.t >= t - 1e-6);
    if (st.sched < 0) st.sched = notes.length;
    st.click = Math.ceil(t - 1e-6);
    st.missAt = st.sched;
    st.gi = groups.findIndex(g => g.t >= t - 1e-6);
    if (st.gi < 0) st.gi = groups.length;
    st.got = new Set();
    st.held = false;
  }
  // forget the results from t on (when you go back, or a loop starts again)
  function forget(from, to = Infinity) {
    for (const [i] of st.res) if (notes[i].t >= from - 1e-6 && notes[i].t < to - 1e-6) st.res.delete(i);
  }
  P.start = (from = null) => {
    AudioEngine.ensure();
    const t = from == null ? (st.status === 'done' ? loopStart() : st.pos) : from;
    setPos(t);
    forget(t, o.loop ? loopEnd() : Infinity);
    st.wrong = st.wrong.filter(w => w.t < t);
    groups.forEach(g => g.t >= t - 1e-6 && (g.tried = false));
    st.waited = 0;
    st.countFrom = null;
    st.startPos = t;
    st.started = performance.now();
    // play mode: one bar of clicks first
    if (o.mode === 'play') {
      const m = meter(barAt(bars, t));
      st.countFrom = t;
      setPos(t - m.barBeats);
      st.status = 'countin';
    } else st.status = 'running';
    Log.ev('song start', { pid, mode: o.mode, pct: o.pct, hands: o.hands, bar: barAt(bars, t) });
    on.change && on.change();
  };
  P.stop = (why = 'stopped') => {
    if (st.status === 'stopped' || st.status === 'done') return;
    const ended = why === 'end';
    st.status = ended ? 'done' : 'stopped';
    AudioEngine.stopAll();
    const r = P.recap();
    Log.ev('song stop', { pid, why, acc: r.acc, n: r.total });
    if (r.total) on.done && on.done(r);
    on.change && on.change();
  };
  P.seek = bar => {
    const b = clamp(bar, 0, bars.length - 2);
    const running = st.status === 'running' || st.status === 'countin';
    AudioEngine.stopAll();
    if (running) P.start(bars[b]);
    else {
      setPos(bars[b]);
      if (st.status === 'done') st.status = 'stopped';
    }
    on.change && on.change();
  };
  P.set = patch => {
    const wasRunning = st.status === 'running' || st.status === 'countin';
    const keepPos = st.pos;
    Object.assign(o, patch);
    if (patch.hands) regroup();
    if (patch.loop !== undefined && o.loop && (keepPos < loopStart() || keepPos >= loopEnd()))
      setPos(loopStart());
    else if (patch.hands || patch.mode) setPos(Math.max(bars[0], keepPos));
    else {
      // a new tempo: carry on from here
      st.pos0 = st.pos;
      st.t0 = performance.now();
    }
    if (patch.mode && wasRunning) P.start(st.pos);
    on.change && on.change();
  };

  /* ---------- the clock, every frame ---------- */
  P.tick = (now = performance.now()) => {
    if (st.status !== 'running' && st.status !== 'countin') return;
    const rate = P.bpm / 60000; // beats per ms
    let pos = st.pos0 + (now - st.t0) * rate;
    if (st.status === 'countin' && pos >= st.countFrom) {
      st.status = 'running';
      on.change && on.change();
    }
    // wait mode: stop at the next note of yours until it is played
    if (o.mode === 'wait' && st.gi < groups.length) {
      const g = groups[st.gi];
      if (pos >= g.t) {
        if (!st.held) {
          st.held = true;
          st.holdSince = now;
        }
        pos = g.t;
        st.pos0 = g.t;
        st.t0 = now;
      }
    }
    st.pos = pos;
    // the notes DaCapo plays (and the metronome), a moment ahead so they sound on time
    const ahead = pos + 120 * rate;
    const limit =
      o.mode === 'wait' && st.gi < groups.length ? Math.min(ahead, groups[st.gi].t - 1e-6) : ahead;
    const at = t => AudioEngine.now() + Math.max(0, (t - pos) / rate / 1000);
    while (st.sched < notes.length && notes[st.sched].t <= limit) {
      const n = notes[st.sched++];
      if (n.t < pos - 0.05 || P.role(n) !== 'auto') continue;
      AudioEngine.note(
        n.m,
        at(n.t),
        Math.max(0.12, (n.d / rate / 1000) * 0.95),
        n.hand === 'lh' ? 0.42 : 0.5,
      );
      st.lit.set(n.m, { k: 'auto', until: now + (n.t - pos) / rate + n.d / rate });
    }
    // (the metronome clicks quarter notes, the first of each bar louder; the count-in always clicks)
    while (st.click <= limit) {
      const b = st.click++;
      const counting = st.countFrom != null && b < st.countFrom;
      if ((!o.metro && !counting) || b < pos - 0.05) continue;
      const m = meter(barAt(bars, Math.max(bars[0], b)));
      const barStart = counting ? st.countFrom - m.barBeats : bars[barAt(bars, b)];
      const inBar = (((b - barStart) % m.barBeats) + m.barBeats) % m.barBeats;
      AudioEngine.click(at(b), inBar < 1e-6, 0.8);
    }
    // play mode: a note of yours that went by unplayed is missed
    if (o.mode === 'play') {
      const tol = tolMs() * rate;
      while (st.missAt < notes.length && notes[st.missAt].t <= pos - tol) {
        const n = notes[st.missAt++];
        if (P.role(n) === 'you' && !st.res.has(n.i) && n.t >= st.startPos - 1e-6) {
          st.res.set(n.i, { ok: false });
          on.miss && on.miss(n);
        }
      }
    }
    // the loop goes round; the end of the piece ends the run
    if (pos >= loopEnd() - 1e-6) {
      if (o.loop) {
        st.passes++;
        forget(loopStart(), loopEnd());
        groups.forEach(g => g.t >= loopStart() - 1e-6 && (g.tried = false));
        setPos(loopStart(), now);
        st.startPos = loopStart();
      } else if (pos >= S.end - 1e-6) P.stop('end');
    }
  };

  /* ---------- your notes ---------- */
  function onNote(ev) {
    // (in play mode a note just before the count-in ends is early, not ignored)
    if (st.status !== 'running' && !(st.status === 'countin' && o.mode === 'play')) return;
    const now = performance.now();
    if (o.mode === 'wait') {
      const g = groups[st.gi];
      if (!g) return;
      // a note of the chord you are on (or about to reach) counts; another note is wrong
      const near = g.t - st.pos <= 1;
      const hit = near && g.notes.find(n => !st.got.has(n.i) && sameNote(ev.m, n.m, ev.src));
      if (hit) {
        st.got.add(hit.i);
        st.lit.set(ev.m, { k: 'ok', until: now + 250 });
        on.hit && on.hit(hit);
        if (g.notes.every(n => st.got.has(n.i))) {
          g.notes.forEach(n => st.res.set(n.i, { ok: !g.tried }));
          if (st.held) st.waited += now - st.holdSince;
          st.held = false;
          st.gi++;
          st.got = new Set();
          st.pos0 = Math.max(st.pos, g.t);
          st.t0 = now;
        }
      } else if (!g.notes.some(n => sameNote(ev.m, n.m, ev.src))) {
        g.tried = true;
        st.wrong.push({ t: st.pos, m: ev.m });
        st.lit.set(ev.m, { k: 'bad', until: now + 400 });
        on.wrong && on.wrong(ev.m);
      }
      return;
    }
    // play mode: the nearest note of yours with that pitch, if near enough in time
    const rate = P.bpm / 60000;
    const t = st.pos0 + ((ev.t || now) - st.t0) * rate;
    const tol = tolMs() * rate;
    let best = null;
    for (const n of notes) {
      if (n.t > t + tol) break;
      if (n.t < t - tol || P.role(n) !== 'you' || st.res.has(n.i) || !sameNote(ev.m, n.m, ev.src)) continue;
      if (!best || Math.abs(n.t - t) < Math.abs(best.t - t)) best = n;
    }
    if (best) {
      st.res.set(best.i, { ok: true, dev: (t - best.t) / rate });
      st.lit.set(ev.m, { k: 'ok', until: now + 250 });
      on.hit && on.hit(best);
    } else {
      st.wrong.push({ t, m: ev.m });
      st.lit.set(ev.m, { k: 'bad', until: now + 400 });
      on.wrong && on.wrong(ev.m);
    }
  }
  const offs = [Input.on(Log.guard('song note', onNote))];

  /* ---------- after a run ---------- */
  P.recap = () => {
    const judged = [...st.res.entries()].map(([i, r]) => ({ n: notes[i], ...r }));
    const total = judged.length;
    const hits = judged.filter(x => x.ok).length;
    const devs = judged.filter(x => x.ok && x.dev != null).map(x => x.dev);
    const perBar = new Map();
    const bump = (t, k) => {
      const b = barAt(bars, t);
      if (!perBar.has(b)) perBar.set(b, { bar: b, total: 0, hits: 0, wrong: 0 });
      perBar.get(b)[k]++;
    };
    judged.forEach(x => {
      bump(x.n.t, 'total');
      if (x.ok) bump(x.n.t, 'hits');
    });
    st.wrong.forEach(w => bump(Math.max(bars[0], w.t), 'wrong'));
    const list = [...perBar.values()].sort((a, b) => a.bar - b.bar);
    // the hardest stretch: the two bars together with the most trouble (misses and wrong notes)
    let hardest = null;
    list.forEach(x => {
      const y = perBar.get(x.bar + 1) || { total: 0, hits: 0, wrong: 0 };
      const trouble = x.total - x.hits + x.wrong + (y.total - y.hits + y.wrong);
      if (trouble >= 2 && (!hardest || trouble > hardest.trouble))
        hardest = { a: x.bar, b: Math.min(bars.length - 1, x.bar + 2), trouble };
    });
    const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
    return {
      pid,
      mode: o.mode,
      pct: o.pct,
      hands: { ...o.hands },
      total,
      hits,
      wrong: st.wrong.length,
      acc: total ? hits / total : 0,
      timing: devs.length ? Math.round(mean(devs.map(Math.abs))) : null,
      lean: devs.length >= 4 ? Math.round(mean(devs)) : null, // + late, - early
      waited: o.mode === 'wait' ? Math.round(st.waited / 1000) : null,
      secs: Math.round((performance.now() - (st.started || performance.now())) / 1000),
      perBar: list,
      hardest,
      from: barAt(bars, st.startPos),
      to: barAt(bars, Math.max(st.startPos, Math.min(st.pos, S.end - 1e-3))),
      complete: st.status === 'done',
    };
  };
  P.destroy = () => {
    st.status = 'stopped';
    offs.forEach(f => f());
    AudioEngine.stopAll();
  };
  return P;
}

// the best run of a piece, kept: {acc, pct, mode, at}
export function bestOf(store, pid) {
  return ((store.songs || {})[pid] || {}).best || null;
}
export function keepRun(store, r) {
  store.songs = store.songs || {};
  const s = (store.songs[r.pid] ||= { runs: 0 });
  s.runs++;
  s.last = Date.now();
  // a best score is a run of the whole piece, from the start, in play mode, with both hands yours
  const full =
    r.mode === 'play' && r.complete && r.from === 0 && r.hands.rh === 'you' && r.hands.lh === 'you';
  if (full && (!s.best || r.acc * 100 * r.pct > s.best.acc * s.best.pct))
    s.best = { acc: Math.round(r.acc * 100), pct: r.pct, at: Date.now() };
  return s;
}
