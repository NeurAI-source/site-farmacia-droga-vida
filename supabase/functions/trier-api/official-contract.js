import { TrierClient, TrierError, moneyToCents } from './integration.js';
// The merchant's regular WhatsApp price is the branch's sale price with the
// product discount percentage applied. Keep the calculation in integer cents.
export function regularDiscountPrice(product) {
  const regular=moneyToCents(product.valorVenda,'decimal');
  if(regular<=0)throw new TrierError('invalid_price');
  const raw=product.percentualDesconto ?? 0;
  const match=/^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(String(raw));
  if(!match)throw new TrierError('invalid_product_discount');
  const basisPoints=Number(match[1])*100+Number((match[2]||'').padEnd(2,'0'));
  if(basisPoints<0||basisPoints>=10000)throw new TrierError('invalid_product_discount');
  const sale=Math.floor((regular*(10000-basisPoints)+5000)/10000);
  if(sale<=0)throw new TrierError('invalid_price');
  return {price:sale/100,regularPrice:basisPoints>0&&sale<regular?regular/100:null};
}
// The documented bulk endpoint avoids one request per item. Complete the scan
// before applying anything; partial/failed scans never advertise a discount.
async function loadDiscounts(settings, fetcher, sleep, deadline, selected, targeted=false) {
  const discounts=new Map(), seen=new Set(), pageSize=targeted?50:250;
  const scopes=targeted?[...selected]:[null];
  for(const codeFilter of scopes)for(let offset=0;;offset+=pageSize){
    const contract={request(){const url=new URL(settings.baseUrl.replace(/\/$/,'')+'/rest/integracao/produto/desconto/melhor/'+(targeted?'obter-v1':'obter-todos-v1'));if(targeted){url.searchParams.set('codigoProduto',codeFilter);url.searchParams.set('considerarTodasCondicoesPagamento','false');}url.searchParams.set('removerRestricaoEstoque','true');url.searchParams.set('primeiroRegistro',String(offset));url.searchParams.set('quantidadeRegistros',String(pageSize));return {url:url.href,headers:{Authorization:`Bearer ${settings.token}`,Accept:'application/json'}};},decode(payload){if(!Array.isArray(payload)||payload.length>pageSize)throw Error();return payload;}};
    if(targeted&&offset===0)await sleep(300);
    const rows=await new TrierClient({...settings,maxProducts:pageSize,timeoutMs:targeted?55000:Math.max(settings.timeoutMs,25000),retries:targeted?0:Math.min(settings.retries,1)},contract,fetcher,sleep).products({deadline});
    if(offset+rows.length>20000)throw new TrierError('too_many_discounts');
    for(const row of rows){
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
  }
  return discounts;
}
// Trier SGF LTS OpenAPI: /rest + documented paths. Array
// filters use form/explode (repeated codigo), not comma-separated codes.
export function createOfficialContract(codes, deliveryCode = '46295', {targetedDiscounts=false, discountsEnabled=true, regularDiscounts=false} = {}) {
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
            const regularPricing=regularDiscounts?regularDiscountPrice(p):null;
            result.push({ reducedCode: String(p.codigo), ean: /^\d{8,14}$/.test(String(p.codigoBarras)) ? String(p.codigoBarras) : undefined,
              name: p.nomeEcommerce || p.nome, price: regularPricing?regularPricing.price:p.valorVendaEcommerce ?? p.valorVenda,
              ...(regularPricing?{regularPrice:regularPricing.regularPrice}:{}),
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
      let discounts=new Map(),discountStatus=regularDiscounts||discountsEnabled?'checked':'not_checked',discountError=null;
      if(discountsEnabled&&!regularDiscounts){
        try{discounts=await loadDiscounts(settings,fetcher,sleep,(targetedDiscounts?Math.min(deadline,Date.now()+Math.min(60000,Math.floor((deadline-Date.now())*.75))):Math.min(deadline-25000,Date.now()+65000)),new Set(result.map(p=>p.reducedCode)),targetedDiscounts);}
        catch(error){discountStatus='unavailable';discountError=error instanceof TrierError?error.code:'discount_query_failed';}
      }
      for(const item of result){
        if(regularDiscounts)continue;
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

