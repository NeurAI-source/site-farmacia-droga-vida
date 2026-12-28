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
    assert.match(html, /seasonal-new-year\.css\?v=2027-2/);
    assert.match(html, /Feliz <strong>2027!<\/strong>/);
    assert.match(html, /class="new-year-decoration" aria-hidden="true"/);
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


test('the two public homepage logo placements retain the complete uploaded artwork while standard metadata stays intact', () => {
  assert.equal([...home.matchAll(/data-new-year-brand/g)].length, 2);
  assert.equal([...home.matchAll(/src="assets\/logo-new-year-2027\.png"/g)].length, 2);
  assert.match(home, /"logo":"https:\/\/www\.drogavidapopular\.com\.br\/assets\/logo\.png"/);
  assert.match(home, /rel="icon" href="assets\/favicon\.png"/);
  assert.match(style, /\[data-new-year-brand\] img[\s\S]*?object-fit:\s*contain/);
  assert.match(style, /\[data-new-year-brand\] img[\s\S]*?filter:\s*none/);
});
