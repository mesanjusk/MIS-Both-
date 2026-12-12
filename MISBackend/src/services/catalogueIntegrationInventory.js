'use strict';

// Read-only inventory for the SanjuSK website integration (phase 0).
//
// It answers the questions the integration plan needs before any migration is
// written: are category / item / customer UUIDs present and unique, do items
// point at real item groups, which wedding-card copy holds the designs, how
// close embedded catalogues are to MongoDB's 16 MB document limit, and what the
// mobile-number formats look like.
//
// Safety: only find / countDocuments / estimatedDocumentCount with projections.
// The report holds counts and sizes only. It never contains names, mobile
// numbers, prices, balances or other customer data, so it can be shared.

const { calculateObjectSize } = require('mongoose').mongo.BSON;

const MONGO_DOC_LIMIT = 16 * 1024 * 1024;
const blank = (value) => value == null || String(value).trim() === '';

function duplicateCount(values) {
  const seen = new Map();
  for (const value of values) seen.set(value, (seen.get(value) || 0) + 1);
  let keys = 0;
  let rows = 0;
  for (const count of seen.values()) {
    if (count > 1) { keys += 1; rows += count; }
  }
  return { keysUsedMoreThanOnce: keys, rowsSharingAKey: rows };
}

function uuidReport(rows, field) {
  const present = rows.map((row) => row[field]).filter((value) => !blank(value)).map((value) => String(value).trim());
  return { missing: rows.length - present.length, ...duplicateCount(present) };
}

// Classifies how a stored mobile number is written, without keeping the number.
function mobileFormat(value) {
  if (blank(value)) return 'missing';
  const raw = String(value).trim();
  const digits = raw.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(raw)) return 'ten_digit_indian';
  if (/^\+91[6-9]\d{9}$/.test(raw)) return 'plus91_e164';
  if (/^91[6-9]\d{9}$/.test(raw)) return 'ninety_one_prefix';
  if (/^0[6-9]\d{9}$/.test(raw)) return 'zero_prefix';
  if (digits.length === 10 && /^[6-9]/.test(digits)) return 'ten_digit_with_spaces_or_symbols';
  if (raw.startsWith('+') && digits.length >= 8 && digits.length <= 15) return 'other_international';
  return 'unrecognised';
}

// The Indian ten-digit number a stored value most likely means, or '' if unclear.
function indianMobileKey(value) {
  if (blank(value)) return '';
  const digits = String(value).replace(/\D/g, '');
  const ten = digits.length === 12 && digits.startsWith('91') ? digits.slice(2)
    : digits.length === 11 && digits.startsWith('0') ? digits.slice(1)
      : digits;
  return /^[6-9]\d{9}$/.test(ten) ? ten : '';
}

function tally(values) {
  const counts = {};
  for (const value of values) counts[value] = (counts[value] || 0) + 1;
  return counts;
}

function weddingCardReport(rows) {
  let variants = 0;
  let deleted = 0;
  let withoutImage = 0;
  const keys = [];
  const subcategories = new Set();
  let largestBytes = 0;
  for (const row of rows) {
    largestBytes = Math.max(largestBytes, calculateObjectSize(row));
    for (const sub of row.weddingCardSubcategories || []) subcategories.add(String(sub.code || ''));
    for (const variant of row.weddingCardVariants || []) {
      variants += 1;
      if (variant.isDeleted) deleted += 1;
      if (!(variant.images || []).length && blank(variant.imageUrl)) withoutImage += 1;
      keys.push(`${row._id}:${variant.brand}:${variant.code}`);
    }
  }
  return {
    documentsWithVariants: rows.filter((row) => (row.weddingCardVariants || []).length).length,
    variants,
    archivedVariants: deleted,
    variantsWithoutImage: withoutImage,
    duplicateBrandCodeWithinADocument: duplicateCount(keys).keysUsedMoreThanOnce,
    subcategoryCodes: subcategories.size,
    largestDocumentBytes: largestBytes,
    largestDocumentPercentOfLimit: Math.round((largestBytes / MONGO_DOC_LIMIT) * 1000) / 10,
  };
}

async function readAll(db, name, filter, projection) {
  return db.collection(name).find(filter, { projection }).toArray();
}

