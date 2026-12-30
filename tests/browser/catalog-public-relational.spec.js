import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
const original=JSON.parse(readFileSync(new URL('../../catalog.json',import.meta.url)));
test('public relational preview browses, searches, opens detail and preserves cart without global JSON or Trier bulk',async({page})=>{
 const products=Array.from({length:80},(_,i)=>({...original.products[0],id:i+1,name:'Produto '+String(i+1).padStart(3,'0'),shortCode:String(i+1),active:true,featured:i<10,variants:[],oldPriceCents:0,priceCents:1000+i,stockQuantity:10}));
 const calls=[],legacy=[];
 await page.route('**/public-config.js',r=>r.fulfill({contentType:'text/javascript',body:'export const config={url:"https://public-relational-test.supabase.co",key:"sb_publishable_test",relationalPreview:true};'}));
 await page.route('**/catalog.json*',r=>{legacy.push('catalog.json');return r.fulfill({status:500});});
 await page.route('**/trier-api?*',r=>{legacy.push('bulk Trier');return r.fulfill({status:500});});
 await page.route('https://public-relational-test.supabase.co/**',r=>{
   const q=new URL(r.request().url()).searchParams;calls.push(q);
   if(q.get('action')==='meta')return r.fulfill({json:{version:1548,categories:original.categories,expandedProductPage:true,total:80,facets:[{category:products[0].category,subcategory:products[0].subcategory,brand:products[0].brand,count:80}]}});
   if(q.get('action')==='detail'){const p=products.find(p=>p.id===Number(q.get('id')));return r.fulfill({status:p?200:404,json:p||{error:'not found'}});}
   if(q.get('action')==='page'){
     const ids=q.get('ids')?.split(',').map(Number);
     const filtered=products.filter(p=>(!ids||ids.includes(p.id))&&(!q.get('search')||p.name.toLowerCase().includes(q.get('search').toLowerCase()))&&(!q.get('category')||p.category===q.get('category'))&&(!q.get('featured')||p.featured));
     const offset=Number(q.get('offset')||0),limit=Number(q.get('limit')||24);
     return r.fulfill({json:{total:filtered.length,rows:filtered.slice(offset,offset+limit)}});
   }
   return r.fulfill({json:{}});
 });
 await page.addInitScript(()=>{localStorage.setItem('dv-cart',JSON.stringify([{id:75,variant:'',qty:2}]));localStorage.setItem('dv-analytics-consent','denied');});
 await page.goto('/index.html?catalogo=1');
 await expect(page.locator('#products .product-card')).toHaveCount(24);
 await expect(page.locator('#cart-count')).toHaveText('2');
 await page.locator('#load-more').click();await expect(page.locator('#products .product-card')).toHaveCount(48);
 await page.locator('#search').fill('Produto 079');await expect(page.locator('#products .product-card')).toHaveCount(1);
 await expect(page.locator('#products')).toContainText('Produto 079');
 await page.locator('#products [data-detail]').first().click();await expect(page).toHaveURL(/produto\.html\?id=79/);
 await expect(page.locator('#product-page-root')).toContainText('Produto 079');
 await expect(page.locator('#product-cart-count')).toHaveText('2');
 expect(calls.some(q=>q.get('action')==='detail'&&q.get('id')==='79')).toBe(true);
 expect(calls.every(q=>!q.has('limit')||Number(q.get('limit'))<=50)).toBe(true);
 expect(legacy).toEqual([]);
});
