// Website item screen: add and edit items in MIS with the same form as the
// sanjusk.in admin "Add product" screen.
//
//   GET  /api/website-items/options        categories (item groups) and units
//   GET  /api/website-items                finished items with website status
//   GET  /api/website-items/:itemUuid      one item as form data
//   POST /api/website-items                create Item (+ RateCard) + website details
//   PUT  /api/website-items/:itemUuid      save website details (and, for items
//                                          created here, name, group and price)
//   POST /api/website-items/uploads        upload a photo or template file to Cloudinary
//
// Safety:
// - Items, RateCard and Itemgroup are only used through their existing models.
//   New items and rate cards are created as new records; existing items are
//   never renamed, regrouped or repriced from here (only their website details
//   are saved). Items created here may be edited here, and their name only
//   while no order or transaction uses it.
// - Website details live in the new item_web_profiles collection.
// - Nothing is ever deleted, except undoing records this same request created
//   when a later step of the same create fails.

const express = require("express");
const { v4: uuid } = require("uuid");
const { requireAuth } = require("../middleware/auth");
const { requireAdmin } = require("../middleware/authorize");
const { createUpload, limitRequestSize, MB } = require("../middleware/uploadLimits");
const Items = require("../repositories/items");
const Itemgroup = require("../repositories/itemgroup");
const RateCard = require("../repositories/rateCard");
const Order = require("../repositories/order");
const Transaction = require("../repositories/transaction");
const ItemWebProfile = require("../repositories/itemWebProfile");
const { normalizeItemWebForm } = require("../utils/itemWebForm");
const logger = require("../utils/logger");

const router = express.Router();
router.use(requireAuth, requireAdmin);

const HIDDEN_GROUP_TYPES = new Set(["raw_materials", "consumables", "outsourced_work"]);
const DEFAULT_UNITS = ["Nos", "Pcs", "Set", "Box", "Pack", "Sqft"];
const WEDDING_CARD_NAME = /^\s*wedding cards?\s*$/i;

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const sameName = (name) => new RegExp(`^\\s*${escapeRegex(String(name).trim())}\\s*$`, "i");
const groupId = (g) => String(g.Item_group_uuid || "").trim() || `name:${g.Item_group}`;
const isPublicItem = (item) => (item.itemType || "finished_item") === "finished_item";
const isWeddingParent = (item) => Boolean(item.weddingCardVariants?.length) || WEDDING_CARD_NAME.test(item.Item_name || "");
const userName = (req) => String(req.user?.userName || req.user?.User_name || "").slice(0, 80);
const fail = (res, status, message, problems) => res.status(status).json({ success: false, message, ...(problems ? { problems } : {}) });

async function loadGroups() {
  const groups = await Itemgroup.find({}, "Item_group_uuid Item_group parentGroup_uuid parentGroup groupType").lean();
  const byName = new Map(groups.map((g) => [String(g.Item_group).trim().toLowerCase(), g]));
  const byId = new Map(groups.map((g) => [groupId(g), g]));
  const parentOf = (g) => (g.parentGroup_uuid && byId.get(String(g.parentGroup_uuid)))
    || (g.parentGroup && byName.get(String(g.parentGroup).trim().toLowerCase())) || null;
  return { groups, byName, byId, parentOf };
}

// Category / subcategory ids for an item's group, as the form shows them.
function placeGroup(groupName, g) {
  const group = g.byName.get(String(groupName || "").trim().toLowerCase());
  if (!group) return { category: "", subcategory: "", groupName: groupName || "" };
  const parent = g.parentOf(group);
  return parent
    ? { category: groupId(parent), subcategory: groupId(group), groupName: group.Item_group }
    : { category: groupId(group), subcategory: "", groupName: group.Item_group };
}

async function findRateCard(item, profile) {
  const select = "-weddingCardVariants";
  if (profile?.rateCardUuid) {
    const own = await RateCard.findOne({ rateCard_uuid: profile.rateCardUuid }).select(select).lean();
    if (own) return own;
  }
  return (await RateCard.findOne({ itemUuid: item.Item_uuid, isActive: { $ne: false } }).select(select).lean())
    || RateCard.findOne({ itemName: sameName(item.Item_name), isActive: { $ne: false } }).select(select).lean();
}

