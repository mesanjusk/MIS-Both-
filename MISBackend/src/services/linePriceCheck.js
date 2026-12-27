// Re-prices order / bill lines that were filled from an item's "Options & prices",
// a Wedding Card number, a design or add-ons, so a saved line always carries what
// MIS gives for those picks.
//
// - An item with a price list: only an admin may change its rate, and then the
//   line says so.
// - A Wedding Card number, or a typed rate with add-ons: staff may agree another
//   rate; the line keeps both and who changed it.
// - Lines without a priceChoice are left exactly as they are, except that a
//   non-admin may not type their own rate for an item that has a price list.

const ItemPriceTable = require("../repositories/itemPriceTable");
const Items = require("../repositories/items");
const ItemDesign = require("../repositories/itemDesign");
const { quoteLine } = require("../utils/lineQuote");
const { listCards } = require("../utils/weddingCardItems");
const { DESIGN_FIELDS, activeOptions, designOf, loadWeddingParent } = require("./lineData");
const { requireAdmin } = require("../middleware/authorize");

const isPriceAdmin = (req) => {
  let ok = false;
  requireAdmin(req, {}, (err) => { ok = !err; });
  return ok;
};

class LinePriceError extends Error {
  constructor(status, message) {
    super(message);
    this.statusCode = status;
  }
}

const money = (n) => Math.round(Number(n) * 100) / 100;

const key = (name) => String(name || "").trim().toLowerCase();
const picksOf = ({ values = {}, width, height, designUuid, card, services, addons, baseRate } = {}) => JSON.stringify({ values, width, height, designUuid, card, services, addons, baseRate });
const hasMore = (c) => Boolean(c.designUuid || c.services || c.baseRate || (c.addons && Object.keys(c.addons).length));

/**
 * @param {Array} lines   normalised order lines (Item, Item_uuid?, Quantity, Rate, Amount, priceChoice?)
 * @param {{ admin: boolean, user?: string, previous?: Array }} ctx
 *   previous: the order's saved lines. A line typed by hand that is already on
 *   the order unchanged (same item and rate) is let through, so re-saving an
 *   older order does not fail once its item gets a price list.
 * @returns {Promise<Array>} the lines, with priceChoice filled in by the server
 */
