import { TrierClient, TrierError, moneyToCents } from '../trier-api/integration.js';

// Paths and field names are from the SGF LTS OpenAPI 9.0.0. One reduced code
// per request keeps a slow discount query from invalidating other products.
export const PRICE_SOURCES = Object.freeze({
  product: {path:'produto/obter-v1', filter:'codigo'},
  best: {path:'produto/desconto/melhor/obter-v1', filter:'codigoProduto'},
  payment_condition: {path:'produto/desconto/condicao-pagamento/obter-v1', filter:'codigoProduto'},
  flyer: {path:'produto/desconto/encarte/obter-v1', filter:'codigoProduto'},
  partner: {path:'produto/desconto/parceiro/obter-v1', filter:'codigoProduto'},
  progressive: {path:'produto/desconto/progressivo/obter-v2', filter:'codigoProduto'}
});

const cents = value => value == null ? null : moneyToCents(value,'decimal');
const iso = value => {
  if(value==null||value==='')return null;
  if(typeof value!=='string')throw new TrierError('invalid_provider_date');
  // Do not assign a timezone to a date whose SGF DTO only says "string".
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/.test(value))return null;
  if(!Number.isFinite(Date.parse(value)))throw new TrierError('invalid_provider_date');
  return new Date(value).toISOString();
};
const exactCode = (value, expected) => Number.isSafeInteger(value) && value > 0 && String(value) === expected;
const array = value => value == null ? [] : Array.isArray(value) ? value : (()=>{throw new TrierError('unexpected_schema')})();
const store = (value, expected) => {
  if (value != null && (!Number.isSafeInteger(value) || String(value) !== expected)) throw new TrierError('wrong_store');
};
const price = (value, required = true) => {
  const result = cents(value);
  if ((required && result == null) || (result != null && result <= 0)) throw new TrierError('invalid_price');
  return result;
};
const pair = (sale, regular) => {
  const sale_price_cents=price(sale), regular_price_cents=price(regular);
  if(sale_price_cents>regular_price_cents)throw new TrierError('invalid_promotion');
  return {sale_price_cents,regular_price_cents};
};