function priceView(card) {
  if (!card || card.isActive === false) return { price: "", gstPercent: "", quantityPricing: [], pricingType: null };
  return {
    pricingType: card.pricingType,
    price: card.pricingType === "per_piece" ? card.ratePerPiece || "" : "",
    ratePerSqft: card.pricingType === "per_sqft" ? card.ratePerSqft : undefined,
    gstPercent: card.gstPercent ?? "",
    quantityPricing: card.pricingType === "slab"
      ? (card.slabs || []).map((s) => ({ minQty: s.minQty ?? "", maxQty: s.maxQty ? s.maxQty : "", price: s.ratePerPiece ?? "" }))
      : [],
  };
}

function toView(item, card, profile, groups) {
  const place = placeGroup(item.Item_group, groups);
  const pv = priceView(card);
  const p = profile || {};
  const editableMaster = Boolean(p.createdWithForm);
  return {
    itemUuid: item.Item_uuid,
    id: item.Item_uuid,
    revision: p.revision || 0,
    // An existing MIS item with no website details yet is already shown on
    // the website, so it starts as published.
    status: p.status || (item.isActive === false ? "hidden" : "published"),
    hasProfile: Boolean(profile),
    editableMaster,
    groupName: place.groupName,
    priceSource: card ? { pricingType: card.pricingType, editable: editableMaster && (!card.rateCard_uuid || card.rateCard_uuid === p.rateCardUuid) } : null,
    basic: {
      title: item.Item_name, sku: p.sku || "", description: p.description ?? item.description ?? "",
      category: place.category, subcategory: place.subcategory, unit: item.unit || "Nos",
      productType: p.productType || "physical", renderer: p.renderer || "print",
      size: p.size || "", material: p.material || "", customizationDetails: p.customizationDetails || "", badge: p.badge || "",
      price: pv.price, gstPercent: pv.gstPercent, quantityPricing: pv.quantityPricing, pricingType: pv.pricingType,
      ratePerSqft: pv.ratePerSqft,
    },
    displayMedia: { items: p.images || [], youtubeUrl: p.youtubeUrl || "", instagramUrl: p.instagramUrl || "" },
    templateMedia: p.templateMedia || [],
    design: p.design || {},
    production: p.production || {},
    seo: p.seo || {},
  };
}

async function slugTaken(slug, itemUuid) {
  if (!slug) return false;
  return Boolean(await ItemWebProfile.exists({ "seo.slug": slug, itemUuid: { $ne: itemUuid } }));
}

async function nameInUse(name) {
  const [order, txn] = await Promise.all([
    Order.exists({ "Items.Item": name }),
    Transaction.collection.findOne({ Item: name }, { projection: { _id: 1 } }),
  ]);
  return Boolean(order || txn);
}

// ---- options ----------------------------------------------------------------
router.get("/options", async (_req, res) => {
  try {
    const g = await loadGroups();
    const visible = g.groups.filter((x) => !HIDDEN_GROUP_TYPES.has(x.groupType) && String(x.Item_group || "").trim());
    const categories = visible.filter((x) => !g.parentOf(x)).map((x) => ({ _id: groupId(x), name: x.Item_group }));
    const subcategories = visible.filter((x) => g.parentOf(x)).map((x) => ({ _id: groupId(x), name: x.Item_group, categoryId: groupId(g.parentOf(x)) }));
    const units = [...new Set([...DEFAULT_UNITS, ...(await Items.distinct("unit")).map((u) => String(u || "").trim()).filter(Boolean)])];
    categories.sort((a, b) => a.name.localeCompare(b.name));
    subcategories.sort((a, b) => a.name.localeCompare(b.name));
    return res.json({ success: true, result: { categories, subcategories, units } });
  } catch (err) {
    logger.error({ err }, "Website items: options failed");
    return fail(res, 500, "Categories could not be loaded.");
  }
});

