// Designs screen: many designs under one MIS product, each with display
// photos, editable templates and private print originals.
//
//   GET  /api/item-designs/products            products that can hold designs
//   GET  /api/item-designs?itemUuid=...        designs of one product (for the
//                                              Wedding Card item: every card
//                                              number, with its count of designs)
//   GET  /api/item-designs?itemUuid=...&card=M:501
//                                              designs of one Wedding Card number
//   GET  /api/item-designs/:designUuid         one design
//   POST /api/item-designs                     add a design to a product, or to
//                                              one card number (cardRef "M:501")
//   PUT  /api/item-designs/:designUuid         save a design
//   PUT  /api/item-designs/order               { itemUuid, card?, order: [designUuid] }
//   POST /api/item-designs/uploads?purpose=    upload a photo, template file or
//                                              private print original
//   GET  /api/item-designs/:designUuid/originals/:index/link
//                                              10-minute link to a print original
//
// Files go to the sanjusk.in Cloudinary account, or to MIS's own account while
// the sanjusk.in keys are not set (utils/designCloudinary.js).
//
// Safety:
// - Designs live in the new item_designs collection. Items, RateCard,
//   Itemgroup and Orders are only read, never written.
// - Wedding Card prices and photos stay in the Wedding Card item; this screen
//   only reads each card's brand, code and photo count.
// - Nothing is ever deleted: a design is hidden instead, and a removed photo
//   is only taken off the design (its Cloudinary file is kept).

const express = require("express");
const { v4: uuid } = require("uuid");
const { requireAuth } = require("../middleware/auth");
const { requireAdmin } = require("../middleware/authorize");
const { createUpload, limitRequestSize, MB } = require("../middleware/uploadLimits");
const Items = require("../repositories/items");
const ItemDesign = require("../repositories/itemDesign");
const { normalizeDesignForm } = require("../utils/itemDesignForm");
const designCloudinary = require("../utils/designCloudinary");
const { WEDDING_CARD_NAME, isWeddingParent, listCards, parseCardRef } = require("../utils/weddingCardItems");
const logger = require("../utils/logger");

const router = express.Router();
router.use(requireAuth, requireAdmin);

const BRAND = /^[A-Z][A-Z0-9_-]{0,11}$/;
const CODE = /^\d{3,5}$/;
const isPublicItem = (item) => (item.itemType || "finished_item") === "finished_item";
const userName = (req) => String(req.user?.userName || req.user?.User_name || "").slice(0, 80);
const fail = (res, status, message, problems) => res.status(status).json({ success: false, message, ...(problems ? { problems } : {}) });

// Production MIS does not build indexes automatically. These belong only to
// the new item_designs collection, so creating them once is safe.
let indexesReady = null;
const ensureIndexes = () => {
  if (!indexesReady) {
    indexesReady = Promise.resolve(ItemDesign.createIndexes()).catch((err) => {
      indexesReady = null;
      logger.warn({ err: err?.message }, "Item designs: index creation failed");
    });
  }
  return indexesReady;
};

async function findWeddingParent() {
  return (await Items.findOne({ Item_name: WEDDING_CARD_NAME }).select("Item_uuid Item_name weddingCardVariants weddingCardSubcategories").lean())
    || Items.findOne({ Item_name: /wedding\s*cards?/i }).select("Item_uuid Item_name weddingCardVariants weddingCardSubcategories").lean();
}

// Only what this screen needs from each card: never its prices.
const weddingCards = (parent) => listCards(parent).map(({ ref, brand, code, title, itemName, variant: v }) => ({
  ref, brand, code, title, itemName,
  cardPhotos: (v.images || []).length || (v.imageUrl ? 1 : 0),
  cardThumbnail: v.images?.[0]?.url || v.imageUrl || "",
}));

// Photos the card already has, so they can become designs without uploading again.
function photosOfCard(parent, ref, own) {
  const v = listCards(parent).find((c) => c.ref === ref)?.variant;
  const all = [...(v?.images?.length ? v.images : v?.imageUrl ? [{ url: v.imageUrl, publicId: v.imagePublicId || "" }] : []), ...(own?.photos || [])];
  return all.filter((p, i) => p?.url && all.findIndex((x) => x.url === p.url) === i).map((p) => ({ url: p.url, publicId: p.publicId || "", alt: p.alt || "" }));
}

