import api from '../../apiClient.js';
import { payload } from './itemPricesModel';

// Options & prices live in MIS item_price_tables, keyed by the item's
// Item_uuid. Nothing here creates or changes an item.

export const errorText = (e, fallback) => e?.response?.data?.errors?.join(' ') || e?.response?.data?.message || fallback;

export async function loadItemPrices(itemUuid) {
  const { data } = await api.get('/api/item-prices/for-item/' + encodeURIComponent(itemUuid), { cache: false });
  return data.result;
}

export async function saveItemPrices(itemUuid, table) {
  const { data } = await api.put('/api/item-prices/for-item/' + encodeURIComponent(itemUuid), payload(table));
  return data.result;
}

/** Check a table without saving it (Add Item, before the item exists). */
export async function checkItemPrices(table) {
  const { data } = await api.post('/api/item-prices/check', payload(table));
  return data.result;
}

export async function parsePasted(text, mode) {
  const { data } = await api.post('/api/item-prices/parse', { text, mode });
  return data.result;
}

/** Try the table on screen (admins) or the saved one: options still possible, then a price. */
export async function tryChoices(body) {
  const { data } = await api.post('/api/item-prices/choices', body, { cache: false });
  return data.result;
}

/** Designs, add-ons and card services of one item or wedding card number. */
export async function loadLineSetup(body) {
  const { data } = await api.post('/api/item-prices/setup', body, { cache: false });
  return data.result;
}

export async function tryQuote(body) {
  const { data } = await api.post('/api/item-prices/quote', body, { cache: false });
  return data.result;
}