// ---- list -------------------------------------------------------------------
router.get("/", async (_req, res) => {
  try {
    const [items, profiles, cards] = await Promise.all([
      Items.find({}, "Item_uuid Item_name Item_group itemType isActive unit updatedAt").sort({ Item_name: 1 }).lean(),
      ItemWebProfile.find({}, "itemUuid status images createdWithForm updatedAt").lean(),
      RateCard.find({ isActive: { $ne: false } }, "itemUuid itemName pricingType ratePerPiece ratePerSqft slabs").lean(),
    ]);
    const profileBy = new Map(profiles.map((p) => [p.itemUuid, p]));
    const cardByUuid = new Map(cards.filter((c) => c.itemUuid).map((c) => [c.itemUuid, c]));
    const cardByName = new Map(cards.map((c) => [String(c.itemName).trim().toLowerCase(), c]));
    const result = items
      .filter((i) => i.Item_uuid && isPublicItem(i) && !WEDDING_CARD_NAME.test(i.Item_name || ""))
      .map((i) => {
        const p = profileBy.get(i.Item_uuid);
        const c = cardByUuid.get(i.Item_uuid) || cardByName.get(String(i.Item_name).trim().toLowerCase());
        const from = !c ? null : c.pricingType === "slab"
          ? Math.min(...(c.slabs || []).map((s) => s.ratePerPiece).filter((n) => n > 0)) : c.pricingType === "per_sqft" ? c.ratePerSqft : c.ratePerPiece;
        const thumb = p?.images?.find((m) => m.kind === "thumbnail") || p?.images?.[0];
        return {
          itemUuid: i.Item_uuid, title: i.Item_name, group: i.Item_group, unit: i.unit || "Nos",
          status: p?.status || (i.isActive === false ? "hidden" : "published"),
          hasProfile: Boolean(p), createdWithForm: Boolean(p?.createdWithForm),
          photos: p?.images?.length || 0, thumbnail: thumb?.url || "",
          price: Number.isFinite(from) ? from : null, pricingType: c?.pricingType || null,
          updatedAt: p?.updatedAt || i.updatedAt,
        };
      });
    return res.json({ success: true, result });
  } catch (err) {
    logger.error({ err }, "Website items: list failed");
    return fail(res, 500, "Items could not be loaded.");
  }
});

// ---- one item -----------------------------------------------------------------
router.get("/:itemUuid", async (req, res, next) => {
  if (req.params.itemUuid === "options") return next();
  try {
    const item = await Items.findOne({ Item_uuid: String(req.params.itemUuid) }).select("-weddingCardVariants").lean();
    if (!item) return fail(res, 404, "Item not found.");
    if (isWeddingParent(item)) return fail(res, 409, "Wedding Card designs are managed in the Wedding Card catalogue.");
    const [profile, groups] = await Promise.all([ItemWebProfile.findOne({ itemUuid: item.Item_uuid }).lean(), loadGroups()]);
    const card = await findRateCard(item, profile);
    return res.json({ success: true, result: toView(item, card, profile, groups) });
  } catch (err) {
    logger.error({ err }, "Website items: load failed");
    return fail(res, 500, "This item could not be loaded.");
  }
});

