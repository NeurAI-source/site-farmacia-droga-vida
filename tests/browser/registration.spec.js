import {test,expect} from '@playwright/test';
test('shade lookup actions and long provider status fit the editor without overlaps or oversized labels',async({page})=>{
 const state=await setup(page),before=structuredClone(state.catalog);state.rows[0].name='TINTURA COR E TOM 1.0 PRETO INTENSO EMBALAGEM DE DEMONSTRAÇÃO COM NOME COMERCIAL LONGO';
 await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=variantType]').selectOption('shade');await page.locator('#add-variant').click();const row=f.locator('#variants .variant').first();
 await row.locator('[data-field=size]').fill('1.0');await row.locator('[data-field=shadeName]').fill('Preto intenso');await row.locator('[data-field=price]').fill('18.99');await row.locator('[data-field=shadeImage]').fill('assets/products/3.png');await expect(row.locator('[data-shade-status]')).toContainText('Foto própria informada');
 await row.locator('[data-field=shortCode]').fill('900001');await row.locator('[data-field=shadeName]').focus();const actions=row.locator('.variant-lookup'),suggestion=actions.getByRole('button',{name:'Usar sugestão de tonalidade',exact:true});await expect(suggestion).toBeVisible();await expect(actions.getByRole('status')).toContainText('NOME COMERCIAL LONGO');
 const boxes=await row.evaluate(el=>{const rect=node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};const group=el.querySelector('.variant-lookup');return {row:rect(el),status:rect(group.querySelector('[role=status]')),buttons:[...group.querySelectorAll('button')].filter(b=>!b.hidden).map(b=>({...rect(b),fontSize:parseFloat(getComputedStyle(b).fontSize),scrollHeight:b.scrollHeight,clientHeight:b.clientHeight})),overflow:document.documentElement.scrollWidth-innerWidth};});
 expect(boxes.overflow).toBeLessThanOrEqual(1);expect(boxes.buttons).toHaveLength(2);
 for(const b of boxes.buttons){expect(b.fontSize).toBeLessThanOrEqual(12);expect(b.width).toBeGreaterThan(150);expect(b.height).toBeGreaterThanOrEqual(38);expect(b.scrollHeight).toBeLessThanOrEqual(b.clientHeight);expect(b.left).toBeGreaterThanOrEqual(boxes.row.left);expect(b.right).toBeLessThanOrEqual(boxes.row.right+1);expect(b.bottom).toBeLessThanOrEqual(boxes.status.top);}
 expect(boxes.status.bottom).toBeLessThanOrEqual(boxes.row.bottom);await suggestion.click();await expect(row.locator('[data-field=price]')).toHaveValue('18.99');await expect(row.locator('[data-field=shortCode]')).toHaveValue('900001');expect(state.catalog).toEqual(before);expect(state.calls.some(c=>c.payload||c.action==='publish')).toBe(false);
 await page.screenshot({path:test.info().outputPath('shade-lookup-layout.png'),fullPage:true});
});
test('an official Trier name suggests shade number and name only after approval, preserving prices',async({page})=>{
 const state=await setup(page);state.rows[0].name='TINTA BIOCOLOR 10.0 LOIRO ULTRACLARO';await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=variantType]').selectOption('shade');await page.locator('#add-variant').click();const row=f.locator('#variants .variant').first();await row.locator('[data-field=price]').fill('17.99');await row.locator('[data-field=shortCode]').fill('900001');await row.locator('[data-field=shadeName]').focus();await expect(row.getByRole('button',{name:'Usar sugestão de tonalidade',exact:true})).toBeVisible();await expect(row.locator('[data-field=size]')).toHaveValue('');await row.getByRole('button',{name:'Usar sugestão de tonalidade',exact:true}).click();await expect(row.locator('[data-field=size]')).toHaveValue('10.0');await expect(row.locator('[data-field=shadeName]')).toHaveValue('LOIRO ULTRACLARO');await expect(row.locator('[data-field=price]')).toHaveValue('17.99');expect(state.calls.some(c=>c.payload||c.action==='publish')).toBe(false);
});
test('shade photo uploads a prepared PNG and remains a draft until the product is saved',async({page})=>{
 const state=await setup(page);const before=structuredClone(state.catalog);await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=variantType]').selectOption('shade');await page.locator('#add-variant').click();const row=f.locator('#variants .variant').first();await row.locator('[data-shade-upload]').setInputFiles('assets/products/3.png');await expect(row.locator('[data-shade-status]')).toContainText('Foto enviada',{timeout:15000});await expect(row.locator('[data-field=shadeImage]')).toHaveValue('https://registration-test.supabase.co/storage/v1/object/public/product-images/fixture.png');expect(state.calls.find(c=>c.upload)?.mime).toBe('image/png');expect(state.catalog).toEqual(before);expect(state.calls.some(c=>c.action==='publish')).toBe(false);
});
test('the real editor saves distinct shade names, EANs, prices and photos without changing existing products',async({page})=>{
 const state=await setup(page);const before=structuredClone(state.catalog.products);await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=name]').fill('Tintura linha teste');await f.locator('[name=imageUrl]').fill('assets/products/3.png');await f.locator('[name=price]').fill('19.99');await f.locator('[name=stockQuantity]').fill('0');await f.locator('[name=variantType]').selectOption('shade');
 await page.locator('#add-variant').click();const row=f.locator('#variants .variant').first();await row.locator('[data-field=size]').fill('6.7');await row.locator('[data-field=shadeName]').fill('Chocolate');await row.locator('[data-field=shortCode]').fill('990001');await row.locator('[data-field=price]').fill('19.99');await row.locator('[data-field=shadeEan]').fill('7900000000001');await row.locator('[data-field=shadeImage]').fill('assets/products/3.png');await f.getByRole('button',{name:'Salvar produto',exact:true}).click();await expect(page.locator('#editor')).toBeHidden();const added=state.catalog.products.at(-1);expect(added.variantType).toBe('shade');expect(added.variants[0]).toMatchObject({size:'6.7',shadeName:'Chocolate',shortCode:'990001',priceCents:1999,ean:'7900000000001',imageUrl:'assets/products/3.png'});expect(state.catalog.products.slice(0,-1)).toEqual(before);expect(state.calls.some(c=>c.action==='publish')).toBe(false);
});
test('diaper codes stay in each size, consult independently and never disappear from an invalid general-code save',async({page})=>{
 const state=await setup(page);const p=state.catalog.products.find(p=>p.variants.length);p.shortCode='';p.variants=p.variants.slice(0,2).map((v,i)=>({...v,shortCode:String(900001+i)}));await page.reload();await expect(page.locator('#login-screen')).toBeHidden();await page.locator('.sidebar [data-view=products]').click();await page.locator(`#rows [data-edit="${p.id}"]`).click();const f=page.locator('#product-form');await expect(f.locator('[name=shortCode]')).toHaveAttribute('readonly','');
 const row=f.locator('#variants .variant').first();await row.getByRole('button',{name:'Consultar tamanho na Trier'}).click();await expect(row.getByRole('status')).toContainText('SHAMPOO DOVE');await expect(row.locator('[data-field=shortCode]')).toHaveValue('900001');
 await f.locator('[name=shortCode]').evaluate(el=>{el.readOnly=false;el.value='999001';});await f.getByRole('button',{name:'Salvar produto',exact:true}).click();await expect(page.locator('#form-error')).toContainText('Nenhum código foi descartado');await expect(f.locator('[name=shortCode]')).toHaveValue('999001');await f.locator('[name=shortCode]').fill('');
 await f.getByRole('button',{name:'Salvar produto',exact:true}).click();await expect(page.locator('#editor')).toBeHidden();expect(state.catalog.products.find(x=>x.id===p.id).variants.map(v=>v.shortCode)).toEqual(['900001','900002']);
});
test('requested categories are available in the editor and explicit names suggest distinct options',async({page})=>{
 const state=await setup(page);const before=structuredClone(state.catalog);await page.locator('#new-product').click();const f=page.locator('#product-form');
 for(const [name,category,sub] of [['Protetor solar facial FPS50','Beleza e cosméticos','Protetores solares faciais'],['Protetor solar corporal FPS50','Beleza e cosméticos','Protetores solares corporais'],['Tinta de cabelo 6.0','Cabelos','Tinturas de cabelo'],['Tonalizante de cabelo','Cabelos','Tonalizantes de cabelo'],['Umidificador de ar','Saúde e Bem-estar','Umidificadores'],['Balas de menta','Conveniência','Doces e balas']]){
  await f.locator('[name=name]').fill(name);await f.locator('[name=ean]').focus();await expect(f.locator('[name=category]')).toHaveValue(category);await expect(f.locator('[name=subcategory]')).toHaveValue(sub);
 }
 expect(state.catalog).toEqual(before);expect(state.calls.some(c=>c.payload||c.action==='publish')).toBe(false);
});

