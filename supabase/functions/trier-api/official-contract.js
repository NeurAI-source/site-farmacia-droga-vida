import { TrierClient, TrierError, moneyToCents } from './integration.js';
const PAGE_SIZE=50;
function currentSaoPauloDate(){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const values=Object.fromEntries(parts.map(part=>[part.type,part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function documentedDate(value){
  if(typeof value!=='string')return null;
  const iso=value.match(/^(\d{4})-(\d{2})-(\d{2})$/),br=value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const year=Number(iso?.[1]??br?.[3]),month=Number(iso?.[2]??br?.[2]),day=Number(iso?.[3]??br?.[1]);
  if(!iso&&!br)return null;
  const date=new Date(Date.UTC(year,month-1,day));
  if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)return null;
  return `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
}
function allDays(days){
  if(!Array.isArray(days)||days.length!==7)return false;
  const normalized=days.map(day=>String(day).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase());
  return new Set(normalized).size===7&&normalized.every(day=>['DOMINGO','DOM','SEGUNDA','SEG','TERCA','TER','QUARTA','QUA','QUINTA','QUI','SEXTA','SEX','SABADO','SAB'].includes(day));
}
function mapConditionDiscount(row,code,storeId,today){
  // This endpoint describes discounts linked to payment conditions. It is safe
  // for a public price only when the provider explicitly returns no conditions,
  // and the branch, product, validity and all-week schedule are verified.
  if(!row||row.codigoFilial==null||String(row.codigoFilial)!==String(Number(storeId)))return null;
  if(!row.produto||String(row.produto.codigoProduto)!==code)return null;
  if(!Array.isArray(row.condicoesPagamento)||row.condicoesPagamento.length!==0)return null;
  const start=documentedDate(row.dataInicio),end=documentedDate(row.dataFim);
  if(!start||!end||today<start||today>end||!allDays(row.diasSemana))return null;
  try{
    const normal=moneyToCents(row.valorVenda,'decimal'),sale=moneyToCents(row.valorPromocao,'decimal');
    return normal>sale&&sale>0?{normal,sale,regular:row.valorVenda,price:row.valorPromocao}:null;
  }catch{return null;}
}
function requestDiscountPage(settings,fetcher,sleep,deadline,{code,targeted,offset,pageSize=PAGE_SIZE,alternate=false}){
  const contract={request(){
    const route=alternate
      ?'/rest/integracao/produto/desconto/condicao-pagamento/obter-v1'
      :'/rest/integracao/produto/desconto/melhor/'+(targeted?'obter-v1':'obter-todos-v1');
    const url=new URL(settings.baseUrl.replace(/\/$/,'')+route);
    if(targeted){
      url.searchParams.set('codigoProduto',code);
      if(alternate){url.searchParams.set('dataReferencia',currentSaoPauloDate());url.searchParams.set('somenteAtivos','true');}
      else url.searchParams.set('considerarTodasCondicoesPagamento','false');
    }
    url.searchParams.set('removerRestricaoEstoque','true');
    url.searchParams.set('primeiroRegistro',String(offset));
    url.searchParams.set('quantidadeRegistros',String(pageSize));
    return {url:url.href,headers:{Authorization:`Bearer ${settings.token}`,Accept:'application/json'}};
  },decode(payload){if(!Array.isArray(payload)||payload.length>pageSize)throw Error();return payload;}};
  return new TrierClient({...settings,maxProducts:pageSize,timeoutMs:Math.max(settings.timeoutMs,25000),retries:targeted?0:Math.min(settings.retries,1)},contract,fetcher,sleep).products({deadline});
}
// The documented bulk endpoint avoids one request per item. Complete the scan
// before applying anything; partial/failed scans never advertise a discount.
async function loadDiscounts(settings, fetcher, sleep, deadline, selected, targeted=false) {
  const discounts=new Map(), seen=new Set(), pageSize=targeted?50:250;
  const scopes=targeted?[...selected]:[null];
  for(const codeFilter of scopes){let conditionEndpoint=false;for(let offset=0;;offset+=pageSize){
    if(targeted&&offset===0)await sleep(300);
    let rows;
    try{rows=conditionEndpoint
      ?await requestDiscountPage(settings,fetcher,sleep,deadline,{code:codeFilter,targeted,offset,pageSize,alternate:true})
      :await requestDiscountPage(settings,fetcher,sleep,deadline,{code:codeFilter,targeted,offset,pageSize});}
    catch(error){
      if(!targeted||offset!==0||!(error instanceof TrierError)||error.code!=='timeout')throw error;
      rows=await requestDiscountPage(settings,fetcher,sleep,deadline,{code:codeFilter,targeted,offset,pageSize,alternate:true});
      conditionEndpoint=true;
    }
    if(offset+rows.length>20000)throw new TrierError('too_many_discounts');
    for(const row of rows){
      if(conditionEndpoint){
        const code=String(row?.produto?.codigoProduto??'');
        if(code!==codeFilter)throw new TrierError('unexpected_discount_identity');
        if(seen.has(code)){discounts.set(code,null);continue;}
        seen.add(code);discounts.set(code,mapConditionDiscount(row,code,settings.storeId,currentSaoPauloDate()));
        continue;
      }
      if(!Number.isSafeInteger(row.codigoProduto))throw new TrierError('unexpected_schema');
      const code=String(row.codigoProduto);if(targeted&&code!==codeFilter)throw new TrierError('unexpected_discount_identity');if(!selected.has(code))continue;
      if(seen.has(code)){discounts.set(code,null);continue;}seen.add(code);
      // A cash/card/partner-specific price must not become a universal offer.
      if(!Object.hasOwn(row,'codigoCondicaoPagamento')||!Object.hasOwn(row,'nomeCondicaoPagamento')||row.codigoCondicaoPagamento!=null||row.nomeCondicaoPagamento!=null){discounts.set(code,null);continue;}
      try{const normal=moneyToCents(row.valorVenda,'decimal'),sale=moneyToCents(row.valorPromocao,'decimal');
        discounts.set(code,normal>sale&&sale>0?{normal,sale,regular:row.valorVenda,price:row.valorPromocao}:null);
      }catch{discounts.set(code,null);}
    }
    if(rows.length<pageSize)break;
  }}
  return discounts;
}
// Trier SGF LTS OpenAPI: /rest + documented paths. Array
// filters use form/explode (repeated codigo), not comma-separated codes.
export function createOfficialContract(codes, deliveryCode = '46295', {targetedDiscounts=false, discountsEnabled=true} = {}) {
  const selected = [...new Set(codes.filter(c => /^\d{1,12}$/.test(String(c))).map(c => String(Number(c))))].filter(c => c !== deliveryCode);
  return {
    async load(settings, fetcher, sleep, deadline) {
      const result = [], seen = new Set();
      for (let batch = 0; batch < selected.length; batch += 30) {
        const chunk = selected.slice(batch, batch + 30);
        for (let offset = 0; ; offset += 50) {
          const contract = {
            request() {
              const url = new URL(settings.baseUrl.replace(/\/$/, '') + '/rest/integracao/produto/obter-v1');
              for (const code of chunk) url.searchParams.append('codigo', code);
              url.searchParams.set('primeiroRegistro', String(offset));
              url.searchParams.set('quantidadeRegistros', '50');
              return { url: url.href, headers: { Authorization: `Bearer ${settings.token}`, Accept: 'application/json' } };
            },
            decode(payload) {
              if (!Array.isArray(payload) || payload.length > 50) throw Error();
              return payload;
            }
          };
          const rows = await new TrierClient(settings, contract, fetcher, sleep).products({deadline});
          for (const p of rows) {
            if (!Number.isSafeInteger(p.codigo) || !chunk.includes(String(p.codigo)) || seen.has(p.codigo)) throw new TrierError('unexpected_schema');
            seen.add(p.codigo);
            if (typeof p.ativo !== 'boolean' || typeof p.integracaoEcommerce !== 'boolean') throw new TrierError('unexpected_schema');
            result.push({ reducedCode: String(p.codigo), ean: /^\d{8,14}$/.test(String(p.codigoBarras)) ? String(p.codigoBarras) : undefined,
              name: p.nomeEcommerce || p.nome, price: p.valorVendaEcommerce ?? p.valorVenda,
              stockQuantity: p.quantidadeEstoqueEcommerce ?? p.quantidadeEstoque,
              // This storefront accepts WhatsApp pre-orders, not ERP ecommerce
              // sales. Ecommerce opt-in is independent of active stock; the
              // mapper still blocks inactive products and non-positive balances.
              status: p.ativo ? 'sellable' : 'blocked', storeId: settings.storeId });
          }
          if (result.length > settings.maxProducts) throw new TrierError('too_many_products');
          if (rows.length < 50) break;
        }
      }
      let discounts=new Map(),discountStatus=discountsEnabled?'checked':'not_checked',discountError=null;
      if(discountsEnabled){
        try{discounts=await loadDiscounts(settings,fetcher,sleep,(targetedDiscounts?Math.min(deadline,Date.now()+Math.min(60000,Math.floor((deadline-Date.now())*.75))):Math.min(deadline-25000,Date.now()+65000)),new Set(result.map(p=>p.reducedCode)),targetedDiscounts);}
        catch(error){discountStatus='unavailable';discountError=error instanceof TrierError?error.code:'discount_query_failed';}
      }
      for(const item of result){
        if(!discountsEnabled){item.price=undefined;continue;}
        const offer=discounts.get(item.reducedCode);item.regularPrice=null;
        // Attach the documented regular price even when the current price already
        // equals the promotion. Never apply another percentage or replace a different ecommerce price.
        if(offer){try{const current=moneyToCents(item.price,'decimal');if(current===offer.normal||current===offer.sale){item.price=offer.price;item.regularPrice=offer.regular;}}catch{}}
      }
      Object.defineProperty(result,'discountStatus',{value:discountStatus});
      if(discountError)Object.defineProperty(result,'discountError',{value:discountError});
      return result;
    }
  };
}
export const officialPolicy = { priceUnit: 'decimal', isSellable: status => status === 'sellable' };
