const mongoose = require("mongoose");

// Options & prices for ONE MIS item, kept with the item's details.
//
// "Art Card" stays one item. Its sizes, GSM, paper, print sides and
// lamination are options here, and every allowed mix is one price row, so
// there is never a separate item per size or paper. Billing, orders, the rate
// calculator and the website ask the item's options in this order and take
// the rate from the matching row (utils/itemPriceTable.js).
//
// This is a NEW, additive collection (item_price_tables), linked to the item
// by Item_uuid. It never changes the Items, RateCard, Itemgroup or Orders
// masters. Row cost is INTERNAL (staff only); the website never reads it.

const optionSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, trim: true, maxlength: 30 },
    name: { type: String, required: true, trim: true, maxlength: 40 },
    // true: asked in billing / on the website, in list order.
    // false: not asked; shown from the matching row (e.g. printing colour
    // follows print side).
    ask: { type: Boolean, default: true },
  },
  { _id: false }
);

const rowSchema = new mongoose.Schema(
  {
    rowUuid: { type: String, required: true },
    values: { type: Map, of: String, default: {} },
    // pack: quantity the rate is for (1000). piece: lowest quantity for this
    // rate. sqft: not used (1).
    qty: { type: Number, default: 1, min: 0 },
    // pack: price for the whole pack. piece: price per piece. sqft: price per sq ft.
    rate: { type: Number, required: true, min: 0 },
    minSqft: { type: Number, default: 0, min: 0 },
    days: { type: Number, default: 0, min: 0 },
    cost: { type: Number, default: 0, min: 0 }, // INTERNAL, staff only
    active: { type: Boolean, default: true },
  },
  { _id: false }
);

const ItemPriceTableSchema = new mongoose.Schema(
  {
    priceTableUuid: { type: String, required: true, trim: true },
    itemUuid: { type: String, required: true, trim: true },
    itemName: { type: String, default: "", trim: true },
    mode: { type: String, enum: ["pack", "sqft", "piece"], default: "pack" },
    sizeUnit: { type: String, enum: ["in", "ft", ""], default: "" },
    options: { type: [optionSchema], default: [] },
    rows: { type: [rowSchema], default: [] },
    status: { type: String, enum: ["active", "off"], default: "active" },

    revision: { type: Number, default: 1 },
    createdBy: { type: String, default: "" },
    updatedBy: { type: String, default: "" },
  },
  { timestamps: true, collection: "item_price_tables" }
);

ItemPriceTableSchema.index({ itemUuid: 1 }, { unique: true });
ItemPriceTableSchema.index({ priceTableUuid: 1 }, { unique: true });

module.exports = mongoose.model("ItemPriceTable", ItemPriceTableSchema);
