// Play along: a whole piece, waiting for your notes or keeping time and scoring them; each hand yours,
// DaCapo's or off; a loop; the recap after a run.
import { test, expect } from './fixtures.js';

const PID = 'tune-ode-to-joy';

test.beforeEach(async ({ app, page }) => {
  await app.connectPiano();
  await app.onboard();
  await app.eval(pid => window.DaCapo.go('songs', { pid }), PID);
  await expect(page.locator('#spGo')).toBeVisible();
});

// in the page: play each of your notes as its moment comes (skip: note indexes to leave out; wrong: play a
// wrong note once at that index), until the run is over
const PERFECT = ([skip, wrongAt]) =>
  new Promise(resolve => {
    const P = window.DaCapo.songPlay();
    const sent = new Set();
    const tick = () => {
      const st = P.st;
      if (st.status === 'done' || st.status === 'stopped') return resolve(P.recap());
      for (const n of P.S.notes) {
        if (sent.has(n.i) || P.role(n) !== 'you' || n.t < st.startPos - 1e-6) continue;
        if (n.t > st.pos + 0.02) break;
        sent.add(n.i);
        if (skip.includes(n.i)) continue;
        if (n.i === wrongAt) window.__t.noteOn(n.m + 1);
        window.__t.noteOn(n.m);
        setTimeout(() => window.__t.noteOff(n.m), 60);
      }
      requestAnimationFrame(tick);
    };
    tick();
  });

test('wait mode stops at your note until you play it, and a wrong note is counted', async ({ app, page }) => {
  await page.locator('[data-seg="spLh"] [data-v="auto"]').click();
  // start near the end, to keep the test short
  await app.eval(() => {
    const P = window.DaCapo.songPlay();
    P.seek(P.S.bars.length - 3);
  });
  await page.locator('#spGo').click();
  const first = await app.eval(() => {
    const P = window.DaCapo.songPlay();
    return P.S.notes.find(n => n.hand === 'rh' && n.t >= P.st.startPos);
  });
  await app.eval(() => window.__t.sleep(1500));
  // the music waited at the first note of yours
  expect(await app.eval(() => window.DaCapo.songPlay().st.pos)).toBeCloseTo(first.t, 5);
  await expect(page.locator('#spStatus')).toContainText(`Waiting for you: ${first.full}`);
  await app.eval(m => window.__t.noteOn(m + 1), first.m);
  const r = await app.eval(PERFECT, [[], -1]);
  expect(r).toMatchObject({ mode: 'wait', complete: true, wrong: 1 });
  expect(r.hits).toBe(r.total - 1); // the note after the wrong one was not right the first time
  await expect(page.locator('.sp-recap')).toContainText('right the first time');
  await expect(page.locator('.sp-recap')).toContainText('1 wrong note');
  // the score lit up as it was played
  expect(await page.locator('.sp-staff .note.lit').count()).toBeGreaterThan(3);
  expect(await app.eval(pid => window.DaCapo.Store.s.songs[pid].runs, PID)).toBe(1);
});

test('play mode keeps time and scores your notes: a skipped note is missed, a stray one is wrong', async ({
  app,
  page,
}) => {
  await page.locator('[data-seg="spMode"] [data-v="play"]').click();
  await app.eval(() => {
    const P = window.DaCapo.songPlay();
    P.set({ pct: 150 });
    P.seek(P.S.bars.length - 3);
  });
  await page.locator('#spGo').click();
  await expect(page.locator('#spStatus')).toContainText('Counting in');
  const skip = await app.eval(() => {
    const P = window.DaCapo.songPlay();
    return P.S.notes.find(n => n.t >= P.st.countFrom + 1).i;
  });
  const r = await app.eval(PERFECT, [[skip], skip + 1]);
  expect(r).toMatchObject({ mode: 'play', complete: true, wrong: 1, hits: r.total - 1 });
  expect(r.timing).toBeLessThan(60);
  await expect(page.locator('.sp-recap')).toContainText(`${Math.round(r.acc * 100)}% of your notes`);
  // only part of the piece: no best score (that takes the whole piece, both hands)
  expect(await app.eval(pid => window.DaCapo.Store.s.songs[pid].best || null, PID)).toBe(null);
  await expect(page.locator('.sp-recap')).toContainText(`Bars ${r.from + 1}–`);
  await expect(page.locator('#spHard')).toBeVisible();
  await page.locator('#spHard').click();
  expect(await app.eval(() => !!window.DaCapo.songPlay().o.loop)).toBe(true);
});

