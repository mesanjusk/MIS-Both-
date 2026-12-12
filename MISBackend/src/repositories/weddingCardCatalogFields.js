const mongoose = require("mongoose");

// The Wedding Card catalog: card-number variants (SK (M), SK (K), …) embedded
// under one parent record, plus its subcategory list. Items and RateCard used
// to declare identical copies of these fields. The live catalog is kept on
// the Wedding Card Item (services/weddingCardCatalogSeed.js); RateCard keeps
// the fields only so a catalog still stored on an older rate-card record keeps
// loading until it is moved.
const weddingCardVariantSchema = new mongoose.Schema(
  {
    brand: { type: String, required: true, match: /^[A-Z][A-Z0-9_-]{0,11}$/ },
    code: { type: String, required: true, match: /^\d{3,5}$/ },
    originalPrice: { type: Number, required: true, min: 0 },
    printingCharge: { type: Number, default: 0, min: 0 },
    packingCharge: { type: Number, default: 0, min: 0 },
    designCharge: { type: Number, default: 0, min: 0 },
    nameLabelCharge: { type: Number, default: 0, min: 0 },
    otherCharge: { type: Number, default: 0, min: 0 },
    otherServiceName: { type: String, default: "Other", trim: true, maxlength: 45 },
    markupPercent: { type: Number, default: 10, min: 0, max: 1000 },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    imageUrl: { type: String, default: "" },
    imagePublicId: { type: String, default: "" },
    images: { type: [{
      url: { type: String, required: true },
      publicId: { type: String, required: true },
    }], default: [], validate: {
      validator: (items) => items.length <= 6,
      message: "Maximum 6 images per Wedding Card",
    } },
    notes: { type: String, default: "" },
    isDeleted: { type: Boolean, default: false },
  },
  { _id: false }
);

function weddingCardCatalogFields() {
  return {
    weddingCardVariants: { type: [weddingCardVariantSchema], default: [] },
    weddingCardSubcategories: { type: [{
      code: { type: String, required: true, match: /^[A-Z][A-Z0-9_-]{0,11}$/ },
      label: { type: String, required: true, trim: true, maxlength: 60 },
    }], default: [] },
    weddingCardCatalogInitialized: { type: Boolean, default: false },
  };
}

module.exports = { weddingCardVariantSchema, weddingCardCatalogFields };