test('bulk status changes only filtered selected products and never publishes',async({page})=>{
 const state=await setup(page);const [a,b,c]=state.catalog.products;
 a.name='Chupeta teste A';b.name='Chupeta teste B';c.name='Outro item teste';a.active=b.active=c.active=false;
 await page.reload();await expect(page.locator('#login-screen')).toBeHidden();await page.locator('.sidebar [data-view="products"]').click();await page.locator('#search').fill('Chupeta teste');
 await expect(page.locator('#rows tr')).toHaveCount(2);await page.locator('[data-bulk-all]').check();await expect(page.locator('[data-bulk-count]')).toHaveText('2 selecionado(s)');
 const before=structuredClone(state.catalog);page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Ativar selecionados',exact:true}).click();await expect(page.locator('[data-bulk-feedback]')).toContainText('2 produto(s) ativado(s)');
 const expected=structuredClone(before);for(const p of expected.products)if(p.id===a.id||p.id===b.id){p.active=true;p.updatedAt=state.catalog.products.find(x=>x.id===p.id).updatedAt;}
 expect(state.catalog).toEqual(expected);expect(state.calls.filter(c=>c.payload)).toHaveLength(1);expect(state.calls.some(c=>c.action==='publish')).toBe(false);
 await page.locator('[data-bulk-all]').check();page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Inativar selecionados',exact:true}).click();await expect(page.locator('[data-bulk-feedback]')).toContainText('2 produto(s) inativado(s)');
 expect(state.catalog.products.find(p=>p.id===c.id).active).toBe(false);
});
test('bulk selection drops hidden products, supports individual selection and cancellation',async({page})=>{
 const state=await setup(page);state.catalog.products[0].name='Chupeta única teste';await page.reload();await expect(page.locator('#login-screen')).toBeHidden();await page.locator('.sidebar [data-view="products"]').click();
 await page.locator('[data-bulk-all]').check();await page.locator('#search').fill('Chupeta única teste');await expect(page.locator('[data-bulk-count]')).toHaveText('1 selecionado(s)');
 await page.locator('[data-bulk-product]').uncheck();await expect(page.getByRole('button',{name:'Inativar selecionados',exact:true})).toBeDisabled();await page.locator('[data-bulk-product]').check();
 const before=structuredClone(state.catalog);const active=state.catalog.products[0].active;page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:active?'Inativar selecionados':'Ativar selecionados',exact:true}).click();expect(state.catalog).toEqual(before);expect(state.calls.filter(c=>c.payload)).toHaveLength(0);
 await page.locator('#search').fill('nenhum-resultadoteste');await expect(page.locator('[data-bulk-count]')).toHaveText('0 selecionado(s)');await expect(page.locator('[data-bulk-all]')).toBeDisabled();
});
test('bulk status preserves selection and data on a concurrent edit or connection failure',async({page})=>{
 const state=await setup(page);state.catalog.products[0].name='Chupeta falha teste';state.catalog.products[0].active=false;await page.reload();await expect(page.locator('#login-screen')).toBeHidden();await page.locator('.sidebar [data-view="products"]').click();await page.locator('#search').fill('Chupeta falha teste');await page.locator('[data-bulk-all]').check();
 const before=structuredClone(state.catalog);let writes=0;
 await page.route('**/rest/v1/rpc/save_catalog',async r=>{writes++;await r.fulfill({status:409,json:{message:'catalog conflict'}});});
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Ativar selecionados',exact:true}).click();await expect(page.locator('[data-bulk-feedback]')).toContainText('seleção foi preservada');expect(writes).toBe(1);expect(state.catalog).toEqual(before);await expect(page.locator('[data-bulk-product]')).toBeChecked();
 await page.route('**/rest/v1/rpc/save_catalog',r=>r.abort());page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Ativar selecionados',exact:true}).click();await expect(page.locator('[data-bulk-feedback]')).toContainText('seleção foi preservada');expect(state.catalog).toEqual(before);expect(state.calls.some(c=>c.action==='publish')).toBe(false);
});
import {readFileSync} from 'node:fs';
import {buildRegistration,PENDING_IMAGE} from '../../registration-utils.js';
import {completeTaxonomy} from '../../admin/category-intelligence.js';
const original=JSON.parse(readFileSync(new URL('../../catalog.json',import.meta.url)));
const actor='11111111-1111-4111-8111-111111111111';
const fixtureRow=(code,name)=>({shortCode:code,externalId:'sku-'+code,ean:code==='900001'?'7900000000001':'7900000000002',name,priceCents:1999,regularPriceCents:2499,stockQuantity:4,active:true,storeId:'2',fetchedAt:new Date().toISOString(),discountStatus:'checked'});
async function setup(page,{role='admin',offline=false,lost=false,configure}={}){
 const state={catalog:completeTaxonomy(original),version:7,ledger:new Map(),calls:[],offline,lost,previews:new Map(),rows:[fixtureRow('900001','SHAMPOO DOVE 250ML'),fixtureRow('900002','CONDICIONADOR DOVE 200ML')]};
 // Seed the scenario before navigation; a second reload during the initial image/API requests can stall WebKit.
 configure?.(state);
 const user={id:actor,email:'fixture@example.test',aud:'authenticated',role:'authenticated'};const token=`e30.${Buffer.from(JSON.stringify({sub:actor,role:'authenticated',aal:'aal2',exp:4102444800})).toString('base64url')}.fixture`;
 await page.route('**/public-config.js',r=>r.fulfill({contentType:'text/javascript',body:'export const config={url:"https://registration-test.supabase.co",key:"sb_publishable_fixture"};'}));
 await page.addInitScript(({user,token})=>localStorage.setItem('sb-registration-test-auth-token',JSON.stringify({access_token:token,refresh_token:'fixture',token_type:'bearer',expires_at:4102444800,user})),{user,token});
 await page.addInitScript(()=>{const fetch=window.fetch;window.fetch=async(input,init)=>{if(String(input).includes('action=upload-product-image')&&init?.body instanceof Blob){const bytes=await init.body.arrayBuffer(),view=new DataView(bytes);window.__photoUpload={signature:view.getUint32(0),width:view.getUint32(16),height:view.getUint32(20),mime:init.body.type};}return fetch.call(window,input,init);};});
 await page.route('https://registration-test.supabase.co/**',async route=>{
   const req=route.request(),url=new URL(req.url());let data={};
   if(url.pathname.endsWith('/user'))data=user;
   else if(url.pathname.includes('/team_members'))data={role,active:true};
   else if(url.pathname.includes('/catalog_draft')){if(state.catalogBarrier)await state.catalogBarrier;data={catalog:state.catalog,version:state.version};}
   else if(url.pathname.endsWith('/save_catalog')){const body=req.postDataJSON();if(body.expected_version!==state.version)return route.fulfill({status:409,json:{message:'catalog conflict'}});state.calls.push(body);state.catalog=body.payload;state.version++;data=state.version;if(state.lostPhotoSave){state.lostPhotoSave=false;return route.abort();}}
   else if(url.searchParams.get('action')==='upload-product-image'){data={url:'https://registration-test.supabase.co/storage/v1/object/public/product-images/fixture.png'};state.calls.push({upload:true,mime:req.headers()['content-type'],bytes:req.postDataBuffer()});if(state.uploadBarrier)await state.uploadBarrier;}
   else if(url.pathname.endsWith('/trier-api')){
     const b=req.postDataJSON();state.calls.push(b);if(state.offline)return route.fulfill({status:503,json:{error:'provider_unavailable'}});
     if(b.action==='registration-search'){
       if(!['browse','name','code','ean'].includes(b.mode)||(b.mode==='code'||b.mode==='ean')&&!b.query)return route.fulfill({status:400,json:{error:'invalid_query'}});
       data={rows:state.rows.filter(r=>b.mode==='code'?b.query.trim().split(/[\s,;]+/).map(v=>String(Number(v))).includes(String(Number(r.shortCode))):b.mode==='ean'?r.ean===b.query:true),nextOffset:2,hasMore:false};
     }
     if(b.action==='registration-preview'){if(state.lookupBarrier)await state.lookupBarrier;const rows=state.rows.filter(r=>b.codes.some(code=>String(Number(code))===String(Number(r.shortCode)))),previewId='preview:'+crypto.randomUUID();state.previews.set(previewId,rows);data={rows,previewId};}
   }else if(url.pathname.endsWith('/admin-api')){
     const b=req.postDataJSON();state.calls.push(b);
     if(b.action==='photo-source-status')data={enabled:!!state.photoEnabled,note:'Fonte externa desativada; upload disponível.'};
     if(b.action==='photo-find')data={candidate:state.photoCandidate||null};
     if(b.action==='photo-source-file')data={base64:readFileSync(new URL('../../assets/products/3.png',import.meta.url)).toString('base64'),mime:'image/png',source:state.photoCandidate};
     if(b.action==='registration-inventory')data={inventory:[]};
     if(b.action==='registration-commit'){
       if(state.ledger.has(b.batchId))data=state.ledger.get(b.batchId);
       else {if(b.version!==state.version)return route.fulfill({status:409,json:{error:'O catálogo mudou. Recarregue.'}});const result=buildRegistration(state.catalog,state.previews.get(b.previewId),b.choices);state.catalog=result.catalog;state.version++;data={version:state.version,report:result.report,completed:true};state.ledger.set(b.batchId,data);}
       if(state.lost){state.lost=false;return route.abort();}
     }
     if(b.action==='registration-result')data=state.ledger.get(b.batchId)||{completed:false};
   }else if(url.pathname.includes('/publications')||url.pathname.includes('/traffic_summary')||url.pathname.includes('/registration_history'))data=[];
   await route.fulfill({json:data});
 });
 await page.goto('/admin/');await expect(page.locator('#login-screen')).toBeHidden();await expect(page.locator('#new-product')).toBeEnabled();return state;
}

