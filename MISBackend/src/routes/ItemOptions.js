// Add-on options screen: printing sides, lamination, die cut… priced on top
// of a product's rate card, for every product, whole item groups or chosen
// items: visiting cards, ID cards, sign boards, wedding cards… A finishing
// change is no longer a new item.
//
//   GET  /api/item-options                  all options
//   GET  /api/item-options/scopes           item groups and products to choose from
//   GET  /api/item-options/for-item/:uuid   options that apply to one product
//   GET  /api/item-options/:optionUuid      one option
//   POST /api/item-options                  add an option
//   PUT  /api/item-options/:optionUuid      save an option
//
// Safety:
// - Options live in the new item_options collection. Items, RateCard and
//   Itemgroup are only read, never written.
// - Nothing is deleted: an option or a choice is switched off instead.
// - A Wedding Card number is aimed at as "wedding:M:501" and its whole series as
//   "wedding:M" (utils/optionPricing.js cardRefs). The card's own services
//   (printing, packing, name label) keep their price in the card list.
// - Each choice may carry INTERNAL production details (in-house or vendor,
//   linked MIS service item, preferred vendor, our cost). They are staff-only:
//   the website reads only the selling fields.

const express = require("express");
const { v4: uuid } = require("uuid");
const { requireAuth } = require("../middleware/auth");
const { requireAdmin } = require("../middleware/authorize");
const Items = require("../repositories/items");
const Itemgroup = require("../repositories/itemgroup");
const RateCard = require("../repositories/rateCard");
const VendorMaster = require("../repositories/vendorMaster");
const ItemOption = require("../repositories/itemOption");
const { normalizeOptionForm } = require("../utils/itemOptionForm");
const { cardRefs, optionsForItem } = require("../utils/optionPricing");
const { isWeddingParent, listCards, listSeries, parseCardRef } = require("../utils/weddingCardItems");
const logger = require("../utils/logger");

const router = express.Router();
router.use(requireAuth, requireAdmin);

const HIDDEN_GROUP_TYPES = new Set(["raw_materials", "consumables", "outsourced_work"]);
const userName = (req) => String(req.user?.userName || req.user?.User_name || "").slice(0, 80);
const fail = (res, status, message) => res.status(status).json({ success: false, message });

// Production MIS does not build indexes automatically; these belong only to
// the new item_options collection.
let indexesReady = null;
const ensureIndexes = () => {
  if (!indexesReady) {
    indexesReady = Promise.resolve(ItemOption.createIndexes()).catch((err) => {
      indexesReady = null;
      logger.warn({ err: err?.message }, "Item options: index creation failed");
    });
  }
  return indexesReady;
};

const view = (o) => ({
  optionUuid: o.optionUuid, name: o.name, help: o.help || "", scope: o.scope, groupNames: o.groupNames || [],
  itemUuids: o.itemUuids || [], excludeItemUuids: o.excludeItemUuids || [], selection: o.selection,
  required: Boolean(o.required), choices: o.choices || [], status: o.status, sortOrder: o.sortOrder || 0,
  revision: o.revision || 1, updatedAt: o.updatedAt, updatedBy: o.updatedBy || "",
});

