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
    assert.match(html, /seasonal-new-year\.css\?v=2027-1/);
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