// ---- create -------------------------------------------------------------------
router.post("/", async (req, res) => {
  const { errors, item, price, profile } = normalizeItemWebForm(req.body || {});
  if (errors.length) return fail(res, 400, errors.map((e) => e[1]).join(" "), errors);

  let createdItem = null;
  let createdCard = null;
  try {
    const g = await loadGroups();
    const group = g.byId.get(item.groupUuid);
    if (!group || HIDDEN_GROUP_TYPES.has(group.groupType)) return fail(res, 400, "Choose a valid category.", [["basic", "Choose a valid category."]]);
    if (await Items.exists({ Item_name: sameName(item.name) })) return fail(res, 409, `An item named "${item.name}" already exists. Open it from the item list instead.`);
    if (price && await RateCard.exists({ itemName: sameName(item.name) })) return fail(res, 409, `A rate card named "${item.name}" already exists. Use a different name.`);
    if (await slugTaken(profile.seo.slug)) return fail(res, 409, "Another item already uses this URL slug.", [["seo", "Another item already uses this URL slug."]]);

    const itemUuid = uuid();
    createdItem = await Items.create({
      Item_uuid: itemUuid, Item_name: item.name, Item_group: group.Item_group, itemType: "finished_item",
      unit: item.unit, defaultSaleRate: price?.saleRate || 0, description: profile.description,
    });
    if (price) {
      createdCard = await RateCard.create({
        rateCard_uuid: uuid(), itemName: item.name, category: group.Item_group, itemUuid,
        itemGroupUuid: group.Item_group_uuid || "", pricingType: price.pricingType, unit: price.unit,
        ratePerPiece: price.ratePerPiece, minQty: price.minQty, slabs: price.slabs, gstPercent: price.gstPercent,
        isActive: true, notes: "Created from the website item screen",
      });
    }
    const saved = await ItemWebProfile.create({
      ...profile, itemUuid, createdWithForm: true, rateCardUuid: createdCard?.rateCard_uuid || "",
      revision: 1, createdBy: userName(req), updatedBy: userName(req),
    });
    const groups = await loadGroups();
    return res.status(201).json({ success: true, result: toView(createdItem.toObject(), createdCard?.toObject(), saved.toObject(), groups) });
  } catch (err) {
    // Undo only what this request created, so a failed save leaves nothing half made.
    if (createdCard) await RateCard.deleteOne({ _id: createdCard._id }).catch(() => {});
    if (createdItem) await Items.deleteOne({ _id: createdItem._id }).catch(() => {});
    logger.error({ err }, "Website items: create failed");
    return fail(res, 500, "The item could not be saved. Nothing was changed.");
  }
});

// ---- update -------------------------------------------------------------------
router.put("/:itemUuid", async (req, res) => {
  try {
    const item = await Items.findOne({ Item_uuid: String(req.params.itemUuid) }).lean();
    if (!item) return fail(res, 404, "Item not found.");
    if (isWeddingParent(item)) return fail(res, 409, "Wedding Card designs are managed in the Wedding Card catalogue.");
    const existing = await ItemWebProfile.findOne({ itemUuid: item.Item_uuid }).lean();
    const body = req.body || {};
    if (existing && Number(body.expectedRevision) !== Number(existing.revision)) {
      return fail(res, 409, "Someone else changed this item. Your edits are still on screen; copy anything you need, then reload.");
    }
    const editableMaster = Boolean(existing?.createdWithForm);
    const g = await loadGroups();
    const place = placeGroup(item.Item_group, g);
    // For items made elsewhere in MIS, name, group and price are shown but
    // never changed here.
    const input = editableMaster ? body : {
      ...body, basic: { ...(body.basic || {}), title: item.Item_name, category: place.category || "unchanged", subcategory: place.subcategory, price: "", quantityPricing: [] },
    };
    const { errors, item: next, price, profile } = normalizeItemWebForm(input, { strictPublish: editableMaster });
    if (errors.length) return fail(res, 400, errors.map((e) => e[1]).join(" "), errors);
    if (await slugTaken(profile.seo.slug, item.Item_uuid)) return fail(res, 409, "Another item already uses this URL slug.", [["seo", "Another item already uses this URL slug."]]);

    let rateCardUuid = existing?.rateCardUuid || "";
    if (editableMaster) {
      const group = g.byId.get(next.groupUuid);
      if (!group || HIDDEN_GROUP_TYPES.has(group.groupType)) return fail(res, 400, "Choose a valid category.", [["basic", "Choose a valid category."]]);
      const renamed = next.name !== item.Item_name;
      if (renamed) {
        if (await Items.exists({ Item_name: sameName(next.name), _id: { $ne: item._id } })) return fail(res, 409, `An item named "${next.name}" already exists.`);
        if (await nameInUse(item.Item_name)) return fail(res, 409, "This item is already used in orders, so its name cannot change here.");
      }
      const ownCard = rateCardUuid ? await RateCard.findOne({ rateCard_uuid: rateCardUuid }).select("-weddingCardVariants").lean() : null;
      if (price && !ownCard && await RateCard.exists({ itemName: sameName(next.name) })) {
        return fail(res, 409, `A rate card named "${next.name}" already exists. Change the price in Rate Card Master.`);
      }
      await Items.updateOne({ _id: item._id }, { $set: {
        Item_name: next.name, Item_group: group.Item_group, unit: next.unit,
        defaultSaleRate: price?.saleRate || 0, description: profile.description,
      } });
      const cardFields = price ? {
        itemName: next.name, category: group.Item_group, itemUuid: item.Item_uuid, itemGroupUuid: group.Item_group_uuid || "",
        pricingType: price.pricingType, unit: price.unit, ratePerPiece: price.ratePerPiece, minQty: price.minQty,
        slabs: price.slabs, gstPercent: price.gstPercent, isActive: true,
      } : null;
      if (ownCard) {
        // No price any more: switch the card off (the website then shows "ask for price").
        await RateCard.updateOne({ _id: ownCard._id }, { $set: cardFields || { itemName: next.name, category: group.Item_group, isActive: false } });
      } else if (cardFields) {
        rateCardUuid = (await RateCard.create({ ...cardFields, rateCard_uuid: uuid(), notes: "Created from the website item screen" })).rateCard_uuid;
      }
    }

    const fields = { ...profile, rateCardUuid, updatedBy: userName(req) };
    let saved;
    if (existing) {
      saved = await ItemWebProfile.findOneAndUpdate(
        { _id: existing._id, revision: existing.revision },
        { $set: fields, $inc: { revision: 1 } },
        { new: true }
      ).lean();
      if (!saved) return fail(res, 409, "Someone else changed this item. Reload to see their changes.");
    } else {
      saved = (await ItemWebProfile.create({ ...fields, itemUuid: item.Item_uuid, createdWithForm: false, revision: 1, createdBy: userName(req) })).toObject();
    }
    const fresh = await Items.findOne({ _id: item._id }).select("-weddingCardVariants").lean();
    const card = await findRateCard(fresh, saved);
    return res.json({ success: true, result: toView(fresh, card, saved, await loadGroups()) });
  } catch (err) {
    logger.error({ err }, "Website items: update failed");
    return fail(res, 500, "The item could not be saved.");
  }
});

