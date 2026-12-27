// Options & prices inside an item's details (sizes, GSM, paper, print side,
// lamination… with one price row per allowed mix). One item, never one item
// per size or paper.
//
//   GET  /api/item-prices                     items that have options & prices
//   GET  /api/item-prices/for-item/:itemUuid  one item's table (cost for admins only)
//   PUT  /api/item-prices/for-item/:itemUuid  save it (admins)
//   POST /api/item-prices/parse               read rows pasted from Excel (admins)
//   POST /api/item-prices/choices             options still possible after earlier answers
//   POST /api/item-prices/quote               price one pick for billing / orders
//   GET  /api/item-prices/billing             items and Wedding Card numbers with
//                                             something to choose on a bill line
//   POST /api/item-prices/setup               { itemUuid, card? }: its designs, add-ons
//                                             and card services
//
// Safety:
// - Tables live in the new item_price_tables collection. Items, RateCard,
//   Itemgroup and Orders are only read, never written.
// - The Wedding Card item keeps its own pricing and cannot get a table here.
// - Row cost is internal: only admins receive it.

const express = require("express");
const { v4: uuid } = require("uuid");
const { requireAuth } = require("../middleware/auth");
const { requireAdmin } = require("../middleware/authorize");
const Items = require("../repositories/items");
const ItemPriceTable = require("../repositories/itemPriceTable");
const { normalizeTable, parsePastedTable, choicesFor, quote, publicTable } = require("../utils/itemPriceTable");
const { quoteLine } = require("../utils/lineQuote");
const { normalizePriceChoice } = require("../utils/orderHelpers");
const { lineSetup, listBillingItems, loadLine } = require("../services/lineData");
const { WEDDING_CARD_NAME } = require("../utils/weddingCardItems");
const logger = require("../utils/logger");

const router = express.Router();
router.use(requireAuth);

const SELLABLE_TYPES = new Set(["finished_item", "service"]);
const userName = (req) => String(req.user?.userName || req.user?.User_name || "").slice(0, 80);
const fail = (res, status, message, extra = {}) => res.status(status).json({ success: false, message, ...extra });
const isAdmin = (req) => {
  let ok = false;
  requireAdmin(req, {}, (err) => { ok = !err; });
  return ok;
};

// Production MIS does not build indexes automatically; these belong only to
// the new item_price_tables collection.
let indexesReady = null;
const ensureIndexes = () => {
  if (!indexesReady) {
    indexesReady = Promise.resolve(ItemPriceTable.createIndexes()).catch((err) => {
      indexesReady = null;
      logger.warn({ err: err?.message }, "Item prices: index creation failed");
    });
  }
  return indexesReady;
};

const findItem = (itemUuid) => Items.findOne({ Item_uuid: String(itemUuid) }).select("Item_uuid Item_name Item_group itemType unit isActive").lean();
const itemView = (i) => ({ itemUuid: i.Item_uuid, name: i.Item_name, group: i.Item_group || "", unit: i.unit || "Nos", itemType: i.itemType || "finished_item" });

// ---- list -------------------------------------------------------------------------
router.get("/", async (_req, res) => {
  try {
    await ensureIndexes();
    const rows = await ItemPriceTable.find({ status: "active" }).select("itemUuid itemName mode sizeUnit options rows.rowUuid updatedAt").lean();
    return res.json({ success: true, result: rows.map((t) => ({
      itemUuid: t.itemUuid, itemName: t.itemName || "", mode: t.mode, sizeUnit: t.sizeUnit || "",
      options: (t.options || []).filter((o) => o.ask !== false).map((o) => o.name), rowCount: (t.rows || []).length, updatedAt: t.updatedAt,
    })) });
  } catch (err) {
    logger.error({ err }, "Item prices: list failed");
    return fail(res, 500, "Options and prices could not be loaded.");
  }
});

// ---- bill and order lines: what can be chosen ---------------------------------------
router.get("/billing", async (_req, res) => {
  try {
    return res.json({ success: true, result: await listBillingItems() });
  } catch (err) {
    logger.error({ err }, "Item prices: billing list failed");
    return fail(res, 500, "Designs and add-ons could not be loaded.");
  }
});

router.post("/setup", async (req, res) => {
  try {
    const result = await lineSetup({ itemUuid: req.body?.itemUuid, card: req.body?.card });
    if (!result) return fail(res, 404, "This item was not found.");
    return res.json({ success: true, result });
  } catch (err) {
    logger.error({ err }, "Item prices: line setup failed");
    return fail(res, 500, "Designs and add-ons could not be loaded.");
  }
});

// ---- one item ---------------------------------------------------------------------
router.get("/for-item/:itemUuid", async (req, res) => {
  try {
    const item = await findItem(req.params.itemUuid);
    if (!item) return fail(res, 404, "Item not found.");
    const table = await ItemPriceTable.findOne({ itemUuid: item.Item_uuid }).lean();
    return res.json({ success: true, result: {
      item: itemView(item),
      allowed: !WEDDING_CARD_NAME.test(item.Item_name || "") && SELLABLE_TYPES.has(item.itemType || "finished_item"),
      table: publicTable(table, { withCost: isAdmin(req) }),
    } });
  } catch (err) {
    logger.error({ err }, "Item prices: load failed");
    return fail(res, 500, "Options and prices could not be loaded.");
  }
});

