// The layout for a phone held sideways: the navigation is a rail down the left, and playing takes the whole
// screen, the navigation tucked away until the corner button brings it back.
import { test, expect } from './fixtures.js';

test.use({ viewport: { width: 915, height: 412 } });

test.beforeEach(async ({ app }) => {
  await app.connectPiano();
  await app.onboard();
});

test('sideways, the sections are a rail on the left and the page sits beside it', async ({ app, page }) => {
  await app.eval(() => window.DaCapo.go('practice', { mood: 'major', pc: 0 }));
  const rail = await page.locator('#tabs').boundingBox();
  const main = await page.locator('main').boundingBox();
  expect(rail.x).toBe(0);
  expect(rail.width).toBeLessThan(90);
  expect(rail.y + rail.height).toBeGreaterThanOrEqual(411);
  expect(main.x).toBeGreaterThanOrEqual(rail.width);
  for (const v of ['play', 'explore', 'practice', 'songs'])
    await expect(page.locator(`#tabs [data-view="${v}"]`)).toBeInViewport();
  // the key's head is one line: back, title and the steps side by side
  const back = await page.locator('#prBack').boundingBox();
  const steps = await page.locator('#prSteps').boundingBox();
  expect(Math.abs(back.y + back.height / 2 - (steps.y + steps.height / 2))).toBeLessThan(24);
});

test('playing along fills the screen and keeps it awake; the corner button gives the page back', async ({
  app,
  page,
}) => {
  await page.evaluate(() => {
    window.__locks = 0;
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: async () => {
          window.__locks++;
          const l = new EventTarget();
          l.release = async () => window.__locks--;
          return l;
        },
      },
    });
  });
  await app.eval(() => window.DaCapo.go('songs', { pid: 'tune-ode-to-joy' }));
  await page.locator('#spGo').click();
  const card = page.locator('.songplay');
  await expect(card).toHaveClass(/staged/);
  expect(await card.boundingBox()).toEqual({ x: 0, y: 0, width: 915, height: 412 });
  await expect(page.locator('#tabs')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__locks)).toBe(1);
  // the falling notes and keyboard take the height that is left, and nothing runs off the screen
  const cv = await page.locator('#spCanvas').boundingBox();
  expect(cv.height).toBeGreaterThan(150);
  expect(cv.y + cv.height).toBeLessThanOrEqual(412);
  await expect(page.locator('.sp-key')).toContainText('DaCapo’s suggestions');

  await page.locator('.songplay [data-stage]').click();
  await expect(card).not.toHaveClass(/staged/);
  await expect(page.locator('#tabs')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__locks)).toBe(0);

  // a drill offers the same; leaving the screen takes the stage down
  await app.eval(() => window.DaCapo.go('practice', { mood: 'major', pc: 0 }));
  await page.locator('.player [data-stage]').click();
  await expect(page.locator('.player')).toHaveClass(/staged/);
  await page.keyboard.press('Escape');
  await expect(page.locator('.player')).not.toHaveClass(/staged/);
  await page.locator('.player [data-stage]').click();
  await app.eval(() => window.DaCapo.go('play'));
  await expect(page.locator('body')).not.toHaveClass(/staged/);
});