// ---- uploads ------------------------------------------------------------------
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const uploadFile = createUpload({ maxFileBytes: 8 * MB, maxFiles: 1, allowedMimeTypes: [...IMAGE_TYPES, "image/svg+xml"] });

router.post("/uploads", limitRequestSize(9 * MB), uploadFile.single("file"), async (req, res) => {
  const purpose = req.query.purpose === "template" ? "template" : "display";
  if (!req.file) return fail(res, 400, "Choose a JPEG, PNG or WebP image (max 8 MB).");
  if (purpose === "display" && !IMAGE_TYPES.includes(req.file.mimetype)) return fail(res, 415, "Product photos must be JPEG, PNG or WebP.");
  try {
    // Loaded here so the rest of this screen works where Cloudinary is not configured.
    const cloudinary = require("../utils/cloudinary");
    const result = await new Promise((resolve, reject) => {
      cloudinary.uploader.upload_stream(
        { folder: `misboth/website-items/${purpose}`, resource_type: "image", overwrite: false },
        (err, out) => (err ? reject(err) : resolve(out))
      ).end(req.file.buffer);
    });
    return res.status(201).json({ success: true, result: {
      url: result.secure_url, publicId: result.public_id, name: String(req.file.originalname || "").slice(0, 160), format: result.format,
    } });
  } catch (err) {
    const reason = String(err?.message || "");
    logger.error({ err: reason, httpCode: err?.http_code }, "Website items: upload failed");
    // Account-level problems (disabled cloud, bad keys, missing config) will not
    // go away on retry: say so, so an admin can fix the Cloudinary settings.
    if (/disabled|invalid api_key|api_secret|cloud_name|must supply/i.test(reason)) {
      return fail(res, 503, "Image storage (Cloudinary) is not available: the account is disabled or its keys are wrong. Ask an admin to update the Cloudinary settings on the server.");
    }
    return fail(res, 502, "The file could not be uploaded. Please try again.");
  }
});

module.exports = router;
