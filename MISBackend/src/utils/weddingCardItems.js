// The Wedding Card item holds every card number (brand + code). Billing, the
// designs screen and add-on options name a card the same way:
//   ref       "M:501"
//   itemName  "Box Wedding Card 001", or "Wedding Card SK (M) 501" when the
//             series name does not say "card" itself. This is what a bill shows.
// Pure functions, no database access. Prices are never copied out of here.

const WEDDING_CARD_NAME = /^\s*wedding cards?\s*$/i;
const CARD_REF = /^[A-Z][A-Z0-9_-]{0,11}:\d{3,5}$/;

const isWeddingParent = (item) => Boolean(item?.weddingCardVariants?.length) || WEDDING_CARD_NAME.test(item?.Item_name || "");
const cardRef = (brand, code) => `${brand}:${code}`;
const parseCardRef = (ref) => {
  const text = String(ref || "").trim().toUpperCase();
  if (!CARD_REF.test(text)) return null;
  const [brand, code] = text.split(":");
  return { brand, code };
};
const labelsOf = (parent) => new Map((parent?.weddingCardSubcategories || []).map((s) => [s.code, String(s.label || "").trim()]));
const seriesLabel = (labels, brand) => labels.get(brand) || `SK (${brand})`;
const itemName = (label, code) => `${/\bcards?\b/i.test(label) ? label : `Wedding Card ${label}`} ${code}`;

/** Every card in use, with the names it goes by. variant: the MIS record itself. */
function listCards(parent) {
  const labels = labelsOf(parent);
  return (parent?.weddingCardVariants || []).filter((v) => !v.isDeleted).map((v) => {
    const label = seriesLabel(labels, v.brand);
    return { ref: cardRef(v.brand, v.code), brand: v.brand, code: v.code, series: label, title: `${label} ${v.code}`, itemName: itemName(label, v.code), variant: v };
  });
}

/** Series of cards, for options that apply to a whole series. */
function listSeries(parent) {
  const labels = labelsOf(parent);
  const counts = new Map();
  for (const v of parent?.weddingCardVariants || []) if (!v.isDeleted) counts.set(v.brand, (counts.get(v.brand) || 0) + 1);
  return [...counts].map(([brand, cards]) => ({ brand, label: seriesLabel(labels, brand), cards }));
}

module.exports = { WEDDING_CARD_NAME, isWeddingParent, cardRef, parseCardRef, listCards, listSeries };