test('manual registration coexists with manager tools without background import requests',async({page})=>{
 const state=await setup(page);await expect(page.locator('.sidebar [data-view="registration"]')).toBeVisible();await expect(page.locator('.sidebar [data-view="registration-review"]')).toBeVisible();await expect(page.locator('.sidebar [data-view="registration-agent"]')).toBeVisible();
 await page.locator('#new-product').click();expect(state.calls.some(c=>String(c.action||'').startsWith('registration-'))).toBe(false);const f=page.locator('#product-form');await expect(f.locator('.registration-editor-section')).toHaveCount(0);await expect(f.locator('[data-find-trier]')).toHaveCount(0);await expect(f.locator('#image-upload')).toBeVisible();
 await f.locator('[name=name]').fill('Produto manual de teste');await f.locator('[name=shortCode]').fill('990001');await f.locator('[name=brand]').fill('Marca teste');await f.locator('[name=price]').fill('19.99');await f.locator('[name=stockQuantity]').fill('2');await f.locator('[name=imageUrl]').fill('assets/products/3.png');
 await f.getByRole('button',{name:'Salvar produto',exact:true}).click();await expect(page.locator('#editor')).toBeHidden();expect(state.catalog.products.at(-1)).toMatchObject({name:'Produto manual de teste',priceCents:1999,shortCode:'990001',stockQuantity:2});expect(state.calls.some(c=>c.action==='registration-commit')).toBe(false);expect(state.calls.some(c=>c.action==='publish')).toBe(false);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
test('classic image upload retains its preview and does not save or publish by itself',async({page})=>{
 const state=await setup(page);const before=structuredClone(state.catalog);await page.locator('#new-product').click();await page.locator('#image-upload').setInputFiles('assets/products/3.png');await expect(page.locator('#image-upload-status')).toContainText('Imagem enviada');expect(state.catalog).toEqual(before);expect(state.calls.some(c=>c.upload)).toBe(true);expect(state.calls.some(c=>c.action==='publish')).toBe(false);
});
test('restored manual form still warns about a duplicate official identity and keeps entered values',async({page})=>{
 const state=await setup(page);state.catalog.products[0].shortCode='00900001';await page.reload();await expect(page.locator('#login-screen')).toBeHidden();await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=name]').fill('Produto separado');await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=imageUrl]').fill('assets/products/3.png');await f.locator('[name=price]').fill('19.99');await f.locator('[name=stockQuantity]').fill('1');await f.getByRole('button',{name:'Salvar produto',exact:true}).click();const duplicate=page.getByRole('dialog',{name:'Conferir possíveis duplicados'});await expect(duplicate).toBeVisible();await duplicate.getByRole('button',{name:'Cancelar',exact:true}).click();await expect(f.locator('[name=name]')).toHaveValue('Produto separado');expect(state.calls.some(c=>c.payload)).toBe(false);
});
test('editing an imported variant preserves EAN, ERP metadata, previous price and other fields',async({page})=>{
 const state=await setup(page);const p=state.catalog.products.find(p=>p.variants.length);p.shortCode='';
 p.variants=p.variants.map((v,i)=>({...v,shortCode:String(910000+i),priceCents:1999,oldPriceCents:2499,ean:'79000000000'+String(i+10),trier:{id:'variant-'+v.id,code:String(910000+i),storeId:'2'},customSource:'keep'}));
 const before=structuredClone(p.variants);await page.reload();await expect(page.locator('#login-screen')).toBeHidden();await page.locator('.sidebar [data-view="products"]').click();await page.locator(`#rows [data-edit="${p.id}"]`).click();
 const f=page.locator('#product-form');await f.locator('[name=badge]').fill('Conferido');await f.getByRole('button',{name:'Salvar produto',exact:true}).click();await expect(page.locator('#editor')).toBeHidden();
 const after=state.catalog.products.find(item=>item.id===p.id).variants;
 for(let i=0;i<before.length;i++){expect(after[i].trier).toEqual(before[i].trier);expect(after[i].ean).toBe(before[i].ean);expect(after[i].oldPriceCents).toBe(2499);expect(after[i].customSource).toBe('keep');expect(after[i].id).toBe(before[i].id);}
});