function summary(d) {
  const cover = d.photos?.[0]?.url || "";
  return {
    designUuid: d.designUuid, itemUuid: d.itemUuid, name: d.name, code: d.code, status: d.status,
    weddingBrand: d.weddingBrand || "", weddingCode: d.weddingCode || "", cardRef: d.cardRef || "",
    photos: d.photos?.length || 0, templates: (d.templates || []).filter((t) => t.active !== false).length,
    originals: d.originals?.length || 0, thumbnail: cover, sortOrder: d.sortOrder || 0, updatedAt: d.updatedAt,
  };
}

function view(d, extra = {}) {
  return {
    designUuid: d.designUuid, itemUuid: d.itemUuid, weddingBrand: d.weddingBrand || "", weddingCode: d.weddingCode || "", cardRef: d.cardRef || "",
    optionsOff: d.optionsOff || [],
    name: d.name || "", code: d.code || "", description: d.description || "", tags: d.tags || [],
    status: d.status || "draft", sortOrder: d.sortOrder || 0, revision: d.revision || 1,
    photos: d.photos || [], templates: d.templates || [],
    // Print originals: names only. Staff open one through a short-lived link.
    originals: (d.originals || []).map((f) => ({ publicId: f.publicId, name: f.name, format: f.format })),
    updatedAt: d.updatedAt, updatedBy: d.updatedBy || "", ...extra,
  };
}

// Originals keep the url/format saved at upload; the browser only sends names back.
function keepOriginals(incoming, existing = []) {
  const byId = new Map(existing.map((f) => [f.publicId, f]));
  return incoming.map((f) => {
    const old = byId.get(f.publicId);
    if (old) return { ...old, name: f.name || old.name };
    return f;
  });
}

// ---- products -------------------------------------------------------------------
router.get("/products", async (_req, res) => {
  try {
    await ensureIndexes();
    const [items, counts, parent] = await Promise.all([
      Items.find({ isActive: { $ne: false } }, "Item_uuid Item_name Item_group itemType").sort({ Item_name: 1 }).lean(),
      ItemDesign.aggregate([{ $group: { _id: "$itemUuid", designs: { $sum: 1 } } }]),
      findWeddingParent(),
    ]);
    const countBy = new Map(counts.map((c) => [c._id, c]));
    const weddingUuid = parent?.Item_uuid || "";
    const rows = items.filter((i) => i.Item_uuid && isPublicItem(i) && i.Item_uuid !== weddingUuid && !WEDDING_CARD_NAME.test(i.Item_name || ""))
      .map((i) => ({ itemUuid: i.Item_uuid, title: i.Item_name, group: i.Item_group || "", designs: countBy.get(i.Item_uuid)?.designs || 0, wedding: false }));
    if (weddingUuid) {
      const cards = weddingCards(parent);
      const withPhotos = await ItemDesign.find({ itemUuid: weddingUuid, "photos.0": { $exists: true } }, "weddingBrand weddingCode cardRef").lean();
      const has = new Set(withPhotos.map((d) => d.cardRef || `${d.weddingBrand}:${d.weddingCode}`));
      rows.unshift({ itemUuid: weddingUuid, title: parent.Item_name || "Wedding Card", group: "Wedding Card", wedding: true, cards: cards.length,
        designs: withPhotos.filter((d) => d.cardRef).length, needPhotos: cards.filter((c) => !c.cardPhotos && !has.has(c.ref)).length });
    }
    return res.json({ success: true, result: rows });
  } catch (err) {
    logger.error({ err }, "Item designs: products failed");
    return fail(res, 500, "Products could not be loaded.");
  }
});

