import {test,expect} from '@playwright/test';

test('support links and information pages work without losing storefront controls',async({page})=>{
  await page.route('**/public-config.js',r=>r.fulfill({contentType:'text/javascript',body:'export const config={url:"",key:""};'}));
  await page.goto('/');
  await expect(page.locator('#servicos .lower-service-card')).toHaveCount(4);
  await page.locator('#rodape a[href="lojas.html"]').first().click();
  await expect(page).toHaveURL(/lojas\.html$/);
  await expect(page.locator('h1')).toHaveText('Nossas farmácias');
  await expect(page.locator('.lower-store-card')).toHaveCount(2);
  await page.locator('#loja-1 summary').click();
  await expect(page.locator('#loja-1 details')).toHaveAttribute('open','');
  await page.locator('#rodape a[href="ajuda.html#entrega"]').click();
  await expect(page.locator('#entrega')).toHaveAttribute('open','');
  await expect(page.locator('#entrega')).toContainText('taxa');
  await page.locator('#privacy').click();
  await expect(page.locator('#privacy-dialog')).toBeVisible();
  await page.locator('#privacy-dialog [data-close]').click();
  await page.locator('.cart-trigger').click();await expect(page.locator('#cart-dialog')).toBeVisible();
  await page.locator('#cart-dialog [data-chat-close]').click();
  await page.locator('#search').fill('Aptanutri');
  await page.locator('#search-form button').click();
  await expect(page).toHaveURL(/index\.html\?busca=Aptanutri/);
  await expect(page.locator('#products')).toContainText('APTANUTRI');
});
