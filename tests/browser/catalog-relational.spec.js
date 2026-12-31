import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
const original=JSON.parse(readFileSync(new URL('../../catalog.json',import.meta.url)));
test('relational admin preview uses the existing panel, bounded pages, single product and no global payload',async({page})=>{
 const actor='11111111-1111-4111-8111-111111111111';
 const user={id:actor,email:'editor@example.test',role:'authenticated',aud:'authenticated'},token='e30.'+Buffer.from(JSON.stringify({sub:actor,role:'authenticated',aal:'aal2',exp:4102444800})).toString('base64url')+'.test';
 const products=Array.from({length:123},(_,i)=>({...original.products[0],id:i+1,name:'Produto '+String(i+1).padStart(3,'0'),shortCode:String(i+1),ean:'',variants:[],content:{description:'Descrição preservada'},custom:{keep:true}}));
 let cats=original.categories;const calls=[],legacy=[];const source={shortCode:'888888',externalId:'sku888888',ean:'7891234567890',name:'SHAMPOO DOVE 250ML',priceCents:2000,stockQuantity:5,active:true,discountStatus:'checked',fetchedAt:'2026-12-30T12:00:00Z'};
 const row=p=>({id:p.id,nome:p.name,marca:p.brand,categoria:p.category,subcategoria:p.subcategory,preco_centavos:p.priceCents,old_price_cents:p.oldPriceCents,estoque:p.stockQuantity,imagem_url:p.imageUrl,ativo:p.active,codigo_reduzido:p.shortCode,variant_count:p.variants.length,detalhe:p.detail,row_revision:1});
 await page.route('**/public-config.js',r=>r.fulfill({contentType:'text/javascript',body:'export const config={url:"https://relational-test.supabase.co",key:"sb_publishable_test",relationalPreview:true};'}));
 await page.addInitScript(({user,token})=>localStorage.setItem('sb-relational-test-auth-token',JSON.stringify({access_token:token,refresh_token:'test',expires_at:4102444800,token_type:'bearer',user})),{user,token});
 await page.route('https://relational-test.supabase.co/**',async r=>{
   const url=new URL(r.request().url());let data={};
   if(url.pathname.endsWith('/user'))data=user;
   else if(url.pathname.includes('/team_members'))data={role:'admin',active:true};
   else if(url.pathname.includes('/catalog_draft')||url.pathname.includes('/save_catalog')){legacy.push(url.pathname);return r.fulfill({status:500,json:{error:'Legacy blocked'}});}
   else if(url.pathname.endsWith('/trier-api')){
     const b=r.request().postDataJSON();data={rows:[source],nextOffset:1,hasMore:false,previewId:'fixture'};
   }
   else if(url.pathname.endsWith('/admin-api')&&url.searchParams.get('action')==='upload-product-image'){data={url:'https://relational-test.supabase.co/storage/v1/object/public/product-images/fixture/new.png'};}
   else if(url.pathname.endsWith('/admin-api')){
     const b=r.request().postDataJSON();calls.push(b);
     if(b.action==='relational-catalog-meta')data={sealed:true,version:1551,metadata:{categories:cats},total:products.length,active:products.length,offers:0,category_counts:{},recent:products.slice(0,5).map(row)};
     else if(b.action==='relational-registration-review')data={version:1551,total:products.length,rows:products.slice(b.offset,b.offset+b.limit).map(p=>({produto:p,revision:1})),brands:['Dove'],issues:[{id:products[b.offset].id,name:products[b.offset].name,issues:[{key:'detail',label:'Apresentação incompleta'}],suggestion:{brand:'Dove'}}]};
     else if(b.action==='relational-registration-history')data={total:1,rows:[{id:1,name:'Produto 001',catalog_version:1551,created_at:'2026-12-30T12:00:00Z'}]};
     else if(b.action==='relational-registration-history-detail')data={before_product:{name:'Antes'},after_product:{name:'Depois'}};
     else if(b.action==='relational-category-page')data={version:1551,total:products.length,rows:products.slice(b.offset,b.offset+b.limit).map(p=>({produto:{id:p.id,name:p.name,category:p.category,subcategory:p.subcategory,classification:p.classification},revision:1}))};
     else if(b.action==='publication-history')data={items:[{id:'12345678-1234-1234-1234-123456789012',kind:'catalog',status:'published',draft_version:1548,created_at:'2026-12-30T12:00:00Z'}],hasMore:false,checkedAt:'2026-12-30T12:00:00Z'};
     else if(b.action==='relational-publication-detail')data={publication:{kind:'catalog',status:'published',draft_version:1548},catalog:{categories:original.categories,products:products.slice(b.offset,b.offset+b.limit)},total:products.length,active:122,changes:[],baselineAvailable:true,baselineVersion:1547,changeTotal:0,paginated:true,offset:b.offset,changeOffset:b.changeOffset,limit:b.limit};
     else if(b.action==='relational-export-page')data={version:b.version,metadata:b.offset===0?{categories:original.categories}:null,total:products.length,rows:products.slice(b.offset,b.offset+b.limit),nextOffset:Math.min(products.length,b.offset+b.limit)};
     else if(b.action==='relational-photo-page')data={version:1551,total:products.length,rows:products.slice(b.offset,b.offset+b.limit).map(p=>({produto:p,revision:1}))};
     else if(b.action==='price-history')data={batches:[]};
     else if(b.action==='relational-price-context')data={version:1551,products:products.filter(p=>b.codes.includes(p.shortCode))};
     else if(b.action==='relational-price-batch'){const p=products.find(p=>p.id===b.rows[0].productId);p.priceCents=b.rows[0].priceCents;data={batch:{changes:b.rows,publication_id:null}};}
     else if(b.action==='relational-registration-context')data={version:1551,categories:original.categories,brands:['Dove'],products:[]};
     else if(b.action==='relational-registration-commit')data={version:1555,completed:true,report:[{status:'created',productId:125}]};
     else if(b.action==='relational-catalog-page'){const p=products.filter(p=>p.name.toLowerCase().includes(b.search.toLowerCase()));data={total:p.length,rows:p.slice(b.offset,b.offset+b.limit).map(row)};}
     else if(b.action==='relational-catalog-detail'){data={revision:1,produto:products.find(p=>p.id===b.id)};}
     else if(b.action==='relational-catalog-batch'){
       if(b.metadataPatch?.categories)cats=b.metadataPatch.categories;for(const op of b.operations){const i=products.findIndex(p=>p.id===op.id);products[i]={...products[i],...op.patch};}
       data={version:1555,completed:true,results:[]};
     }
     else if(b.action==='relational-catalog-write'){
       if(b.operation==='insert'){const id=Math.max(...products.map(p=>p.id))+1;products.push({...b.product,id});data={id,revision:1,catalog_revision:1553};}
       else if(b.operation==='delete'){const i=products.findIndex(p=>p.id===b.id);products.splice(i,1);data={id:b.id,deleted:true,catalog_revision:1554};}
       else {const i=products.findIndex(p=>p.id===b.id);products[i]=b.product;data={id:b.id,revision:2,catalog_revision:1552};}
     }
   }
   await r.fulfill({json:data});
 });
 await page.goto('/admin/');await expect(page.locator('#login-screen')).toBeHidden();
 await expect(page.locator('#nav-count')).toHaveText('123');
 await expect(page.locator('#new-product')).toBeEnabled();
 await page.locator('[data-view="products"]').first().click();
 await expect(page.locator('#rows tr')).toHaveCount(50);
 await page.getByRole('button',{name:'Próxima página',exact:true}).click();
 await expect(page.locator('#rows')).toContainText('Produto 051');
 await page.locator('#search').fill('Produto 099');
 await expect(page.locator('#rows tr')).toHaveCount(1);
 await page.locator('#rows [data-edit]').click();
 await expect(page.locator('#editor')).toBeVisible();
 await page.locator('#product-form [name="name"]').fill('Produto editado');
 await page.getByRole('button',{name:'Salvar produto',exact:true}).click();
 await expect(page.locator('#editor')).toBeHidden();
 const write=calls.find(c=>c.action==='relational-catalog-write');
 expect(write.operation).toBe('update');expect(write.id).toBe(99);expect(write.product.name).toBe('Produto editado');
 expect(write.product.content.description).toBe('Descrição preservada');expect(write.product.custom.keep).toBe(true);expect(write.product.products).toBeUndefined();
 expect(calls.filter(c=>c.action==='relational-catalog-page').every(c=>c.limit<=50)).toBe(true);
 await page.locator('#new-product').click();
 await page.locator('#product-form [name="name"]').fill('Produto Novo');
 const addressField=page.locator('#product-form [name="imageUrl"]');
 await page.route('https://images.example.test/**',r=>r.abort());
 await addressField.fill('javascript:void(0)');
 await expect(page.locator('img#product-preview')).toBeHidden();
 await expect(page.locator('img#product-preview')).not.toHaveAttribute('src',/./);
 await addressField.fill('https://user:pass@images.example.test/product.webp');
 await expect(page.locator('img#product-preview')).toBeHidden();
 await expect(page.locator('img#product-preview')).not.toHaveAttribute('src',/./);
 await addressField.fill('https://images.example.test/photo%20product.webp?a=1&b=2');
 await expect(page.locator('img#product-preview')).toHaveAttribute('src','https://images.example.test/photo%20product.webp?a=1&b=2');
 await addressField.fill('assets/products/dipirona.webp');
 await expect(page.locator('img#product-preview')).toHaveAttribute('src','../assets/products/dipirona.webp');
 // A selector collision must never turn image preview input into an active
 // iframe (or another executable DOM target).
 await page.evaluate(()=>{const original=document.querySelector('img#product-preview');const collision=document.createElement('iframe');collision.id=original.id;window.__previewTestImage=original;original.replaceWith(collision);});
 await addressField.fill('assets/products/other.webp');
 await expect(page.locator('iframe#product-preview')).not.toHaveAttribute('src',/./);
 await page.evaluate(()=>{document.querySelector('iframe#product-preview').replaceWith(window.__previewTestImage);delete window.__previewTestImage;});
 await addressField.fill('assets/products/dipirona.webp');
 await expect(page.locator('img#product-preview')).toHaveAttribute('src','../assets/products/dipirona.webp');
 await page.locator('#product-form [name="price"]').fill('10.45');
 await page.getByRole('button',{name:'Salvar produto',exact:true}).click();
 await expect(page.locator('#editor')).toBeHidden();
 const insert=calls.find(c=>c.operation==='insert');expect(insert.id).toBeNull();expect(insert.product.priceCents).toBe(1045);
 await page.locator('#search').fill('Produto Novo');await expect(page.locator('#rows tr')).toHaveCount(1);
 await page.locator('#rows [data-edit]').click();await expect(page.locator('#editor')).toBeVisible();
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Excluir produto',exact:true}).click();await expect(page.locator('#editor')).toBeHidden();
 const del=calls.find(c=>c.operation==='delete');expect(del.id).toBe(124);expect(del.product).toBeNull();
 await page.locator('#search').fill('Produto 003');
 await expect(page.locator('#rows tr')).toHaveCount(1);await page.locator('[data-rel-product]').check();
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Inativar selecionados',exact:true}).click();
 await expect(page.locator('[data-rel-feedback]')).toContainText('Status atualizado');
 const batch=calls.find(c=>c.action==='relational-catalog-batch');expect(batch.operations).toEqual([{operation:'patch',id:3,expectedRevision:1,patch:{active:false}}]);
 expect(products.find(p=>p.id===3).active).toBe(false);
 await page.locator('[data-view="registration"]').click();
 await page.locator('#registration-view [name="query"]').fill('888888');
 await page.getByRole('button',{name:'Consultar Trier',exact:true}).click();
 await expect(page.locator('[data-results]')).toContainText('SHAMPOO DOVE');
 await page.locator('[data-select="888888"]').check();
 await page.getByRole('button',{name:'Revisar selecionados',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Revisar importação da Trier'})).toBeVisible();
 await page.getByRole('button',{name:'Confirmar importação no rascunho',exact:true}).click();
 await expect(page.locator('[data-import-status]')).toContainText('1 itens salvos');
 const imp=calls.find(c=>c.action==='relational-registration-commit');expect(imp.choices.length).toBe(1);expect(imp.previewId).toBe('fixture');expect(imp.products).toBeUndefined();
 expect(calls.filter(c=>c.action==='relational-registration-context').every(c=>c.rows.length<=30)).toBe(true);
 await page.getByRole('button',{name:'Abrir assistente Neur.AI'}).click();
 await page.locator('#neur-input').fill('3 12,34');
 await page.getByRole('button',{name:'Analisar lote',exact:true}).click();
 await expect(page.locator('[data-preview]')).toContainText('Produto 003');
 await expect(page.locator('[data-auto]')).toBeDisabled();
 await page.getByRole('button',{name:'Confirmar remarcação',exact:true}).click();
 await expect(page.locator('[data-message]')).toContainText('Alterações salvas');
 const price=calls.find(c=>c.action==='relational-price-batch');expect(price.rows.length).toBe(1);expect(price.rows[0].priceCents).toBe(1234);expect(price.autoPublish).toBe(false);
 expect(calls.some(c=>c.action==='publication-status')).toBe(false);
 await page.getByRole('button',{name:'Fechar',exact:true}).click();
 await page.locator('[data-view="photos"]').click();
 await expect(page.locator('[data-photo-page]')).toContainText('Página 1 de 5');
 await page.locator('[data-photo-filter]').selectOption('all');
 await expect(page.locator('[data-pending-list] .photo-target')).toHaveCount(30);
 await page.locator('[data-next-photo]').click();
 await expect(page.locator('[data-photo-page]')).toContainText('Página 2 de 5');
 expect(calls.filter(c=>c.action==='relational-photo-page').every(c=>c.limit<=30)).toBe(true);
 await page.locator('[data-files]').setInputFiles('assets/products/3.png');
 await page.locator('[data-product-index="0"]').selectOption('31:0');
 await page.getByRole('button',{name:'Preparar imagens',exact:true}).click();
 await expect(page.locator('[data-approve-index="0"]')).toBeEnabled();
 await page.locator('[data-replace-index="0"]').check();
 await page.locator('[data-approve-index="0"]').check();
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Salvar aprovados',exact:true}).click();
 await expect(page.locator('[data-photo-status]')).toContainText('1 fotos confirmadas');
 const photo=calls.filter(c=>c.action==='relational-catalog-batch').at(-1);expect(photo.operations.length).toBe(1);expect(photo.operations[0].id).toBe(31);expect(photo.operations[0].patch.imageUrl).toContain('/fixture/new.png');
 await page.locator('[data-view="publications"]').click();
 await page.getByRole('button',{name:'Ver alterações e publicação',exact:true}).click();
 await expect(page.locator('[data-detail]')).toContainText('123 produtos no catálogo');
 await expect(page.locator('.pub-products tbody tr')).toHaveCount(10);
 await page.getByRole('button',{name:'Próximos produtos',exact:true}).click();
 await expect(page.locator('.pub-products tbody')).toContainText('Produto 011');
 await page.getByRole('button',{name:'Fechar detalhes'}).click();
 const downloadPromise=page.waitForEvent('download');await page.locator('#export').click();const download=await downloadPromise;expect(download.suggestedFilename()).toBe('catalog-v1551.json');
 const file=JSON.parse(readFileSync(await download.path()));expect(file.products.length).toBe(123);expect(file.products.find(p=>p.id===31).imageUrl).toContain('/fixture/new.png');
 expect(calls.filter(c=>c.action==='relational-export-page').map(c=>c.offset)).toEqual([0,100]);
 await page.locator('[data-view="categories"]').first().click();
 await page.getByRole('button',{name:'Nova categoria',exact:true}).click();
 await page.locator('[data-form] [name="name"]').fill('Categoria isolada');
 await page.locator('[data-form] [name="subs"]').fill('Subcategoria isolada');
 await page.getByRole('button',{name:'Salvar categoria',exact:true}).click();
 await expect(page.locator('#category-cards')).toContainText('Categoria isolada');
 await page.locator('#category-tools [data-review]').click();
 await expect(page.getByRole('dialog',{name:'Organização de categorias'})).toContainText('50 produtos analisados nesta página');
 expect(calls.filter(c=>c.action==='relational-category-page').every(c=>c.limit<=50)).toBe(true);
 await page.getByRole('dialog',{name:'Organização de categorias'}).getByRole('button',{name:'Fechar',exact:true}).click();
 await page.locator('[data-view="registration-review"]').click();
 await expect(page.locator('[data-review-list]')).toContainText('Produto 001');
 await page.locator('[data-review-id="1"]').check();
 await page.getByRole('button',{name:'Ignorar pendências selecionadas'}).click();
 await expect(page.locator('[data-review-list]')).toContainText('Produto 001');
 await page.locator('[data-review-next]').click();await expect(page.locator('[data-review-list]')).toContainText('Produto 011');
 await page.getByRole('button',{name:'Histórico de cadastros'}).click();
 await page.locator('[data-history-id="1"] summary').click();await expect(page.locator('[data-history-id="1"] pre')).toContainText('Depois');
 await page.locator('[data-view="registration-agent"]').click();await expect(page.locator('#registration-agent-view')).toBeVisible();
 expect(calls.filter(c=>c.action==='relational-registration-review').every(c=>c.limit===10)).toBe(true);
 expect(legacy).toEqual([]);
});

test('runtime build retains official publish control only after runtime configuration',async({page})=>{
 const campaignRequests=[];page.on('request',r=>{if(/campaign-api|campaign-images/.test(r.url()))campaignRequests.push(r.url());});
 const actor='11111111-1111-4111-8111-111111111111',user={id:actor,email:'admin@example.test',role:'authenticated',aud:'authenticated'};
 const token='e30.'+Buffer.from(JSON.stringify({sub:actor,role:'authenticated',aal:'aal2',exp:4102444800})).toString('base64url')+'.test';
 const calls=[];
 await page.route('**/public-config.js',r=>r.fulfill({contentType:'text/javascript',body:'export const config={url:"https://relational-test.supabase.co",key:"sb_publishable_test",relationalPreview:true,relationalRuntime:true};'}));
 await page.addInitScript(({user,token})=>localStorage.setItem('sb-relational-test-auth-token',JSON.stringify({access_token:token,refresh_token:'test',expires_at:4102444800,token_type:'bearer',user})),{user,token});
 await page.route('https://relational-test.supabase.co/**',r=>{
  const url=new URL(r.request().url());let data=[];
  if(url.pathname.endsWith('/user'))data=user;
  else if(url.pathname.includes('/team_members'))data={role:'admin',active:true};
  else if(url.pathname.endsWith('/admin-api')){
   const b=r.request().postDataJSON();calls.push(b);data={};
   if(b.action==='relational-catalog-meta')data={sealed:true,version:1551,metadata:{categories:original.categories},total:123,active:120,offers:3,category_counts:{},recent:[]};
   else if(b.action==='publish')data={id:'fixture',notice:'Publicação solicitada.'};
   else if(b.action==='publication-history')data={items:[],hasMore:false};
  }
  return r.fulfill({json:data});
 });
 await page.goto('/admin/');await expect(page.locator('#nav-count')).toHaveText('123');
 await expect(page.locator('#new-product')).toBeEnabled();
 await expect(page.locator('#publish')).toBeVisible();await expect(page.locator('[data-view="campaigns"],#campaigns-view')).toHaveCount(0);
 await page.locator('#publish').click();await expect(page.locator('#publications-view')).toBeVisible();
 expect(calls.find(b=>b.action==='publish')).toEqual({action:'publish',version:1551});expect(campaignRequests).toEqual([]);
});

test('a real 250-item selection reviews fresh groups of thirty and commits without a global catalog write',async({page})=>{
 test.setTimeout(90000);
 const actor='11111111-1111-4111-8111-111111111111',user={id:actor,email:'admin@example.test',role:'authenticated',aud:'authenticated'},token='e30.'+Buffer.from(JSON.stringify({sub:actor,role:'authenticated',aal:'aal2',exp:4102444800})).toString('base64url')+'.test';
 const source=Array.from({length:250},(_,i)=>({shortCode:String(900000+i),externalId:'sku'+i,ean:String(7898000000000+i),name:'SHAMPOO DOVE '+i+' 250ML',priceCents:2000,stockQuantity:5,active:true,discountStatus:'checked',fetchedAt:'2026-12-30T12:00:00Z'}));
 let version=1551,saved=0;const previews=new Map(),previewCalls=[],commitCalls=[],other=[];
 await page.route('**/public-config.js',r=>r.fulfill({contentType:'text/javascript',body:'export const config={url:"https://relational-test.supabase.co",key:"sb_publishable_test",relationalPreview:true};'}));
 await page.addInitScript(({user,token})=>localStorage.setItem('sb-relational-test-auth-token',JSON.stringify({access_token:token,refresh_token:'test',expires_at:4102444800,token_type:'bearer',user})),{user,token});
 await page.route('https://relational-test.supabase.co/**',async r=>{
  const url=new URL(r.request().url());let data={};
  if(url.pathname.endsWith('/user'))data=user;
  else if(url.pathname.includes('/team_members'))data={role:'admin',active:true};
  else if(url.pathname.includes('/catalog_draft')||url.pathname.includes('/save_catalog'))return r.fulfill({status:500,json:{error:'Legacy blocked'}});
  else if(url.pathname.endsWith('/trier-api')){
   const b=r.request().postDataJSON();
   if(b.action==='registration-search'){data={rows:source.slice(b.offset,b.offset+50),nextOffset:b.offset+50,hasMore:b.offset+50<source.length};}
   else if(b.action==='registration-preview'){const key='preview-'+(previewCalls.length+1),rows=source.filter(p=>b.codes.includes(p.shortCode));previewCalls.push(b.codes);previews.set(key,rows);data={rows,previewId:key};}
  }else if(url.pathname.endsWith('/admin-api')){
   const b=r.request().postDataJSON();other.push(b);
   if(b.action==='relational-catalog-meta')data={sealed:true,version,metadata:{categories:original.categories},total:saved,active:0,offers:0,category_counts:{},recent:[]};
   else if(b.action==='relational-catalog-page')data={total:saved,rows:[]};
   else if(b.action==='relational-registration-context'){expect(b.rows.length).toBeLessThanOrEqual(30);data={version,categories:original.categories,brands:['Dove'],products:[]};}
   else if(b.action==='relational-registration-commit'){expect(b.version).toBe(version);expect(b.choices.length).toBeLessThanOrEqual(30);expect(previews.get(b.previewId).map(p=>p.shortCode)).toEqual(b.choices.map(c=>c.code));commitCalls.push(b.choices);version+=b.choices.length;saved+=b.choices.length;data={version,completed:true,report:b.choices.map((c,i)=>({status:'created',productId:saved-b.choices.length+i+1}))};}
   else if(b.action==='publication-history')data={items:[],hasMore:false};
  }
  await r.fulfill({json:data});
 });
 await page.goto('/admin/');await expect(page.locator('#login-screen')).toBeHidden();
 await page.locator('[data-view="registration-agent"]').click();
 await page.locator('[data-agent-form] [name=command]').fill('Preparar 250 produtos de perfumaria');
 await page.locator('[data-agent-form] button').click();
 const dialog=page.getByRole('dialog',{name:'Revisar importação da Trier'});
 await expect(page.locator('[data-agent-status]')).toContainText('250 novos produtos preparados para revisão',{timeout:20000});
 await expect(dialog).toBeVisible();
 for(let i=0;i<9;i++){
  await expect(dialog.locator('[data-review-batch]')).toContainText('Lote '+(i+1)+' de 9');
  await expect(dialog.locator('[data-choice]')).toHaveCount(i===8?10:30);
  expect(previewCalls.length).toBe(i+1);
  await dialog.locator('[data-commit]').click();
 }
 await expect(dialog).toBeHidden();
 expect(commitCalls.map(c=>c.length)).toEqual([30,30,30,30,30,30,30,30,10]);
 expect(new Set(commitCalls.flat().map(x=>x.code)).size).toBe(250);
 expect(other.some(c=>c.action==='publish'||c.action==='save_catalog'||c.products)).toBe(false);
});