// ---- list -----------------------------------------------------------------------
router.get("/", async (req, res) => {
  const itemUuid = String(req.query.itemUuid || "").trim();
  if (!itemUuid) return fail(res, 400, "Choose a product.");
  try {
    const item = await Items.findOne({ Item_uuid: itemUuid }).select("Item_uuid Item_name itemType weddingCardVariants weddingCardSubcategories").lean();
    if (!item) return fail(res, 404, "Product not found.");
    const card = req.query.card ? parseCardRef(req.query.card) : null;
    const designs = await ItemDesign.find({ itemUuid }, "-templates.layout -originals").sort({ sortOrder: 1, name: 1 }).lean();
    if (!isWeddingParent(item)) {
      return res.json({ success: true, result: { item: { itemUuid, title: item.Item_name, wedding: false }, designs: designs.map(summary) } });
    }
    const cards = weddingCards(item);
    const byCard = new Map(designs.filter((d) => d.weddingCode).map((d) => [`${d.weddingBrand}:${d.weddingCode}`, d]));
    const themes = new Map();
    for (const d of designs) if (d.cardRef) themes.set(d.cardRef, [...(themes.get(d.cardRef) || []), d]);
    if (req.query.card) {
      const c = card && cards.find((x) => x.brand === card.brand && x.code === card.code);
      if (!c) return fail(res, 404, "This Wedding Card was not found.");
      const own = byCard.get(c.ref);
      return res.json({ success: true, result: {
        item: { itemUuid, title: c.itemName, wedding: false, cardRef: c.ref, cardStatus: own?.status || "" },
        photos: photosOfCard(item, c.ref, own), designs: (themes.get(c.ref) || []).map(summary),
      } });
    }
    // Wedding Card: one row per card number, joined to its own record and its designs.
    const rows = cards.map((c) => {
      const d = byCard.get(c.ref), list = themes.get(c.ref) || [], live = list.filter((t) => t.status === "published" && t.photos?.length);
      const s = d ? summary(d) : { designUuid: "", status: "draft", photos: 0, templates: 0, originals: 0, thumbnail: "" };
      return { ...s, itemUuid, cardRef: c.ref, name: c.title, weddingBrand: c.brand, weddingCode: c.code,
        designs: list.length, liveDesigns: live.length, hidden: d?.status === "hidden",
        cardPhotos: c.cardPhotos, thumbnail: live[0]?.photos[0].url || s.thumbnail || c.cardThumbnail,
        needsPhotos: !s.photos && !c.cardPhotos && !live.length };
    });
    return res.json({ success: true, result: { item: { itemUuid, title: item.Item_name, wedding: true }, designs: rows } });
  } catch (err) {
    logger.error({ err }, "Item designs: list failed");
    return fail(res, 500, "Designs could not be loaded.");
  }
});

// ---- order on the website ---------------------------------------------------------
// The whole list in the order staff want it. Only the position is changed.
router.put("/order", async (req, res) => {
  const itemUuid = String(req.body?.itemUuid || "").trim();
  const card = parseCardRef(req.body?.card);
  const cardRef = card ? `${card.brand}:${card.code}` : { $in: ["", null] };
  const order = Array.isArray(req.body?.order) ? [...new Set(req.body.order.map(String))].slice(0, 2000) : [];
  if (!itemUuid || !order.length) return fail(res, 400, "Choose a product and the order of its designs.");
  try {
    const known = await ItemDesign.countDocuments({ itemUuid, cardRef, designUuid: { $in: order } });
    if (known !== order.length) return fail(res, 409, "The list of designs has changed. Reload it and try again.");
    await ItemDesign.bulkWrite(order.map((designUuid, i) => ({
      updateOne: { filter: { designUuid, itemUuid }, update: { $set: { sortOrder: i } } },
    })), { ordered: false });
    return res.json({ success: true, result: { ordered: order.length } });
  } catch (err) {
    logger.error({ err }, "Item designs: ordering failed");
    return fail(res, 500, "The order could not be saved.");
  }
});

// ---- one design -----------------------------------------------------------------
router.get("/:designUuid", async (req, res, next) => {
  if (req.params.designUuid === "products") return next();
  try {
    const d = await ItemDesign.findOne({ designUuid: String(req.params.designUuid) }).lean();
    if (!d) return fail(res, 404, "Design not found.");
    return res.json({ success: true, result: view(d) });
  } catch (err) {
    logger.error({ err }, "Item designs: load failed");
    return fail(res, 500, "This design could not be loaded.");
  }
});

