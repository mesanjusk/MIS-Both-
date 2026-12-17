// Re-prices order / bill lines that were filled from an item's "Options & prices"
// table, so the rate on a saved line is always the one the price list gives,
// unless an admin changed it — and then the line says so.
//
// Lines without a priceChoice are left exactly as they are, except that a
// non-admin may not type their own rate for an item that has a price list.

const ItemPriceTable = require("../repositories/itemPriceTable");
const Items = require("../repositories/items");
const { quote } = require("../utils/itemPriceTable");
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
  // another item's cheaper price list.
  const key = (name) => String(name || "").trim().toLowerCase();
  const names = [...new Set(lines.map((l) => String(l.Item || "").trim()).filter(Boolean))];
  const found = names.length ? await Items.find({ Item_name: { $in: names } }).select("Item_uuid Item_name").lean() : [];
  const itemUuidByName = new Map(found.map((i) => [key(i.Item_name), i.Item_uuid]));

  const uuidOf = (line) => String(itemUuidByName.get(key(line.Item)) || "");
  const uuids = [...new Set(lines.map(uuidOf).filter(Boolean))];
  if (!uuids.length) return lines;

  const tables = await ItemPriceTable.find({ itemUuid: { $in: uuids }, status: "active" }).lean();
  const byUuid = new Map(tables.map((t) => [t.itemUuid, t]));

  return lines.map((line) => {
    const uuid = uuidOf(line);
    const table = uuid ? byUuid.get(uuid) : null;
    const choice = line.priceChoice;

    if (!choice) {
      const unchanged = (previous || []).some((p) => key(p?.Item) === key(line.Item) && money(p?.Rate) === money(line.Rate));
      if (table && !admin && Number(line.Rate) > 0 && !unchanged) {
        throw new LinePriceError(400, `Choose the options for ${line.Item} so its rate comes from the price list.`);
      }
      return line;
    }

    const base = { itemUuid: uuid, values: choice.values || {}, ...(choice.width ? { width: choice.width } : {}), ...(choice.height ? { height: choice.height } : {}) };
    if (!table) {
      if (!admin) throw new LinePriceError(400, `${line.Item} has no options and prices any more. Ask an admin to enter this line.`);
      return { ...line, priceChoice: { ...base, stale: true, checkedAt: new Date() } };
    }

    const q = quote(table, { values: base.values, qty: line.Quantity, width: base.width, height: base.height });
    if (q.error) {
      if (q.noRow) {
        // Not in the price list: the rate is entered by hand, by anyone.
        return { ...line, priceChoice: { ...base, noPrice: true, checkedAt: new Date() } };
      }
      if (!admin) throw new LinePriceError(400, `${line.Item}: ${q.error}`);
      return { ...line, priceChoice: { ...base, stale: true, checkedAt: new Date() } };
    }

    const rateChanged = Math.abs(money(line.Amount) - money(q.amount)) > 0.01;
    if (rateChanged && !admin) {
      throw new LinePriceError(403, `Only admins can change the rate of ${line.Item}; the price list gives ₹${q.amount}.`);
    }
    return {
      ...line,
      ...(rateChanged ? {} : { Rate: q.rate, Amount: q.amount }),
      priceChoice: {
        ...base,
        summary: q.summary || "",
        rowUuid: q.rowUuid || "",
        quotedRate: q.rate,
        quotedAmount: q.amount,
        days: q.days ?? null,
        rateChanged,
        ...(rateChanged ? { changedBy: String(user || "") } : {}),
        checkedAt: new Date(),
      },
    };
  });
}

module.exports = { checkLinePrices, isPriceAdmin, LinePriceError };
