import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfficialContract, regularDiscountPrice } from '../supabase/functions/trier-api/official-contract.js';
import { TrierClient } from '../supabase/functions/trier-api/integration.js';

test('branch sale price and ordinary percentage produce exact De/Por cents',()=>{
  assert.deepEqual(regularDiscountPrice({valorVenda:63.25,percentualDesconto:9.9}),{price:56.99,regularPrice:63.25});
  assert.deepEqual(regularDiscountPrice({valorVenda:28.41,percentualDesconto:64.84}),{price:9.99,regularPrice:28.41});
  assert.deepEqual(regularDiscountPrice({valorVenda:12.34,percentualDesconto:0}),{price:12.34,regularPrice:null});
  assert.deepEqual(regularDiscountPrice({valorVenda:12.34}),{price:12.34,regularPrice:null});
  assert.throws(()=>regularDiscountPrice({valorVenda:12.34,percentualDesconto:100}),/invalid_product_discount/);
});

test('regular discount mode reads only product route and marks prices checked',async()=>{
  const settings={enabled:true,baseUrl:'https://example.invalid/sgfpod1',token:'test',storeId:'2',timeoutMs:1000,retries:0,maxProducts:100,maxResponseBytes:100000,syncDeadlineMs:120000};
  const client=new TrierClient(settings,createOfficialContract(['45951'],undefined,{discountsEnabled:false,regularDiscounts:true}),async url=>{
    assert.match(url.pathname,/\/produto\/obter-v1$/);
    assert.equal(url.searchParams.get('codigo'),'45951');
    return Response.json([{codigo:45951,nome:'TRIPLO IMUNO 30CP',valorVenda:63.25,valorVendaEcommerce:null,percentualDesconto:9.9,quantidadeEstoque:7,ativo:true,integracaoEcommerce:true}]);
  });
  const items=await client.products();
  assert.equal(items.length,1);
  assert.equal(items.discountStatus,'checked');
  assert.equal(items[0].price,56.99);
  assert.equal(items[0].regularPrice,63.25);
});
