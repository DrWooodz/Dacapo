// A piece's theory, in its panel: mood and key, the circle of fifths, and the chords of each section with
// their numerals, with ways into Practice and the circle.
import { test, expect } from './fixtures.js';

test.beforeEach(async ({ app }) => {
  await app.connectPiano();
  await app.onboard();
});

const open = async (app, page, pid) => {
  await app.eval(pid => window.DaCapo.go('songs', { pid }), pid);
  await page.locator('#sgInfo').click();
  return page.locator('.sheet .theory');
};

test('Für Elise: A minor, its chords named with numerals, and a way to practice the scale', async ({
  app,
  page,
}) => {
  const th = await open(app, page, 'beethoven-elise');
  await expect(th).toContainText('A harmonic minor');
  await expect(th).toContainText(
    'no sharps or flats: C major or A minor, at the top of the circle of fifths',
  );
  await th.locator('summary').click();
  // the opening: the tonic and its dominant (the E–D♯ figure alone is no chord)
  const first = th.locator('.th-sec').first();
  await expect(first).toContainText('Am i');
  await expect(first).toContainText('E V');
  await expect(first).not.toContainText('D♯');
  await expect(th).toContainText('(as DaCapo hears them)');
  await th.locator('[data-practice]').first().click();
  await expect(page.locator('#page h1')).toContainText('A harmonic minor');
});

test('Greensleeves: written chords, the old Dorian signature named, and the circle', async ({
  app,
  page,
}) => {
  const th = await open(app, page, 'tune-greensleeves');
  await expect(th).toContainText('E natural minor');
  await expect(th).toContainText('This edition writes it with the signature of E Dorian');
  await th.locator('summary').click();
  await expect(th.locator('.th-sec').first()).toContainText('Em i');
  await expect(th).not.toContainText('as DaCapo hears them');
  await th.locator('#psCircle').click();
  await expect(page.locator('#page')).toContainText('D major · B minor');
});
