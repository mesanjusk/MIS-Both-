const mongoose = require("mongoose");

// Add-on options for MIS products: printing sides, lamination, die cut,
// rounded corners, eyelets, framing… An option is NOT a new item. It is
// priced on top of the product's rate card (utils/optionPricing.js) and can
// apply to every product, to whole item groups, or to chosen items.
//
// This is a NEW, additive collection (item_options). It never changes the
// Items, RateCard, Itemgroup or Orders masters. The website reads it
// read-only to show the choices and price them.

const choiceSchema = new mongoose.Schema(
  {
    choiceUuid: { type: String, required: true, trim: true },
    label: { type: String, required: true, trim: true, maxlength: 60 },
    priceType: {
      type: String,
      enum: ["none", "per_piece", "per_sqft", "per_running_ft", "flat", "percent"],
      default: "none",
    },
    amount: { type: Number, default: 0, min: 0 },
    isDefault: { type: Boolean, default: false },
    active: { type: Boolean, default: true },
    // INTERNAL, staff only. Who does this service and what it costs us. The
    // website never reads these fields (its query asks only for the selling
    // fields above). When an order reaches MIS, a chosen service becomes a
    // work row on the order (existing Orders.workRows), and vendor work then
    // goes through the existing VendorWork / vendor ledger.
    production: {
      executionMode: { type: String, enum: ["none", "in_house", "vendor"], default: "none" },
      serviceItemUuid: { type: String, default: "" },
      vendorUuid: { type: String, default: "" },
      costType: { type: String, enum: ["none", "per_piece", "per_sqft", "per_running_ft", "flat"], default: "none" },
      costAmount: { type: Number, default: 0, min: 0 },
    },
  },
  { _id: false }
);

const ItemOptionSchema = new mongoose.Schema(
  {
    optionUuid: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    help: { type: String, default: "", trim: true, maxlength: 200 },
    // all: every product; group: products in these item groups; item: these items.
    scope: { type: String, enum: ["all", "group", "item"], default: "item" },
    groupNames: { type: [String], default: [] },
    itemUuids: { type: [String], default: [] },
    excludeItemUuids: { type: [String], default: [] },
    // one: pick one choice (e.g. Single side / Both sides); many: tick any.
    selection: { type: String, enum: ["one", "many"], default: "one" },
    required: { type: Boolean, default: false },
    choices: { type: [choiceSchema], default: [] },
    status: { type: String, enum: ["active", "hidden"], default: "active" },
    sortOrder: { type: Number, default: 0 },

    revision: { type: Number, default: 1 },
    createdBy: { type: String, default: "" },
    updatedBy: { type: String, default: "" },
  },
  { timestamps: true, collection: "item_options" }
);

ItemOptionSchema.index({ optionUuid: 1 }, { unique: true });
ItemOptionSchema.index({ status: 1, sortOrder: 1 });

module.exports = mongoose.model("ItemOption", ItemOptionSchema);
