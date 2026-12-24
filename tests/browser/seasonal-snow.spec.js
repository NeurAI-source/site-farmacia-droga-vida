import { test, expect } from '@playwright/test';

test('homepage has a square brand favicon and no promotional top strip', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.topbar')).toHaveCount(0);
  await expect(page.locator('header .brand')).toBeVisible();
  const favicon = page.locator('head link[rel="icon"]');
  await expect(favicon).toHaveAttribute('sizes', '192x192');
  const dimensions = await favicon.evaluate(async link => {
    const image = new Image();
    image.src = link.href;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  });
  expect(dimensions).toEqual([192, 192]);
});

test('snow stays in the hero, adapts to the viewport and pauses offscreen', async ({ page }) => {
  await page.goto('/');
  const snow = page.locator('#inicio .hero-snow');
  await expect(snow).toHaveAttribute('aria-hidden', 'true');
  await expect(snow).toHaveCSS('pointer-events', 'none');
  const mobile = await page.evaluate(() => matchMedia('(max-width: 600px)').matches);
  await expect(snow.locator('.hero-snowflake:visible')).toHaveCount(mobile ? 8 : 16);
  await expect(snow.locator('.hero-snowflake').first()).toHaveCSS('animation-play-state', 'running');
  await page.locator('#inicio a[href="#ofertas"]').click();
  await expect(page).toHaveURL(/#ofertas$/);
  await expect(snow.locator('.hero-snowflake').first()).toHaveCSS('animation-play-state', 'paused');
});

test('snow is hidden when reduced motion is requested', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.hero-snow')).toBeHidden();
});
