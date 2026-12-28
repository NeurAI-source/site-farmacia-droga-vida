// Reuse the exact storefront header, footer and cart/dialog markup on the separate page.
// This keeps the deployed build and the local preview in sync with the home page.
const categoryMain = `<main id="conteudo" class="wrap category-content">
  <nav class="category-breadcrumb" aria-label="Caminho de navegação"><a href="index.html">Início</a><span aria-hidden="true">›</span><span id="category-breadcrumb" aria-current="page">Categoria</span></nav>
  <section class="category-intro" id="category-intro" aria-labelledby="products-title">
    <div><h1 id="products-title" tabindex="-1">Carregando categoria…</h1><p id="category-description">Encontre os produtos desta categoria.</p></div>
    <img id="category-image" alt="" width="256" height="256" hidden>
  </section>
  <section class="catalog category-catalog" id="ofertas" aria-labelledby="products-title">
    <aside class="category-filter-panel" id="category-filter-panel" aria-label="Filtros desta categoria">
      <h2>Filtrar produtos</h2>
      <div class="subfilters" id="subfilters" aria-label="Filtrar por tipo" hidden></div>
      <button type="button" id="category-facets-toggle" class="category-facets-toggle" aria-controls="category-facets" aria-expanded="false">Filtros de marca, preço e ofertas <span aria-hidden="true">+</span></button>
      <div class="category-facets" id="category-facets">
        <label for="category-brand">Marca<select id="category-brand"><option value="">Todas as marcas</option></select></label>
        <label for="category-price">Faixa de preço<select id="category-price"><option value="">Qualquer preço</option></select></label>
        <label class="offer-check"><input id="category-discounts" type="checkbox"> Somente ofertas</label>
      </div>
      <div class="catalog-toolbar"><div class="filters" id="filters" hidden></div><button type="button" id="favorites" class="favorite-filter"><i data-icon="heart"></i><span>Favoritos</span><b id="favorite-count">0</b></button></div>
      <button id="clear-filters" type="button" class="text-button" hidden>Limpar filtros</button>
    </aside>
    <div class="category-results">
      <div class="catalog-meta"><span id="results" role="status" aria-live="polite">Carregando produtos.</span></div>
      <button id="show-all" hidden>Ver todos os produtos</button>
      <div class="product-grid" id="products"></div>
      <button id="load-more" class="button outline" type="button" hidden>Ver mais produtos <i data-icon="plus"></i></button>
      <p class="catalog-disclaimer">Imagens ilustrativas. Preços e estoque sujeitos à confirmação nas lojas. O pedido é concluído com a nossa equipe pelo WhatsApp.</p>
    </div>
  </section>
</main>`;

export function renderCategoryPage(home) {
  if (!/<main id="conteudo">[\s\S]*?<\/main>/.test(home)) throw Error('Storefront main was not found');
  return home
    .replace(/<title>[\s\S]*?<\/title>/, '<title>Categoria | Droga Vida Popular</title>')
    .replace(/<meta name="description"[^>]*>/, '<meta name="description" content="Consulte os produtos da Droga Vida Popular por categoria."><meta name="robots" content="noindex,follow">')
    .replace(/\s*<link rel="canonical"[^>]*>/,'')
    .replace(/\s*<meta property="og:url"[^>]*>/,'')
    .replace(/<link rel="preload" as="image"[^>]*>/,'')
    .replace(/<link rel="stylesheet" href="campaigns\.css[^\"]*">/,'')
    .replace(/<script type="module" src="campaigns\.js[^\"]*"><\/script>/,'')
    .replace('</head>', '<link rel="stylesheet" href="category-page.css?v=20261227-1"></head>')
    .replace('<body class="home-redesign">','<body class="home-redesign category-page">')
    .replace(/<main id="conteudo">[\s\S]*?<\/main>/, categoryMain)
    .replace(/href="#(inicio|sobre|lojas|contato|ofertas)"/g, (_,anchor) => `href="index.html#${anchor}"`);
}
