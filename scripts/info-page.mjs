// Render public information pages using the real storefront shell and matching
// homepage sections, rather than maintaining a duplicate set of store details.
export const infoPages = ['sobre.html','lojas.html','ajuda.html'];
const pageData = {
  'sobre.html': { title:'Sobre a Droga Vida', description:'Conheça a Droga Vida Popular e nossas duas unidades.' },
  'lojas.html': { title:'Nossas farmácias', description:'Consulte endereços, horários e contatos das unidades Solo Sagrado e Residencial Nature 1.' },
  'ajuda.html': { title:'Central de atendimento', description:'Descubra como fazer seu pré-pedido, consultar produtos, combinar entrega ou retirada e falar com a equipe.' }
};
function section(home,id){
  const value=home.match(new RegExp(`<section[^>]* id="${id}"[^>]*>[\\s\\S]*?<\\/section>`))?.[0];
  if(!value)throw Error('Missing information section: '+id);
  return value;
}
const about = `<section class="info-about" aria-labelledby="about-heading"><img src="assets/store-1.webp" alt="Fachada da Droga Vida Popular no Solo Sagrado" width="480" height="360"><div><h2 id="about-heading">Cuidado de verdade, perto de você.</h2><p>Acreditamos que cuidar da saúde deve fazer parte de uma rotina mais simples. Reunimos produtos para seu bem-estar, ofertas selecionadas e uma equipe pronta para ajudar.</p><p>Em nossas duas unidades, você encontra atendimento próximo, do primeiro contato à retirada do pedido.</p><a class="lower-primary" href="lojas.html">Conheça nossas farmácias <i data-icon="arrow"></i></a></div></section>`;
export function renderInfoPage(home,file){
  const page=pageData[file];if(!page)throw Error('Unknown information page');
  const content=file==='sobre.html'?about+section(home,'servicos'):file==='lojas.html'?section(home,'lojas').replace('id="stores-heading">Nossas farmácias','id="stores-heading">Escolha sua unidade'):section(home,'contato').replace('id="help-heading">Central de atendimento','id="help-heading">Atendimento e dúvidas')+section(home,'servicos');
  const main=`<main id="conteudo" class="wrap info-content"><nav class="info-breadcrumb" aria-label="Caminho de navegação"><a href="index.html">Início</a><span aria-hidden="true">›</span><span aria-current="page">${page.title}</span></nav><section class="info-hero"><h1>${page.title}</h1><p>${page.description}</p></section>${content}</main>`;
  return home.replace(/<title>[\s\S]*?<\/title>/,`<title>${page.title} | Droga Vida Popular</title>`)
    .replace(/<meta name="description"[^>]*>/,`<meta name="description" content="${page.description}">`)
    .replace(/<link rel="canonical"[^>]*>/,`<link rel="canonical" href="https://www.drogavidapopular.com.br/${file}">`).replace(/<meta property="og:url"[^>]*>/,`<meta property="og:url" content="https://www.drogavidapopular.com.br/${file}">`)
    .replace(/<link rel="preload" as="image"[^>]*>/,'')
    .replace(/<link rel="stylesheet" href="campaigns\.css[^"]*">/,'')
    .replace(/<script type="module" src="campaigns\.js[^"]*"><\/script>/,'')
    .replace('<body class="home-redesign">','<body class="home-redesign info-page">')
    .replace(/<main id="conteudo">[\s\S]*?<\/main>/,main)
    .replace(/href="#(inicio|ofertas)"/g,(_,anchor)=>`href="index.html#${anchor}"`);
}
export function renderProductFooter(product,home){
  const footer=home.match(/<footer class="site-footer"[\s\S]*?<\/footer>/)?.[0];
  if(!footer)throw Error('Missing shared footer');
  return product.replace(/<footer[\s\S]*?<\/footer>/,footer
    .replace('<button id="privacy" type="button">Política de privacidade</button>','<a href="index.html?politica=privacidade#rodape">Política de privacidade</a>')
    .replace('<button id="terms" type="button">Condições de atendimento</button>','<a href="index.html?politica=condicoes#rodape">Condições de atendimento</a>')
    .replace('<i data-icon="message"></i>',''))
    .replace('</head>','<link rel="stylesheet" href="home-redesign.css?v=20261228-3"></head>');
}
