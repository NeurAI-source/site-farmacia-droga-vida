import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('New year greeting preserves the square brand favicon and does not obstruct the storefront', async ({ page }) => {
  await page.goto('/');
  const art=page.locator('.new-year-band .new-year-art');
  await expect(art).toHaveAttribute('alt',/Feliz 2027!/);
  await expect(art).toHaveAttribute('src','assets/reveillon-2027-desktop.png');
  const mobile = await page.evaluate(()=>matchMedia('(max-width: 600px)').matches);
  await expect(art).toBeVisible();
  await expect(art).toHaveCSS('object-fit',mobile?'contain':'cover');
  expect(await art.evaluate(async img=>{
    await img.decode();
    const a=img.getBoundingClientRect(), b=img.parentElement.getBoundingClientRect();
    return {loaded:img.naturalWidth>0&&img.naturalHeight>0, currentSrc:new URL(img.currentSrc).pathname.split('/').pop(), fills:Math.abs(a.width-b.width)<1&&Math.abs(a.height-b.height)<1};
  })).toEqual({loaded:true,currentSrc:mobile?'reveillon-2027-mobile.png':'reveillon-2027-desktop.png',fills:true});
  await expect(page.locator('header .brand img')).toHaveAttribute('src','assets/logo.png');
  await expect(page.locator('footer .footer-brand img')).toHaveAttribute('src','assets/logo.png');
  await expect(page.locator('[data-new-year-brand]')).toHaveCount(0);
  const favicon=page.locator('head link[rel="icon"]');
  await expect(favicon).toHaveAttribute('sizes','192x192');
  expect(await favicon.evaluate(async link=>{const image=new Image();image.src=link.href;await image.decode();return [image.naturalWidth,image.naturalHeight]})).toEqual([192,192]);
  await expect(page.locator('#inicio .new-year-hero-decoration')).toHaveCSS('pointer-events','none');
  await page.locator('#inicio a[href="#ofertas"]').click();
  await expect(page).toHaveURL(/#ofertas$/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
});

test('motion preferences disable fireworks without hiding the greeting', async ({ page }) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/');
  await expect(page.locator('.new-year-burst').first()).toHaveCSS('animation-name','none');
  await expect(page.locator('.new-year-art')).toBeVisible();
  await expect(page.locator('.hero-snow')).toHaveCount(0);
  await expect(page.locator('#natal')).toHaveCount(0);
});

test('responsive category navigation opens a real department and preserves the festive header', async ({ page }) => {
  const base=JSON.parse(readFileSync(new URL('../../catalog.json',import.meta.url),'utf8'));
  const prototype=base.products.find(p=>!p.variants.length),dynamic='Categoria de teste';
  const products=[
    {...prototype,id:987601,name:'Produto da categoria nova',category:dynamic,subcategory:'',variants:[],featured:true,active:true},
    {...prototype,id:987602,name:'Produto de outra categoria',category:base.categories[0].name,subcategory:'',variants:[],featured:true,active:true},
  ];
  await page.route('**/catalog.json*',route=>route.fulfill({json:{...base,categories:[...base.categories,{name:dynamic,active:true,subcategories:[]}],products}}));
  await page.route('**/public-config.js',route=>route.fulfill({contentType:'text/javascript',body:'export const config={url:"",key:""};'}));
  await page.goto('/');
  const trigger=page.locator('#category-toggle');
  if(await trigger.isVisible()){
    await trigger.click();
    await expect(page.locator('#category-menu')).toBeVisible();
    await page.locator('#category-menu').getByRole('link',{name:dynamic,exact:true}).click();
  }else{
    await page.locator('#show-all-categories').click();
    await expect(page.locator('#all-categories-dialog')).toBeVisible();
    await page.locator('#all-categories-dialog').getByRole('link',{name:dynamic,exact:true}).click();
  }
  await expect(page).toHaveURL(/categoria\.html\?categoria=Categoria\+de\+teste/);
  await expect(page.locator('h1')).toHaveText(dynamic);
  await expect(page.locator('#products .product-card')).toHaveCount(1);
  await expect(page.locator('#products .product-card')).toContainText('Produto da categoria nova');
  await expect(page.locator('.new-year-art')).toHaveAttribute('alt',/Feliz 2027!/);
});

