import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {infoPages,renderInfoPage,renderProductFooter} from '../scripts/info-page.mjs';
import {renderCategoryPage} from '../scripts/category-page.mjs';
const home=await readFile(new URL('../index.html',import.meta.url),'utf8');
const product=await readFile(new URL('../produto.html',import.meta.url),'utf8');
test('lower homepage shows real units, support and a four-column footer without old repeated blocks',()=>{
 for(const id of ['servicos','lojas','contato','duvidas','rodape','privacy','terms'])assert.equal([...home.matchAll(new RegExp(`id="${id}"`,'g'))].length,1,id);
 assert.equal([...home.matchAll(/class="lower-store-card"/g)].length,2);
 assert.equal([...home.matchAll(/class="lower-service-card"/g)].length,4);
 assert.doesNotMatch(home,/class="instagram-section|id="contact-form"|class="about-grid"/);
 assert.match(home,/href="tel:\+551732174365"/);
 assert.match(home,/href="https:\/\/wa.me\/5517996630482"/);
});
test('information pages share the real header, dialogs and footer but no product listing',()=>{
 for(const page of infoPages){
  const html=renderInfoPage(home,page);assert.match(html,/class="home-redesign info-page"/);assert.match(html,/<h1>/);assert.match(html,/class="site-footer"/);
  for(const id of ['search','cart-dialog','privacy','terms','year'])assert.equal([...html.matchAll(new RegExp(`id="${id}"`,'g'))].length,1,id);
  assert.doesNotMatch(html,/home-showcase|id="products"|id="campaign-carousel"|href="#inicio"/);
 }
 const stores=renderInfoPage(home,'lojas.html');assert.match(stores,/Solo Sagrado/);assert.match(stores,/Residencial Nature 1/);
 const help=renderInfoPage(home,'ajuda.html');assert.match(help,/id="como-comprar"/);assert.match(help,/id="entrega"/);assert.match(help,/O site não recebe pagamentos online/);
});
test('product and category footer route to real pages and privacy controls',()=>{
 const detail=renderProductFooter(product,home);assert.match(detail,/class="site-footer"/);assert.match(detail,/index\.html\?politica=privacidade#rodape/);assert.match(detail,/home-redesign\.css/);assert.doesNotMatch(detail,/id="privacy"/);
 const category=renderCategoryPage(home);assert.match(category,/class="site-footer"/);assert.match(category,/href="lojas\.html"/);assert.match(category,/id="privacy"/);
});
