const mongoose = require("mongoose");
const { weddingCardCatalogFields } = require("./weddingCardCatalogFields");

const ItemsSchema = new mongoose.Schema(
  {
    Item_uuid: { type: String },
    Item_name: { type: String, required: true, trim: true },
    Item_group: { type: String, required: true, trim: true },
    itemType: {
      type: String,
      enum: ["finished_item", "raw_material", "service", "consumable"],
      default: "finished_item",
      index: true,
    },
    unit: { type: String, default: "Nos" },
    stockTracked: { type: Boolean, default: false },
    openingStock: { type: Number, default: 0 },
    reorderLevel: { type: Number, default: 0 },
    defaultPurchaseRate: { type: Number, default: 0 },
    defaultSaleRate: { type: Number, default: 0 },
    executionMode: {
      type: String,
      enum: ["stock", "purchase", "in_house", "vendor", "hybrid"],
      default: "stock",
    },
    preferredVendorUuids: { type: [String], default: [] },
    preferredUserGroups: { type: [String], default: [] },
    preferredUserNames: { type: [String], default: [] },
    description: { type: String, default: "" },
    isActive: { type: Boolean, default: true },
    ...weddingCardCatalogFields(),
  },
  { timestamps: true }
);

ItemsSchema.index({ Item_name: 1 });
ItemsSchema.index({ Item_group: 1 });
ItemsSchema.index({ Item_uuid: 1 });
// itemType already gets an index from `index: true` on its field definition above.
ItemsSchema.index({ isActive: 1 });

module.exports = mongoose.model("Items", ItemsSchema);