test('category navigation supports keyboard operation in both layouts',async({page})=>{
  await page.goto('/');
  const trigger=page.locator('#category-toggle');
  if(await trigger.isVisible()){
    await trigger.focus();
    await trigger.press('ArrowDown');
    const first=page.locator('#category-menu').getByRole('link',{name:'Todos os produtos',exact:true});
    await expect(first).toBeFocused();
    await first.press('ArrowDown');
    await expect(page.locator('#category-menu a').nth(1)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#category-menu')).toBeHidden();
    await expect(trigger).toBeFocused();
  }else{
    const first=page.locator('.showcase-sidebar a').first();
    await first.focus();await expect(first).toBeFocused();
    await first.press('Enter');
    await expect(page).toHaveURL(/categoria\.html/);
  }
});

test('the new hero photograph decodes with its original dimensions and matching preload',async({page})=>{
  await page.goto('/');
  const photo=page.locator('#inicio .hero-photo');
  await expect(photo).toHaveAttribute('src','assets/pharmacist-hero.jpg');
  await expect(page.locator('head link[rel="preload"][href="assets/pharmacist-hero.jpg"]')).toHaveCount(1);
  expect(await photo.evaluate(async img=>{await img.decode();return[img.naturalWidth,img.naturalHeight]})).toEqual([1536,1024]);
  await expect(photo).toBeVisible();
  await expect(page.locator('footer .footer-instagram')).toHaveAttribute('href','https://www.instagram.com/drogavidapopular/');
});

test('mobile homepage uses a compact hero and two-column offers without document overflow', async ({ page }) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await expect(page.locator('#products .product-card').first()).toBeVisible();
  const layout=await page.evaluate(()=>{
    const hero=document.querySelector('.home-showcase .hero').getBoundingClientRect();
    const copy=document.querySelector('.hero-copy').getBoundingClientRect();
    const photo=document.querySelector('.hero-photo').getBoundingClientRect();
    const grid=getComputedStyle(document.querySelector('#products'));
    return {heroHeight:hero.height, copyBeforePhoto:copy.right<=photo.left+1, columns:grid.gridTemplateColumns.split(' ').length, flow:grid.gridAutoFlow, fits:document.documentElement.scrollWidth<=innerWidth+2};
  });
  expect(layout.heroHeight).toBeLessThan(300);
  expect(layout.copyBeforePhoto).toBe(true);
  expect(layout.columns).toBe(2);
  expect(layout.flow).toBe('row');
  expect(layout.fits).toBe(true);
});

test('showcase aligns the hero and promotion cards without leaving blank space at responsive widths', async ({page}) => {
  await page.goto('/');
  await expect(page.locator('#products .product-card').first()).toBeVisible();
  for(const width of [320,375,390,560,561,760,761,898,1024,1100,1101,1280,1440,1920]){
    await page.setViewportSize({width,height:900});
    const layout=await page.evaluate(()=>{
      const box=selector=>document.querySelector(selector).getBoundingClientRect();
      const hero=box('.home-showcase .hero'), promos=box('.showcase-promos'), sidebar=box('.showcase-sidebar'), showcase=box('.home-showcase'), heading=box('.category-band h2'), title=box('#hero-title'), button=box('.hero-copy .button');
      const cards=[...document.querySelectorAll('.showcase-promo')].map(card=>card.getBoundingClientRect());
      return {hero:hero.height,promos:promos.height,aligned:Math.abs(hero.bottom-promos.bottom),topAligned:Math.abs(hero.top-promos.top),sidebarAligned:sidebar.height===0||Math.abs(hero.bottom-sidebar.bottom)<=2,gap:promos.top-hero.bottom,afterGap:heading.top-showcase.bottom,copyFits:title.top>=hero.top&&button.bottom<=hero.bottom+1,contentFits:cards.every((card,i)=>{const copy=document.querySelectorAll('.promo-copy')[i].getBoundingClientRect();return copy.top>=card.top-1&&copy.bottom<=card.bottom+1&&copy.right<=card.right+1}),fits:document.documentElement.scrollWidth<=innerWidth+2};
    });
    expect.soft(layout.fits,`horizontal overflow at ${width}`).toBe(true);
    expect.soft(layout.copyFits,`hero CTA clipped at ${width}`).toBe(true);
    expect.soft(layout.contentFits,`promotion content clipped at ${width}`).toBe(true);
    expect.soft(layout.afterGap,`gap above categories at ${width}`).toBeLessThanOrEqual(20);
    if(width>760){
      expect.soft(layout.topAligned,`top edges at ${width}`).toBeLessThanOrEqual(2);
      expect.soft(layout.aligned,`bottom edges at ${width}`).toBeLessThanOrEqual(2);
      expect.soft(layout.sidebarAligned,`sidebar bottom at ${width}`).toBe(true);
    }else{
      expect.soft(layout.gap,`gap after hero at ${width}`).toBeGreaterThanOrEqual(0);
      expect.soft(layout.gap,`gap after hero at ${width}`).toBeLessThanOrEqual(12);
      if(width<=560)expect.soft(layout.hero,`mobile hero at ${width}`).toBeLessThan(300);
    }
  }
});