router.put("/for-item/:itemUuid", requireAdmin, async (req, res) => {
  const body = req.body || {};
  const { errors, table } = normalizeTable(body);
  if (errors.length) return fail(res, 400, errors[0], { errors });
  try {
    await ensureIndexes();
    const item = await findItem(req.params.itemUuid);
    if (!item) return fail(res, 404, "Item not found.");
    if (WEDDING_CARD_NAME.test(item.Item_name || "")) return fail(res, 400, "Wedding Cards keep their own prices in Rate Card Master.");
    if (!SELLABLE_TYPES.has(item.itemType || "finished_item")) return fail(res, 400, "Only finished items and services can have options and prices.");
    const existing = await ItemPriceTable.findOne({ itemUuid: item.Item_uuid }).lean();
    const expected = Number(body.expectedRevision) || 0;
    if ((existing?.revision || 0) !== expected) {
      return fail(res, 409, "Someone else changed these prices. Reload to see their changes.");
    }
    if (!existing) {
      const saved = await ItemPriceTable.create({
        ...table, priceTableUuid: uuid(), itemUuid: item.Item_uuid, itemName: item.Item_name,
        revision: 1, createdBy: userName(req), updatedBy: userName(req),
      });
      return res.status(201).json({ success: true, result: publicTable(saved.toObject ? saved.toObject() : saved, { withCost: true }) });
    }
    const saved = await ItemPriceTable.findOneAndUpdate(
      { _id: existing._id, revision: existing.revision },
      { $set: { ...table, itemName: item.Item_name, updatedBy: userName(req) }, $inc: { revision: 1 } },
      { new: true }
    ).lean();
    if (!saved) return fail(res, 409, "Someone else changed these prices. Reload to see their changes.");
    return res.json({ success: true, result: publicTable(saved, { withCost: true }) });
  } catch (err) {
    logger.error({ err }, "Item prices: save failed");
    return fail(res, 500, "Options and prices could not be saved.");
  }
});

// ---- check without saving (Add Item: the item does not exist yet) -------------------
router.post("/check", requireAdmin, (req, res) => {
  const { errors, table } = normalizeTable(req.body || {});
  return res.json({ success: true, result: { errors, rowCount: table?.rows?.length || 0 } });
});

// ---- Excel paste --------------------------------------------------------------------
router.post("/parse", requireAdmin, (req, res) => {
  const pasted = String(req.body?.text || "");
  if (pasted.length > 1_000_000) return fail(res, 400, "That is too much to paste at once.");
  const out = parsePastedTable(pasted, req.body?.mode);
  if (out.error) return fail(res, 400, out.error);
  return res.json({ success: true, result: { table: out.table, errors: out.errors, report: out.report } });
});

// An admin may try an unsaved table from the screen; everyone else uses the saved one.
async function tableFor(req) {
  if (req.body?.table && isAdmin(req)) {
    const { errors, table } = normalizeTable(req.body.table);
    return { table: errors.length && !table.rows.length ? null : table };
  }
  const t = await ItemPriceTable.findOne({ itemUuid: String(req.body?.itemUuid || ""), status: "active" }).lean();
  return { table: t ? publicTable(t) : null };
}

router.post("/choices", async (req, res) => {
  try {
    const { table } = await tableFor(req);
    if (!table) return fail(res, 404, "This item has no options and prices.");
    return res.json({ success: true, result: choicesFor(table, req.body?.values || {}) });
  } catch (err) {
    logger.error({ err }, "Item prices: choices failed");
    return fail(res, 500, "Choices could not be loaded.");
  }
});

router.post("/quote", async (req, res) => {
  try {
    const picks = normalizePriceChoice(req.body) || {};
    if (req.body?.full || picks.card || picks.designUuid || picks.addons || picks.baseRate) {
      const line = await loadLine({ itemUuid: req.body.itemUuid, card: picks.card, designUuid: picks.designUuid });
      if (!line) return fail(res, 404, "This item was not found.");
      const q = quoteLine({ ...line, qty: req.body.qty, choice: picks });
      // Only a price list is fixed for staff; see services/linePriceCheck.js.
      const canChangeRate = isAdmin(req), free = q.base !== "table";
      if (q.error) return fail(res, 400, q.error, { noRow: Boolean(q.noRow), summary: q.summary || "", canChangeRate });
      return res.json({ success: true, result: { ...q, canChangeRate, free } });
    }
    const { table } = await tableFor(req);
    if (!table) return fail(res, 404, "This item has no options and prices.");
    const result = quote(table, req.body || {});
    const canChangeRate = isAdmin(req);
    if (result.error) return fail(res, 400, result.error, { noRow: Boolean(result.noRow), canChangeRate });
    // Billing uses canChangeRate to unlock the rate box; the order routes check it again.
    return res.json({ success: true, result: { ...result, canChangeRate } });
  } catch (err) {
    logger.error({ err }, "Item prices: quote failed");
    return fail(res, 500, "The price could not be worked out.");
  }
});

module.exports = router;
