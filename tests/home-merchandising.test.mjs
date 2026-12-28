import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildHomeMerchandising} from '../home-merchandising.js';
import {priceInfo} from '../catalog-utils.js';
const catalog=JSON.parse(await readFile(new URL('../catalog.json',import.meta.url),'utf8'));

test('home shelves use active real products, keep distinct items and never claim unavailable offers',()=>{
 const result=buildHomeMerchandising(catalog.products,catalog.categories);
 const all=result.rows.flatMap(row=>row.items);
 assert.ok(result.rows.length>=3);
 assert.equal(new Set(all.map(p=>p.id)).size,all.length);
 assert.ok(all.every(p=>p.active&&!p.featured&&catalog.products.includes(p)));
 for(const row of result.rows){if(row.category)assert.ok(row.items.every(p=>p.category===row.category));if(row.id==='extra-offers')assert.ok(row.items.every(p=>priceInfo(p).discount>0));}
 for(const tile of result.subcategories){assert.equal(tile.count,catalog.products.filter(p=>p.active&&p.category===tile.category&&p.subcategory===tile.name).length);assert.equal(tile.product.subcategory,tile.name);}
 assert.ok(result.brands.every(b=>b.name&&b.count>0));
});

test('empty catalog has no invented shelves or brands',()=>assert.deepEqual(buildHomeMerchandising([],catalog.categories),{rows:[],subcategories:[],brands:[]}));