test('leaving the reduced code fills available fields in the simple editor without saving or publishing',async({page})=>{
 const state=await setup(page);const before=structuredClone(state.catalog);await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=shortCode]').fill('00900001');expect(state.calls.some(c=>c.action==='registration-search')).toBe(false);await f.locator('[name=ean]').click();
 await expect(f.locator('[name=name]')).toHaveValue('Shampoo Dove 250 mL');await expect(f.locator('[name=ean]')).toHaveValue('7900000000001');await expect(f.locator('[name=brand]')).toHaveValue('Dove');await expect(f.locator('[name=detail]')).toHaveValue('250 mL');await expect(f.locator('[name=price]')).toHaveValue('19.99');await expect(f.locator('[name=oldPrice]')).toHaveValue('24.99');await expect(f.locator('[data-trier-lookup-status]')).toContainText('sugestões pelo nome');expect(state.catalog).toEqual(before);expect(state.calls.some(c=>c.action==='registration-commit'||c.action==='publish')).toBe(false);
 await f.locator('[name=imageUrl]').fill('assets/products/3.png');await f.getByRole('button',{name:'Salvar produto',exact:true}).click();await expect(page.locator('#editor')).toBeHidden();expect(state.catalog.products.at(-1)).toMatchObject({shortCode:'00900001',ean:'7900000000001',brand:'Dove',priceCents:1999,trier:{code:'900001',storeId:'2'}});
});
test('lookup preserves manual text and prices and a new code clears only previous automatic values',async({page})=>{
 await setup(page);await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=name]').fill('Meu nome comercial');await f.locator('[name=price]').fill('17.99');await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=ean]').click();await expect(f.locator('[name=ean]')).toHaveValue('7900000000001');await expect(f.locator('[name=name]')).toHaveValue('Meu nome comercial');await expect(f.locator('[name=price]')).toHaveValue('17.99');await expect(f.locator('[name=oldPrice]')).toHaveValue('');
 await f.locator('[name=shortCode]').fill('900002');await expect(f.locator('[name=ean]')).toHaveValue('');await f.locator('[name=ean]').click();await expect(f.locator('[name=ean]')).toHaveValue('7900000000002');await expect(f.locator('[name=detail]')).toHaveValue('200 mL');await expect(f.locator('[name=name]')).toHaveValue('Meu nome comercial');await expect(f.locator('[name=price]')).toHaveValue('17.99');await expect(f.locator('[name=oldPrice]')).toHaveValue('');
});
test('failed lookup leaves manual registration usable and a barcode in the reduced-code field explains the mismatch',async({page})=>{
 const state=await setup(page,{offline:true});await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=name]').fill('Cadastro manual');await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=ean]').click();await expect(f.locator('[data-trier-lookup-status]')).toContainText('Seus campos foram preservados');await expect(f.locator('[name=name]')).toHaveValue('Cadastro manual');await expect(f.getByRole('button',{name:'Salvar produto',exact:true})).toBeEnabled();
 const calls=state.calls.length;await f.locator('[name=shortCode]').fill('7900000000001');await f.locator('[name=ean]').click();await expect(f.locator('[data-trier-lookup-status]')).toContainText('não o código de barras');expect(state.calls).toHaveLength(calls);
});
test('an existing official code offers editing the saved product instead of silently duplicating it',async({page})=>{
 const state=await setup(page);const p=state.catalog.products[0];p.shortCode='900001';await page.reload();await expect(page.locator('#login-screen')).toBeHidden();await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=ean]').click();await expect(f.locator('[data-trier-lookup-status]')).toContainText('já está cadastrado');await expect(f.locator('[name=name]')).toHaveValue('');await f.getByRole('button',{name:'Editar cadastro existente',exact:true}).click();await expect(f.locator('[name=name]')).toHaveValue(p.name);expect(state.calls.some(c=>c.payload)).toBe(false);
});
test('a lookup response arriving after another editor opens cannot fill the wrong product',async({page})=>{
 const state=await setup(page);state.lookupBarrier=new Promise(resolve=>state.releaseLookup=resolve);await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=ean]').click();await expect.poll(()=>state.calls.some(c=>c.action==='registration-preview')).toBe(true);await page.locator('#close-editor').click();await page.locator('#new-product').click();const response=page.waitForResponse(r=>r.url().endsWith('/trier-api')&&r.request().postDataJSON()?.action==='registration-preview');state.releaseLookup();await response;await page.evaluate(()=>new Promise(requestAnimationFrame));await expect(f.locator('[name=name]')).toHaveValue('');await expect(f.locator('[name=ean]')).toHaveValue('');await expect(f.locator('[data-trier-lookup-status]')).toContainText('Cadastro e foto continuam manuais');
});

test('a regular price and unknown brand do not invent a promotion or infer a laboratory as brand',async({page})=>{
 const state=await setup(page);state.rows[0]={...state.rows[0],name:'PRODUTO NOVO',laboratory:'Dove',regularPriceCents:null,discountStatus:'unavailable'};await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=ean]').click();await expect(f.locator('[data-trier-lookup-status]')).toContainText('Preços não preenchidos');await expect(f.locator('[name=price]')).toHaveValue('');await expect(f.locator('[name=oldPrice]')).toHaveValue('');await expect(f.locator('[name=brand]')).toHaveValue('');await expect(f.locator('[name=detail]')).toHaveValue('');
});

test('lookup applies category/subcategory from the official group even when the custom display name has no classification rule',async({page})=>{
 const state=await setup(page);state.rows[0]={...state.rows[0],name:'PRODUTO NOVO',group:'Shampoos e condicionadores'};await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=name]').fill('Nome comercial personalizado');await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=ean]').click();await expect(f.locator('[name=ean]')).toHaveValue('7900000000001');await expect(f.locator('[name=category]')).toHaveValue('Cabelos');await expect(f.locator('[name=subcategory]')).toHaveValue('Shampoos e condicionadores');await expect(f.locator('[name=name]')).toHaveValue('Nome comercial personalizado');
});
test('automatic classification follows a new code but never overwrites a manually selected category',async({page})=>{
 const state=await setup(page);state.rows[1].name='COLAGENO 300G';await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=ean]').click();await expect(f.locator('[name=category]')).toHaveValue('Cabelos');await f.locator('[name=shortCode]').fill('900002');await f.locator('[name=ean]').click();await expect(f.locator('[name=category]')).toHaveValue('Suplementos');await expect(f.locator('[name=subcategory]')).toHaveValue('Colágenos');await f.locator('[name=category]').selectOption('Área Infantil');await f.locator('[name=subcategory]').selectOption('Fórmulas infantis');await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=ean]').click();await expect(f.locator('[name=ean]')).toHaveValue('7900000000001');await expect(f.locator('[name=category]')).toHaveValue('Área Infantil');await expect(f.locator('[name=subcategory]')).toHaveValue('Fórmulas infantis');
});
test('an existing matching Por gains its missing confirmed De without replacing price or protected classification',async({page})=>{
 const state=await setup(page);const p=state.catalog.products[0];p.shortCode='900001';p.priceCents=1999;p.oldPriceCents=0;await page.reload();await expect(page.locator('#login-screen')).toBeHidden();await page.locator('.sidebar [data-view="products"]').click();await page.locator(`#rows [data-edit="${p.id}"]`).click();const f=page.locator('#product-form');await f.getByRole('button',{name:'Consultar código na Trier',exact:true}).click();await expect(f.locator('[name=oldPrice]')).toHaveValue('24.99');await expect(f.locator('[name=price]')).toHaveValue('19.99');await expect(f.locator('[name=category]')).toHaveValue(p.category);page.once('dialog',d=>d.accept());await f.getByRole('button',{name:'Usar os dados encontrados',exact:true}).click();await expect(f.locator('[name=category]')).toHaveValue('Cabelos');await expect(f.locator('[name=subcategory]')).toHaveValue('Shampoos e condicionadores');
});

