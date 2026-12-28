import { filterProducts, normalize, priceInfo } from './catalog-utils.js';
import { sortCatalogProducts } from './product-order.js';

// Every item is sourced from the published catalog. No invented bestseller data,
// campaigns, supplier logos, product images, or prices are introduced.
export function buildHomeMerchandising(products,categories) {
  const active=products.filter(p=>p.active);
  const used=new Set(active.filter(p=>p.featured).map(p=>p.id));
  const take=(items,limit)=>{const chosen=items.filter(p=>!used.has(p.id)).slice(0,limit);for(const p of chosen)used.add(p.id);return chosen;};
  const rows=[];
  const departments=categories.filter(c=>c.active!==false).map(c=>({name:c.name,items:filterProducts(active,{category:c.name})})).sort((a,b)=>b.items.length-a.items.length);
  for(const department of departments){
    if(department.items.filter(p=>!used.has(p.id)).length<3)continue;
    const items=take(sortCatalogProducts(department.items),8);
    rows.push({id:'department-'+rows.length,category:department.name,items});
  }
  const offers=take(active.filter(p=>priceInfo(p).discount>0).sort((a,b)=>priceInfo(b).discount-priceInfo(a).discount),10);
  if(offers.length)rows.unshift({id:'extra-offers',title:'Mais ofertas para você',items:offers,all:true});
  const remaining=take(sortCatalogProducts(active,'category'),12);
  if(remaining.length)rows.push({id:'discover-products',title:'Explore mais produtos',all:true,items:remaining});
  const subcategories=[];
  for(const c of departments){
    const source=categories.find(item=>item.name===c.name);
    for(const s of source.subcategories||[]){
      if(s.active===false)continue;
      const items=c.items.filter(p=>p.subcategory===s.name);
      if(items.length)subcategories.push({category:c.name,name:s.name,count:items.length,product:items[0]});
    }
  }
  subcategories.sort((a,b)=>b.count-a.count);
  const brandMap=new Map();
  for(const p of active){const brand=String(p.brand||'').trim();if(!brand)continue;const key=normalize(brand);const entry=brandMap.get(key)||{name:brand,count:0};entry.count++;brandMap.set(key,entry);}
  const brands=[...brandMap.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'pt-BR')).slice(0,8);
  return {rows,subcategories:subcategories.slice(0,6),brands};
}
