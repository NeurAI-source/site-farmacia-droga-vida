import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('storefront and both panel modes do not load the retired campaign feature',()=>{
 const home=read('index.html'),panel=read('admin/index.html');
 assert.doesNotMatch(home,/campaign-carousel|campaigns\.(?:js|css)/i);
 assert.doesNotMatch(panel,/campaigns-view|data-view="campaigns"|campaigns\.css/i);
 for(const mode of ['admin/admin.js','admin/catalog-relational-panel.js']) assert.doesNotMatch(read(mode),/mountCampaignManager|campaigns-view|campaignManager/);
 assert.match(home,/id="ofertas"/);assert.match(home,/id="servicos"/);assert.match(home,/id="home-merchandising"/);
 for(const view of ['products','offers','registration-agent','registration','photos','publications','access'])assert.match(panel,new RegExp('data-view="'+view+'"'));
});
test('production build and offline preview no longer serve campaign UI assets',()=>{
 for(const script of ['scripts/build.mjs','scripts/preview-local.mjs']) assert.doesNotMatch(read(script),/campaign(?:s|-(?:utils|images|viewer|slider))\.(?:js|css)/i);
});