// Checks shared by create and save. Returns an error message or "".
async function checkDesign(item, design, wedding) {
  if (wedding) {
    if (design.status === "published" && !design.photos.length && !wedding.cardPhotos) {
      return "Add at least one photo before publishing this card.";
    }
    return "";
  }
  if (!design.name) return "Give the design a name.";
  if (design.status === "published" && !design.photos.length) return "Add at least one photo before publishing this design.";
  return "";
}

// ---- create ---------------------------------------------------------------------
router.post("/", async (req, res) => {
  const body = req.body || {};
  const itemUuid = String(body.itemUuid || "").trim();
  const { errors, design } = normalizeDesignForm(body);
  if (errors.length) return fail(res, 400, errors.map((e) => e[1]).join(" "), errors);
  try {
    await ensureIndexes();
    const item = await Items.findOne({ Item_uuid: itemUuid }).select("Item_uuid Item_name itemType isActive weddingCardVariants weddingCardSubcategories").lean();
    if (!item || !isPublicItem(item)) return fail(res, 404, "Product not found.");
    let wedding = null;
    const record = { ...design, designUuid: uuid(), itemUuid, revision: 1, createdBy: userName(req), updatedBy: userName(req) };
    const sameName = { name: new RegExp(`^${design.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") };
    if (isWeddingParent(item) && body.cardRef) {
      const ref = parseCardRef(body.cardRef), card = ref && weddingCards(item).find((c) => c.brand === ref.brand && c.code === ref.code);
      if (!card) return fail(res, 404, "This Wedding Card was not found.");
      if (design.name && await ItemDesign.exists({ itemUuid, cardRef: card.ref, ...sameName })) return fail(res, 409, `${card.itemName} already has a design named "${design.name}".`);
      record.cardRef = card.ref;
    } else if (isWeddingParent(item)) {
      const brand = String(body.weddingBrand || "").toUpperCase();
      const code = String(body.weddingCode || "");
      if (!BRAND.test(brand) || !CODE.test(code)) return fail(res, 400, "Choose a Wedding Card.");
      wedding = weddingCards(item).find((c) => c.brand === brand && c.code === code);
      if (!wedding) return fail(res, 404, "This Wedding Card was not found.");
      if (await ItemDesign.exists({ itemUuid, weddingBrand: brand, weddingCode: code })) {
        return fail(res, 409, "This card already has a design record. Reload the list.");
      }
      Object.assign(record, { weddingBrand: brand, weddingCode: code, name: wedding.title, code });
    } else if (await ItemDesign.exists({ itemUuid, ...sameName })) {
      return fail(res, 409, `This product already has a design named "${design.name}".`);
    }
    const problem = await checkDesign(item, record, wedding);
    if (problem) return fail(res, 400, problem);
    const saved = await ItemDesign.create(record);
    return res.status(201).json({ success: true, result: view(saved.toObject ? saved.toObject() : saved) });
  } catch (err) {
    if (err?.code === 11000) return fail(res, 409, "This design already exists. Reload the list.");
    logger.error({ err }, "Item designs: create failed");
    return fail(res, 500, "The design could not be saved.");
  }
});

// ---- save -----------------------------------------------------------------------
router.put("/:designUuid", async (req, res) => {
  const body = req.body || {};
  const { errors, design } = normalizeDesignForm(body);
  if (errors.length) return fail(res, 400, errors.map((e) => e[1]).join(" "), errors);
  try {
    const existing = await ItemDesign.findOne({ designUuid: String(req.params.designUuid) }).lean();
    if (!existing) return fail(res, 404, "Design not found.");
    if (Number(body.expectedRevision) !== Number(existing.revision)) {
      return fail(res, 409, "Someone else changed this design. Your edits are still on screen; copy anything you need, then reload.");
    }
    const item = await Items.findOne({ Item_uuid: existing.itemUuid }).select("Item_uuid Item_name itemType weddingCardVariants weddingCardSubcategories").lean();
    if (!item) return fail(res, 404, "Product not found.");
    let wedding = null;
    if (existing.weddingCode) {
      wedding = weddingCards(item).find((c) => c.brand === existing.weddingBrand && c.code === existing.weddingCode) || { cardPhotos: 0 };
      // The card's name and code come from the Wedding Card item.
      design.name = existing.name;
      design.code = existing.code;
    }
    const problem = await checkDesign(item, design, wedding);
    if (problem) return fail(res, 400, problem);
    design.originals = keepOriginals(design.originals, existing.originals);
    const saved = await ItemDesign.findOneAndUpdate(
      { _id: existing._id, revision: existing.revision },
      { $set: { ...design, updatedBy: userName(req) }, $inc: { revision: 1 } },
      { new: true }
    ).lean();
    if (!saved) return fail(res, 409, "Someone else changed this design. Reload to see their changes.");
    return res.json({ success: true, result: view(saved) });
  } catch (err) {
    logger.error({ err }, "Item designs: save failed");
    return fail(res, 500, "The design could not be saved.");
  }
});

// ---- uploads --------------------------------------------------------------------
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PURPOSES = {
  photo: { types: IMAGE_TYPES, maxMb: 8, folder: "photos", private: false },
  template: { types: [...IMAGE_TYPES, "image/svg+xml"], maxMb: 15, folder: "templates", private: false },
  original: { types: [...IMAGE_TYPES, "image/svg+xml", "image/tiff", "application/pdf"], maxMb: 25, folder: "originals", private: true },
};
const uploadFile = createUpload({ maxFileBytes: 25 * MB, maxFiles: 1, allowedMimeTypes: PURPOSES.original.types });

router.post("/uploads", limitRequestSize(26 * MB), uploadFile.single("file"), async (req, res) => {
  const purpose = PURPOSES[req.query.purpose] ? req.query.purpose : "photo";
  const rule = PURPOSES[purpose];
  if (!req.file) return fail(res, 400, "Choose a file to upload.");
  if (!rule.types.includes(req.file.mimetype)) {
    return fail(res, 415, purpose === "photo" ? "Photos must be JPEG, PNG or WebP." : "This file type is not accepted here.");
  }
  if (req.file.size > rule.maxMb * MB) return fail(res, 413, `This file is too large. The limit is ${rule.maxMb} MB.`);
  try {
    const result = await designCloudinary.uploadBuffer(req.file.buffer, {
      folder: `sanjusk/designs/${rule.folder}`, resource_type: "image", overwrite: false,
      // Print originals are "authenticated": only a signed link opens them.
      ...(rule.private ? { type: "authenticated" } : {}),
    });
    return res.status(201).json({ success: true, result: {
      url: rule.private ? "" : result.secure_url, publicId: result.public_id,
      name: String(req.file.originalname || "").slice(0, 160), format: result.format || "",
    } });
  } catch (err) {
    if (err?.notConfigured) return fail(res, 503, "Design uploads are not set up yet: the sanjusk.in Cloudinary keys still need to be added to the MIS server.");
    logger.error({ err: err?.message }, "Item designs: upload failed");
    // The account itself is the problem, so trying again will not help.
    if (/disabled|invalid api_key|api_secret|cloud_name|must supply/i.test(String(err?.message || ""))) {
      return fail(res, 503, "Photo storage (Cloudinary) is not available: the account is disabled or its keys are wrong. Ask an admin to update the Cloudinary settings on the MIS server.");
    }
    return fail(res, 502, "The file could not be uploaded. Please try again.");
  }
});

router.get("/:designUuid/originals/:index/link", async (req, res) => {
  const index = Number(req.params.index);
  if (!Number.isSafeInteger(index) || index < 0) return fail(res, 400, "Choose a print file.");
  try {
    const d = await ItemDesign.findOne({ designUuid: String(req.params.designUuid) }, "originals").lean();
    const file = d?.originals?.[index];
    if (!file?.publicId) return fail(res, 404, "Print file not found.");
    const url = designCloudinary.signedUrl(file.publicId, file.format);
    return res.json({ success: true, result: { url, name: file.name } });
  } catch (err) {
    if (err?.notConfigured) return fail(res, 503, "Design files are not set up yet: the sanjusk.in Cloudinary keys still need to be added to the MIS server.");
    logger.error({ err: err?.message }, "Item designs: original link failed");
    return fail(res, 500, "The print file could not be opened.");
  }
});

module.exports = router;