test('extra departments stay collapsed until the all-categories dialog opens', async ({page}) => {
  const base=JSON.parse(readFileSync(new URL('../../catalog.json',import.meta.url),'utf8'));
  const more=Array.from({length:4},(_,i)=>({name:'Departamento '+(i+1),active:true,subcategories:[]}));
  const hidden={name:'Departamento inativo',active:false,subcategories:[]};
  await page.route('**/catalog.json*',route=>route.fulfill({json:{...base,categories:[...base.categories,...more,hidden]}}));
  await page.route('**/public-config.js',route=>route.fulfill({contentType:'text/javascript',body:'export const config={url:"",key:""};'}));
  await page.setViewportSize({width:1280,height:900});
  await page.goto('/');
  await expect(page.locator('#products .product-card').first()).toBeVisible();
  const sidebar=page.locator('.showcase-sidebar');
  const trigger=page.locator('#show-all-categories'),dialog=page.locator('#all-categories-dialog');
  await expect(sidebar.locator('a[data-category]')).toHaveCount(6);
  await expect(sidebar.getByRole('link',{name:'Departamento 4',exact:true})).toHaveCount(0);
  await expect(dialog).toBeHidden();
  const before=await page.evaluate(()=>document.querySelector('.home-showcase').getBoundingClientRect().height);
  await trigger.focus();await trigger.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('link',{name:'Departamento 4',exact:true})).toBeVisible();
  await expect(dialog.getByRole('link',{name:'Departamento inativo',exact:true})).toHaveCount(0);
  await expect(dialog.getByRole('link',{name:'Todos os produtos',exact:true})).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Fechar categorias'})).toBeFocused();
  expect(await page.evaluate(()=>document.querySelector('.home-showcase').getBoundingClientRect().height)).toBe(before);
  await page.keyboard.press('Escape');await expect(dialog).toBeHidden();await expect(trigger).toBeFocused();
  await trigger.click();await dialog.getByRole('button',{name:'Fechar categorias'}).click();await expect(dialog).toBeHidden();
  await page.setViewportSize({width:390,height:844});
  await expect(trigger).toBeHidden();
  await page.locator('#category-toggle').click();await expect(page.locator('#category-menu').getByRole('link',{name:'Departamento 4',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
});

test('New Year artwork fills the same responsive band on every public page',async({page})=>{
  for(const path of ['/', '/categoria.html?categoria=Medicamentos','/produto.html?id=5','/sobre.html','/lojas.html','/ajuda.html']){
    await page.goto(path);
    const art=page.locator('.new-year-band .new-year-art');
    await expect(art).toHaveCount(1);
    await expect(art).toHaveAttribute('alt',/Feliz 2027!/);
    for(const width of [320,390,600,601,1024,1366]){
      await page.setViewportSize({width,height:900});
      const mobile=width<=600;
      await expect.poll(()=>art.evaluate(img=>img.currentSrc?new URL(img.currentSrc).pathname.split('/').pop():'')).toBe(mobile?'reveillon-2027-mobile.png':'reveillon-2027-desktop.png');
      const layout=await art.evaluate(async img=>{
        await img.decode();
        const picture=img.parentElement.getBoundingClientRect(),a=img.getBoundingClientRect(),band=img.closest('.new-year-band').getBoundingClientRect();
        return {imageWidth:a.width,pictureWidth:picture.width,imageHeight:a.height,pictureHeight:picture.height,bandWidth:band.width,viewport:innerWidth,ratio:picture.width/picture.height,fit:getComputedStyle(img).objectFit};
      });
      expect.soft(Math.abs(layout.imageWidth-layout.pictureWidth),`${path} width ${width}`).toBeLessThanOrEqual(1);
      expect.soft(Math.abs(layout.imageHeight-layout.pictureHeight),`${path} height ${width}`).toBeLessThanOrEqual(1);
      expect.soft(Math.abs(layout.bandWidth-layout.viewport),`${path} full bleed ${width}`).toBeLessThanOrEqual(2);
      expect.soft(layout.ratio,`${path} ratio ${width}`).toBeCloseTo(mobile?3:8,1);
      expect.soft(layout.fit,`${path} fit ${width}`).toBe(mobile?'contain':'cover');
    }
  }
});
