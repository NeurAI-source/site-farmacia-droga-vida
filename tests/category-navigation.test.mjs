import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {categoryHref,resolveCategoryRoute,categoryPresentation,filterCategoryFacets} from '../category-navigation.js';
import {filterProducts} from '../catalog-utils.js';
import {renderCategoryPage} from '../scripts/category-page.mjs';
const data=JSON.parse(await readFile(new URL('../catalog.json',import.meta.url),'utf8'));
const urlFor=(name,sub)=>new URL(categoryHref(name,sub),'http://localhost/');

test('every active department has a distinct shareable URL and resolves only its own category',()=>{
  const names=data.categories.filter(c=>c.active!==false).map(c=>c.name);
  const urls=names.map(name=>urlFor(name).href);
  assert.equal(new Set(urls).size,names.length);
  for(const name of names){const url=urlFor(name);assert.equal(url.pathname,'/categoria.html');assert.deepEqual(resolveCategoryRoute(url.search,data.categories),{name,subcategory:''});const own=filterProducts(data.products,{category:name});assert.ok(own.every(p=>p.category===name));}
});
test('subcategory selection round trips, invalid subcategories stay inside the selected department',()=>{
  const name='Área Infantil',sub='Fraldas';
  assert.deepEqual(resolveCategoryRoute(urlFor(name,sub).search,data.categories),{name,subcategory:sub});
  assert.deepEqual(resolveCategoryRoute(urlFor(name,'<script>').search,data.categories),{name,subcategory:''});
  assert.equal(resolveCategoryRoute(urlFor('<img onerror=alert(1)>').search,data.categories),null);
  assert.equal(resolveCategoryRoute('',data.categories),null);
  assert.equal(resolveCategoryRoute('categoria=inativa',[{name:'inativa',active:false}]),null);
  assert.equal(categoryPresentation('constructor').label,'constructor');
  assert.equal(categoryHref('Todos'),'index.html?catalogo=1#ofertas');
});
test('brand, price and offers narrow the selected products; actual registered promotion prices are used',()=>{
  const products=[{id:1,brand:'A',priceCents:2000,oldPriceCents:3000,variants:[]},{id:2,brand:'B',priceCents:2501,variants:[]},{id:3,brand:'A',priceCents:10001,variants:[]}];
  assert.deepEqual(filterCategoryFacets(products,{brand:'A',price:'0-2500',offers:true}).map(p=>p.id),[1]);
  assert.deepEqual(filterCategoryFacets(products,{price:'2501-5000'}).map(p=>p.id),[2]);
  assert.deepEqual(filterCategoryFacets(products,{price:'10001-'}).map(p=>p.id),[3]);
  assert.equal(filterCategoryFacets(products,{price:'invalid'}).length,3);
});
test('category document has independent content, real links and the shared header/cart without the homepage campaign',async()=>{
  const home=await readFile(new URL('../index.html',import.meta.url),'utf8');
  const category=renderCategoryPage(home);
  assert.match(category,/body class="home-redesign category-page"/);
  for(const id of ['products-title','subfilters','category-brand','category-price','category-discounts','products','cart-dialog','detail-dialog','search'])assert.equal([...category.matchAll(new RegExp(`id="${id}"`,'g'))].length,1,id);
  assert.doesNotMatch(category,/home-showcase|id="campaign-carousel"|id="categorias-preview"|id="contact-form"/);
  assert.match(category,/href="index.html#inicio" class="brand"/);
  assert.match(home,/href="categoria.html\?categoria=Suplementos"/);
  assert.match(category,/category-page\.css/);
});
