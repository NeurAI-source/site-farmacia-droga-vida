import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderCategoryPage } from '../scripts/category-page.mjs';
import { infoPages, renderInfoPage, renderProductFooter } from '../scripts/info-page.mjs';

const read = file => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
const [home, product, style, build, preview] = await Promise.all([
  read('index.html'), read('produto.html'), read('seasonal-new-year.css'),
  read('scripts/build.mjs'), read('scripts/preview-local.mjs')
]);

test('new year greeting is shared across every public page without duplicating the banner', () => {
  const pages = [home, renderCategoryPage(home), ...infoPages.map(page => renderInfoPage(home, page)), renderProductFooter(product, home)];
  for (const html of pages) {
    assert.equal([...html.matchAll(/class="new-year-band"/g)].length, 1);
    assert.match(html, /seasonal-new-year\.css\?v=2027-4/);
    assert.match(html, /class="new-year-art" src="assets\/reveillon-2027-desktop\.png" alt="[^"]*Feliz 2027!"/);
    assert.match(html, /<source media="\(max-width: 600px\)" srcset="assets\/reveillon-2027-mobile\.png">/);
    assert.doesNotMatch(html, /logo-new-year-2027\.png|class="new-year-message"/);
  }
});

test('seasonal decorations are visual only and stylesheet is served in both preview and build', () => {
  assert.match(style, /pointer-events:\s*none/);
  assert.match(style, /prefers-reduced-motion:\s*reduce/);
  assert.match(build, /'seasonal-new-year\.css'/);
  assert.match(preview, /'seasonal-new-year\.css'/);
  assert.match(home, /class="new-year-hero-decoration" aria-hidden="true"/);
  assert.doesNotMatch(renderCategoryPage(home), /class="new-year-hero-decoration"/);
});


test('festive artwork is confined to the greeting and the normal brand is restored', () => {
  assert.doesNotMatch(home, /data-new-year-brand/);
  assert.equal([...home.matchAll(/src="assets\/reveillon-2027-desktop\.png"/g)].length, 1);
  assert.equal([...home.matchAll(/src="assets\/logo\.png" alt="Droga Vida Popular"/g)].length, 2);
  assert.match(product, /class="product-header-brand"[^>]*><img src="assets\/logo\.png"/);
  assert.match(home, /"logo":"https:\/\/www\.drogavidapopular\.com\.br\/assets\/logo\.png"/);
  assert.match(home, /rel="icon" href="assets\/favicon\.png"/);
  assert.match(style, /\.new-year-picture\s*\{[\s\S]*?aspect-ratio:\s*8 \/ 1/);
  assert.match(style, /\.new-year-art\s*\{[\s\S]*?object-fit:\s*cover/);
  assert.match(style, /@media \(max-width: 600px\)[\s\S]*?object-fit:\s*contain/);
  assert.doesNotMatch(style, /\.new-year-band::(?:before|after)/);
});
