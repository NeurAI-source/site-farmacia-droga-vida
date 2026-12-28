import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('New year greeting preserves the square brand favicon and does not obstruct the storefront', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.new-year-band')).toContainText('Feliz 2027!');
  await expect(page.locator('.new-year-decoration')).toHaveAttribute('aria-hidden','true');
  await expect(page.locator('.new-year-decoration')).toHaveCSS('pointer-events','none');
  const festiveLogos=page.locator('[data-new-year-brand] img');
  await expect(festiveLogos).toHaveCount(2);
  for (const logo of await festiveLogos.all()) {
    await expect(logo).toHaveAttribute('src','assets/logo-new-year-2027.png');
    await logo.scrollIntoViewIfNeeded();
    await expect(logo).toBeVisible();
    await expect(logo).toHaveCSS('filter','none');
    await expect(logo).toHaveCSS('object-fit','contain');
    expect(await logo.evaluate(async img=>{
      await img.decode();
      const a=img.getBoundingClientRect(), b=img.parentElement.getBoundingClientRect();
      const s=getComputedStyle(img);
      return {dimensions:[img.naturalWidth,img.naturalHeight], inside:a.left>=b.left-1&&a.right<=b.right+1&&a.top>=b.top-1&&a.bottom<=b.bottom+1, fits:s.objectFit==='contain'&&a.width>0&&a.height>0};
    })).toEqual({dimensions:[1491,1055],inside:true,fits:true});
  }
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
  await expect(page.locator('.new-year-message')).toBeVisible();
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
    await page.locator('.showcase-sidebar').getByRole('link',{name:dynamic,exact:true}).click();
  }
  await expect(page).toHaveURL(/categoria\.html\?categoria=Categoria\+de\+teste/);
  await expect(page.locator('h1')).toHaveText(dynamic);
  await expect(page.locator('#products .product-card')).toHaveCount(1);
  await expect(page.locator('#products .product-card')).toContainText('Produto da categoria nova');
  await expect(page.locator('.new-year-band')).toContainText('Feliz 2027!');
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
