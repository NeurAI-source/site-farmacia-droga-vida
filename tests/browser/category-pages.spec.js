import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
const base=JSON.parse(readFileSync(new URL('../../catalog.json',import.meta.url)));

test('departments are separate pages with exclusive results, facets, cart and browser history',async({page})=>{
  const prototype=base.products.find(p=>!p.variants.length);
  const products=[
    {...prototype,id:975001,name:'Vitaminas teste premium',category:'Suplementos',subcategory:'Polivitamínicos',brand:'Teste A',priceCents:4000,oldPriceCents:5000,variants:[],active:true,featured:true},
    {...prototype,id:975002,name:'Vitaminas teste básica',category:'Suplementos',subcategory:'Polivitamínicos',brand:'Teste B',priceCents:2000,oldPriceCents:null,variants:[],active:true,featured:true},
    {...prototype,id:975003,name:'Fralda teste',category:'Área Infantil',subcategory:'Fraldas',brand:'Teste C',priceCents:3000,oldPriceCents:null,variants:[],active:true,featured:true}
  ];
  await page.route('**/catalog.json*',route=>route.fulfill({json:{...base,products}}));
  await page.route('**/public-config.js',route=>route.fulfill({contentType:'text/javascript',body:'export const config={url:"",key:""};'}));
  await page.addInitScript(()=>localStorage.setItem('dv-analytics-consent','denied'));
  await page.goto('/');
  await page.locator('.cat-vitamins').click();
  await expect(page).toHaveURL(/categoria\.html\?categoria=Suplementos/);
  await expect(page.getByRole('heading',{level:1})).toHaveText('Vitaminas e suplementos');
  const cards=page.locator('#products .product-card');
  await expect(cards).toHaveCount(2);
  await expect(page.locator('#results')).toHaveText('2 produtos encontrados');
  await expect(page.locator('#inicio')).toHaveCount(0);
  await page.getByRole('combobox',{name:'Ordenar produtos'}).selectOption('price');
  await expect(cards.first().locator('h3')).toHaveText('Vitaminas teste básica');
  if(await page.locator('#category-facets-toggle').isVisible())await page.locator('#category-facets-toggle').click();
  await page.locator('#category-brand').selectOption('Teste A');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Vitaminas teste premium');
  await page.locator('#category-price').selectOption('0-2500');
  await expect(cards).toHaveCount(0);
  await expect(page.locator('#results')).toHaveText('0 produtos encontrados');
  await page.locator('#clear-filters').click();
  await page.locator('#category-discounts').check();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Vitaminas teste premium');
  await page.locator('#clear-filters').click();
  await cards.first().locator('[data-add]').click();
  await expect(page.locator('#cart-count')).toHaveText('1');
  await page.locator('#cart-dialog [data-chat-close]').click();
  await page.locator('#subfilters').getByRole('link',{name:'Polivitamínicos'}).click();
  await expect(page).toHaveURL(/subcategoria=Polivitam/);
  await expect(cards).toHaveCount(2);
  await expect(page.locator('#cart-count')).toHaveText('1');
  await page.goBack();
  await expect(page).toHaveURL(/categoria\.html\?categoria=Suplementos$/);
  await expect(cards).toHaveCount(2);
});

test('o departamento selecionado mostra seu nome e limpa o tipo sem recarregar',async({page})=>{
  const prototype=base.products.find(p=>!p.variants.length);
  const products=[{...prototype,id:975011,category:'Perfumaria e Cuidados Pessoais',subcategory:'Hidratantes',active:true},{...prototype,id:975012,category:'Perfumaria e Cuidados Pessoais',subcategory:'Desodorantes',active:true}];
  await page.route('**/catalog.json*',route=>route.fulfill({json:{...base,products}}));
  await page.route('**/public-config.js',route=>route.fulfill({contentType:'text/javascript',body:'export const config={url:"",key:""};'}));
  await page.goto('/categoria.html?categoria=Perfumaria+e+Cuidados+Pessoais');
  const department=page.locator('#subfilters a[data-subcategory=""]');
  await expect(department).toContainText('Beleza e cuidados');
  await expect(department).toHaveAttribute('aria-current','page');
  await page.evaluate(()=>window.departmentTestMarker=true);
  await page.locator('#subfilters a[data-subcategory="Desodorantes"]').click();
  await expect(page.locator('#results')).toHaveText('1 produto encontrado');
  await department.click();
  await expect(page.locator('#results')).toHaveText('2 produtos encontrados');
  await expect(department).toHaveAttribute('aria-current','page');
  await expect(page).toHaveURL(/categoria\.html\?categoria=Perfumaria\+e\+Cuidados\+Pessoais$/);
  expect(await page.evaluate(()=>window.departmentTestMarker)).toBe(true);
  await page.goBack();
  await expect(page.locator('#results')).toHaveText('1 produto encontrado');
  expect(await page.evaluate(()=>window.departmentTestMarker)).toBe(true);
});