async function inventoryCatalogueIntegration(db) {
  const names = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  const counts = {};
  for (const name of ['itemgroups', 'items', 'ratecards', 'customers', 'orders', 'websiteorders', 'users',
    'transactions', 'accounts', 'productionjobs']) {
    counts[name] = names.has(name) ? await db.collection(name).estimatedDocumentCount() : null;
  }

  const groups = await readAll(db, 'itemgroups', {}, { Item_group_uuid: 1, Item_group: 1, parentGroup_uuid: 1, parentGroup: 1, groupType: 1 });
  const groupUuids = new Set(groups.map((g) => String(g.Item_group_uuid || '').trim()).filter(Boolean));
  const groupNames = new Set(groups.map((g) => String(g.Item_group || '').trim().toLowerCase()).filter(Boolean));

  const items = await readAll(db, 'items', {}, { Item_uuid: 1, Item_group: 1, itemType: 1, isActive: 1 });
  const ratecards = await readAll(db, 'ratecards', {}, { rateCard_uuid: 1, itemUuid: 1, pricingType: 1, isActive: 1 });
  const itemUuids = new Set(items.map((i) => String(i.Item_uuid || '').trim()).filter(Boolean));

  const weddingFilter = { 'weddingCardVariants.0': { $exists: true } };
  const weddingItems = await readAll(db, 'items', weddingFilter, { weddingCardVariants: 1, weddingCardSubcategories: 1 });
  const weddingRateCards = await readAll(db, 'ratecards', weddingFilter, { weddingCardVariants: 1, weddingCardSubcategories: 1 });

  const customers = await readAll(db, 'customers', {}, { Customer_uuid: 1, Mobile_number: 1, PartyRoles: 1, Status: 1 });
  const mobileKeys = customers.map((c) => indianMobileKey(c.Mobile_number)).filter(Boolean);

  const orders = await readAll(db, 'orders', {}, { stage: 1, Order_Number: 1 });

  return {
    generatedAt: new Date().toISOString(),
    database: db.databaseName,
    collectionCounts: counts,
    itemGroups: {
      total: groups.length,
      uuid: uuidReport(groups, 'Item_group_uuid'),
      names: duplicateCount(groups.map((g) => String(g.Item_group || '').trim().toLowerCase())),
      topLevel: groups.filter((g) => blank(g.parentGroup_uuid) && blank(g.parentGroup)).length,
      parentUuidNotFound: groups.filter((g) => !blank(g.parentGroup_uuid) && !groupUuids.has(String(g.parentGroup_uuid).trim())).length,
      byGroupType: tally(groups.map((g) => g.groupType || 'unset')),
    },
    items: {
      total: items.length,
      active: items.filter((i) => i.isActive !== false).length,
      uuid: uuidReport(items, 'Item_uuid'),
      groupNameNotFound: items.filter((i) => !groupNames.has(String(i.Item_group || '').trim().toLowerCase())).length,
      byItemType: tally(items.map((i) => i.itemType || 'unset')),
      activeFinishedItems: items.filter((i) => i.isActive !== false && (i.itemType || 'finished_item') === 'finished_item').length,
    },
    rateCards: {
      total: ratecards.length,
      active: ratecards.filter((r) => r.isActive !== false).length,
      byPricingType: tally(ratecards.map((r) => r.pricingType || 'unset')),
      withoutItemUuid: ratecards.filter((r) => blank(r.itemUuid)).length,
      itemUuidNotFound: ratecards.filter((r) => !blank(r.itemUuid) && !itemUuids.has(String(r.itemUuid).trim())).length,
    },
    weddingCards: {
      inItems: weddingCardReport(weddingItems),
      inRateCards: weddingCardReport(weddingRateCards),
    },
    customers: {
      total: customers.length,
      uuid: uuidReport(customers, 'Customer_uuid'),
      byPartyRole: tally(customers.flatMap((c) => (c.PartyRoles && c.PartyRoles.length ? c.PartyRoles : ['unset']))),
      mobileFormats: tally(customers.map((c) => mobileFormat(c.Mobile_number))),
      sameIndianMobileAfterNormalising: duplicateCount(mobileKeys),
    },
    orders: {
      total: orders.length,
      byStage: tally(orders.map((o) => o.stage || 'unset')),
      highestOrderNumber: orders.reduce((max, o) => Math.max(max, Number(o.Order_Number) || 0), 0),
      orderNumbers: duplicateCount(orders.map((o) => o.Order_Number).filter((n) => n != null)),
    },
  };
}

module.exports = { inventoryCatalogueIntegration, mobileFormat, indianMobileKey, duplicateCount };
