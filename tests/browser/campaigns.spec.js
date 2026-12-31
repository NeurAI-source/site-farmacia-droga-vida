import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
const catalog=JSON.parse(readFileSync(new URL('../../catalog.json',import.meta.url)));
const product={...catalog.products.find(p=>!p.variants.length),active:true,featured:true};
const actor='11111111-1111-4111-8111-111111111111';
const user={id:actor,email:'admin@example.test',aud:'authenticated',role:'authenticated'};
const token='e30.'+Buffer.from(JSON.stringify({sub:actor,role:'authenticated',aal:'aal2',exp:4102444800})).toString('base64url')+'.test';
async function config(page){
 await page.route('**/public-config.js',r=>r.fulfill({contentType:'text/javascript',body:'export const config={url:"https://retired-test.supabase.co",key:"sb_publishable_test"};'}));
}
function watchCampaignTraffic(page){
 const requests=[];page.on('request',r=>{if(/campaign-api|campaign-images|\/campaign(?:s|-(?:utils|images|viewer|slider))[-.]|\/campaigns\.css/.test(r.url()))requests.push(r.url());});return requests;
}
test('storefront no longer loads retired art or campaign requests and keeps its catalog and layout',async({page})=>{
 const requests=watchCampaignTraffic(page);
 await config(page);await page.route('**/catalog.json*',r=>r.fulfill({json:{...catalog,products:[product]}}));
 await page.route('https://retired-test.supabase.co/**',r=>r.fulfill({json:r.request().url().includes('/trier-api')?{inventory:[]}:{campaigns:[]}}));
 await page.goto('/');
 await expect(page.locator('.hero')).toBeVisible();
 await expect(page.locator('#products article').first()).toBeVisible();
 await expect(page.locator('#campaign-carousel,.campaign-viewer,script[src*="campaigns"],link[href*="campaigns.css"]')).toHaveCount(0);
 await expect(page.locator('#home-merchandising + #servicos')).toHaveCount(1);
 await expect(page.locator('#servicos')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 expect(requests).toEqual([]);
});
test('retired frontend modules and styles are absent from deployed assets',async({request})=>{
 for(const path of ['/campaigns.js','/campaigns.css','/campaign-utils.js','/campaign-images.js','/campaign-viewer.js','/campaign-slider.js','/admin/campaigns.css']){
  expect((await request.get(path)).status(),path).toBe(404);
 }
});
test('authenticated legacy panel retains product and registration workflows without campaign controls',async({page})=>{
 const requests=watchCampaignTraffic(page);const errors=[];page.on('pageerror',e=>errors.push(e.message));await config(page);
 await page.addInitScript(({user,token})=>localStorage.setItem('sb-retired-test-auth-token',JSON.stringify({access_token:token,refresh_token:'test-refresh',token_type:'bearer',expires_at:4102444800,user})),{user,token});
 await page.route('https://retired-test.supabase.co/**',r=>{
  const url=new URL(r.request().url());let data={};
  if(url.pathname.endsWith('/user'))data=user;
  else if(url.pathname.includes('/team_members'))data={role:'admin',active:true};
  else if(url.pathname.includes('/catalog_draft'))data={catalog,version:7};
  else if(url.pathname.includes('/publications')||url.pathname.includes('/traffic_summary'))data=[];
  return r.fulfill({json:data});
 });
 await page.goto('/admin/');await expect(page.locator('#login-screen')).toBeHidden();
 await expect(page.locator('[data-view="campaigns"],#campaigns-view')).toHaveCount(0);
 await page.locator('.sidebar [data-view="products"]').click();await expect(page.locator('#rows tr')).toHaveCount(catalog.products.length);
 await page.locator('[data-view="registration-agent"]').click();await expect(page.locator('#registration-agent-view')).toBeVisible();
 await expect(page.locator('[data-view="publications"]')).toBeVisible();
 expect(requests).toEqual([]);expect(errors).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
test('logged-out visitors still cannot enter admin',async({page})=>{
 const requests=watchCampaignTraffic(page);await config(page);
 await page.route('https://retired-test.supabase.co/**',r=>r.fulfill({status:401,json:{error:'unauthorized'}}));
 await page.goto('/admin/');await expect(page.locator('#login-screen')).toBeVisible();
 await expect(page.locator('[data-view="campaigns"],#campaigns-view')).toHaveCount(0);expect(requests).toEqual([]);
});
