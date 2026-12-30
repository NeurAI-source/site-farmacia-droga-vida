import { createClient } from '../vendor/supabase.js';
import { config } from '../public-config.js';
import { invokeAdminAction, invokeAdminRequest } from './backend-actions.js';
export const client = config.url && config.key ? createClient(config.url, config.key) : null;
export async function adminAction(action, payload = {}) {
  if(['relational-catalog-write','relational-catalog-batch'].includes(action))return invokeAdminRequest(client,'admin-api?relational-write=1',{body:{action,...payload}});
  return invokeAdminAction(client, action, payload);
}
export async function uploadProductImage(file,relational=false) {
  return invokeAdminRequest(client, 'admin-api?action=upload-product-image'+(relational?'&relational=1':''), {
    body: file, headers: { 'Content-Type': file.type }
  });
}
