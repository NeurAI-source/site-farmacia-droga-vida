import {photoCredit} from './photo-credits.js';
import {isShade,variantLabel,variantImage,variantPrompt} from './product-variants.js';
import { stockMarkup, stockState } from './product-stock.js';
import { money, unitPrice, priceHtml } from './catalog-utils.js';
import { categoryHref, categoryPresentation } from './category-navigation.js';
export const productEscape = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const imageUrl = s => /^(https:\/\/|assets\/|\.\.\/assets\/)/.test(String(s||'')) ? String(s) : 'assets/logo.png';
export function productDetailMarkup(p) {
  const esc=productEscape, variants=p.variants||[];
  const department=categoryPresentation(p.category).label;
  const specs=[['Marca',p.brand],['Apresentação',p.detail],['Departamento',department],['Tipo de produto',p.subcategory],['Código',p.shortCode],['Código de barras',p.ean||p.barcode]].filter(([,value])=>value);
  return `<div class="product-page">
    <nav class="product-page-breadcrumb" aria-label="Caminho de navegação"><a href="index.html">Início</a><span aria-hidden="true">›</span><a href="${esc(categoryHref(p.category))}">${esc(department)}</a>${p.subcategory?`<span aria-hidden="true">›</span><a href="${esc(categoryHref(p.category,p.subcategory))}">${esc(p.subcategory)}</a>`:''}<span aria-hidden="true">›</span><span aria-current="page">${esc(p.name)}</span></nav>
    <div class="product-page-grid">
      <div class="product-page-media"><img src="${esc(imageUrl(p.imageUrl))}" alt="${esc(p.name)}" loading="eager"><div data-page-photo-credit>${photoCredit(p)}</div></div>
      <section class="product-page-summary" aria-label="Informações do produto">
        <p class="product-page-brand">${esc(p.brand||p.category)}</p>
        <h1>${esc(p.name)}</h1>
        ${p.detail?`<p class="product-page-presentation">${esc(p.detail)}</p>`:''}
        <p class="product-page-codes">${p.shortCode?`Código: ${esc(p.shortCode)}`:''}${p.shortCode&&p.ean?' · ':''}${p.ean?`EAN: ${esc(p.ean)}`:''}</p>
        <div class="product-page-purchase">
        ${isShade(p)?'<p id="shade-photo-info" class="product-page-warning">Foto geral da linha. Selecione uma tonalidade.</p>':''}<div class="product-page-price" id="product-page-price">${priceHtml(p)}</div>
        ${stockMarkup(p,{selectable:true})}
        <p class="product-page-warning">Preço, disponibilidade e taxa de entrega sujeitos à confirmação com a equipe.</p>
        ${variants.length?`<label class="product-page-variant-label" for="product-page-variant">${isShade(p)?'Escolha a tonalidade':'Escolha o tamanho / apresentação'} <select id="product-page-variant"><option value="">Selecione uma opção</option>${variants.map(v=>`<option value="${esc(v.size)}" ${stockState(p,v.size).known&&!stockState(p,v.size).available?'disabled':''}>${esc(variantLabel(p,v))}${isShade(p)?'':` — ${v.packageQuantity} unidades`} — ${money(unitPrice(p,v.size))}</option>`).join('')}</select></label>`:''}
        <div class="product-page-actions"><button type="button" id="product-page-add">Adicionar ao pré-pedido</button><button type="button" id="product-page-favorite" aria-label="Adicionar aos favoritos">♡ Favoritar</button><button type="button" id="product-page-share">Compartilhar</button></div>
        <p id="product-page-feedback" role="status" aria-live="polite"></p>
        <a class="product-page-view-cart" href="./?prePedido=1">Ver meu pré-pedido →</a>
        </div>
        <div class="product-page-fulfilment">
          <h2>Entrega ou retirada</h2>
          <p>🚚 <strong>Entrega:</strong> prazo e taxa confirmados pelo WhatsApp.</p>
          <p>🏪 <strong>Retirada:</strong> consulte disponibilidade com o atendente.</p>
          <p>📍 Loja 1 — Solo Sagrado | Loja 2 — Residencial Nature 1</p>
        </div>
      </section>
    </div>
    <section class="product-page-details" aria-labelledby="product-specs-heading"><h2 id="product-specs-heading">Ficha do produto</h2><dl class="product-page-specs">${specs.map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl></section>
  </div>`;
}
