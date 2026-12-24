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

test('hero snow adapts to the viewport and pauses offscreen', async ({ page }) => {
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
  await expect(page.locator('.hero-snow')).toHaveCount(4);
  await expect(page.locator('.hero-snow:visible')).toHaveCount(0);
});

test('Christmas greeting and snow decorate the Instagram panel and footer without blocking links', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.hero-snow')).toHaveCount(4);
  const greeting = page.locator('#natal');
  await greeting.scrollIntoViewIfNeeded();
  await expect(greeting.getByRole('heading', { name: 'Feliz Natal!' })).toBeVisible();
  await expect(greeting.locator('.christmas-signature')).toContainText('Droga Vida Popular');
  const dimensions = await greeting.locator('.christmas-art').evaluate(async image => {
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  });
  expect(dimensions).toEqual([1491, 1055]);
  const small = await page.evaluate(() => matchMedia('(max-width: 600px)').matches);
  for (const [zone, count] of [['greeting', small ? 5 : 10], ['instagram', small ? 6 : 12], ['footer', small ? 8 : 16]]) {
    const snow = page.locator(`.hero-snow[data-snow-zone="${zone}"]`);
    await snow.scrollIntoViewIfNeeded();
    await expect(snow).toHaveAttribute('aria-hidden', 'true');
    await expect(snow).toHaveCSS('pointer-events', 'none');
    await expect(snow.locator('.hero-snowflake:visible')).toHaveCount(count);
    await expect(snow.locator('.hero-snowflake').first()).toHaveCSS('animation-play-state', 'running');
  }
  await expect(page.locator('#inicio .hero-snowflake').first()).toHaveCSS('animation-play-state', 'paused');
  const instagramLink = page.locator('#instagram .instagram-button');
  await expect(instagramLink).toHaveAttribute('href', 'https://www.instagram.com/drogavidapopular/');
  await expect(page.locator('footer a.button.yellow')).toHaveAttribute('href', 'https://wa.me/5517996630482');
});
