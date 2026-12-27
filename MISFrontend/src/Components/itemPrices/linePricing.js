// What a bill / order line does when its picks give it a rate: an item's options
// & prices, a wedding card number, a design, add-ons.
// Pure helpers shared by the billing editor, the new-order form and the final
// design dialog.
//
// Client-only line fields (never sent): quoted, keepRate, rateEdited, noPrice, autoRemark.
// Sent: priceChoice = { values, width?, height?, designUuid?, card?, services?,
// addons?, baseRate? }; the server re-prices it.

const money2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const PICKS = ['width', 'height', 'designUuid', 'card', 'services', 'addons', 'baseRate'];
const picksOf = (choice = {}) => ({
  values: { ...(choice.values || {}) },
  ...Object.fromEntries(PICKS.filter((k) => choice[k]).map((k) => [k, choice[k]])),
});

/** What a line can choose, from its item or, for a wedding card, its number. info: useBillingItems(). */
export function billingInfo(info, { name, itemUuid, choice } = {}) {
  if (!info) return null;
  if (itemUuid && info.items.get(itemUuid)) return info.items.get(itemUuid);
  const known = String(name || '').trim().toLowerCase();
  return info.cards.find((c) => c.name.toLowerCase() === known) || (choice?.card && info.cards.find((c) => c.card === choice.card)) || null;
}

/** Wedding card numbers as rows of the item list, so staff pick them like any item. */
export const cardItems = (info) => (info?.cards || []).map((c) => ({ Item_name: c.name, Item_uuid: c.itemUuid, Item_group: c.group, itemType: 'finished_item', unit: c.unit, card: c.card }));

/**
 * Items for the text typed so far: every word must be in the name ("box 001").
 * A name that is complete opens the whole list again, with that item first.
 */
export function searchItems(options, text, max = 100) {
  const typed = String(text || '').trim().toLowerCase();
  const nameOf = (o) => String((typeof o === 'string' ? o : o?.Item_name) || '').toLowerCase();
  const exact = typed && options.find((o) => nameOf(o) === typed);
  if (exact) return [exact, ...options.filter((o) => o !== exact)].slice(0, max);
  const words = typed.split(/\s+/).filter(Boolean);
  return options.filter((o) => words.every((w) => nameOf(o).includes(w))).slice(0, max);
}

/** Line fields cleared when the item changes. */
export const clearPricing = (line) => ({
  ...line,
  priceChoice: undefined,
  quoted: null,
  keepRate: false,
  rateEdited: false,
  noPrice: false,
  ...(line.autoRemark && line.Remark === line.autoRemark ? { Remark: '' } : {}),
  autoRemark: '',
});

/** A saved line: keep its rate until someone changes its options or quantity. */
export const seedPricing = (saved = {}) => (saved.priceChoice
  ? {
      priceChoice: picksOf(saved.priceChoice),
      keepRate: true,
      rateEdited: Boolean(saved.priceChoice.rateChanged),
      autoRemark: saved.priceChoice.summary && saved.Remark === saved.priceChoice.summary ? saved.Remark : '',
    }
  : {});

export const applyChoice = (line, choice) => ({ ...line, priceChoice: choice, keepRate: false });

/** Options or quantity changed by hand: the next price-list rate is used. */
export const releaseRate = (line) => ({ ...line, keepRate: false });

// The picks are written in the line's remark, unless staff wrote their own.
const remarked = (line, summary) => {
  const own = line.Remark && line.Remark !== line.autoRemark;
  return own || (!summary && !line.autoRemark) || summary === undefined ? line : { ...line, Remark: summary, autoRemark: summary };
};

export function applyQuote(line, q, extra = {}) {
  if (!q) return remarked({ ...line, quoted: null, noPrice: Boolean(extra.noRow) }, extra.noRow ? extra.summary : undefined);
  // Only a design was named: the typed rate stands.
  if (q.amount == null) return remarked({ ...line, quoted: null, noPrice: false }, q.summary);
  const next = remarked({ ...line, quoted: { rate: q.rate, amount: q.amount, summary: q.summary || '', days: q.days, ...(q.free ? { free: true } : {}) }, noPrice: false }, q.summary);
  if (line.keepRate) {
    next.keepRate = false;
    next.rateEdited = Math.abs(money2(line.Amount) - money2(q.amount)) > 0.01;
    return next;
  }
  if (line.rateEdited) return next;
  return { ...next, Rate: q.rate, Amount: q.amount };
}

/** The rate box typed into. Only admins reach this for a price-list line. */
export function applyRateEdit(line, rate) {
  const Rate = Number(rate) || 0;
  const Amount = money2(Number(line.Quantity || 0) * Rate);
  const rateEdited = Boolean(line.quoted) && Math.abs(Amount - money2(line.quoted.amount)) > 0.01;
  return { ...line, Rate, Amount, rateEdited };
}

/** Back to the price-list rate after an admin changed it. */
export const restorePriceListRate = (line) => (line.quoted
  ? { ...line, Rate: line.quoted.rate, Amount: line.quoted.amount, rateEdited: false }
  : line);

/** May this rate be changed by hand? Only an item's price list is fixed for staff. */
export const mayChangeRate = (line, canChangeRate) => Boolean(canChangeRate || line.quoted?.free);

/** May the rate box be typed into? */
export const rateLocked = (line, canChangeRate) => Boolean(line.quoted) && !mayChangeRate(line, canChangeRate);

/** The priceChoice sent with the line, only for an item that has something to choose. */
export function choicePayload(line, priced) {
  if (!priced) return undefined;
  if (priced.card) return { ...picksOf(line.priceChoice), card: priced.card };
  if (!line.priceChoice) return undefined;
  const picks = picksOf(line.priceChoice);
  delete picks.card;
  // Without a price list there must be a design or an add-on, else it is an ordinary typed line.
  return priced === true || priced.mode || picks.designUuid || picks.baseRate || picks.addons ? picks : undefined;
}
