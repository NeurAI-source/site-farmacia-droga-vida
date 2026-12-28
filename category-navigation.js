import { priceInfo } from './catalog-utils.js';
// Category names come from the published catalog. URL parameters never become HTML.
export function categoryHref(name, subcategory = '') {
  if (name === 'Todos') return 'index.html?catalogo=1#ofertas';
  const params = new URLSearchParams({ categoria: name });
  if (subcategory) params.set('subcategoria', subcategory);
  return `categoria.html?${params}`;
}

export function resolveCategoryRoute(search, categories) {
  const params = new URLSearchParams(search);
  const selected = categories.find(c => c.active !== false && c.name === params.get('categoria'));
  if (!selected) return null;
  const subcategory = (selected.subcategories || []).find(s => s.active !== false && s.name === params.get('subcategoria'));
  return { name: selected.name, subcategory: subcategory?.name || '' };
}

const presentations = {
  Medicamentos: { label:'Medicamentos', image:'medicamentos.webp', tone:'medicine' },
  'Perfumaria e Cuidados Pessoais': { label:'Beleza e cuidados', image:'beleza.webp', tone:'beauty' },
  'Área Infantil': { label:'Mamãe e bebê', image:'bebe.webp', tone:'baby' },
  Suplementos: { label:'Vitaminas e suplementos', image:'vitaminas.webp', tone:'vitamins' },
  'Saúde e Bem-estar': { label:'Saúde e bem-estar', image:'bem-estar.webp', tone:'health' }
};

export function categoryPresentation(name) {
  return Object.hasOwn(presentations,name) ? presentations[name] : {label:name,image:'',tone:'default'};
}

export const priceBands = [['','Qualquer preço'],['0-2500','Até R$ 25'],['2501-5000','R$ 25,01 a R$ 50'],['5001-10000','R$ 50,01 a R$ 100'],['10001-','Acima de R$ 100']];
export function filterCategoryFacets(products,{brand='',price='',offers=false}={}) {
  const selected=priceBands.some(([value])=>value===price)&&price;
  const [min,max]=selected?price.split('-').map(v=>v===''?Infinity:Number(v)):[0,Infinity];
  return products.filter(p=>{
    const info=priceInfo(p);
    return (!brand||p.brand===brand)&&info.priceCents>=min&&info.priceCents<=max&&(!offers||info.discount>0);
  });
}
