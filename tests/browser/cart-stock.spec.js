import {test,expect} from '@playwright/test';
test('hair shade selection changes photo and sends its exact color to the shared cart',async({page})=>{
 const state=await setup(page);const p=state.catalog.products.find(p=>p.id===8002);p.variantType='shade';p.name='Tintura de teste';p.variants=p.variants.slice(0,2).map((v,i)=>({...v,size:i?'10.0':'6.7',shadeName:i?'Loiro ultraclaro':'Chocolate',shortCode:i?'990002':'990001',imageUrl:i?'':'assets/products/3.png'}));
 await page.goto('/');await page.locator('[data-add="8002"]').click();await expect(page).toHaveURL(/\/$/);await expect(page.locator('#detail-add')).toBeDisabled();await expect(page.locator('#products .product-card:has([data-add="8002"]) .dv-stock-chip')).toHaveCount(0);await expect(page.locator('#detail-dialog [data-stock-size="10.0"]')).toBeDisabled();await page.locator('#detail-dialog [data-stock-size="6.7"]').click();await expect(page.locator('#detail-dialog [data-stock-size="6.7"]')).toHaveAttribute('aria-pressed','true');await expect(page.locator('#detail-add')).toBeEnabled();await expect(page.locator('#detail-content .detail-grid>img')).toHaveAttribute('src',/assets\/products\/3.png$/);await expect(page.locator('#detail-dialog')).toContainText('Chocolate');await expect(page.locator('#variant option[value="10.0"]')).toHaveAttribute('disabled','');await page.locator('#detail-add').click();await expect(page.locator('#cart-items')).toContainText('Tonalidade: 6.7 — Chocolate');expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('dv-cart')))).toContainEqual({id:8002,variant:'6.7',qty:1});
});
test('the individual shade page switches photos and displays the selected reduced code',async({page})=>{
 const state=await setup(page,{expanded:true});const p=state.catalog.products.find(p=>p.id===8002);p.variantType='shade';p.variants[0]={...p.variants[0],size:'6.7',shadeName:'Chocolate',shortCode:'990001',imageUrl:'assets/products/3.png'};
 await page.goto('/produto.html?id=8002');await page.locator('#product-page-variant').selectOption('6.7');await expect(page.locator('.product-page-codes')).toContainText('Código: 990001');await expect(page.locator('.product-page-media img')).toHaveAttribute('src',/assets\/products\/3.png$/);await page.locator('#product-page-add').click();await expect(page.locator('#cart-items')).toContainText('Chocolate');
});
import {readFileSync} from 'node:fs';
const base=JSON.parse(readFileSync(new URL('../../catalog.json',import.meta.url)));
async function setup(page,{expanded=false}={}){
 const simple={...base.products.find(p=>!p.variants.length),id:8001,name:'Produto simples de teste',active:true,featured:true,variants:[],stockQuantity:999};
 const diaper={...base.products.find(p=>p.variants.length),id:8002,name:'FR BABYSEC TESTE',active:true,featured:true,variants:[{id:801,size:'M',packageQuantity:38,stockQuantity:999},{id:802,size:'G',packageQuantity:32,stockQuantity:999},{id:803,size:'XG',packageQuantity:30,stockQuantity:999}]};
 const unknown={...simple,id:8003,name:'Produto sem vínculo'};
 const catalog={...base,expandedProductPage:expanded,products:[simple,diaper,unknown]};
 const stamp=new Date().toISOString();
 const rows=[{productId:8001,variantId:null,priceCents:1234,stockQuantity:2,available:true,lastUpdatedAt:stamp},...[['M',801,8],['G',802,0]].map(([size,id,stock])=>({productId:8002,variantId:id,priceCents:3299,stockQuantity:stock,available:stock>0,lastUpdatedAt:stamp}))];
 let writes=0;
 await page.route('**/public-config.js',r=>r.fulfill({contentType:'text/javascript',body:'export const config={url:"https://stock-test.supabase.co",key:"sb_publishable_test"};'}));
 await page.route('**/catalog.json*',r=>r.fulfill({json:catalog}));
 await page.route('https://stock-test.supabase.co/**',r=>{if(r.request().method()==='POST')writes++;return r.fulfill({json:r.request().url().includes('action=inventory')?{inventory:rows}:{}});});
 await page.addInitScript(()=>localStorage.setItem('dv-analytics-consent','denied'));
 return {catalog,rows,get writes(){return writes}};
}
test('all active cards show real independent stock or consult, without replacing the header cart',async({page})=>{
 const state=await setup(page);await page.goto('/');
 await expect(page.locator('.cart-trigger')).toHaveCount(1);await expect(page.locator('.dv-cart-launch')).toBeHidden();
 const simple=page.locator('.product-card').filter({has:page.locator('[data-add="8001"]')});
 await expect(simple).toContainText('2 unidades disponíveis');await expect(simple).not.toContainText('999');
 const diaper=page.locator('.product-card').filter({has:page.locator('[data-add="8002"]')});
 await expect(diaper.locator('[data-stock-size="M"]')).toContainText('8 pac.');await expect(diaper.locator('[data-stock-size="G"]')).toBeDisabled();
 await expect(diaper.locator('[data-stock-size="XG"]')).toContainText('Consultar');
 await expect(page.locator('[data-stock-id="8003"]')).toContainText('Consulte a disponibilidade');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);expect(state.writes).toBe(0);
});
test('floating cart stays accessible above the privacy notice before consent',async({page})=>{
 await setup(page,{expanded:true});
 await page.addInitScript(()=>localStorage.setItem('dv-cart',JSON.stringify([{id:8001,variant:'',qty:1}])));
 await page.addInitScript(()=>localStorage.removeItem('dv-analytics-consent'));
  await page.goto('/');
  const launcher=page.getByRole('button',{name:'Abrir pré-pedido flutuante'}),notice=page.locator('.statistics-choice');
  await expect(launcher).toBeVisible();await expect(notice).toBeVisible();
  await expect.poll(async()=>{const cart=await launcher.boundingBox(),panel=await notice.boundingBox();return !!cart&&!!panel&&cart.y+cart.height<=panel.y-8;}).toBe(true);
  await launcher.click();await expect(page.locator('#cart-dialog')).toBeVisible();
  await page.getByRole('button',{name:'Fechar carrinho'}).click();
  await page.getByRole('button',{name:'Não permitir',exact:true}).click();
  await expect(notice).toHaveCount(0);await expect(launcher).toBeVisible();
  await expect.poll(()=>page.locator('body').evaluate(body=>body.style.getPropertyValue('--dv-cart-notice-offset'))).toBe('0px');
});
test('floating cart appears after adding, survives reload and disappears after removing the last item',async({page})=>{
 await setup(page);await page.goto('/');
 const launcher=page.locator('.dv-cart-launch');
 await expect(launcher).toBeHidden();await expect(page.locator('.cart-trigger')).toBeVisible();
 await page.getByRole('button',{name:'Abrir carrinho',exact:true}).click();
 await expect(page.locator('#cart-dialog')).toContainText('Seu carrinho está esperando por você.');
 await page.getByRole('button',{name:'Fechar carrinho'}).click();
 await page.locator('[data-add="8001"]').click();await expect(page.locator('#cart-dialog')).toBeVisible();
 await page.getByRole('button',{name:'Fechar carrinho'}).click();await expect(launcher).toBeVisible();
 await page.reload();await expect(launcher).toBeVisible();await expect(page.locator('#cart-count')).toHaveText('1');
 await launcher.click();await page.getByRole('button',{name:'Remover',exact:true}).click();
 await expect(launcher).toBeHidden();await expect(page.locator('#cart-count')).toHaveText('0');
 await page.getByRole('button',{name:'Fechar carrinho'}).click();
 await expect(page.locator('.cart-trigger')).toBeVisible();
 await page.reload();await expect(launcher).toBeHidden();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
});
test('adding opens chat, shares the header count, limits stock and keeps checkout off the top of the page',async({page})=>{
 await setup(page);await page.goto('/');await page.locator('[data-add="8001"]').click();
 await expect(page.locator('#cart-dialog')).toBeVisible();await expect(page.locator('#cart-count')).toHaveText('1');
 await page.getByRole('button',{name:'Aumentar quantidade de Produto simples de teste',exact:true}).click();
 await expect(page.getByRole('button',{name:'Aumentar quantidade de Produto simples de teste',exact:true})).toBeDisabled();
 await expect(page.locator('.dv-chat-total')).toContainText('24,68');
 await page.getByRole('button',{name:/Continuar comprando/}).click();const y=await page.evaluate(()=>scrollY);
 await page.getByRole('button',{name:'Abrir pré-pedido flutuante'}).click();await page.getByRole('button',{name:'Fechar carrinho'}).click();
 expect(Math.abs(await page.evaluate(()=>scrollY)-y)).toBeLessThan(3);
 await page.getByRole('button',{name:'Abrir carrinho',exact:true}).click();await page.getByRole('button',{name:'Continuar para o WhatsApp →',exact:true}).click();
 await page.locator('#order-form').getByLabel('Seu nome',{exact:true}).fill('Cliente de teste');await page.getByLabel('Forma de recebimento').selectOption('retirada');
 await expect(page.locator('#neighborhood-label')).not.toBeVisible();await page.getByRole('button',{name:'Revisar meu pré-pedido →'}).click();
 await expect(page.locator('#order-preview')).toContainText('Cliente de teste');await expect(page.locator('#order-preview')).toContainText('Retirada na loja');
 await page.context().route('https://api.whatsapp.com/**',r=>r.fulfill({body:'WhatsApp interceptado pelo teste'}));
 const popup=page.waitForEvent('popup');await page.getByRole('button',{name:'Continuar no WhatsApp →',exact:true}).click();const win=await popup;await win.waitForLoadState();
 const sentText=new URL(win.url()).searchParams.get('text');expect(sentText).toBe(await page.locator('#order-preview').innerText());expect(sentText).toContain('🛒 PRÉ-PEDIDO');expect(sentText).toContain('👤 DADOS DO CLIENTE');expect(sentText).toContain('📦 PRODUTOS SOLICITADOS');expect(sentText).toContain('💰 RESUMO DO PRÉ-PEDIDO');expect(sentText).toContain('🏪 Recebimento');expect(sentText).toContain('✅ Poderiam');expect(sentText).not.toContain('�');expect(await page.evaluate(()=>JSON.stringify({...localStorage}))).not.toContain('Cliente de teste');
});
test('catalog size picker stays on the same page even when expanded product pages are enabled',async({page})=>{
 await setup(page,{expanded:true});await page.goto('/');
 const original=page.url();await page.locator('[data-add="8002"]').click();
 await expect(page).toHaveURL(original);await expect(page.locator('#detail-dialog')).toBeVisible();
 await expect(page.locator('#variant')).toHaveValue('');
 await expect(page.locator('#variant option[value="G"]')).toHaveAttribute('disabled','');
 await page.locator('#detail-add').click();await expect(page.locator('#cart-dialog')).not.toBeVisible();
 await expect(page.locator('#detail-dialog')).toBeVisible();
 await page.locator('#detail-dialog [data-stock-size="M"]').click();
 await expect(page.locator('#variant')).toHaveValue('M');
 await expect(page.locator('#detail-price')).toContainText('32,99');
 await page.locator('#detail-add').click();await expect(page.locator('#cart-dialog')).toBeVisible();
 await expect(page.locator('#detail-dialog')).not.toBeVisible();await expect(page).toHaveURL(original);
 await expect(page.locator('#cart-items')).toContainText('M · 38 unidades por pacote');
 await page.getByRole('button',{name:'Fechar carrinho',exact:true}).click();
 await page.locator('#products [data-stock-id="8002"] [data-stock-size="M"]').click();
 await expect(page.locator('#detail-dialog')).toBeVisible();await expect(page.locator('#variant')).toHaveValue('M');
 await page.keyboard.press('Escape');await expect(page.locator('#detail-dialog')).not.toBeVisible();
 await expect(page).toHaveURL(original);
});
test('individual product page selects size, adds to the same chat and never forces return to the homepage',async({page})=>{
 await setup(page,{expanded:true});await page.goto('/');
 await page.getByRole('button',{name:'Ver detalhes de FR BABYSEC TESTE',exact:true}).click();
 await expect(page).toHaveURL(/produto.html\?id=8002/);await page.locator('#product-page-variant').selectOption('M');await expect(page.locator('#product-page-variant')).toHaveValue('M');
 await expect(page.locator('[data-stock-size="G"]')).toBeDisabled();
 await page.getByRole('button',{name:'Adicionar ao pré-pedido',exact:true}).click();await expect(page.locator('#cart-dialog')).toBeVisible();
 await expect(page.locator('#cart-items')).toContainText('M · 38 unidades por pacote');await expect(page).toHaveURL(/produto.html/);
 await page.getByRole('button',{name:'Fechar carrinho'}).click();await page.getByRole('link',{name:/Ver meu pré-pedido/}).click();await expect(page.locator('#cart-dialog')).toBeVisible();
});
test('delivery requires a neighborhood and preserves customer inputs while reviewing without sending',async({page})=>{
 await setup(page);await page.goto('/');await page.locator('[data-add="8001"]').click();
 await page.getByRole('button',{name:'Continuar para o WhatsApp →',exact:true}).click();
 await page.locator('#order-name').fill('Cliente entrega');await page.getByRole('button',{name:'Revisar meu pré-pedido →'}).click();
 await expect(page.locator('#order-form')).toBeVisible();await expect(page.locator('#order-neighborhood')).toHaveAttribute('required','');
 await page.locator('#order-street').fill('Rua de teste');await page.locator('#order-number').fill('123');await page.locator('#order-neighborhood').fill('Bairro de teste');await page.locator('[name=building]').check();await page.locator('[name=apartment]').fill('42');await page.locator('[name=buildingNumber]').fill('Torre B');await page.getByRole('button',{name:'Revisar meu pré-pedido →'}).click();
 await expect(page.locator('#order-preview')).toContainText('Bairro de teste');await expect(page.locator('#order-preview')).toContainText('Rua: Rua de teste');await expect(page.locator('#order-preview')).toContainText('Número: 123');await expect(page.locator('#order-preview')).toContainText('Apartamento: 42');await expect(page.locator('#order-preview')).toContainText('Torre B');await expect(page.locator('#order-preview')).toContainText('Taxa de entrega');expect(await page.evaluate(()=>JSON.stringify({...localStorage}))).not.toContain('Rua de teste');
 await page.getByRole('button',{name:'← Voltar',exact:true}).click();await expect(page.locator('#order-name')).toHaveValue('Cliente entrega');await expect(page.locator('#order-neighborhood')).toHaveValue('Bairro de teste');
});
test('expired cache becomes consult instead of exposing old or legacy balances',async({page})=>{
 await setup(page);await page.clock.install();await page.goto('/');await expect(page.locator('[data-stock-id="8001"]')).toContainText('2 unidades disponíveis');
 await page.clock.setSystemTime(new Date(Date.now()+61*60*1000));await page.clock.fastForward(60001);
 await expect(page.locator('[data-stock-id="8001"]')).toContainText('Consulte a disponibilidade');
 await expect(page.locator('[data-stock-id="8002"]')).not.toContainText('8 pac.');
});
test('blocked items expose physical counts separately and cannot enter a pre-order',async({page})=>{
 const state=await setup(page,{expanded:true});
 state.rows[0].available=false;state.rows[0].stockQuantity=23;
 state.rows.push({productId:8002,variantId:803,priceCents:3299,stockQuantity:46,available:false,lastUpdatedAt:new Date().toISOString()});
 await page.goto('/');
 const simple=page.locator('[data-stock-id="8001"]');
 await expect(simple).toContainText('23 unidades em estoque');
 await expect(simple).toContainText('Pré-pedido indisponível');
 await page.locator('[data-add="8001"]').click();
 await expect(page.locator('#cart-count')).toHaveText('0');
 const blocked=page.locator('[data-stock-id="8002"] [data-stock-size="XG"]');
 await expect(blocked).toContainText('46 pac.');await expect(blocked).toContainText('Pré-pedido indisponível');await expect(blocked).toBeDisabled();
 await expect(page.locator('[data-stock-id="8002"] [data-stock-size="M"]')).toBeEnabled();
 await expect(page.locator('[data-stock-id="8002"] [data-stock-size="G"]')).toContainText('Esgotado');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
 await page.locator('[data-stock-id="8002"] [data-stock-size="M"]').click();
 await expect(page.locator('#detail-dialog #variant option[value="XG"]')).toHaveAttribute('disabled','');
 await expect(page.locator('#detail-dialog [data-stock-id="8002"]')).toContainText('46 pac.');
 await page.goto('/produto.html?id=8001');
 await page.getByRole('button',{name:'Adicionar ao pré-pedido',exact:true}).click();
 await expect(page.locator('#product-page-feedback')).toContainText('23 unidades em estoque — pré-pedido indisponível');
 await expect(page.locator('#cart-dialog')).not.toBeVisible();
 expect(state.writes).toBe(0);
});


