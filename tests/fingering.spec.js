// Suggested fingering, where an edition gives none: textbook answers on textbook cases, the edition's own
// fingers kept, agreement with the editors measured, and suggestions shown as suggestions.
import { test, expect } from './fixtures.js';
import { suggestFingers } from '../src/js/music/fingering.js';

const line = (ms, h) => ms.map((m, i) => ({ t: i * 0.5, d: 0.5, m, h, f: 0 }));
const fingers = (ms, h) => suggestFingers(line(ms, h)).fing.join(' ');

test('textbook cases: scales with the thumb passing, a five-finger position, triads', () => {
  expect(fingers([60, 62, 64, 65, 67, 69, 71, 72], 0)).toBe('1 2 3 1 2 3 4 5');
  expect(fingers([72, 71, 69, 67, 65, 64, 62, 60], 0)).toBe('5 4 3 2 1 3 2 1');
  expect(fingers([48, 50, 52, 53, 55, 57, 59, 60], 1)).toBe('5 4 3 2 1 3 2 1');
  expect(fingers([60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84], 0)).toBe(
    '1 2 3 1 2 3 4 1 2 3 1 2 3 4 5',
  );
  expect(fingers([60, 62, 64, 65, 67, 65, 64, 62, 60], 0)).toBe('1 2 3 4 5 4 3 2 1');
  const chord = (ms, h) => suggestFingers(ms.map(m => ({ t: 0, d: 1, m, h, f: 0 }))).fing.join(' ');
  expect(chord([48, 52, 55], 1)).toBe('5 3 1');
  expect(chord([60, 64, 67], 0)).toBe('1 3 5');
  // an edition's finger is kept, and the line is fingered around it
  const given = line([60, 62, 64, 65, 67], 0).map((n, i) => (i === 2 ? { ...n, f: 1 } : n));
  const r = suggestFingers(given);
  expect(r.fing[2]).toBe(1);
  expect(r.suggested).toEqual([true, true, false, true, true]);
});

test('against the editors: with their fingers hidden, most suggestions match them', async ({ app }) => {
  const pieces = await app.eval(() => {
    const L = window.DaCapo.Library;
    return L.all()
      .filter(p => L.notes(p.id).filter(n => n.f).length >= 20)
      .map(p => L.notes(p.id).map(n => ({ t: n.t, d: n.d, m: n.m, h: n.h, f: n.f })));
  });
  let same = 0;
  let near = 0;
  let all = 0;
  for (const ns of pieces) {
    const { fing } = suggestFingers(ns.map(n => ({ ...n, f: 0 })));
    ns.forEach((n, i) => {
      if (!n.f) return;
      all++;
      if (fing[i] === n.f) same++;
      if (Math.abs(fing[i] - n.f) <= 1) near++;
    });
  }
  expect(all).toBeGreaterThan(3000);
  expect(same / all).toBeGreaterThan(0.6);
  expect(near / all).toBeGreaterThan(0.9);
});

test('suggested fingers are marked: in italics on the score, and said so', async ({ app, page }) => {
  await app.connectPiano();
  await app.onboard();
  // Für Elise: the edition gives none
  await app.eval(() => window.DaCapo.go('songs', { pid: 'beethoven-elise' }));
  await expect(page.locator('.sp-legend')).toContainText('this edition gives none');
  expect(await page.locator('.sp-staff .fing.sug').count()).toBeGreaterThan(5);
  expect(await page.locator('.sp-staff .fing:not(.sug)').count()).toBe(0);
  // Mozart K. 545: the edition's fingers, and suggestions for the rest
  await app.eval(() => window.DaCapo.go('songs', { pid: 'mozart-k545-1' }));
  await expect(page.locator('.sp-legend')).toContainText('the rest, in italics, are DaCapo’s suggestions');
  expect(await page.locator('.sp-staff .fing:not(.sug)').count()).toBeGreaterThan(0);
  await page.locator('#sgInfo').click();
  await expect(page.locator('.sheet')).toContainText('the rest, in italics, are DaCapo’s suggestions');
});
