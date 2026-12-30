/* Play along: a whole piece with its score and falling notes in step. The score shows four bars at a time,
   its notes lighting up as they are played; below it the notes fall onto the keyboard, each with its name
   and finger. The engine is learn/songplay.js. */
import { Log } from '../core/log.js';
import { $, $$, clamp, esc, fmtTime } from '../core/util.js';
import { Store } from '../core/store.js';
import { Input } from '../core/input.js';
import { bindSegs, seg, Stage, stageBtn } from '../core/ui.js';
import { isBlack, pieceStaffSVG } from '../music/render.js';
import { fingerSource, Library } from '../music/library.js';
import { barAt, bestOf, createSongPlayer, keepRun } from '../learn/songplay.js';

const PAGE = 4; // bars of score at a time
const LOOK = 4; // beats of falling notes above the keyboard

// on the stage, a word on whose fingers they are (the page has the whole sentence)
const FINGER_KEY = {
  all: 'Fingers: the edition’s',
  some: 'Fingers in italics: DaCapo’s suggestions',
  none: 'Fingers: DaCapo’s suggestions',
};

const HAND_OPTS = [
  ['you', 'You'],
  ['auto', 'DaCapo'],
  ['off', 'Off'],
];

export function mountSongPlay(root, pid, { onRecap } = {}) {
  const p = Library.get(pid);
  const saved = (Store.s.songs && Store.s.songs[pid] && Store.s.songs[pid].prefs) || {};
  const prefs = {
    mode: saved.mode || 'wait',
    hands: { rh: 'you', lh: 'you', ...(saved.hands || {}) },
    pct: saved.pct || (p.lvl >= 4 ? 60 : p.lvl >= 2 ? 75 : 100),
    metro: !!saved.metro,
  };
  const keepPrefs = () => {
    Store.s.songs = Store.s.songs || {};
    const s = (Store.s.songs[pid] ||= { runs: 0 });
    s.prefs = { mode: P.o.mode, hands: { ...P.o.hands }, pct: P.o.pct, metro: P.o.metro };
    Store.save();
  };
  let raf = 0;
  let dead = false;
  const flashes = new Map(); // note index -> 'ok' | 'bad', on the falling notes
  const P = createSongPlayer(
    pid,
    { ...prefs },
    {
      hit: n => flashes.set(n.i, 'ok'),
      miss: n => flashes.set(n.i, 'bad'),
      change: () => paintBar(),
      done: r => {
        keepRun(Store.s, r);
        Store.save();
        showRecap(r);
        onRecap && onRecap(r);
      },
    },
  );
  mountSongPlay.last = P; // for automated tests
  const { bars, notes } = P.S;
  const nb = bars.length - 1;

  root.innerHTML = `
    <div class="card songplay" data-stageable>
      <div class="sp-tools">
        ${stageBtn}
        <button class="btn cover sm" type="button" id="spGo">Start</button>
        ${seg(
          'spMode',
          [
            ['wait', 'Wait'],
            ['play', 'Play'],
          ],
          P.o.mode,
          'sm',
        )}
        <span class="sp-tempo">
          <button class="iconbtn sm" type="button" data-pct="-5" aria-label="Slower">−</button>
          <span class="mono" id="spPct"></span>
          <button class="iconbtn sm" type="button" data-pct="5" aria-label="Faster">+</button>
        </span>
        <span class="sp-hand small" title="Right hand"><span>Right</span>${seg('spRh', HAND_OPTS, P.o.hands.rh, 'sm')}</span>
        <span class="sp-hand small" title="Left hand"><span>Left</span>${seg('spLh', HAND_OPTS, P.o.hands.lh, 'sm')}</span>
        <span class="sp-tempo">
          <button class="iconbtn sm" type="button" id="spMetro" aria-label="Metronome" title="Metronome">
            <svg viewBox="0 0 24 24"><path d="M9 3h6l4 18H5zM12 7v9M12 16l5-6"/></svg></button>
          <button class="iconbtn sm" type="button" id="spLoop" aria-label="Loop this section" title="Loop this section">
            <svg viewBox="0 0 24 24"><path d="M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4"/></svg></button>
        </span>
      </div>
      <div class="sp-progress" id="spProg" role="slider" aria-label="Where in the piece" tabindex="0">
        <div class="sp-loop" id="spLoopBand" hidden></div><div class="sp-fill" id="spFill"></div>
      </div>
      <div id="spRecap"></div>
      <div class="sp-staff" id="spStaff"></div>
      <div class="sp-fall" id="spFall">
        <div class="sp-status small" id="spStatus" aria-live="polite"></div>
        <span class="sp-key small">${esc(FINGER_KEY[Library.fingering(pid)])}</span>
        <canvas class="sp-canvas" id="spCanvas" aria-label="Falling notes and keyboard"></canvas>
      </div>
      <p class="small sp-legend">${esc(fingerSource(pid))}</p>
    </div>`;
  const $r = s => $(s, root);

  /* ---------- the bar: start, mode, tempo, metronome, loop, hands ---------- */
  function paintBar() {
    if (dead) return;
    const st = P.st;
    const running = st.status === 'running' || st.status === 'countin';
    $r('#spGo').textContent = running ? 'Stop' : st.status === 'done' ? 'Again' : 'Start';
    $r('#spPct').textContent = `${P.o.pct}%`;
    $r('#spMetro').setAttribute('aria-pressed', String(P.o.metro));
    $r('#spLoop').setAttribute('aria-pressed', String(!!P.o.loop));
    const band = $r('#spLoopBand');
    band.hidden = !P.o.loop;
    if (P.o.loop) {
      band.style.left = (100 * (bars[P.o.loop.a] - bars[0])) / (P.S.end - bars[0]) + '%';
      band.style.width = (100 * (bars[P.o.loop.b] - bars[P.o.loop.a])) / (P.S.end - bars[0]) + '%';
    }
    paintStatus();
  }
  function paintStatus() {
    const st = P.st;
    const bar = barAt(bars, Math.max(bars[0], st.pos)) + 1;
    const mine = ['rh', 'lh'].filter(h => P.o.hands[h] === 'you');
    let t;
    if (!mine.length) t = 'Both hands are DaCapo’s or off: listen, or make one hand yours.';
    else if (st.status === 'countin') t = 'Counting in…';
    else if (st.status === 'running')
      t =
        P.o.mode === 'wait'
          ? st.held
            ? `Bar ${bar}. Waiting for you: ${heldNames()}`
            : `Bar ${bar}`
          : `Bar ${bar} · ♩ ${Math.round(P.bpm)}`;
    else {
      const best = bestOf(Store.s, pid);
      t =
        `Bar ${bar} of ${nb}. ` +
        (P.o.mode === 'wait'
          ? 'Wait: the music stops at each of your notes until you play it.'
          : 'Play: the music keeps time and your notes are scored.') +
        (best ? ` Best: ${best.acc}% at ${best.pct}% tempo.` : '');
    }
    $r('#spStatus').textContent = t;
  }
  const heldNames = () => {
    const st = P.st;
    const g = notes.filter(n => P.role(n) === 'you' && Math.abs(n.t - st.pos) < 1e-3 && !st.got.has(n.i));
    return g.map(n => n.full + (n.f ? ` (finger ${n.f})` : '')).join(' + ');
  };
  $r('#spGo').onclick = () => {
    const st = P.st;
    if (st.status === 'running' || st.status === 'countin') P.stop('stopped');
    else {
      $r('#spRecap').innerHTML = '';
      Stage.enter($r('.songplay')); // playing takes the whole screen; the corner button gives the page back
      P.start(st.status === 'done' ? null : undefined);
    }
  };
  bindSegs(root, {
    spMode: v => {
      P.set({ mode: v });
      keepPrefs();
    },
    spRh: v => {
      P.set({ hands: { ...P.o.hands, rh: v } });
      keepPrefs();
    },
    spLh: v => {
      P.set({ hands: { ...P.o.hands, lh: v } });
      keepPrefs();
    },
  });
  $$('[data-pct]', root).forEach(b => {
    b.onclick = () => {
      P.set({ pct: clamp(P.o.pct + +b.dataset.pct, 25, 150) });
      keepPrefs();
    };
  });
  $r('#spMetro').onclick = () => {
    P.set({ metro: !P.o.metro });
    keepPrefs();
  };
  // the loop: the section you are in (sections are about four bars)
  $r('#spLoop').onclick = () => {
    if (P.o.loop) P.set({ loop: null });
    else {
      const bar = barAt(bars, Math.max(bars[0], P.st.pos));
      const s = Library.sections(pid).find(x => x.a <= bar && bar < x.z) || {
        a: bar,
        z: Math.min(nb, bar + 4),
      };
      P.set({ loop: { a: s.a, b: s.z } });
    }
  };
  // tap or drag the progress bar to move there (to the start of that bar)
  const prog = $r('#spProg');
  const seekAt = e => {
    const r = prog.getBoundingClientRect();
    const t = bars[0] + clamp((e.clientX - r.left) / r.width, 0, 1) * (P.S.end - bars[0]);
    P.seek(barAt(bars, t));
    $r('#spRecap').innerHTML = '';
  };
  prog.onpointerdown = e => {
    seekAt(e);
    prog.setPointerCapture(e.pointerId);
    prog.onpointermove = seekAt;
  };
  prog.onpointerup = () => (prog.onpointermove = null);
  prog.onkeydown = e => {
    const bar = barAt(bars, Math.max(bars[0], P.st.pos));
    if (e.key === 'ArrowRight') P.seek(bar + 1);
    if (e.key === 'ArrowLeft') P.seek(bar - 1);
  };

  /* ---------- the score: four bars at a time, lit as they are played ---------- */
  let page = { k: -1 };
  function paintScore(force) {
    const bar = barAt(bars, Math.max(bars[0], P.st.pos));
    const k = Math.floor(bar / PAGE);
    if (k === page.k && !force) return;
    const a = k * PAGE;
    const z = Math.min(nb, a + PAGE);
    const d = Library.steps(pid, a, z, 'ht');
    const res = pieceStaffSVG({
      steps: d.steps,
      ghost: [],
      bars: d.bars,
      total: d.total,
      sig: d.sig,
      time: k === 0 ? d.time : null,
      clefs: d.clefs,
      clefChanges: d.clefChanges,
      syms: d.syms,
      hl: {},
      ppb: 28,
    });
    const box = $r('#spStaff');
    box.innerHTML = `${res.svg}<div class="sp-head" id="spHead"></div>`;
    page = { k, a, z, s0: bars[a], steps: d.steps, res, lit: -1, svg: box.querySelector('svg') };
  }
  function lightScore() {
    const pg = page;
    if (!pg.steps) return;
    const rel = P.st.pos - pg.s0;
    let i = -1;
    while (i + 1 < pg.steps.length && pg.steps[i + 1].beat <= rel + 1e-6) i++;
    if (i !== pg.lit) {
      // the notes played so far on this page are lit; one missed is marked
      $$('[data-s]', pg.svg).forEach(el => {
        const s = +el.dataset.s;
        el.classList.toggle('lit', s <= i);
        el.classList.toggle('now', s === i);
      });
      pg.lit = i;
    }
    // the playhead, between the notes it is between
    const head = $r('#spHead');
    const xs = pg.res.xs;
    const j = Math.max(0, i);
    const x0 = xs[j] != null ? xs[j] : pg.res.x0;
    const nx = pg.steps[j + 1] && xs[j + 1] != null ? xs[j + 1] : x0;
    const t0 = pg.steps[j] ? pg.steps[j].beat : 0;
    const t1 = pg.steps[j + 1] ? pg.steps[j + 1].beat : t0 + 1;
    const f = i < 0 ? 0 : clamp((rel - t0) / Math.max(1e-6, t1 - t0), 0, 1);
    const x = i < 0 ? pg.res.x0 - 8 : x0 + (nx - x0) * f;
    // (the score is scaled to fit, and centered when the screen is short)
    const cw = pg.svg.clientWidth || 1;
    const ch = pg.svg.clientHeight || 1;
    const k = Math.min(cw / pg.res.W, ch / pg.res.H);
    head.style.transform = `translateX(${(cw - pg.res.W * k) / 2 + (x + 6) * k}px)`;
  }

  /* ---------- falling notes and the keyboard, on one canvas ---------- */
  const cv = $r('#spCanvas');
  const ctx = cv.getContext('2d');
  const ms = notes.map(n => n.m);
  let lo = Math.min(...ms, 60) - 2;
  let hi = Math.max(...ms, 72) + 2;
  while (isBlack(lo)) lo--;
  while (isBlack(hi)) hi++;
  const whites = [];
  for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m);
  const whiteIx = new Map(whites.map((m, i) => [m, i]));
  let geo = null;
  let colors = null;
  function readColors() {
    const cs = getComputedStyle(root);
    const v = k => cs.getPropertyValue(k).trim();
    colors = {
      rh: v('--rh'),
      lh: v('--lh'),
      ok: v('--ok'),
      bad: v('--bad'),
      ink: v('--ink'),
      muted: v('--muted'),
      line: v('--line'),
      sunk: v('--sunk'),
      key: v('--key'),
      keyLine: v('--key-line'),
      keyBlack: v('--key-black'),
      keyRh: v('--key-rh'),
      keyLh: v('--key-lh'),
      keyOk: v('--key-ok'),
      keyBad: v('--key-bad'),
      bg: v('--card'),
      font: getComputedStyle(cv).fontFamily,
    };
  }
  /* the keyboard shows as many keys as fit at a playable size (about 18 px a white key), panning to where
     the music is; a piece that fits is shown whole */
  const view = { off: 0, n: whites.length };
  function layout() {
    const w = cv.clientWidth || 360;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    view.min = Math.min(whites.length, Math.max(15, Math.floor(w / 18)));
    view.n = Math.max(view.min, Math.min(view.n, whites.length));
    view.off = clamp(view.off, 0, whites.length - view.n);
    // on the stage the notes fill the height left; on the page they take a share of the window
    const room = Stage.el && Stage.el.contains(cv) ? $r('#spFall').clientHeight : 0;
    let kbH = clamp((w / view.n) * 4.2, 56, Math.min(110, window.innerHeight * 0.2));
    let fallH = clamp(Math.round(window.innerHeight * 0.34), 120, 340);
    if (room) {
      kbH = clamp((w / view.n) * 4.2, 50, Math.min(130, room * 0.4));
      fallH = Math.max(60, room - kbH);
    }
    const h = Math.round(fallH + kbH);
    cv.style.height = h + 'px';
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const ww = w / view.n;
    geo = { w, h, fallH, kbH, ww, bw: ww * 0.62, bh: kbH * 0.62, ppb: fallH / LOOK };
  }
  const keyX = m => {
    if (!isBlack(m)) return { x: (whiteIx.get(m) - view.off) * geo.ww, w: geo.ww };
    const left = whiteIx.get(m - 1);
    return { x: (left + 1 - view.off) * geo.ww - geo.bw / 2, w: geo.bw };
  };
  // pan toward the notes coming up (a little each frame, so it glides)
  const wIx = m => whiteIx.get(isBlack(m) ? m - 1 : m);
  function pan(pos, jump) {
    if (view.min >= whites.length) return;
    const near = notes.filter(n => n.t < pos + LOOK && n.t + n.d > pos - 0.25 && P.role(n) !== 'off');
    if (!near.length) return;
    const a = Math.min(...near.map(n => wIx(n.m)));
    const b = Math.max(...near.map(n => wIx(n.m))) + 1;
    // zoom out when the hands are far apart, back in when they are not
    const n = clamp(Math.max(view.min, b - a + 2), view.min, whites.length);
    view.n = jump ? n : view.n + (n - view.n) * 0.08;
    let target = view.off;
    if (b - a + 2 > view.n) target = (a + b) / 2 - view.n / 2;
    else if (a < view.off + 1) target = a - 1;
    else if (b > view.off + view.n - 1) target = b + 1 - view.n;
    target = clamp(target, 0, whites.length - view.n);
    view.off = jump ? target : view.off + (target - view.off) * 0.12;
    geo.ww = geo.w / view.n;
    geo.bw = geo.ww * 0.62;
  }
  const round = (x, y, w, h, r) => {
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
  };
  function draw(now) {
    const { w, fallH, kbH, ppb } = geo;
    const st = P.st;
    const pos = st.pos;
    pan(pos, !draw.once);
    draw.once = true;
    ctx.clearRect(0, 0, w, geo.h);
    // bar lines across the falling area
    ctx.lineWidth = 1;
    for (let b = barAt(bars, Math.max(bars[0], pos)); b < bars.length && bars[b] < pos + LOOK; b++) {
      const y = fallH - (bars[b] - pos) * ppb;
      if (y < 0 || y > fallH) continue;
      ctx.strokeStyle = colors.line;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    // C lines, faint, so the octaves are easy to place
    ctx.globalAlpha = 0.35;
    whites.forEach(m => {
      if (m % 12 === 0) {
        const x = (whiteIx.get(m) - view.off) * geo.ww;
        ctx.strokeStyle = colors.line;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, fallH);
        ctx.stroke();
      }
    });
    ctx.globalAlpha = 1;
    // the notes: those in view, white keys' first so black keys' sit on top
    const inView = notes.filter(n => n.t < pos + LOOK && n.t + n.d > pos - 0.5 && P.role(n) !== 'off');
    const font = Math.max(9, Math.min(13, geo.ww * 0.55));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    [false, true].forEach(black =>
      inView.forEach(n => {
        if (isBlack(n.m) !== black) return;
        const k = keyX(n.m);
        const yBottom = fallH - (n.t - pos) * ppb;
        const hgt = Math.max(6, n.d * ppb - 2);
        const y = yBottom - hgt;
        const flash = flashes.get(n.i);
        const auto = P.role(n) === 'auto';
        const base = n.hand === 'lh' ? colors.lh : colors.rh;
        ctx.globalAlpha = auto ? 0.4 : 1;
        ctx.fillStyle = flash === 'ok' ? colors.ok : flash === 'bad' ? colors.bad : base;
        round(k.x + 1.5, Math.min(y, fallH), k.w - 3, Math.max(0, Math.min(hgt, fallH - y)), 4);
        ctx.fill();
        ctx.globalAlpha = 1;
        // its name at the bottom, and its finger just above when there is room
        if (yBottom > 10 && yBottom <= fallH + 2 && hgt >= font + 4) {
          ctx.fillStyle = '#fff';
          ctx.font = `600 ${font}px ${colors.font}`;
          ctx.fillText(n.name, k.x + k.w / 2, yBottom - font * 0.75);
          // (a suggested finger, where the edition gives none, is in italics and lighter)
          if (n.f && hgt >= font * 2.4) {
            ctx.font = `${n.fs ? 'italic ' : ''}500 ${font * 0.85}px ${colors.font}`;
            if (n.fs) ctx.globalAlpha = 0.75;
            ctx.fillText(String(n.f), k.x + k.w / 2, yBottom - font * 1.9);
            ctx.globalAlpha = 1;
          }
        } else if (yBottom > 10 && yBottom <= fallH && n.f) {
          ctx.fillStyle = colors.ink;
          ctx.font = `${n.fs ? 'italic ' : ''}600 ${font * 0.85}px ${colors.font}`;
          if (n.fs) ctx.globalAlpha = 0.6;
          ctx.fillText(String(n.f), k.x + k.w / 2, y - font * 0.6);
          ctx.globalAlpha = 1;
        }
      }),
    );
    // the hit line
    ctx.fillStyle = colors.ink;
    ctx.globalAlpha = 0.5;
    ctx.fillRect(0, fallH - 1, w, 2);
    ctx.globalAlpha = 1;
    // the keyboard: what is held, what was right or wrong, what DaCapo is playing, what comes next
    const lit = new Map();
    st.lit.forEach((v, m) => {
      if (v.until > now) lit.set(m, v.k);
      else st.lit.delete(m);
    });
    Input.held.forEach((_, m) => lit.has(m) || lit.set(m, 'held'));
    const next = new Map();
    if (st.status === 'running' && P.o.mode === 'wait')
      notes
        .filter(n => P.role(n) === 'you' && n.t >= pos - 1e-3 && n.t < pos + 0.01 && !st.got.has(n.i))
        .forEach(n => next.set(n.m, n));
    const fill = m => {
      const k = lit.get(m);
      if (k === 'ok') return colors.keyOk;
      if (k === 'bad') return colors.keyBad;
      if (k === 'auto' || k === 'held') return colors.sunk;
      const nx = next.get(m);
      if (nx) return nx.hand === 'lh' ? colors.keyLh : colors.keyRh;
      return null;
    };
    const y0 = fallH;
    whites.forEach(m => {
      const k = keyX(m);
      ctx.fillStyle = fill(m) || colors.key;
      round(k.x + 0.5, y0 + 1, k.w - 1, kbH - 2, 3);
      ctx.fill();
      ctx.strokeStyle = colors.keyLine;
      ctx.stroke();
      if (m % 12 === 0 && geo.ww >= 12) {
        ctx.fillStyle = colors.muted;
        ctx.font = `500 ${Math.min(10, geo.ww * 0.45)}px ${colors.font}`;
        ctx.fillText('C' + (m / 12 - 1), k.x + k.w / 2, y0 + kbH - 9);
      }
    });
    for (let m = lo; m <= hi; m++) {
      if (!isBlack(m)) continue;
      const k = keyX(m);
      ctx.fillStyle = fill(m) || colors.keyBlack;
      round(k.x, y0, k.w, geo.bh, 2);
      ctx.fill();
    }
    // the finger to use on a key you are waiting for
    next.forEach(n => {
      if (!n.f) return;
      const k = keyX(n.m);
      ctx.fillStyle = colors.ink;
      ctx.font = `${n.fs ? 'italic ' : ''}700 ${Math.min(12, geo.ww * 0.6)}px ${colors.font}`;
      ctx.fillText(String(n.f), k.x + k.w / 2, y0 + (isBlack(n.m) ? geo.bh - 9 : kbH - 22));
    });
  }

  /* ---------- the loop of frames ---------- */
  let lastStatus = '';
  let fillPct = -1;
  let frames = 0;
  function frame() {
    if (dead) return;
    const now = performance.now();
    // (the theme can change under us: read the colors again now and then)
    if (++frames % 90 === 0) readColors();
    try {
      P.tick(now);
      paintScore();
      lightScore();
      draw(now);
      const f = Math.round((1000 * (Math.max(bars[0], P.st.pos) - bars[0])) / (P.S.end - bars[0])) / 10;
      if (f !== fillPct) {
        $r('#spFill').style.width = f + '%';
        fillPct = f;
      }
      const key = [
        P.st.status,
        P.st.held,
        P.st.gi,
        P.st.got.size,
        barAt(bars, Math.max(bars[0], P.st.pos)),
      ].join();
      if (key !== lastStatus) {
        lastStatus = key;
        paintStatus();
      }
    } catch (e) {
      Log.err(e, 'song frame');
    }
    raf = requestAnimationFrame(frame);
  }

  /* ---------- after a run ---------- */
  function showRecap(r) {
    const box = $r('#spRecap');
    const pct = x => Math.round(x * 100);
    const lines = [];
    if (r.mode === 'play') {
      lines.push(`<b>${pct(r.acc)}%</b> of your notes, at ${r.pct}% tempo`);
      if (r.timing != null)
        lines.push(
          `timing within ${r.timing} ms on average${
            r.lean != null && Math.abs(r.lean) > 40 ? ` (a little ${r.lean > 0 ? 'late' : 'early'})` : ''
          }`,
        );
    } else {
      lines.push(`<b>${r.hits} of ${r.total}</b> of your notes right the first time`);
      lines.push(
        `${fmtTime(r.secs)} in all${r.waited ? `, ${fmtTime(r.waited)} of it waiting for notes` : ''}`,
      );
    }
    if (r.wrong) lines.push(`${r.wrong} wrong note${r.wrong === 1 ? '' : 's'}`);
    // a strip of bars: green where they went well, red where they did not; tap one to go there
    const worst = Math.max(1, ...r.perBar.map(b => b.total - b.hits + b.wrong));
    const strip = r.perBar
      .map(b => {
        const trouble = b.total - b.hits + b.wrong;
        const cls = trouble === 0 ? 'good' : trouble / worst > 0.5 ? 'hard' : 'some';
        return `<button type="button" class="sp-cell ${cls}" data-bar="${b.bar}" title="Bar ${b.bar + 1}: ${
          b.hits
        } of ${b.total}${b.wrong ? `, ${b.wrong} wrong` : ''}"></button>`;
      })
      .join('');
    box.innerHTML = `<div class="sp-recap stack">
        <div class="row between"><b>${
          r.complete && r.from === 0 ? 'The whole piece' : `Bars ${r.from + 1}–${r.to + 1}`
        }</b>
          <button class="iconbtn sm" type="button" id="spRecapX" aria-label="Close">×</button></div>
        <p class="small">${lines.join(' · ')}.</p>
        <div class="sp-strip" aria-label="Bar by bar">${strip}</div>
        <div class="row">
          ${
            r.hardest
              ? `<button class="btn sm" type="button" id="spHard">Loop bars ${r.hardest.a + 1}–${r.hardest.b}</button>`
              : ''
          }
          <button class="btn sm ghost" type="button" id="spAgain">Again</button>
        </div>
      </div>`;
    $r('#spRecapX').onclick = () => (box.innerHTML = '');
    $r('#spAgain').onclick = () => {
      box.innerHTML = '';
      P.start(bars[r.from]);
    };
    const hard = $r('#spHard');
    if (hard)
      hard.onclick = () => {
        box.innerHTML = '';
        P.set({ loop: { a: r.hardest.a, b: r.hardest.b } });
        P.start(bars[r.hardest.a]);
      };
    $$('[data-bar]', box).forEach(b => {
      b.onclick = () => P.seek(+b.dataset.bar);
    });
  }

  let lastW = 0;
  const onResize = () => {
    if (dead) return;
    layout();
    if (geo.w !== lastW) paintScore(true);
    lastW = geo.w;
  };
  readColors();
  layout();
  paintBar();
  paintScore(true);
  window.addEventListener('resize', onResize);
  const ro = window.ResizeObserver ? new ResizeObserver(() => requestAnimationFrame(onResize)) : null;
  if (ro) ro.observe($r('#spFall'));
  const mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
  const onTheme = () => readColors();
  if (mq && mq.addEventListener) mq.addEventListener('change', onTheme);
  raf = requestAnimationFrame(frame);
  return {
    P,
    destroy() {
      dead = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      if (ro) ro.disconnect();
      if (mq && mq.removeEventListener) mq.removeEventListener('change', onTheme);
      if (P.st.status === 'running') P.stop('left');
      P.destroy();
    },
  };
}