export function parsePriceRows(source, rows, code, storeId) {
  if(!PRICE_SOURCES[source] || !Array.isArray(rows))throw new TrierError('unexpected_schema');
  const out=[];
  for(const [index,row] of rows.entries()) {
    if(!row || typeof row!=='object' || Array.isArray(row))throw new TrierError('unexpected_schema');
    const product=source==='product'?row:source==='payment_condition'?row.produto:source==='flyer'?row.produtosEncarte:row;
    const providerCode=source==='product'?row.codigo:product?.codigoProduto;
    if(!exactCode(providerCode,code))throw new TrierError('unexpected_price_identity');
    store(row.codigoFilial,storeId);
    const base={store_id:storeId,reduced_code:code,source,offer_key:String(index),source_reference:null,label:null,
      price_list_type:null,discount_percent:null,
      payment_conditions:[],weekdays:[],minimum_quantity:null,valid_from_raw:null,valid_until_raw:null,valid_from:null,valid_until:null,
      provider_changed_at:iso(row.dataAlteracao),eligibility:'unknown',
      sale_price_cents:null,regular_price_cents:null,ecommerce_price_cents:null};
    if(source==='product') {
      if(rows.length!==1)throw new TrierError('ambiguous_product_price');
      base.sale_price_cents=price(row.valorVenda);
      base.ecommerce_price_cents=price(row.valorVendaEcommerce,false);
      base.price_list_type=row.tipoLista ?? null;
      base.discount_percent=row.percentualDesconto ?? null;
      base.eligibility='unconditional';
    } else if(source==='best') {
      Object.assign(base,pair(row.valorPromocao,row.valorVenda));
      base.payment_conditions=row.codigoCondicaoPagamento==null?[]:[row.codigoCondicaoPagamento];
      base.label=row.nomeCondicaoPagamento ?? null;
      base.discount_percent=row.percentualDesconto ?? null;
      // A null condition in this DTO does not establish applicability to every
      // payment method. Trier/merchant confirmation is needed before release.
      base.eligibility=row.codigoCondicaoPagamento!=null || row.nomeCondicaoPagamento!=null ? 'conditional':'unknown';
    } else if(source==='payment_condition') {
      Object.assign(base,pair(row.valorPromocao,row.valorVenda));
      base.payment_conditions=array(row.condicoesPagamento);
      base.label=row.nomeCampanha ?? null;
      base.discount_percent=row.percentualDesconto ?? null;
      base.weekdays=array(row.diasSemana);
      base.valid_from_raw=row.dataInicio ?? null;base.valid_until_raw=row.dataFim ?? null;
      base.valid_from=iso(row.dataInicio);base.valid_until=iso(row.dataFim);
      base.eligibility='conditional';
    } else if(source==='flyer') {
      base.sale_price_cents=price(product.valorPromocao);
      base.source_reference=row.codigoEncarte==null?null:String(row.codigoEncarte);
      base.label=row.nomeCampanha ?? null;
      base.weekdays=array(row.diasSemana);
      base.minimum_quantity=product.quantidadeProduto ?? null;
      base.valid_from_raw=row.dataInicio ?? null;base.valid_until_raw=row.dataFim ?? null;
      base.valid_from=iso(row.dataInicio);base.valid_until=iso(row.dataFim);
      base.eligibility='conditional';
    } else if(source==='partner') {
      Object.assign(base,pair(row.valorPromocao,row.valorVenda));
      base.payment_conditions=[{partnerCode:row.codigoParceiro}];
      base.source_reference=row.codigoParceiro==null?null:String(row.codigoParceiro);
      base.label=row.nomeParceiro ?? null;
      base.discount_percent=row.percentualDesconto ?? null;
      base.weekdays=array(row.diasSemana);
      base.valid_from_raw=row.dataInicio ?? null;base.valid_until_raw=row.dataFim ?? null;
      base.valid_from=iso(row.dataInicio);base.valid_until=iso(row.dataFim);
      base.eligibility='conditional';
    } else if(source==='progressive') {
      Object.assign(base,pair(row.valorPromocao,row.valorVenda));
      base.label=row.origemDesconto ?? null;
      base.discount_percent=row.percentualDesconto ?? null;
      base.payment_conditions=array(row.condicoesPagamento);
      base.minimum_quantity=row.quantidadeItens ?? null;
      base.valid_from_raw=row.dataInicio ?? null;base.valid_until_raw=row.dataFim ?? null;
      base.valid_from=iso(row.dataInicio);base.valid_until=iso(row.dataFim);
      base.eligibility='conditional';
    }
    out.push(base);
  }
  if(source==='product' && out.length!==1)throw new TrierError('missing_product_price');
  return out;
}

export async function fetchPriceSource(settings, source, code, {fetcher=fetch,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),deadline=Date.now()+120000}={}) {
  const spec=PRICE_SOURCES[source];
  if(!spec || !/^\d{1,12}$/.test(code) || !/^\d{1,12}$/.test(settings.storeId))throw new TrierError('invalid_configuration');
  const pageSize=10, observations=[];
  for(let offset=0;offset<100;offset+=pageSize) {
    const contract={
      request(){
        const url=new URL(settings.baseUrl.replace(/\/$/,'')+'/rest/integracao/'+spec.path);
        url.searchParams.set(spec.filter,code);
        url.searchParams.set('primeiroRegistro',String(offset));
        url.searchParams.set('quantidadeRegistros',String(pageSize));
        if(source!=='product'&&source!=='flyer')url.searchParams.set('removerRestricaoEstoque','true');
        if(source==='best'||source==='progressive')url.searchParams.set('considerarTodasCondicoesPagamento','false');
        return {url:url.href,headers:{Authorization:`Bearer ${settings.token}`,Accept:'application/json'}};
      },
      decode(payload){if(!Array.isArray(payload)||payload.length>pageSize)throw Error();return payload;}
    };
    const rows=await new TrierClient({...settings,
      // A 25 s retry never lets a slow best-discount query finish. The payment
      // condition route took 46 s in a real branch-2 probe, so give best one
      // bounded 55 s attempt instead of two short attempts.
      timeoutMs:source==='best'?55000:25000,
      retries:source==='best'?0:Math.min(settings.retries,1),
      maxProducts:pageSize},contract,fetcher,sleep).products({deadline});
    observations.push(...parsePriceRows(source,rows,code,settings.storeId).map((row,i)=>({...row,offer_key:String(offset+i)})));
    if(rows.length<pageSize)return observations;
  }
  throw new TrierError('too_many_price_rows');
}
