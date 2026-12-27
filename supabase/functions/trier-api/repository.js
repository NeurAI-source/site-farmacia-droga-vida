// The PostgREST row cap is independent of the number of registered products.
// Use the unique reduced code as a stable cursor and stop only on an empty page.
export async function readInventoryPages(makeQuery, maxRows = 100000) {
  const rows=[],seen=new Set(); let cursor;
  for (;;) {
    let query=makeQuery().not('trier_reduced_code','is',null).order('trier_reduced_code',{ascending:true}).limit(500);
    if (cursor!==undefined) query=query.gt('trier_reduced_code',cursor);
    const {data,error}=await query;
    if(error||!Array.isArray(data))throw Error('database_operation_failed');
    if(!data.length)return rows;
    for(const row of data){
      const code=row.trier_reduced_code;
      if(typeof code!=='string'||!code||seen.has(code))throw Error('invalid_inventory_page');
      seen.add(code);rows.push(row);
      if(rows.length>maxRows)throw Error('inventory_page_limit_exceeded');
    }
    cursor=data.at(-1).trier_reduced_code;
  }
}
export function repository(db, storeId) {
  const checked = result => { if (result.error) throw Error('database_operation_failed'); return result.data; };
  return {
    priceBaseline: async codes=>{
      const unique=[...new Set(codes)],rows=[];
      for(let i=0;i<unique.length;i+=100){
        rows.push(...(checked(await db.from('trier_inventory').select('trier_reduced_code,external_price_cents,external_regular_price_cents').eq('store_id',storeId).in('trier_reduced_code',unique.slice(i,i+100)))||[]));
      }
      return rows;
    },
    claim: async minutes => checked(await db.rpc('trier_claim_sync', {minutes, integrated_store:storeId})),
    apply: async (payload, lease) => checked(await db.rpc('trier_apply_inventory', {payload, run_id:lease})),
    finish: async (summary, lease) => checked(await db.rpc('trier_finish_sync', {result_summary:summary, run_id:lease})),
    claimDiscount: async minutes => checked(await db.rpc('trier_claim_discount_sync', {minutes, integrated_store:storeId})),
    discountBatch: async (cursor, limit) => {
      const read = async after => {
        let query = db.from('trier_inventory').select('trier_reduced_code,external_price_cents,external_regular_price_cents')
          .eq('store_id',storeId).not('trier_reduced_code','is',null).order('trier_reduced_code',{ascending:true}).limit(limit);
        if (after) query = query.gt('trier_reduced_code',after);
        return checked(await query) || [];
      };
      const rows = await read(cursor);
      return rows.length || !cursor ? rows : read(null);
    },
    applyDiscountBatch: async (payloads, lease) => checked(await db.rpc('trier_apply_discount_batch', {payloads, run_id:lease})),
    finishDiscount: async (summary, lease, cursor) => checked(await db.rpc('trier_finish_discount_sync', {result_summary:summary, run_id:lease, next_cursor:cursor})),
  };
}
