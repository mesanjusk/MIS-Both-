// Loads what an order or bill line can be priced from: the item or Wedding Card
// number, its price list, its designs and its add-ons. Read-only.

const Items = require("../repositories/items");
const ItemDesign = require("../repositories/itemDesign");
const ItemOption = require("../repositories/itemOption");
const ItemPriceTable = require("../repositories/itemPriceTable");
const { WEDDING_CARD_NAME, isWeddingParent, listCards, parseCardRef } = require("../utils/weddingCardItems");
const { cardServices, hasSizePrice, lineOptions } = require("../utils/lineQuote");
const { needsPrice } = require("../utils/optionPricing");

const SELLABLE_TYPES = new Set(["finished_item", "service"]);
const DESIGN_FIELDS = "designUuid itemUuid cardRef name code status optionsOff sortOrder photos.url";

/** The one Wedding Card item with its card list, or null. */
async function loadWeddingParent() {
  const direct = await Items.findOne({ Item_name: WEDDING_CARD_NAME }).lean();
  if (direct) return direct;
  const other = await Items.findOne({ Item_name: /wedding\s*cards?/i }).lean();
  return isWeddingParent(other) ? other : null;
}

const activeOptions = () => ItemOption.find({ status: "active" }).lean();

/** Does this design belong to this item (or card number)? */
const designOf = (design, itemUuid, card) => Boolean(design) && design.itemUuid === itemUuid && (design.cardRef || "") === (card ? card.ref : "");

/** { item, card, table, options, design } for one line, or null when the item or card does not exist. */
async function loadLine({ itemUuid, card: ref, designUuid }) {
  const wanted = ref ? parseCardRef(ref) : null;
  if (ref && !wanted) return null;
  const item = wanted ? await loadWeddingParent() : await Items.findOne({ Item_uuid: String(itemUuid || "") }).select("Item_uuid Item_name Item_group itemType unit").lean();
  if (!item) return null;
  const card = wanted ? listCards(item).find((c) => c.brand === wanted.brand && c.code === wanted.code) : null;
  if (wanted && !card) return null;
  const [table, options, found] = await Promise.all([
    card ? null : ItemPriceTable.findOne({ itemUuid: item.Item_uuid, status: "active" }).lean(),
    activeOptions(),
    designUuid ? ItemDesign.findOne({ designUuid: String(designUuid) }).select(DESIGN_FIELDS).lean() : null,
  ]);
  return { item, card, table, options, design: designOf(found, item.Item_uuid, card) ? found : null };
}

const sellingOption = (o) => ({
  optionUuid: o.optionUuid, name: o.name, help: o.help || "", selection: o.selection === "many" ? "many" : "one", required: Boolean(o.required),
  choices: o.choices.map((c) => ({ choiceUuid: c.choiceUuid, label: c.label, priceType: c.priceType || "none", amount: Number(c.amount) || 0, isDefault: Boolean(c.isDefault) })),
});

/** What the line can ask for: designs, add-ons and, for a card, its own services. No cost, no vendor. */
async function lineSetup({ itemUuid, card: ref }) {
  const data = await loadLine({ itemUuid, card: ref });
  if (!data) return null;
  const { item, card, options } = data;
  const designs = (await ItemDesign.find({ itemUuid: item.Item_uuid, status: { $ne: "hidden" } }).select(DESIGN_FIELDS).sort({ sortOrder: 1, name: 1 }).lean())
    .filter((d) => !d.weddingCode && designOf(d, item.Item_uuid, card));
  const offered = lineOptions(data);
  return {
    designs: designs.map((d) => ({ designUuid: d.designUuid, name: d.name, code: d.code || "", thumbnail: d.photos?.[0]?.url || "", optionsOff: d.optionsOff || [] })),
    options: offered.map(sellingOption),
    services: card ? cardServices(card.variant) : [],
    asksSize: !card && !data.table && hasSizePrice(offered),
    unpriced: options.length ? lineOptionsWithoutPrice(data) : [],
  };
}

// Add-ons that apply here but still need a price, so staff know why they are missing.
function lineOptionsWithoutPrice(data) {
  const probe = data.options.filter(needsPrice).map((o) => ({ ...o, choices: o.choices.map((c) => ({ ...c, priceType: "none" })) }));
  return lineOptions({ ...data, options: probe }).map((o) => o.name);
}

/** Every item and card number that has something to choose on a bill line. */
async function listBillingItems() {
  const [items, parent, tables, options, counts] = await Promise.all([
    Items.find({ isActive: { $ne: false } }).select("Item_uuid Item_name Item_group itemType unit").lean(),
    loadWeddingParent(),
    ItemPriceTable.find({ status: "active" }).select("itemUuid mode sizeUnit").lean(),
    activeOptions(),
    ItemDesign.aggregate([{ $match: { status: { $ne: "hidden" }, weddingCode: { $in: ["", null] } } }, { $group: { _id: { item: "$itemUuid", card: "$cardRef" }, n: { $sum: 1 } } }]),
  ]);
  const byItem = new Map(tables.map((t) => [t.itemUuid, t]));
  const designs = new Map(counts.map((c) => [`${c._id.item}|${c._id.card || ""}`, c.n]));
  const row = (item, card) => {
    const table = card ? null : byItem.get(item.Item_uuid);
    return { itemUuid: item.Item_uuid, name: card ? card.itemName : item.Item_name, group: item.Item_group || "", ...(card ? { card: card.ref, unit: "Nos" } : {}),
      ...(table ? { mode: table.mode, sizeUnit: table.sizeUnit || "" } : {}),
      designs: designs.get(`${item.Item_uuid}|${card ? card.ref : ""}`) || 0, addons: lineOptions({ item, card, table, options }).length };
  };
  return {
    items: items.filter((i) => i.Item_uuid && i.Item_uuid !== parent?.Item_uuid && SELLABLE_TYPES.has(i.itemType || "finished_item"))
      .map((i) => row(i)).filter((r) => r.mode || r.designs || r.addons),
    // Card numbers are always offered: they carry their own price.
    cards: parent?.Item_uuid ? listCards(parent).map((c) => row(parent, c)) : [],
  };
}

module.exports = { designOf, listBillingItems, lineSetup, loadLine, loadWeddingParent, activeOptions, DESIGN_FIELDS };