test('a unique official top-level group fills its existing category without inventing a subcategory',async({page})=>{
 const state=await setup(page);state.rows[0]={...state.rows[0],name:'PRODUTO NOVO',group:'Medicamentos',regularPriceCents:null,discountStatus:'checked'};await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=ean]').click();await expect(f.locator('[name=category]')).toHaveValue('Medicamentos');await expect(f.locator('[name=subcategory]')).toHaveValue('');await expect(f.locator('[data-trier-lookup-status]')).toContainText('não confirmou um par De/Por');
});

test('melatonin lookup prepares missing category options and saves them only with the reviewed product',async({page})=>{
 const state=await setup(page);state.catalog.products=state.catalog.products.filter(p=>p.category!=='Suplementos');state.catalog.categories=state.catalog.categories.filter(c=>c.name!=='Suplementos');state.rows[0].name='LAVITAN MELATONINA 30CP';await page.reload();await expect(page.locator('#login-screen')).toBeHidden();const before=structuredClone(state.catalog);
 await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=ean]').click();await expect(f.locator('[name=category]')).toHaveValue('Suplementos');await expect(f.locator('[name=subcategory]')).toHaveValue('Melatonina');expect(state.catalog).toEqual(before);
 await f.locator('[name=imageUrl]').fill('assets/products/3.png');await f.getByRole('button',{name:'Salvar produto',exact:true}).click();await expect(page.locator('#editor')).toBeHidden();expect(state.catalog.products.at(-1)).toMatchObject({category:'Suplementos',subcategory:'Melatonina',shortCode:'900001'});expect(state.catalog.categories.find(c=>c.name==='Suplementos').subcategories.some(s=>s.name==='Melatonina')).toBe(true);expect(state.calls.some(c=>c.action==='publish')).toBe(false);
});
test('existing melatonin can receive a reviewed suggestion without changing its commercial data',async({page})=>{
 const state=await setup(page);const p=state.catalog.products[0];p.name='MELATONINA 30 CAPS';p.shortCode='990099';p.category='Suplementos';p.subcategory='';p.classification={locked:true,source:'manual'};const price=p.priceCents,code=p.shortCode;await page.reload();await expect(page.locator('#login-screen')).toBeHidden();await page.locator('.sidebar [data-view="products"]').click();await page.locator(`#rows [data-edit="${p.id}"]`).click();const f=page.locator('#product-form');await expect(f.locator('[name=subcategory]')).toHaveValue('');await f.getByRole('button',{name:'Sugerir categoria pelo nome',exact:true}).click();await expect(f.locator('[name=subcategory]')).toHaveValue('Melatonina');await f.getByRole('button',{name:'Salvar produto',exact:true}).click();await expect(page.locator('#editor')).toBeHidden();expect(state.catalog.products.find(x=>x.id===p.id)).toMatchObject({category:'Suplementos',subcategory:'Melatonina',priceCents:price,shortCode:code});
});

test('automatic suggestions follow name changes, clear stale matches and respect a manual category',async({page})=>{
 const state=await setup(page);const before=structuredClone(state.catalog);await page.locator('#new-product').click();const f=page.locator('#product-form');const initial=await f.locator('[name=category]').inputValue();
 await f.locator('[name=name]').fill('MELATONINA 30CP');await f.locator('[name=ean]').click();await expect(f.locator('[name=subcategory]')).toHaveValue('Melatonina');
 await f.locator('[name=name]').fill('SH DOVE 250ML');await f.locator('[name=ean]').click();await expect(f.locator('[name=category]')).toHaveValue('Cabelos');await expect(f.locator('[name=subcategory]')).toHaveValue('Shampoos e condicionadores');
 await f.locator('[name=name]').fill('Produto sem identificação');await f.locator('[name=ean]').click();await expect(f.locator('[name=category]')).toHaveValue(initial);await expect(f.locator('[name=subcategory]')).toHaveValue('');await expect(f.getByRole('status').filter({hasText:'Sem regra confiável'})).toBeVisible();
 await f.locator('[name=name]').fill('LAVITAN COL HID HI/LI PO 300G');await f.locator('[name=ean]').click();await expect(f.locator('[name=subcategory]')).toHaveValue('Colágenos');
 await f.locator('[name=category]').selectOption('Área Infantil');await f.locator('[name=subcategory]').selectOption('Fórmulas infantis');await f.locator('[name=name]').fill('MELATONINA 30CP');await f.locator('[name=ean]').click();await expect(f.locator('[name=category]')).toHaveValue('Área Infantil');await expect(f.locator('[name=subcategory]')).toHaveValue('Fórmulas infantis');expect(state.catalog).toEqual(before);
});
test('abbreviated Trier product lines fill categories while saved classifications require a deliberate suggestion',async({page})=>{
 const state=await setup(page);state.rows[0].name='LAVITAN AZ ORIGINAL 60CP';state.rows[1].name='LAVITAN MEMO NEURO 60CP';await page.locator('#new-product').click();const f=page.locator('#product-form');
 await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=ean]').click();await expect(f.locator('[name=subcategory]')).toHaveValue('Polivitamínicos');await f.locator('[name=shortCode]').fill('900002');await f.locator('[name=ean]').click();await expect(f.locator('[name=subcategory]')).toHaveValue('Vitaminas e minerais');
 await page.locator('#close-editor').click();await page.locator('.sidebar [data-view="products"]').click();const p=state.catalog.products[0];await page.locator(`#rows [data-edit="${p.id}"]`).click();await f.locator('[name=name]').fill('MELATONINA 30CP');await f.locator('[name=ean]').click();await expect(f.locator('[name=category]')).toHaveValue(p.category);await expect(f.locator('[name=subcategory]')).toHaveValue(p.subcategory||'');
 await f.getByRole('button',{name:'Sugerir categoria pelo nome',exact:true}).click();await expect(f.locator('[name=subcategory]')).toHaveValue('Melatonina');expect(state.calls.some(c=>c.payload)).toBe(false);
});

test('infant cologne lookup prepares the missing subcategory and persists it only after review and save',async({page})=>{
 const state=await setup(page,{configure:s=>{s.rows[0].name='COL JOHNSONS BABY 200M';const c=s.catalog.categories.find(c=>c.name==='Área Infantil');c.subcategories=c.subcategories.filter(s=>s.name!=='Colônias infantis');}});const before=structuredClone(state.catalog);
 await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=ean]').click();await expect(f.locator('[name=category]')).toHaveValue('Área Infantil');await expect(f.locator('[name=subcategory]')).toHaveValue('Colônias infantis');expect(state.catalog).toEqual(before);
 await f.locator('[name=imageUrl]').fill('assets/products/3.png');await f.getByRole('button',{name:'Salvar produto',exact:true}).click();await expect(page.locator('#editor')).toBeHidden();expect(state.catalog.products.at(-1)).toMatchObject({category:'Área Infantil',subcategory:'Colônias infantis'});expect(state.catalog.categories.find(c=>c.name==='Área Infantil').subcategories.filter(s=>s.name==='Colônias infantis')).toHaveLength(1);expect(state.calls.some(c=>c.action==='publish')).toBe(false);
});

