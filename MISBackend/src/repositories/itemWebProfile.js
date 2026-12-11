const mongoose = require("mongoose");

// Website details for an MIS Item: photos, description, SEO and show/hide on
// sanjusk.in. One document per Item, linked by Item_uuid.
//
// This is a NEW, additive collection. It never changes the Items, RateCard or
// Itemgroup masters; the item, its group and its price stay in those masters.
// The website reads this collection (read-only) to show photos and text for
// MIS items. Template artwork and production settings are internal and are
// never returned by the website's public catalogue.

const mediaSchema = new mongoose.Schema(
  {
    url: { type: String, required: true, trim: true, maxlength: 500 },
    publicId: { type: String, default: "", trim: true, maxlength: 300 },
    kind: { type: String, enum: ["thumbnail", "photo", "mockup", "sample"], default: "photo" },
    alt: { type: String, default: "", trim: true, maxlength: 160 },
  },
  { _id: false }
);

const templateMediaSchema = new mongoose.Schema(
  {
    url: { type: String, required: true, trim: true, maxlength: 500 },
    publicId: { type: String, default: "", trim: true, maxlength: 300 },
    name: { type: String, default: "", trim: true, maxlength: 160 },
    role: {
      type: String,
      enum: ["blank", "front", "back", "page", "png", "svg", "background", "decorative", "logo", "layers"],
      default: "blank",
    },
    page: { type: Number, default: null },
  },
  { _id: false }
);

const ItemWebProfileSchema = new mongoose.Schema(
  {
    itemUuid: { type: String, required: true, trim: true },
    // draft and hidden items are not shown on sanjusk.in.
    status: { type: String, enum: ["draft", "published", "hidden"], default: "draft" },
    // True only when the Item was created from the website item screen. Only
    // then may that screen change the Item's name, group and price.
    createdWithForm: { type: Boolean, default: false },
    rateCardUuid: { type: String, default: "" },
    revision: { type: Number, default: 1 },

    sku: { type: String, default: "", trim: true, maxlength: 40 },
    badge: { type: String, default: "", trim: true, maxlength: 20 },
    productType: { type: String, enum: ["physical", "digital", "hybrid"], default: "physical" },
    renderer: { type: String, enum: ["print", "calendar", "wedding-pdf", "einvite"], default: "print" },
    description: { type: String, default: "", maxlength: 5000 },
    size: { type: String, default: "", trim: true, maxlength: 120 },
    material: { type: String, default: "", trim: true, maxlength: 160 },
    customizationDetails: { type: String, default: "", maxlength: 1000 },

    images: { type: [mediaSchema], default: [] },
    youtubeUrl: { type: String, default: "", trim: true, maxlength: 300 },
    instagramUrl: { type: String, default: "", trim: true, maxlength: 300 },
    templateMedia: { type: [templateMediaSchema], default: [] },

    design: {
      unit: { type: String, enum: ["mm", "cm", "in"], default: "in" },
      width: { type: Number, default: null },
      height: { type: Number, default: null },
      pages: { type: Number, default: 1 },
    },
    production: {
      unit: { type: String, enum: ["mm", "cm", "in"], default: "mm" },
      printWidth: { type: Number, default: null },
      printHeight: { type: Number, default: null },
      dpi: { type: Number, default: 300 },
      bleed: { type: Number, default: 3 },
      safeMargin: { type: Number, default: 5 },
      paperSize: { type: String, default: "", trim: true, maxlength: 60 },
      paperMaterial: { type: String, default: "", trim: true, maxlength: 120 },
      duplex: { type: String, enum: ["single", "double"], default: "single" },
      digitalFormats: { type: [String], default: [] },
      deliveryMethods: { type: [String], default: [] },
    },
    seo: {
      seoTitle: { type: String, default: "", trim: true, maxlength: 70 },
      seoDescription: { type: String, default: "", trim: true, maxlength: 170 },
      seoKeywords: { type: String, default: "", trim: true, maxlength: 300 },
      slug: { type: String, default: "", trim: true, maxlength: 90 },
      searchIndexable: { type: Boolean, default: true },
    },

    createdBy: { type: String, default: "" },
    updatedBy: { type: String, default: "" },
  },
  { timestamps: true, collection: "item_web_profiles" }
);

ItemWebProfileSchema.index({ itemUuid: 1 }, { unique: true });
ItemWebProfileSchema.index({ "seo.slug": 1 });
ItemWebProfileSchema.index({ status: 1 });

module.exports = mongoose.model("ItemWebProfile", ItemWebProfileSchema);
