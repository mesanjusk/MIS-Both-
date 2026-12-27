// Prices one order or bill line: the item, the design and the add-ons picked.
// Pure functions, no database access; services/linePriceCheck.js loads the data.
//
// The price without add-ons comes from, in this order:
//   table  the item's "Options & prices" (size, GSM, paper…)
//   card   the wedding card's own price and services (printing, packing…)
//   typed  the rate staff typed on the line
// Add-ons (item_options) are always added on top, by the same rules as on
// sanjusk.in (utils/optionPricing.js).

const { quote: quoteTable } = require("./itemPriceTable");
const { calculateWeddingQuote } = require("./weddingCardPricing");
const { SIZE_PRICE_TYPES, cardRefs, optionsForItem, priceOptions } = require("./optionPricing");

const round = (n, places = 2) => Math.round((Number(n) + Number.EPSILON) * 10 ** places) / 10 ** places;
const SERVICES = [["design", "Designing"], ["printing", "Printing"], ["packing", "Packing"], ["nameLabel", "Name label"], ["other", "Other"]];
const DEFAULT_SERVICES = ["design", "printing", "packing"];

/** Add-ons that can be picked for this item or card, in the chosen design. */
function lineOptions({ item, card, table, options = [], design }) {
  // Without a price list staff can always enter a size, so size-priced add-ons stay.
  const sizePriced = card ? false : table ? table.mode === "sqft" : true;
  const target = { Item_uuid: item?.Item_uuid, Item_group: item?.Item_group, refs: card ? cardRefs(card.brand, card.code) : [] };
  return optionsForItem(options, target, { sizePriced, off: design?.optionsOff || [] });
}

const hasSizePrice = (options) => options.some((o) => o.choices.some((c) => SIZE_PRICE_TYPES.has(c.priceType)));

/** The card's own services with their price, for the tick boxes on the line. */
function cardServices(variant, qty) {
  const q = calculateWeddingQuote(variant, Number(qty) > 0 ? Number(qty) : 100, { selected: { nameLabel: true, other: true } });
  if (q.error) return [];
  return SERVICES.map(([key, name]) => {
    const line = q.lines.find((l) => l.key === key);
    return { key, label: key === "other" ? line.label : name, rate: line.rate, unit: line.unit, isDefault: DEFAULT_SERVICES.includes(key) };
  }).filter((s) => s.key !== "other" || s.rate > 0);
}

const servicesOf = (choice) => (Array.isArray(choice.services) ? SERVICES.map(([k]) => k).filter((k) => choice.services.includes(k)) : DEFAULT_SERVICES);

function describe({ choice, card, design, baseSummary, picks }) {
  const parts = [];
  if (design) parts.push(design.code && design.code !== design.name ? `${design.name} (${design.code})` : design.name);
  if (baseSummary) parts.push(baseSummary);
  if (card) {
    const on = servicesOf(choice);
    if (!on.includes("printing")) parts.push("Without printing");
    parts.push(...SERVICES.filter(([k]) => k !== "design" && on.includes(k)).map(([k, label]) => (k === "other" ? String(card.variant.otherServiceName || "Other") : label)));
  }
  // "Lamination: Without" is not worth a line on the bill unless someone chose it on purpose.
  for (const { option, choice: c } of picks) if (!(c.isDefault && (!c.priceType || c.priceType === "none"))) parts.push(`${option.name}: ${c.label}`);
  return parts.filter(Boolean).join(" · ");
}

/**
 * @param choice { values, width, height, services, addons, baseRate }
 * @returns { amount, rate, qty, base, summary, … } or { error, noRow?, summary? }.
 *   amount null: nothing here changes the typed rate (only a design was named).
 */
function quoteLine({ item, card, table, options, design, qty, choice = {} }) {
  const Q = Number(qty);
  const base = card ? "card" : table ? "table" : "typed";
  // A typed rate can be per sq ft or metre, so 12.5 is fine there; cards and packs are whole.
  if (!(Q > 0) || (base !== "typed" && !Number.isInteger(Q))) return { error: base === "typed" ? "Enter the quantity." : "Enter a quantity of 1 or more." };
  const offered = lineOptions({ item, card, table, options, design });
  const w = Number(choice.width) || 0, h = Number(choice.height) || 0;
  const toFt = table?.mode === "sqft" && table.sizeUnit === "in" ? 1 / 12 : 1;
  const size = { sqftPerPiece: w * h * toFt * toFt, perimeterFtPerPiece: 2 * (w + h) * toFt };

  let amount = null;
  let extra = {};
  if (table) {
    const q = quoteTable(table, { values: choice.values || {}, qty: Q, width: choice.width, height: choice.height });
    if (q.error && !q.noRow) return q;
    if (q.error) {
      const priced = priceOptions(offered, choice.addons, { qty: Q, ...size });
      return { ...q, summary: describe({ choice, design, picks: priced.chosen || [] }) };
    }
    amount = q.amount;
    extra = { days: q.days, rowUuid: q.rowUuid, values: q.values, exactPack: q.exactPack, sqft: q.sqft, baseSummary: q.summary };
    if (q.sqft) size.sqftPerPiece = q.sqft;
  } else if (card) {
    const on = servicesOf(choice);
    const q = calculateWeddingQuote(card.variant, Q, { selected: { card: true, ...Object.fromEntries(SERVICES.map(([k]) => [k, on.includes(k)])) } });
    if (q.error) return { error: q.error };
    if (!(Number(card.variant.originalPrice) > 0)) {
      const priced = priceOptions(offered, choice.addons, { qty: Q });
      return { error: "This card has no price yet. Enter the rate by hand.", noRow: true, summary: describe({ choice, card, design, picks: priced.chosen || [] }) };
    }
    amount = q.amount;
  } else if (Number(choice.baseRate) > 0) amount = round(Number(choice.baseRate) * Q);

  const priced = priceOptions(offered, choice.addons, { qty: Q, baseAmount: amount || 0, ...size });
  if (priced.error) return { error: priced.error };
  const { baseSummary = "", ...rest } = extra;
  const summary = describe({ choice, card, design, baseSummary, picks: priced.chosen });
  if (amount === null) {
    if (priced.total > 0) return { error: "Type the rate without add-ons first." };
    return { amount: null, rate: null, qty: Q, base, summary, addonsTotal: 0 };
  }
  const total = round(amount + priced.total);
  return { ...rest, amount: total, rate: round(total / Q, 4), qty: Q, base, summary, baseAmount: round(amount), addonsTotal: priced.total };
}

module.exports = { SERVICES, DEFAULT_SERVICES, lineOptions, hasSizePrice, cardServices, quoteLine };