test('a hand set to DaCapo is played for you; one set off is neither played nor judged', async ({
  app,
  page,
}) => {
  await page.locator('[data-seg="spLh"] [data-v="auto"]').click();
  await page.locator('[data-seg="spMode"] [data-v="play"]').click();
  await app.eval(() => {
    const { AudioEngine } = window.DaCapo;
    window.__played = [];
    const note = AudioEngine.note.bind(AudioEngine);
    AudioEngine.note = (m, ...rest) => (window.__played.push(m), note(m, ...rest));
    const P = window.DaCapo.songPlay();
    P.set({ pct: 150 });
    P.seek(P.S.bars.length - 3);
  });
  await page.locator('#spGo').click();
  const r = await app.eval(PERFECT, [[], -1]);
  const lh = await app.eval(() => {
    const P = window.DaCapo.songPlay();
    return P.S.notes.filter(n => n.hand === 'lh' && n.t >= P.st.startPos).map(n => n.m);
  });
  const played = await app.eval(() => window.__played);
  expect(lh.every(m => played.includes(m))).toBe(true);
  expect(r.total).toBe(r.hits); // only the right hand was judged
  // not a full run with both hands: no best score
  expect(await app.eval(pid => window.DaCapo.Store.s.songs[pid].best || null, PID)).toBe(null);
  // off: the left hand is not played
  await page.locator('[data-seg="spLh"] [data-v="off"]').click();
  await app.eval(() => {
    window.__played = [];
    window.DaCapo.songPlay().seek(window.DaCapo.songPlay().S.bars.length - 3);
  });
  await page.locator('#spGo').click();
  await app.eval(PERFECT, [[], -1]);
  const played2 = await app.eval(() => window.__played);
  expect(played2.filter(m => lh.includes(m) && m < 60)).toEqual([]);
});

test('the loop goes round the section you are in; tempo, mode and hands are kept for next time', async ({
  app,
  page,
}) => {
  await page.locator('[data-seg="spMode"] [data-v="play"]').click();
  await page.locator('[data-pct="5"]').click();
  await app.eval(() => window.DaCapo.songPlay().seek(4));
  await page.locator('#spLoop').click();
  const loop = await app.eval(() => window.DaCapo.songPlay().o.loop);
  expect(loop.a).toBeLessThanOrEqual(4);
  expect(loop.b).toBeGreaterThan(4);
  await expect(page.locator('#spLoopBand')).toBeVisible();
  await app.eval(() => window.DaCapo.songPlay().set({ pct: 150 }));
  await page.locator('#spGo').click();
  await app.eval(async () => {
    const P = window.DaCapo.songPlay();
    while (P.st.passes < 1) await window.__t.sleep(100);
  });
  const pos = await app.eval(() => window.DaCapo.songPlay().st.pos);
  const bars = await app.eval(() => window.DaCapo.songPlay().S.bars);
  expect(pos).toBeGreaterThanOrEqual(bars[loop.a] - 1e-6);
  expect(pos).toBeLessThan(bars[loop.b]);
  await page.locator('#spGo').click(); // stop
  const prefs = await app.eval(pid => window.DaCapo.Store.s.songs[pid].prefs, PID);
  expect(prefs).toMatchObject({ mode: 'play', pct: 105 }); // (what you chose with the buttons)
  // and, back on the page, Section by section still opens the coached sections
  await page.locator('.songplay [data-stage]').click();
  await page.locator('[data-seg="sgWay"] [data-v="secs"]').click();
  await expect(page.locator('#plGo')).toBeAttached();
});