test('manual infant category offers colognes before a product name or Trier lookup',async({page})=>{
 const state=await setup(page,{configure:s=>{const c=s.catalog.categories.find(c=>c.name==='Área Infantil');c.subcategories=c.subcategories.filter(s=>s.name!=='Colônias infantis');}});const before=structuredClone(state.catalog);await page.locator('#new-product').click();const f=page.locator('#product-form');await f.locator('[name=category]').selectOption('Área Infantil');await f.locator('[name=subcategory]').selectOption('Colônias infantis');await expect(f.locator('[name=subcategory]')).toHaveValue('Colônias infantis');expect(state.catalog).toEqual(before);expect(state.calls.some(c=>c.action==='registration-search'||c.payload)).toBe(false);
});

test('new product waits for the authenticated catalog to finish loading after reload',async({page})=>{
 const state=await setup(page);let release;state.catalogBarrier=new Promise(resolve=>{release=resolve});
 const requesting=page.waitForRequest(request=>request.url().includes('/catalog_draft'));
 await page.reload({waitUntil:'commit'});await requesting;await expect(page.locator('#login-screen')).toBeHidden();
 try{await expect(page.locator('#new-product')).toBeDisabled({timeout:1500});}finally{release();state.catalogBarrier=null;}
 await expect(page.locator('#new-product')).toBeEnabled();await page.locator('#new-product').click();
 await expect(page.locator('#editor')).toBeVisible();await expect(page.locator('#product-form [name=category]')).toBeVisible();
 expect(state.calls.some(c=>c.payload||c.action==='publish')).toBe(false);
});

test('manual categories offer infant talc and moisturizer separately from adult talc, then persist the reviewed choice',async({page})=>{
 const state=await setup(page,{configure:s=>{for(const c of s.catalog.categories)c.subcategories=c.subcategories.filter(x=>!['Talcos infantis','Talcos adultos','Hidratantes infantis'].includes(x.name));}});const before=structuredClone(state.catalog);await page.locator('#new-product').click();const f=page.locator('#product-form');
 await f.locator('[name=category]').selectOption('Área Infantil');await f.locator('[name=subcategory]').selectOption('Talcos infantis');await expect(f.locator('[name=subcategory] option').filter({hasText:'Talcos adultos'})).toHaveCount(0);await f.locator('[name=subcategory]').selectOption('Hidratantes infantis');
 await f.locator('[name=category]').selectOption('Higiene e cuidados pessoais');await f.locator('[name=subcategory]').selectOption('Talcos adultos');await expect(f.locator('[name=subcategory] option').filter({hasText:'Talcos infantis'})).toHaveCount(0);expect(state.catalog).toEqual(before);
 await f.locator('[name=category]').selectOption('Área Infantil');await f.locator('[name=subcategory]').selectOption('Hidratantes infantis');await f.locator('[name=name]').fill('Hidratante infantil de teste');await f.locator('[name=price]').fill('10.99');await f.locator('[name=stockQuantity]').fill('0');await f.locator('[name=imageUrl]').fill('assets/products/3.png');await f.getByRole('button',{name:'Salvar produto',exact:true}).click();await expect(page.locator('#editor')).toBeHidden();expect(state.catalog.products.at(-1)).toMatchObject({category:'Área Infantil',subcategory:'Hidratantes infantis',priceCents:1099});expect(state.catalog.categories.find(c=>c.name==='Área Infantil').subcategories.filter(s=>s.name==='Hidratantes infantis')).toHaveLength(1);expect(state.calls.some(c=>c.action==='publish')).toBe(false);
});
test('Trier lookup distinguishes infant talc, adult talc and infant moisturizer',async({page})=>{
 const state=await setup(page);await page.locator('#new-product').click();const f=page.locator('#product-form');
 for(const [name,sub] of [['TALC JOHNSONS BABY 200G','Talcos infantis'],['TALCO ADULTO 100G','Talcos adultos'],['HIDRATANTE INFANTIL 200ML','Hidratantes infantis']]){state.rows[0].name=name;await f.locator('[name=shortCode]').fill('900001');await f.locator('[name=ean]').click();await expect(f.locator('[name=subcategory]')).toHaveValue(sub);await f.locator('[name=shortCode]').fill('');}
 expect(state.calls.some(c=>c.payload)).toBe(false);
});

async function pendingPhotos(page,state,{variant=false}={}){
 const p=state.catalog.products.find(p=>variant?p.variants.length:!p.variants.length);p.active=false;
 const target=variant?p.variants[0]:p;target.imageUrl=PENDING_IMAGE;target.imagePending=true;target.ean='7890000000123';target.shortCode='9900123';
 await page.reload();await expect(page.locator('#login-screen')).toBeHidden();await page.locator('.sidebar [data-view="photos"]').click();return {p,target};
}
async function localPhoto(page){
 await page.locator('[data-files]').setInputFiles({name:'7890000000123.png',mimeType:'image/png',buffer:readFileSync(new URL('../../assets/products/3.png',import.meta.url))});
 await page.locator('#photo-queue-view [data-prepare]').click();await expect(page.locator('[data-approve-index="0"]')).toBeEnabled();
}

