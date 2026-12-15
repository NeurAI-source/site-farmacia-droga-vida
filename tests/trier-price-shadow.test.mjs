import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { PRICE_SOURCES, fetchPriceSource, parsePriceRows } from '../supabase/functions/trier-price-shadow/price-contract.js';
import { reviewShadowPrices } from '../supabase/functions/trier-price-shadow/price-review.js';

const code='4026',storeId='2';
const base={codigo:4026,valorVenda:28.41,valorVendaEcommerce:27.99,tipoLista:'A',percentualDesconto:0};
const best={codigoProduto:4026,valorVenda:28.41,valorPromocao:9.99,codigoCondicaoPagamento:null,nomeCondicaoPagamento:null};

test('product sale, ecommerce and candidate promotion remain distinct',()=>{
  const [product]=parsePriceRows('product',[base],code,storeId);
  const [offer]=parsePriceRows('best',[best],code,storeId);
  assert.equal(product.sale_price_cents,2841);
  assert.equal(product.ecommerce_price_cents,2799);
  assert.equal(product.price_list_type,'A');
  assert.equal(offer.sale_price_cents,999);
  assert.equal(offer.regular_price_cents,2841);
  assert.equal(offer.eligibility,'unknown');
});

test('conditional and ambiguous prices never become universal',()=>{
  assert.equal(parsePriceRows('best',[{...best,codigoCondicaoPagamento:5,nomeCondicaoPagamento:'À vista'}],code,storeId)[0].eligibility,'conditional');
  assert.equal(parsePriceRows('best',[{codigoProduto:4026,valorVenda:28.41,valorPromocao:9.99}],code,storeId)[0].eligibility,'unknown');
  const payment=parsePriceRows('payment_condition',[{codigoFilial:2,produto:{codigoProduto:4026},valorVenda:28.41,valorPromocao:9.99,condicoesPagamento:[{codigo:5,nome:'À vista'}],diasSemana:[]}],code,storeId)[0];
  assert.equal(payment.eligibility,'conditional');
  assert.equal(payment.payment_conditions[0].codigo,5);
  const flyer=parsePriceRows('flyer',[{codigoEncarte:7,produtosEncarte:{codigoProduto:4026,quantidadeProduto:2,valorPromocao:9.99}}],code,storeId)[0];
  assert.equal(flyer.minimum_quantity,2);
  assert.equal(flyer.eligibility,'conditional');
});

test('mismatch, invalid price and unknown store fail closed',()=>{
  assert.throws(()=>parsePriceRows('product',[{...base,codigo:4027}],code,storeId),/unexpected_price_identity/);
  assert.throws(()=>parsePriceRows('best',[{...best,valorPromocao:null}],code,storeId),/invalid_price/);
  assert.throws(()=>parsePriceRows('payment_condition',[{codigoFilial:3,produto:{codigoProduto:4026},valorVenda:28.41,valorPromocao:9.99}],code,storeId),/wrong_store/);
  assert.throws(()=>parsePriceRows('product',[],code,storeId),/missing_product_price/);
});

test('every scoped endpoint uses exact reduced code and small pages',async()=>{
  const paths=[];
  const settings={enabled:true,baseUrl:'https://example.invalid/sgfpod1',token:'test-token',storeId,
    timeoutMs:25000,retries:0,maxResponseBytes:100000,syncDeadlineMs:120000};
  for(const [source,spec] of Object.entries(PRICE_SOURCES)){
    const fetcher=async url=>{
      paths.push(url);
      assert.equal(url.searchParams.get(spec.filter),code);
      assert.equal(url.searchParams.get('quantidadeRegistros'),'10');
      assert.equal(url.searchParams.get('primeiroRegistro'),'0');
      assert.ok(url.pathname.endsWith('/rest/integracao/'+spec.path));
      assert.equal(url.searchParams.has('removerRestricaoEstoque'),!['product','flyer'].includes(source));
      return Response.json(source==='product'?[base]:[]);
    };
    await fetchPriceSource(settings,source,code,{fetcher});
  }
  assert.equal(paths.length,Object.keys(PRICE_SOURCES).length);
});

test('timeout rejects the source rather than returning partial prices',async()=>{
  const settings={enabled:true,baseUrl:'https://example.invalid/sgfpod1',token:'test-token',storeId,
    timeoutMs:100,retries:0,maxResponseBytes:100000,syncDeadlineMs:1000};
  await assert.rejects(()=>fetchPriceSource(settings,'best',code,{fetcher:()=>Promise.reject(new DOMException('timeout','TimeoutError'))}),/timeout/);
});

test('release preview blocks incomplete runs, unconfirmed offers and promotion removal',()=>{
  const run={id:'run-1',store_id:'2',reduced_code:code,requested_sources:['product','best'],status:'complete',finished_at:new Date().toISOString()};
  const product={...parsePriceRows('product',[base],code,storeId)[0],run_id:run.id};
  const offer={...parsePriceRows('best',[best],code,storeId)[0],run_id:run.id};
  const previous=[{trier_reduced_code:code,external_price_cents:999,external_regular_price_cents:2841}];
  assert.equal(reviewShadowPrices([{...run,status:'failed'}],[product,offer],previous).blocked[0].reason,'incomplete_run');
  assert.equal(reviewShadowPrices([run],[product,offer],previous).blocked[0].reason,'promotion_eligibility_unconfirmed');
  assert.equal(reviewShadowPrices([run],[product],previous).blocked[0].reason,'promotion_removal_unverified');
  assert.equal(reviewShadowPrices([run],[product,offer],previous,{confirmedBestWithoutCondition:true}).blocked[0].reason,'promotion_price_conflict');
  assert.deepEqual(reviewShadowPrices([run],[{...product,ecommerce_price_cents:null},offer],previous,{confirmedBestWithoutCondition:true}).proposed,[{reducedCode:code,price:999,regularPrice:2841}]);
});

test('shadow migration is additive, private, and preserves historical tables',async()=>{
  const db=new PGlite();
  try{
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; create table public.trier_inventory(product_id bigint primary key, external_price_cents bigint); insert into public.trier_inventory values(1,999); create table public.trier_provider_lock(id integer primary key,run_id uuid,lease_until timestamptz); insert into public.trier_provider_lock(id) values(1);');
    const sql=await readFile(new URL('../supabase/migrations/20261214230615_trier_price_shadow.sql',import.meta.url),'utf8');
    await db.exec(sql);
    const run=(await db.query("insert into public.trier_price_runs(store_id,reduced_code,requested_sources,status) values('2','4026',array['product','best'],'running') returning id")).rows[0];
    await db.query("insert into public.trier_price_observations(run_id,store_id,reduced_code,source,offer_key,sale_price_cents,eligibility) values($1,'2','4026','product','0',2841,'unconditional')",[run.id]);
    assert.equal((await db.query('select external_price_cents from public.trier_inventory')).rows[0].external_price_cents,999);
    assert.equal((await db.query('select count(*) n from public.trier_price_observations')).rows[0].n,1);
    const lease=(await db.query('select public.trier_claim_price_shadow() lease')).rows[0].lease;
    assert.ok(lease);
    assert.equal((await db.query('select public.trier_claim_price_shadow() lease')).rows[0].lease,null);
    assert.equal((await db.query('select public.trier_release_price_shadow($1) released',[lease])).rows[0].released,true);
    await db.exec('set role anon');
    await assert.rejects(()=>db.query('select * from public.trier_price_observations'),/permission denied/);
    await db.exec('reset role');
  }finally{await db.close();}
});