async function checkLinePrices(lines, { admin = false, user = "", previous = [] } = {}) {
  if (!Array.isArray(lines) || !lines.length) return lines;

  // Order lines are keyed by item name. The item is always worked out from the
  // line's name, never from a UUID the browser sent, so a line cannot borrow
  // another item's cheaper price list. A Wedding Card number is named by the
  // server, from the card that was priced.
  const names = [...new Set(lines.map((l) => String(l.Item || "").trim()).filter(Boolean))];
  const found = names.length ? await Items.find({ Item_name: { $in: names } }).select("Item_uuid Item_name Item_group").lean() : [];
  const itemByName = new Map(found.map((i) => [key(i.Item_name), i]));

  const maybeCard = (l) => Boolean(l.priceChoice?.card) || (!itemByName.has(key(l.Item)) && /\d{3,5}$/.test(String(l.Item || "").trim()));
  const parent = lines.some(maybeCard) ? await loadWeddingParent() : null;
  const cards = parent ? listCards(parent) : [];
  const cardOf = (l) => {
    if (l.priceChoice?.card) return cards.find((c) => c.ref === l.priceChoice.card) || null;
    return itemByName.has(key(l.Item)) ? null : cards.find((c) => key(c.itemName) === key(l.Item)) || null;
  };

  const uuids = [...new Set(lines.map((l) => itemByName.get(key(l.Item))?.Item_uuid).filter(Boolean))];
  if (!uuids.length && !cards.length) return lines;

  const chosen = lines.filter((l) => l.priceChoice);
  const designIds = [...new Set(chosen.map((l) => l.priceChoice.designUuid).filter(Boolean))];
  const [tables, options, designs] = await Promise.all([
    uuids.length ? ItemPriceTable.find({ itemUuid: { $in: uuids }, status: "active" }).lean() : [],
    chosen.length ? activeOptions() : [],
    designIds.length ? ItemDesign.find({ designUuid: { $in: designIds } }).select(DESIGN_FIELDS).lean() : [],
  ]);
  const byUuid = new Map(tables.map((t) => [t.itemUuid, t]));

  return lines.map((input) => {
    const card = cardOf(input);
    const item = card ? parent : itemByName.get(key(input.Item));
    const uuid = String(item?.Item_uuid || "");
    const table = !card && uuid ? byUuid.get(uuid) : null;
    const choice = input.priceChoice;
    const line = card ? { ...input, Item: card.itemName, Item_uuid: uuid, Item_group: parent.Item_group || "", itemType: "finished_item" } : input;

    if (!choice) {
      const unchanged = (previous || []).some((p) => key(p?.Item) === key(line.Item) && money(p?.Rate) === money(line.Rate));
      if (table && !admin && Number(line.Rate) > 0 && !unchanged) {
        throw new LinePriceError(400, `Choose the options for ${line.Item} so its rate comes from the price list.`);
      }
      return line;
    }

    // The same picks at the same amount are already on the order.
    const kept = (previous || []).find((p) => p?.priceChoice && key(p.Item) === key(input.Item) && money(p.Amount) === money(line.Amount)
      && Number(p.Quantity) === Number(line.Quantity) && picksOf(p.priceChoice) === picksOf(choice));
    const design = designs.find((d) => d.designUuid === choice.designUuid && designOf(d, uuid, card));
    const base = {
      itemUuid: uuid, values: choice.values || {}, ...(choice.width ? { width: choice.width } : {}), ...(choice.height ? { height: choice.height } : {}),
      ...(design ? { designUuid: design.designUuid, designName: design.name } : {}),
      ...(card ? { card: card.ref, baseItem: parent.Item_name } : {}),
      ...(choice.services ? { services: choice.services } : {}), ...(choice.addons ? { addons: choice.addons } : {}), ...(choice.baseRate ? { baseRate: choice.baseRate } : {}),
    };
    const stale = (message) => {
      if (kept) return { ...line, priceChoice: kept.priceChoice };
      if (!admin) throw new LinePriceError(400, message);
      return { ...line, priceChoice: { ...base, stale: true, checkedAt: new Date() } };
    };
    if (choice.card && !card) return stale(`${line.Item} is no longer in the wedding card list. Ask an admin to enter this line.`);
    if (!card && !table && !hasMore(choice)) return stale(`${line.Item} has no options and prices any more. Ask an admin to enter this line.`);

    const q = quoteLine({ item, card, table, options, design, qty: line.Quantity, choice });
    if (q.error) {
      // Not in the price list: the rate is entered by hand, by anyone.
      if (q.noRow) return { ...line, priceChoice: { ...base, ...(q.summary ? { summary: q.summary } : {}), noPrice: true, checkedAt: new Date() } };
      return stale(`${line.Item}: ${q.error}`);
    }
    // Only a design was named: the typed rate stands.
    if (q.amount === null) return { ...line, priceChoice: { ...base, base: q.base, summary: q.summary, checkedAt: new Date() } };

    const rateChanged = Math.abs(money(line.Amount) - money(q.amount)) > 0.01;
    if (rateChanged && !admin && q.base === "table") {
      throw new LinePriceError(403, `Only admins can change the rate of ${line.Item}; the price list gives ₹${q.amount}.`);
    }
    return {
      ...line,
      ...(rateChanged ? {} : { Rate: q.rate, Amount: q.amount }),
      priceChoice: {
        ...base,
        base: q.base,
        summary: q.summary || "",
        rowUuid: q.rowUuid || "",
        quotedRate: q.rate,
        quotedAmount: q.amount,
        addonsAmount: q.addonsTotal || 0,
        days: q.days ?? null,
        rateChanged,
        ...(rateChanged ? { changedBy: String(user || "") } : {}),
        checkedAt: new Date(),
      },
    };
  });
}

module.exports = { checkLinePrices, isPriceAdmin, LinePriceError };