test('photo queue prepares real PNG bytes at 1200, requires approval and only saves the selected draft photo',async({page})=>{
 const state=await setup(page);const {p}=await pendingPhotos(page,state),before=structuredClone(state.catalog);await localPhoto(page);
 await expect(page.locator('[data-product-index="0"]')).toHaveValue(`${p.id}:0`);await expect(page.locator('[data-attach]')).toBeDisabled();await expect(page.locator('.photo-queue-images img')).toHaveCount(2);await page.locator('[data-approve-index="0"]').check();page.once('dialog',d=>d.accept());await page.locator('[data-attach]').click();await expect(page.locator('[data-photo-status]')).toContainText('confirmadas no rascunho');
 const saved=state.catalog.products.find(x=>x.id===p.id);expect(saved.active).toBe(false);expect(saved.priceCents).toBe(p.priceCents);expect(saved.stockQuantity).toBe(p.stockQuantity);expect(saved.photoReview.approvedBy).toBeUndefined();expect(saved.photoReview.previousImageUrl).toBeUndefined();expect(saved.photoReview.approvedAt).toBeTruthy();expect(saved.imagePending).toBe(false);expect(state.catalog.products.filter(x=>x.id!==p.id)).toEqual(before.products.filter(x=>x.id!==p.id));
 const uploaded=state.calls.find(c=>c.upload);expect(uploaded.mime).toBe('image/png');expect(await page.evaluate(()=>window.__photoUpload)).toEqual({signature:0x89504e47,width:1200,height:1200,mime:'image/png'});expect(state.calls.some(c=>c.action==='publish')).toBe(false);expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
});
test('photo filename resolves to one variation, preserving the parent and sibling photos and commercial data',async({page})=>{
 const state=await setup(page);const {p,target}=await pendingPhotos(page,state,{variant:true}),before=structuredClone(p);await localPhoto(page);await expect(page.locator('[data-product-index="0"]')).toHaveValue(`${p.id}:${target.id}`);await page.locator('[data-approve-index="0"]').check();page.once('dialog',d=>d.accept());await page.locator('[data-attach]').click();await expect(page.locator('[data-photo-status]')).toContainText('confirmadas no rascunho');
 const saved=state.catalog.products.find(x=>x.id===p.id);expect(saved.imageUrl).toBe(before.imageUrl);expect(saved.variants.slice(1)).toEqual(before.variants.slice(1));expect(saved.variants[0].shortCode).toBe(target.shortCode);expect(saved.variants[0].stockQuantity).toBe(target.stockQuantity);expect(saved.variants[0].photoReview.operationId).toBeTruthy();
});
test('concurrent photo edit blocks replacement, retains the queue and does not upload',async({page})=>{
 const state=await setup(page);const {p}=await pendingPhotos(page,state);await localPhoto(page);await page.locator('[data-approve-index="0"]').check();state.catalog.products.find(x=>x.id===p.id).imageUrl='assets/products/4.png';state.version++;page.once('dialog',d=>d.accept());await page.locator('[data-attach]').click();await expect(page.locator('[data-photo-status]')).toContainText('alterado por outro usuário');await expect(page.locator('[data-approve-index="0"]')).toBeChecked();expect(state.calls.some(c=>c.upload||c.payload)).toBe(false);
});
test('uncertain save recovery recognizes its operation ID and does not upload or save the same photo twice',async({page})=>{
 const state=await setup(page);await pendingPhotos(page,state);await localPhoto(page);await page.locator('[data-approve-index="0"]').check();state.lostPhotoSave=true;page.once('dialog',d=>d.accept());await page.locator('[data-attach]').click();await expect(page.locator('[data-photo-status]')).toContainText('Operação não confirmada');page.once('dialog',d=>d.accept());await page.locator('[data-attach]').click();await expect(page.locator('[data-photo-status]')).toContainText('confirmadas no rascunho');expect(state.calls.filter(c=>c.upload)).toHaveLength(1);expect(state.calls.filter(c=>c.payload)).toHaveLength(1);
});
test('photo replacement needs its own confirmation and rejected images cannot be saved',async({page})=>{
 const state=await setup(page);const {p}=await pendingPhotos(page,state);await localPhoto(page);const other=state.catalog.products.find(x=>x.id!==p.id&&!x.variants.length);await page.locator('[data-product-index="0"]').selectOption(`${other.id}:0`);await page.locator('[data-approve-index="0"]').check();page.once('dialog',d=>d.accept());await page.locator('[data-attach]').click();await expect(page.locator('[data-photo-status]')).toContainText('autorização de substituição');expect(state.calls.some(c=>c.upload)).toBe(false);await page.locator('[data-reject="0"]').click();await expect(page.locator('[data-attach]')).toBeDisabled();await expect(page.locator('[data-approve-index="0"]')).not.toBeChecked();
});
test('automatic image candidate is shown with provenance, identity and explicit license approval',async({page})=>{
 const state=await setup(page);const {p}=await pendingPhotos(page,state);state.photoEnabled=true;state.photoCandidate={provider:'open-beauty-facts',ean:p.ean,name:p.name,imageUrl:'https://images.openbeautyfacts.org/fixture.jpg',confidence:70,reasons:['EAN exato','apresentação não confirmada'],license:'CC BY-SA 3.0',attribution:'Colaborador'};await page.locator(`[data-target="${p.id}:0"]`).check();await page.locator('[data-find]').click();await expect(page.locator('.photo-queue-fields')).toContainText('CC BY-SA 3.0');await expect(page.locator('[data-photo-status]')).toContainText('1 candidatos encontrados');expect(state.calls.some(c=>c.upload||c.payload)).toBe(false);await page.locator('#photo-queue-view [data-prepare]').click();await expect(page.locator('[data-approve-index="0"]')).toBeEnabled();await expect(page.locator('[data-attach]')).toBeDisabled();
});
test('agent performs real discovery and preview, then saves inactive drafts only after explicit import confirmation',async({page})=>{
 const state=await setup(page);const before=structuredClone(state.catalog);await page.locator('.sidebar [data-view="registration-agent"]').click();await page.locator('[data-agent-form] [name=command]').fill('Preparar 10 produtos de perfumaria');await page.locator('[data-agent-form] button').click();const review=page.getByRole('dialog',{name:'Revisar importação da Trier',exact:true});await expect(review).toBeVisible();expect(state.catalog).toEqual(before);expect(state.calls.filter(c=>c.action==='registration-preview')[0].codes).toHaveLength(2);await review.locator('[data-commit]').click();await expect(review).toBeHidden();expect(state.catalog.products.slice(-2).every(p=>!p.active&&p.imagePending)).toBe(true);expect(state.catalog.products.slice(0,-2)).toEqual(before.products);expect(state.calls.filter(c=>c.action==='registration-commit')).toHaveLength(1);expect(state.calls.some(c=>c.action==='publish')).toBe(false);
});
test('editor role has no agent/import/photo navigation and no source requests on login',async({page})=>{
 const state=await setup(page,{role:'editor'});for(const view of ['registration-agent','registration','photos','registration-review'])await expect(page.locator(`.sidebar [data-view="${view}"]`)).toBeHidden();expect(state.calls.some(c=>/photo-|registration-/.test(c.action||''))).toBe(false);await page.locator('#new-product').click();await expect(page.locator('#editor')).toBeVisible();
});
test('external source disabled or Trier offline leaves the manual panel and all saved data available',async({page})=>{
 const state=await setup(page,{offline:true});await pendingPhotos(page,state);const before=structuredClone(state.catalog);await page.locator('[data-find]').click();await expect(page.locator('[data-photo-status]')).toContainText('desativada');await page.locator('.sidebar [data-view="registration-agent"]').click();await page.locator('[data-agent-products]').click();await expect(page.locator('[data-agent-status]')).toContainText('interrompida');expect(state.catalog).toEqual(before);expect(state.calls.some(c=>c.payload||c.upload)).toBe(false);
});
test('photo audit reports a broken URL and a small original without modifying catalog photos',async({page})=>{
 const state=await setup(page);const {p}=await pendingPhotos(page,state),small=state.catalog.products.find(x=>x.id!==p.id&&!x.variants.length);p.imageUrl='https://images.example.test/broken.png';p.imagePending=false;small.imageUrl='https://images.example.test/small.svg';await page.route('https://images.example.test/small.svg',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="100"><rect width="80" height="100" fill="white"/></svg>'}));await page.route('https://images.example.test/broken.png',r=>r.fulfill({status:404,body:''}));await page.reload();await expect(page.locator('#login-screen')).toBeHidden();await page.locator('.sidebar [data-view="photos"]').click();const before=structuredClone(state.catalog);await page.locator('[data-photo-filter]').selectOption('all');await page.locator(`[data-target="${p.id}:0"]`).check();await page.locator(`[data-target="${small.id}:0"]`).check();await page.locator('[data-audit]').click();await expect(page.locator('[data-photo-status]')).toContainText('Verificação encerrada');await page.locator('[data-photo-filter]').selectOption('broken');await expect(page.locator(`[data-target="${p.id}:0"]`)).toBeVisible();await page.locator('[data-photo-filter]').selectOption('low');await expect(page.locator(`[data-target="${small.id}:0"]`)).toBeVisible();expect(state.catalog).toEqual(before);expect(state.calls.some(c=>c.upload||c.payload)).toBe(false);
});
test('one hundred products are reviewed and committed through existing batches of at most thirty',async({page})=>{
 const state=await setup(page);state.rows=Array.from({length:100},(_,i)=>({...fixtureRow(String(990000+i),`SHAMPOO DOVE SERIE${i} 250ML`),ean:String(7890000000000+i)}));
 await page.route('**/functions/v1/trier-api',async route=>{const b=route.request().postDataJSON();state.calls.push(b);if(b.action==='registration-search'){const offset=b.offset||0;return route.fulfill({json:{rows:state.rows.slice(offset,offset+50),nextOffset:offset+50,hasMore:offset+50<state.rows.length}});}const rows=state.rows.filter(r=>b.codes.includes(r.shortCode)),previewId=crypto.randomUUID();state.previews.set(previewId,rows);return route.fulfill({json:{rows,previewId}});});
 await page.locator('.sidebar [data-view="registration-agent"]').click();await page.locator('[data-agent-form] [name=command]').fill('Preparar 100 produtos de perfumaria');await page.locator('[data-agent-form] button').click();const review=page.getByRole('dialog',{name:'Revisar importação da Trier',exact:true});await expect(review).toBeVisible();await expect(review.locator('[data-choice]')).toHaveCount(100);await review.locator('[data-commit]').click();await expect(review).toBeHidden();const commits=state.calls.filter(c=>c.action==='registration-commit');expect(commits.map(c=>c.choices.length)).toEqual([30,30,30,10]);expect(state.catalog.products.slice(-100).every(p=>!p.active&&p.imagePending)).toBe(true);expect(state.calls.some(c=>c.action==='publish')).toBe(false);await expect(page.locator('[data-agent-metrics]')).toContainText('100 cadastros confirmados');
});

test('opening another editor while photos upload cannot save its unconfirmed form changes',async({page})=>{
 const state=await setup(page);await pendingPhotos(page,state);await localPhoto(page);await page.locator('[data-approve-index="0"]').check();const before=structuredClone(state.catalog);state.uploadBarrier=new Promise(resolve=>state.releaseUpload=resolve);page.once('dialog',d=>d.accept());await page.locator('[data-attach]').click();await expect.poll(()=>state.calls.some(c=>c.upload)).toBe(true);await page.locator('.sidebar [data-view="products"]').click();await page.locator('#new-product').click();await page.locator('#product-form [name=name]').fill('Formulário ainda não confirmado');state.releaseUpload();await expect(page.locator('[data-photo-status]')).toContainText('cadastro aberto');expect(state.catalog).toEqual(before);expect(state.calls.some(c=>c.payload)).toBe(false);await page.locator('#close-editor').click();await page.locator('.sidebar [data-view="photos"]').click();await expect(page.locator('[data-approve-index="0"]')).toBeChecked();
});

test('product editing stays in view with long names at desktop and narrow widths',async({page})=>{
 const state=await setup(page);const p=state.catalog.products[0];
 p.name='TRIPLO IMUNO 30 CÁPSULAS SUPLEMENTO COM NOME COMERCIAL LONGO PARA TESTE DE VISIBILIDADE DO BOTÃO EDITAR';
 p.shortCode='997701';p.variants=[];p.detail='30 cápsulas';
 await page.reload();await expect(page.locator('#login-screen')).toBeHidden();
 await page.locator('.sidebar [data-view="products"]').click();
 await page.locator('#search').fill('997701');const row=page.locator('#rows tr');
 await expect(row).toHaveCount(1);
 for(const width of [1360,1280,1101,1024,760,390,320]){
  await page.setViewportSize({width,height:768});
  const button=row.locator('[data-edit]');
  await button.scrollIntoViewIfNeeded();
  // The table itself must not horizontally scroll to expose any field.
  const geometry=await row.evaluate(el=>{
   const container=el.closest('.table-scroll'),box=container.getBoundingClientRect();
   const edit=el.querySelector('[data-edit]').getBoundingClientRect();
   const product=el.querySelector('td strong').getBoundingClientRect();
   return {width:innerWidth,tableOverflow:container.scrollWidth-container.clientWidth,
     pageOverflow:document.documentElement.scrollWidth-innerWidth,scrollLeft:container.scrollLeft,
     editLeft:edit.left,editRight:edit.right,containerLeft:box.left,containerRight:box.right,productRight:product.right,productBottom:product.bottom,editTop:edit.top};
  });
  expect(geometry.tableOverflow,JSON.stringify(geometry)).toBeLessThanOrEqual(1);
  expect(geometry.pageOverflow,JSON.stringify(geometry)).toBeLessThanOrEqual(1);
  expect(geometry.scrollLeft).toBe(0);expect(geometry.editLeft).toBeGreaterThanOrEqual(geometry.containerLeft);
  expect(geometry.editRight).toBeLessThanOrEqual(Math.min(geometry.width,geometry.containerRight)+1);
  if(width>520)expect(geometry.productRight).toBeLessThanOrEqual(geometry.editLeft+1);
  else expect(geometry.productBottom).toBeLessThanOrEqual(geometry.editTop+1);
  await row.locator('[data-bulk-product]').check();await expect(page.locator('[data-bulk-count]')).toHaveText('1 selecionado(s)');await row.locator('[data-bulk-product]').uncheck();
  await button.click();await expect(page.locator('#editor')).toBeVisible();
  await expect(page.locator('[name=name]')).toHaveValue(p.name);
  await page.locator('#close-editor').click();await expect(page.locator('#editor')).toBeHidden();
  if([1360,390,320].includes(width)){await row.evaluate(el=>el.scrollIntoView({block:'center'}));await page.screenshot({path:test.info().outputPath('catalog-layout-'+width+'.png')});}
 }
 await page.setViewportSize({width:1360,height:768});await page.locator('#search').fill('');await expect(page.locator('#rows tr')).toHaveCount(state.catalog.products.length);
 await page.locator('#catalog-view .table-scroll').evaluate(el=>el.scrollIntoView({block:'start'}));
 await page.screenshot({path:test.info().outputPath('catalog-layout-list-1360.png')});
 expect(state.calls.some(c=>c.payload||c.action==='publish')).toBe(false);
});


test('pasted codes show verified DE/POR, while a failed discount is blocked from automatic import',async({page})=>{
 const state=await setup(page);state.rows[1].discountStatus='unavailable';state.rows[1].regularPriceCents=null;const before=structuredClone(state.catalog);
 await page.locator('.sidebar [data-view=registration]').click();
 const view=page.locator('#registration-view');await view.locator('[name=query]').fill('900001, 900002');
 await view.getByRole('button',{name:'Consultar Trier',exact:true}).click();
 await expect(view.locator('[data-results] tr')).toHaveCount(2);
 await expect(view.locator('[data-results] tr').first()).toContainText(/De.*24,99.*Por.*19,99/);
 await expect(view.locator('[data-results] tr').last()).toContainText('desconto não confirmado');
 await view.getByRole('button',{name:'Selecionar página',exact:true}).click();await view.getByRole('button',{name:'Revisar selecionados',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Revisar importação da Trier'});await expect(dialog).toBeVisible();
 const missing=dialog.locator('fieldset').filter({hasText:'900002'});await expect(missing.locator('[name=mode]')).toHaveValue('skip');await expect(missing.locator('[name=mode]')).toBeDisabled();
 await expect(missing.locator('[name=updateCommercial]')).toBeDisabled();
 expect(state.catalog).toEqual(before);expect(state.calls.some(c=>c.action==='registration-commit'||c.action==='publish')).toBe(false);
});
test('manual apply cannot erase an existing price pair when discount is unavailable',async({page})=>{
 const state=await setup(page);const p=state.catalog.products[0];p.shortCode='900001';p.priceCents=1499;p.oldPriceCents=2499;
 state.rows[0]={...state.rows[0],priceCents:2499,regularPriceCents:null,discountStatus:'unavailable'};
 await page.reload();await expect(page.locator('#login-screen')).toBeHidden();await page.locator('.sidebar [data-view=products]').click();await page.locator(`#rows [data-edit="${p.id}"]`).click();
 const f=page.locator('#product-form');await f.getByRole('button',{name:'Consultar código na Trier',exact:true}).click();await expect(f.locator('[data-trier-lookup-status]')).toContainText('Preços não preenchidos');
 page.once('dialog',d=>d.accept());await f.getByRole('button',{name:'Usar os dados encontrados',exact:true}).click();
 await expect(f.locator('[name=price]')).toHaveValue('14.99');await expect(f.locator('[name=oldPrice]')).toHaveValue('24.99');expect(state.calls.some(c=>c.payload||c.action==='publish')).toBe(false);
});
