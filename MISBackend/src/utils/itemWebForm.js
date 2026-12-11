// Validation for the website item screen (same sections as the sanjusk.in
// product form). Pure functions: no database access, unit-tested.
//
// The screen saves three things:
// - the MIS Item (name, group, unit, sale rate)           -> Items master
// - its price (base price or quantity slabs, GST)         -> RateCard master
// - website details (photos, description, SEO, status)    -> item_web_profiles

const PRODUCT_TYPES = ["physical", "digital", "hybrid"];
const RENDERERS = ["print", "calendar", "wedding-pdf", "einvite"];
const DISPLAY_KINDS = ["thumbnail", "photo", "mockup", "sample"];
const TEMPLATE_ROLES = ["blank", "front", "back", "page", "png", "svg", "background", "decorative", "logo", "layers"];
const UNITS = ["mm", "cm", "in"];
const DIGITAL_FORMATS = ["pdf", "png", "jpg", "mp4"];
const DELIVERY_METHODS = ["pickup", "courier", "whatsapp", "digital"];
const STATUSES = ["draft", "published", "hidden"];
const BADGES = ["", "NEW", "POPULAR", "HOT", "HOT DEAL"];
const SKU = /^[A-Z0-9][A-Z0-9_-]{0,39}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Only images we uploaded to Cloudinary (or other https images) are accepted.
const HTTPS = /^https:\/\/[^\s"'<>]+$/i;

const text = (value, max) => String(value ?? "").trim().slice(0, max);
const longText = (value, max) => String(value ?? "").replace(/\r\n/g, "\n").trim().slice(0, max);
const numberOrNull = (value) => {
  if (value === "" || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
};
const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const pickMany = (values, allowed) => [...new Set((Array.isArray(values) ? values : []).filter((v) => allowed.includes(v)))];

function slugify(value) {
  return String(value ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "");
}

function safeLink(value, host) {
  const v = text(value, 300);
  if (!v) return "";
  if (!HTTPS.test(v)) return null;
  try {
    const url = new URL(v);
    return host.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Normalise and check the form body. Returns { errors, item, price, profile }.
 * `errors` is a list of [section, message]. Nothing is saved when it is non-empty.
 * strictPublish: false skips the photo/description checks for publishing.
 */
function normalizeItemWebForm(body = {}, { status, strictPublish = true } = {}) {
  const errors = [];
  const fail = (section, message) => errors.push([section, message]);
  const b = body.basic || {};
  const dm = body.displayMedia || {};
  const d = body.design || {};
  const p = body.production || {};
  const s = body.seo || {};
  const finalStatus = pick(status ?? body.status, STATUSES, "draft");
  const publishing = finalStatus === "published";

  // ---- A: basic details --------------------------------------------------
  const item = {
    name: text(b.title, 140),
    groupUuid: text(b.subcategory, 80) || text(b.category, 80),
    unit: text(b.unit, 20) || "Nos",
  };
  if (!item.name) fail("basic", "Add the product name.");
  if (!text(b.category, 80)) fail("basic", "Choose a category.");

  const sku = text(b.sku, 40).toUpperCase();
  if (sku && !SKU.test(sku)) fail("basic", "The product code may use letters, numbers, hyphens and underscores.");

  // ---- pricing -> rate card ----------------------------------------------
  const basePrice = numberOrNull(b.price);
  if (basePrice !== null && !(basePrice >= 0)) fail("basic", "The base price must be a number.");
  const gstPercent = numberOrNull(b.gstPercent);
  if (gstPercent !== null && !(gstPercent >= 0 && gstPercent <= 100)) fail("basic", "GST must be between 0 and 100 per cent.");
  const rawTiers = (Array.isArray(b.quantityPricing) ? b.quantityPricing : [])
    .filter((t) => String(t?.minQty ?? "").trim() !== "" || String(t?.price ?? "").trim() !== "")
    .slice(0, 24);
  const tiers = rawTiers.map((t) => ({ minQty: numberOrNull(t.minQty), maxQty: numberOrNull(t.maxQty), price: numberOrNull(t.price) }));
  if (tiers.some((t) => !(Number.isInteger(t.minQty) && t.minQty >= 1) || !(t.price > 0) || (t.maxQty !== null && !(Number.isInteger(t.maxQty) && t.maxQty >= t.minQty)))) {
    fail("basic", "Each price slab needs a minimum quantity and a price.");
  }
  tiers.sort((x, y) => (x.minQty || 0) - (y.minQty || 0));
  if (tiers.some((t, i) => i > 0 && (tiers[i - 1].maxQty === null || tiers[i - 1].maxQty >= t.minQty))) {
    fail("basic", "Price slabs must not overlap (give each slab except the last a maximum).");
  }
  const price = tiers.length
    ? { pricingType: "slab", unit: item.unit, minQty: tiers[0]?.minQty || 1, gstPercent: gstPercent || 0,
      slabs: tiers.map((t) => ({ minQty: t.minQty, maxQty: t.maxQty || 0, ratePerPiece: t.price, flatPrice: 0 })),
      ratePerPiece: 0, saleRate: Math.min(...tiers.map((t) => t.price || 0)) }
    : basePrice > 0
      ? { pricingType: "per_piece", unit: item.unit, minQty: 1, gstPercent: gstPercent || 0, slabs: [], ratePerPiece: basePrice, saleRate: basePrice }
      : null; // no price: shown as "ask for price" on the website

  const productType = pick(b.productType, PRODUCT_TYPES, "physical");
  const description = longText(b.description, 5000);

  // ---- B: display media ---------------------------------------------------
  const images = [];
  for (const raw of (Array.isArray(dm.items) ? dm.items : []).slice(0, 12)) {
    const url = text(raw?.url, 500);
    if (!HTTPS.test(url)) { fail("display", "A photo has an invalid address. Remove it and upload it again."); continue; }
    images.push({ url, publicId: text(raw.publicId, 300), kind: pick(raw.kind, DISPLAY_KINDS, "photo"), alt: text(raw.alt, 160) });
  }
  if (images.filter((i) => i.kind === "thumbnail").length > 1) fail("display", "Choose only one catalogue thumbnail.");
  const youtubeUrl = safeLink(dm.youtubeUrl, /(^|\.)(youtube\.com|youtu\.be)$/i);
  if (youtubeUrl === null) fail("display", "The YouTube link must be a https://youtube.com or https://youtu.be address.");
  const instagramUrl = safeLink(dm.instagramUrl, /(^|\.)instagram\.com$/i);
  if (instagramUrl === null) fail("display", "The Instagram link must be a https://instagram.com address.");

  // ---- C: template media --------------------------------------------------
  const templateMedia = [];
  for (const raw of (Array.isArray(body.templateMedia) ? body.templateMedia : []).slice(0, 40)) {
    const url = text(raw?.url, 500);
    if (!HTTPS.test(url)) { fail("template", "A template file has an invalid address. Remove it and upload it again."); continue; }
    const role = pick(raw.role, TEMPLATE_ROLES, "blank");
    const page = role === "page" ? Math.max(1, Math.min(99, Math.trunc(Number(raw.page)) || 1)) : null;
    templateMedia.push({ url, publicId: text(raw.publicId, 300), name: text(raw.name, 160), role, page });
  }

  // ---- D: design configuration -------------------------------------------
  const design = {
    unit: pick(d.unit, UNITS, "in"),
    width: numberOrNull(d.width),
    height: numberOrNull(d.height),
    pages: Math.max(1, Math.min(48, Math.trunc(Number(d.pages)) || 1)),
  };
  if ((design.width === null) !== (design.height === null)) fail("design", "Give both design width and height.");
  if ([design.width, design.height].some((v) => v !== null && !(v > 0 && v <= 10000))) fail("design", "Design width and height must be positive numbers.");

  // ---- E: production ------------------------------------------------------
  const production = {
    unit: pick(p.unit, UNITS, "mm"),
    printWidth: numberOrNull(p.printWidth),
    printHeight: numberOrNull(p.printHeight),
    dpi: Math.trunc(Number(p.dpi)) || 300,
    bleed: Number(p.bleed) || 0,
    safeMargin: Number(p.safeMargin) || 0,
    paperSize: text(p.paperSize, 60),
    paperMaterial: text(p.paperMaterial, 120),
    duplex: pick(p.duplex, ["single", "double"], "single"),
    digitalFormats: pickMany(p.digitalFormats, DIGITAL_FORMATS),
    deliveryMethods: pickMany(p.deliveryMethods, DELIVERY_METHODS),
  };
  if ((production.printWidth === null) !== (production.printHeight === null)) fail("production", "Give both print width and height.");
  if ([production.printWidth, production.printHeight].some((v) => v !== null && !(v > 0 && v <= 100000))) fail("production", "Print width and height must be positive numbers.");
  if (production.dpi < 72 || production.dpi > 1200) fail("production", "DPI must be between 72 and 1200.");
  if (production.bleed < 0 || production.safeMargin < 0) fail("production", "Bleed and safe margin cannot be negative.");
  if (productType !== "physical" && !production.digitalFormats.length) fail("production", "Choose a digital output format.");

  // ---- SEO ----------------------------------------------------------------
  const slug = text(s.slug, 90).toLowerCase() || slugify(item.name);
  if (slug && !SLUG.test(slug)) fail("seo", "The URL slug may use lowercase letters, numbers and single hyphens.");
  const seo = {
    seoTitle: text(s.seoTitle, 70),
    seoDescription: text(s.seoDescription, 170),
    seoKeywords: text(s.seoKeywords, 300),
    slug,
    searchIndexable: s.searchIndexable !== false,
  };

  // ---- F: publishing checks ----------------------------------------------
  // Items that are already on the website keep showing while their photos
  // and description are added, so these checks apply only to new items.
  if (publishing && strictPublish) {
    if (!description) fail("basic", "Add a description before publishing.");
    if (!images.length) fail("display", "Add a product photo, mockup or sample before publishing.");
  }

  const profile = {
    status: finalStatus,
    sku,
    badge: pick(text(b.badge, 20).toUpperCase(), BADGES, ""),
    productType,
    renderer: pick(b.renderer, RENDERERS, "print"),
    description,
    size: text(b.size, 120),
    material: text(b.material, 160),
    customizationDetails: longText(b.customizationDetails, 1000),
    images,
    youtubeUrl: youtubeUrl || "",
    instagramUrl: instagramUrl || "",
    templateMedia,
    design,
    production,
    seo,
  };
  return { errors, item, price, profile };
}

module.exports = {
  normalizeItemWebForm,
  slugify,
  PRODUCT_TYPES, RENDERERS, DISPLAY_KINDS, TEMPLATE_ROLES, UNITS, DIGITAL_FORMATS, DELIVERY_METHODS, STATUSES, BADGES,
};
