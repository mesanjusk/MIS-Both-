const mongoose = require("mongoose");

// Designs of an MIS product. A design is NOT a new item: it belongs to one
// existing Item (by Item_uuid) and carries its own display photos, editable
// templates for the design studio, and private print originals.
//
// A Wedding Card number lives in the Wedding Card item's weddingCardVariants
// (brand + code). It can have many designs: each names its card in cardRef
// ("M:501"). Apart from those, a card may have one record of its own
// (weddingBrand + weddingCode) with extra photos and its show/hide status. The
// price stays with the card; nothing here prices anything.
//
// This is a NEW, additive collection (item_designs). It never changes the
// Items, RateCard, Itemgroup or Orders masters. The website reads it
// read-only and only ever copies photos, names and template previews from
// it; print originals are staff-only.

const photoSchema = new mongoose.Schema(
  {
    url: { type: String, required: true, trim: true, maxlength: 500 },
    publicId: { type: String, default: "", trim: true, maxlength: 300 },
    kind: { type: String, enum: ["original", "mockup", "closeup", "photo"], default: "photo" },
    alt: { type: String, default: "", trim: true, maxlength: 160 },
  },
  { _id: false }
);

const fileSchema = new mongoose.Schema(
  {
    url: { type: String, default: "", trim: true, maxlength: 500 },
    publicId: { type: String, default: "", trim: true, maxlength: 300 },
    name: { type: String, default: "", trim: true, maxlength: 160 },
    format: { type: String, default: "", trim: true, maxlength: 20 },
  },
  { _id: false }
);

// A text or photo box the customer fills in on this template.
const fieldSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, trim: true, maxlength: 40 },
    label: { type: String, required: true, trim: true, maxlength: 60 },
    type: { type: String, enum: ["text", "multiline", "date", "photo"], default: "text" },
    sample: { type: String, default: "", maxlength: 300 },
    maxLength: { type: Number, default: 0, min: 0, max: 2000 },
  },
  { _id: false }
);

const templateSchema = new mongoose.Schema(
  {
    templateUuid: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    side: { type: String, enum: ["single", "front", "back", "inside", "page", "other"], default: "single" },
    size: {
      unit: { type: String, enum: ["mm", "cm", "in"], default: "in" },
      width: { type: Number, default: null, min: 0 },
      height: { type: Number, default: null, min: 0 },
    },
    background: { type: fileSchema, default: () => ({}) },
    preview: { type: fileSchema, default: () => ({}) },
    fields: { type: [fieldSchema], default: [] },
    // Box positions and styling from the design studio, stored as-is.
    layout: { type: mongoose.Schema.Types.Mixed, default: null },
    active: { type: Boolean, default: true },
  },
  { _id: false }
);

const ItemDesignSchema = new mongoose.Schema(
  {
    designUuid: { type: String, required: true, trim: true },
    itemUuid: { type: String, required: true, trim: true },
    // A design of one Wedding Card number: "M:501". Empty for every other item.
    cardRef: { type: String, default: "", trim: true, maxlength: 20 },
    // The card's own record, not one of its designs.
    weddingBrand: { type: String, default: "", trim: true },
    weddingCode: { type: String, default: "", trim: true },

    name: { type: String, default: "", trim: true, maxlength: 120 },
    code: { type: String, default: "", trim: true, maxlength: 40 },
    description: { type: String, default: "", maxlength: 2000 },
    tags: { type: [String], default: [] },
    // draft and hidden designs are not shown on sanjusk.in.
    status: { type: String, enum: ["draft", "published", "hidden"], default: "draft" },
    sortOrder: { type: Number, default: 0 },
    // Add-on options (item_options) this design is without.
    optionsOff: { type: [String], default: [] },

    photos: { type: [photoSchema], default: [] },
    templates: { type: [templateSchema], default: [] },
    // High-resolution print files. Stored private in Cloudinary; never public.
    originals: { type: [fileSchema], default: [] },

    revision: { type: Number, default: 1 },
    createdBy: { type: String, default: "" },
    updatedBy: { type: String, default: "" },
  },
  { timestamps: true, collection: "item_designs" }
);

ItemDesignSchema.index({ designUuid: 1 }, { unique: true });
ItemDesignSchema.index({ itemUuid: 1, sortOrder: 1 });
ItemDesignSchema.index({ status: 1 });
ItemDesignSchema.index({ itemUuid: 1, cardRef: 1, sortOrder: 1 });
// One record of its own per Wedding Card (brand + code) at most.
ItemDesignSchema.index(
  { itemUuid: 1, weddingBrand: 1, weddingCode: 1 },
  { unique: true, partialFilterExpression: { weddingCode: { $gt: "" } } }
);

module.exports = mongoose.model("ItemDesign", ItemDesignSchema);