async function sellableProducts() {
  const [items, groups] = await Promise.all([
    Items.find({ isActive: { $ne: false } }, "Item_uuid Item_name Item_group itemType executionMode weddingCardVariants.brand weddingCardVariants.code weddingCardVariants.isDeleted weddingCardSubcategories").sort({ Item_name: 1 }).lean(),
    Itemgroup.find({}, "Item_group groupType").lean(),
  ]);
  const hiddenGroups = new Set(groups.filter((g) => HIDDEN_GROUP_TYPES.has(g.groupType)).map((g) => String(g.Item_group).trim().toLowerCase()));
  const parent = items.find(isWeddingParent);
  const products = items.filter((i) => i.Item_uuid && (i.itemType || "finished_item") === "finished_item"
    && i !== parent && !hiddenGroups.has(String(i.Item_group || "").trim().toLowerCase()));
  // Wedding cards: whole series first, then each card number.
  const cards = parent ? [
    ...listSeries(parent).map((s) => ({ Item_uuid: `wedding:${s.brand}`, Item_name: /cards?$/i.test(s.label) ? `All ${s.label.replace(/s$/i, "")}s` : `All ${s.label} cards`, Item_group: `${s.cards} wedding cards` })),
    ...listCards(parent).map((c) => ({ Item_uuid: `wedding:${c.ref}`, Item_name: c.itemName, Item_group: "Wedding card" })),
  ] : [];
  const groupNames = [...new Set([...products, ...(parent ? [parent] : [])].map((p) => String(p.Item_group || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  // Existing MIS service items (lamination, die cutting…) that a choice can be linked to.
  const services = items.filter((i) => i.Item_uuid && i.itemType === "service");
  return { products: [...cards, ...products], groupNames, services };
}

// ---- list -----------------------------------------------------------------------
// ?itemUuid=&card= also says which options are aimed at that item or card, with
// or without a price, switched on or off: `applies`.
router.get("/", async (req, res) => {
  try {
    await ensureIndexes();
    const [rows, item] = await Promise.all([
      ItemOption.find({}).sort({ sortOrder: 1, name: 1 }).lean(),
      req.query.itemUuid ? Items.findOne({ Item_uuid: String(req.query.itemUuid) }).select("Item_uuid Item_name Item_group").lean() : null,
    ]);
    if (!item) return res.json({ success: true, result: rows.map(view) });
    const wedding = parseCardRef(req.query.card);
    const target = { ...item, refs: wedding ? cardRefs(wedding.brand, wedding.code) : [] };
    const aimed = (o) => optionsForItem([{ ...o, status: "active", choices: o.choices.map((c) => ({ ...c, active: true, priceType: "none", amount: 0 })) }], target, { sizePriced: true }).length > 0
      || (!wedding && isWeddingParent(item) && (o.itemUuids || []).some((id) => String(id).startsWith("wedding:")));
    return res.json({ success: true, result: rows.map((o) => ({ ...view(o), applies: aimed(o) })) });
  } catch (err) {
    logger.error({ err }, "Item options: list failed");
    return fail(res, 500, "Options could not be loaded.");
  }
});

router.get("/scopes", async (_req, res) => {
  try {
    const [{ products, groupNames, services }, vendors] = await Promise.all([
      sellableProducts(),
      VendorMaster.find({ Active: { $ne: false } }, "Vendor_uuid Vendor_name Vendor_type").sort({ Vendor_name: 1 }).lean(),
    ]);
    return res.json({ success: true, result: {
      groups: groupNames,
      products: products.map((p) => ({ itemUuid: p.Item_uuid, title: p.Item_name, group: p.Item_group || "" })),
      services: services.map((p) => ({ itemUuid: p.Item_uuid, title: p.Item_name, executionMode: p.executionMode || "" })),
      vendors: vendors.filter((v) => v.Vendor_uuid).map((v) => ({ vendorUuid: v.Vendor_uuid, name: v.Vendor_name, type: v.Vendor_type || "" })),
    } });
  } catch (err) {
    logger.error({ err }, "Item options: scopes failed");
    return fail(res, 500, "Products could not be loaded.");
  }
});

router.get("/for-item/:itemUuid", async (req, res) => {
  try {
    const item = await Items.findOne({ Item_uuid: String(req.params.itemUuid) }).select("Item_uuid Item_name Item_group").lean();
    if (!item) return fail(res, 404, "Product not found.");
    const wedding = parseCardRef(req.query.card);
    if (wedding) item.refs = cardRefs(wedding.brand, wedding.code);
    const [all, card] = await Promise.all([
      ItemOption.find({ status: "active" }).lean(),
      RateCard.findOne({ itemUuid: item.Item_uuid, isActive: { $ne: false } }).select("pricingType").lean(),
    ]);
    const sizePriced = card?.pricingType === "per_sqft";
    return res.json({ success: true, result: { sizePriced, options: optionsForItem(all, item, { sizePriced }).map(view) } });
  } catch (err) {
    logger.error({ err }, "Item options: for-item failed");
    return fail(res, 500, "Options could not be loaded.");
  }
});

router.get("/:optionUuid", async (req, res) => {
  try {
    const o = await ItemOption.findOne({ optionUuid: String(req.params.optionUuid) }).lean();
    if (!o) return fail(res, 404, "Option not found.");
    return res.json({ success: true, result: view(o) });
  } catch (err) {
    logger.error({ err }, "Item options: load failed");
    return fail(res, 500, "This option could not be loaded.");
  }
});

// Unknown products or groups are dropped so an option never points at nothing.
async function keepKnown(option) {
  const { products, groupNames, services } = await sellableProducts();
  const ids = new Set(products.map((p) => p.Item_uuid));
  const serviceIds = new Set(services.map((p) => p.Item_uuid));
  const vendorIds = new Set((await VendorMaster.find({}, "Vendor_uuid").lean()).map((v) => v.Vendor_uuid));
  for (const c of option.choices) {
    if (c.production.serviceItemUuid && !serviceIds.has(c.production.serviceItemUuid)) c.production.serviceItemUuid = "";
    if (c.production.vendorUuid && !vendorIds.has(c.production.vendorUuid)) c.production.vendorUuid = "";
  }
  const groups = new Map(groupNames.map((g) => [g.toLowerCase(), g]));
  option.itemUuids = option.itemUuids.filter((id) => ids.has(id));
  option.excludeItemUuids = option.excludeItemUuids.filter((id) => ids.has(id));
  option.groupNames = option.groupNames.map((g) => groups.get(g.toLowerCase())).filter(Boolean);
  if (option.scope === "item" && !option.itemUuids.length) return "Choose at least one product.";
  if (option.scope === "group" && !option.groupNames.length) return "Choose at least one item group.";
  return "";
}

// ---- create ---------------------------------------------------------------------
router.post("/", async (req, res) => {
  const { errors, option } = normalizeOptionForm(req.body || {});
  if (errors.length) return fail(res, 400, errors.join(" "));
  try {
    await ensureIndexes();
    const problem = await keepKnown(option);
    if (problem) return fail(res, 400, problem);
    const saved = await ItemOption.create({ ...option, optionUuid: uuid(), revision: 1, createdBy: userName(req), updatedBy: userName(req) });
    return res.status(201).json({ success: true, result: view(saved.toObject ? saved.toObject() : saved) });
  } catch (err) {
    logger.error({ err }, "Item options: create failed");
    return fail(res, 500, "The option could not be saved.");
  }
});

// ---- save -----------------------------------------------------------------------
router.put("/:optionUuid", async (req, res) => {
  const body = req.body || {};
  const { errors, option } = normalizeOptionForm(body);
  if (errors.length) return fail(res, 400, errors.join(" "));
  try {
    const existing = await ItemOption.findOne({ optionUuid: String(req.params.optionUuid) }).lean();
    if (!existing) return fail(res, 404, "Option not found.");
    if (Number(body.expectedRevision) !== Number(existing.revision)) {
      return fail(res, 409, "Someone else changed this option. Reload to see their changes.");
    }
    // A choice that was saved before is switched off, never dropped, so old
    // website orders can still name it.
    const kept = new Set(option.choices.map((c) => c.choiceUuid));
    for (const old of existing.choices || []) {
      if (!kept.has(old.choiceUuid)) option.choices.push({ ...old, production: { executionMode: "none", serviceItemUuid: "", vendorUuid: "", costType: "none", costAmount: 0, ...(old.production || {}) }, active: false, isDefault: false });
    }
    const problem = await keepKnown(option);
    if (problem) return fail(res, 400, problem);
    const saved = await ItemOption.findOneAndUpdate(
      { _id: existing._id, revision: existing.revision },
      { $set: { ...option, updatedBy: userName(req) }, $inc: { revision: 1 } },
      { new: true }
    ).lean();
    if (!saved) return fail(res, 409, "Someone else changed this option. Reload to see their changes.");
    return res.json({ success: true, result: view(saved) });
  } catch (err) {
    logger.error({ err }, "Item options: save failed");
    return fail(res, 500, "The option could not be saved.");
  }
});

module.exports = router;
