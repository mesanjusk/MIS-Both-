// What a bill / order line does when an item's options & prices give it a rate.
// Pure helpers shared by the billing editor and the new-order form.
//
// Client-only line fields (never sent): quoted, keepRate, rateEdited, noPrice, autoRemark.
// Sent: priceChoice = { values, width?, height? }; the server re-prices it.

const money2 = (n) => Math.round(Number(n || 0) * 100) / 100;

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
      priceChoice: {
        values: { ...(saved.priceChoice.values || {}) },
        ...(saved.priceChoice.width ? { width: saved.priceChoice.width } : {}),
        ...(saved.priceChoice.height ? { height: saved.priceChoice.height } : {}),
      },
      keepRate: true,
      rateEdited: Boolean(saved.priceChoice.rateChanged),
      autoRemark: saved.priceChoice.summary && saved.Remark === saved.priceChoice.summary ? saved.Remark : '',
    }
  : {});

export const applyChoice = (line, choice) => ({ ...line, priceChoice: choice, keepRate: false });

/** Options or quantity changed by hand: the next price-list rate is used. */
export const releaseRate = (line) => ({ ...line, keepRate: false });

export function applyQuote(line, q, extra = {}) {
  if (!q) return { ...line, quoted: null, noPrice: Boolean(extra.noRow) };
  const next = { ...line, quoted: { rate: q.rate, amount: q.amount, summary: q.summary || '', days: q.days }, noPrice: false };
  if (q.summary && (!line.Remark || line.Remark === line.autoRemark)) {
    next.Remark = q.summary;
    next.autoRemark = q.summary;
  }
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

/** May the rate box be typed into? */
export const rateLocked = (line, canChangeRate) => Boolean(line.quoted) && !canChangeRate;

/** The priceChoice sent with the line, only for an item that has options & prices. */
export function choicePayload(line, priced) {
  if (!priced || !line.priceChoice) return undefined;
  const { values = {}, width, height } = line.priceChoice;
  return { values, ...(width ? { width } : {}), ...(height ? { height } : {}) };
}