test('shade drawer remains in the viewport, with scrollable colors and correct selected price',async({page})=>{
 const state=await setup(page,{expanded:true});const p=state.catalog.products.find(p=>p.id===8002);
 p.variantType='shade';p.name='Tintura de teste';
 p.variants=Array.from({length:18},(_,i)=>({id:801+i,size:`${i+1}.0`,shadeName:i%2?'Loiro ultraclaro acinzentado':'Castanho natural',shortCode:String(990001+i),packageQuantity:1}));
 state.rows.splice(1,state.rows.length-1,...p.variants.map((v,i)=>({productId:8002,variantId:v.id,priceCents:1999+i*100,stockQuantity:i%5===0?0:3,available:i%5!==0,lastUpdatedAt:new Date().toISOString()})));
 const native=page.viewportSize();
 for (const viewport of [native,{width:320,height:640}]) {
  await page.setViewportSize(viewport);await page.goto('/');
  const card=page.locator('#products .product-card:has([data-add="8002"])');
  await expect(card.locator('.shade-card-stock')).toContainText('14 tonalidades disponíveis');
  await expect(card.locator('.dv-stock-chip')).toHaveCount(0);
  await card.locator('[data-add="8002"]').click();
  const drawer=page.locator('#detail-dialog.shade-drawer');
  await expect(drawer).toBeVisible();await expect(drawer.locator('.dv-stock-chip')).toHaveCount(18);
  await expect(drawer.locator('.dv-stock-chip:disabled')).toHaveCount(4);
  await expect(drawer.locator('#detail-add')).toBeDisabled();
  await expect.poll(async()=>{const b=await drawer.boundingBox();return !!b&&b.x>=-1&&b.y>=-1&&b.x+b.width<=viewport.width+1&&b.y+b.height<=viewport.height+1;}).toBe(true);
  expect(await drawer.locator('#detail-content').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await drawer.locator('[data-stock-size="18.0"]').click();
  await expect(drawer.locator('#variant')).toHaveValue('18.0');
  await expect(drawer.locator('#detail-price')).toContainText('36,99');
  await expect(drawer.locator('#detail-shade-info')).toContainText('990018');
  await expect(drawer.locator('#detail-add')).toBeEnabled();
  await drawer.locator('[data-close]').click();await expect(drawer).not.toBeVisible();
  await expect(page).toHaveURL(/\/$/);
 }
 expect(state.writes).toBe(0);
});


test('cards without size variants keep price and add button immediately below availability',async({page})=>{
 const state=await setup(page);
 const single=state.catalog.products.find(p=>p.id===8001),sized=state.catalog.products.find(p=>p.id===8002);
 sized.category=single.category;sized.subcategory=single.subcategory;
 for(const width of [1280,900,390,320]){
   await page.setViewportSize({width,height:900});
   for(const path of ['/',`/categoria.html?categoria=${encodeURIComponent(single.category)}`]){
     await page.goto(path);
     const card=page.locator('#products .product-card').filter({has:page.locator('[data-add="8001"]')});
     const variantCard=page.locator('#products .product-card').filter({has:page.locator('[data-add="8002"]')});
     await expect(card).toContainText('2 unidades disponíveis');
     await expect(variantCard.locator('[data-stock-size="M"]')).toContainText('8 pac.');
     const geometry=await card.evaluate(el=>{
       const stock=el.querySelector('.dv-product-stock').getBoundingClientRect(),actions=el.querySelector('.product-card-actions').getBoundingClientRect(),card=el.getBoundingClientRect(),price=el.querySelector('.product-price').getBoundingClientRect(),button=el.querySelector('.add-button').getBoundingClientRect();
       const variantCard=document.querySelector('#products .product-card:has([data-add="8002"])')?.getBoundingClientRect();return {gap:actions.top-stock.bottom,bottom:card.bottom-actions.bottom,sameRow:variantCard&&Math.abs(card.top-variantCard.top)<2,aligned:variantCard&&Math.abs(card.bottom-variantCard.bottom),priceFits:price.left>=card.left&&price.right<=card.right+1,buttonFits:button.left>=card.left&&button.right<=card.right+1};
     });
     expect.soft(geometry.gap,`stock to price at ${width} ${path}`).toBeLessThanOrEqual(12);
     // Equal-height mixed rows may retain a small pad below the CTA, not between stock and price.
     expect.soft(geometry.bottom,`bounded bottom at ${width} ${path}`).toBeLessThanOrEqual(geometry.sameRow?40:22);
     if(geometry.sameRow)expect.soft(geometry.aligned,`aligned mixed row at ${width} ${path}`).toBeLessThanOrEqual(2);
     expect.soft(geometry.priceFits,`price at ${width} ${path}`).toBe(true);
     expect.soft(geometry.buttonFits,`button at ${width} ${path}`).toBe(true);
     await expect(card.locator('[data-add="8001"]')).toHaveText(/Adicionar/);
     await expect(variantCard.locator('[data-add="8002"]')).toHaveText(/Escolher tamanho/);
   }
 }
 expect(state.writes).toBe(0);
});

test('five diaper sizes fit a compact aligned card without losing stock or selection',async({page})=>{
 const state=await setup(page),sized=state.catalog.products.find(p=>p.id===8002),single=state.catalog.products.find(p=>p.id===8001);
 sized.category=single.category;sized.subcategory=single.subcategory;
 sized.variants=['P','M','G','XG','XXG'].map((size,i)=>({id:810+i,size,packageQuantity:30,stockQuantity:999}));
 state.rows.splice(1,state.rows.length-1,...sized.variants.map((v,i)=>({productId:sized.id,variantId:v.id,priceCents:3299,stockQuantity:[8,4,18,10,0][i],available:i!==4,lastUpdatedAt:new Date().toISOString()})));
 for(const width of [1366,900,390,320]){
   await page.setViewportSize({width,height:900});await page.goto('/');
   const card=page.locator('#products .product-card:has([data-add="8002"])'),plain=page.locator('#products .product-card:has([data-add="8001"])');
   await expect(card.locator('.dv-stock-chip')).toHaveCount(5);
   await expect(card.locator('[data-stock-size="P"]')).toHaveAttribute('aria-label',/8 pacotes disponíveis/);
   await expect(card.locator('[data-stock-size="XXG"]')).toBeDisabled();
   await expect(card.locator('[data-stock-size="XXG"]')).toHaveAttribute('aria-label',/Esgotado/);
   const geometry=await card.evaluate(el=>{
      const grid=el.querySelector('.dv-stock-grid').getBoundingClientRect(),outer=el.getBoundingClientRect(),other=document.querySelector('#products .product-card:has([data-add="8001"])').getBoundingClientRect(),chips=[...el.querySelectorAll('.dv-stock-chip')].map(c=>c.getBoundingClientRect()),actions=el.querySelector('.product-card-actions').getBoundingClientRect(),stock=el.querySelector('.dv-product-stock').getBoundingClientRect();
      return {gridHeight:grid.height,aligned:Math.abs(outer.bottom-other.bottom),sameRow:Math.abs(outer.top-other.top)<2,gap:actions.top-stock.bottom,allFit:chips.every(c=>c.left>=grid.left-1&&c.right<=grid.right+1&&c.bottom<=grid.bottom+1)};
   });
   expect.soft(geometry.gridHeight,`compact five sizes at ${width}`).toBeLessThanOrEqual(width===320?86:45);
   expect.soft(geometry.allFit,`no clipped sizes at ${width}`).toBe(true);
   expect.soft(geometry.gap,`price immediately follows stock at ${width}`).toBeLessThanOrEqual(12);
   if(geometry.sameRow)expect.soft(geometry.aligned,`same row card bottoms at ${width}`).toBeLessThanOrEqual(2);
   await card.locator('[data-stock-size="G"]').click();
   await expect(page.locator('#detail-dialog')).toBeVisible();
   await expect(page.locator('#variant')).toHaveValue('G');
   await expect(page.locator('#detail-add')).toBeEnabled();
   await page.locator('#detail-dialog [data-close]').click();
   await expect(plain.locator('[data-add="8001"]')).toHaveText(/Adicionar/);
 }
 expect(state.writes).toBe(0);
});
