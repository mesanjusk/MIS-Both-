// Add-on options (printing sides, lamination, die cut, eyelets…) priced on
// top of a product's rate card amount. Pure functions, no database access.
// The same file is copied into the website (IDBackend/utils/misPricing/) so
// MIS and sanjusk.in always price options the same way.

const PRICE_TYPES = ["none", "per_piece", "per_sqft", "per_running_ft", "flat", "percent"];
// Choices that need a width and height to be priced.
const SIZE_PRICE_TYPES = new Set(["per_sqft", "per_running_ft"]);

const round = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const key = (v) => String(v ?? "").trim().toLowerCase();

/**
 * Does this option apply to this item?
 * item: { Item_uuid, Item_group }
 */
function optionApplies(option, item) {
  if (!option || option.status === "hidden" || !item) return false;
  const uuid = String(item.Item_uuid || "");
  if ((option.excludeItemUuids || []).includes(uuid)) return false;
  if (option.scope === "all") return true;
  if (option.scope === "group") return (option.groupNames || []).some((g) => key(g) === key(item.Item_group));
  if (option.scope === "item") return (option.itemUuids || []).includes(uuid);
  return false;
}

/**
 * Options for one item, in display order, with only the choices that can be
 * priced for it (size-priced choices only where the item is sold by size).
 */
function optionsForItem(options, item, { sizePriced = false } = {}) {
  return (options || [])
    .filter((o) => optionApplies(o, item))
    .map((o) => ({
      ...o,
      choices: (o.choices || []).filter((c) => c && c.active !== false && (sizePriced || !SIZE_PRICE_TYPES.has(c.priceType))),
    }))
    .filter((o) => o.choices.length)
    .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) || String(a.name).localeCompare(String(b.name)));
}

/**
 * The customer's picks, checked against the options. selection is
 * { [optionUuid]: choiceUuid | [choiceUuid, ...] }. Missing single-choice
 * options fall back to their default choice; a required one with no default
 * is an error. Returns { error } or { picks: [{ option, choice }] }.
 */
function resolveSelection(options, selection) {
  const sel = selection && typeof selection === "object" && !Array.isArray(selection) ? selection : {};
  const known = new Set((options || []).map((o) => o.optionUuid));
  if (Object.keys(sel).some((k) => !known.has(k))) return { error: "An option you picked is no longer available. Please choose again." };
  const picks = [];
  for (const option of options || []) {
    const raw = sel[option.optionUuid];
    const wanted = raw == null || raw === "" ? [] : Array.isArray(raw) ? raw.map(String) : [String(raw)];
    const byId = new Map(option.choices.map((c) => [c.choiceUuid, c]));
    if (wanted.some((id) => !byId.has(id))) return { error: `Choose a valid ${option.name}.` };
    let chosen = [...new Set(wanted)].map((id) => byId.get(id));
    if (option.selection !== "many") {
      if (chosen.length > 1) return { error: `Choose only one ${option.name}.` };
      if (!chosen.length) {
        const fallback = option.choices.find((c) => c.isDefault);
        if (fallback) chosen = [fallback];
        else if (option.required) return { error: `Choose ${option.name}.` };
      }
    }
    for (const choice of chosen) picks.push({ option, choice });
  }
  return { picks };
}

/**
 * Price the picks for one order line.
 * ctx: { qty, sqftPerPiece, perimeterFtPerPiece, baseAmount }
 * Returns { error } or { lines: [{ label, qty, rate, unit, total }], total, chosen: [{ option, choice }] }.
 */
function priceOptions(options, selection, ctx = {}) {
  const resolved = resolveSelection(options, selection);
  if (resolved.error) return resolved;
  const qty = Math.max(0, Number(ctx.qty) || 0);
  const sqft = Math.max(0, Number(ctx.sqftPerPiece) || 0);
  const perimeter = Math.max(0, Number(ctx.perimeterFtPerPiece) || 0);
  const base = Math.max(0, Number(ctx.baseAmount) || 0);
  const lines = [];
  for (const { option, choice } of resolved.picks) {
    const amount = Math.max(0, Number(choice.amount) || 0);
    const label = `${option.name}: ${choice.label}`;
    let line;
    switch (choice.priceType) {
      case "per_piece": line = { label, qty, rate: round(amount), unit: "per piece", total: round(amount * qty) }; break;
      case "per_sqft":
        if (!sqft) return { error: `Enter a size to price ${choice.label}.` };
        line = { label, qty, rate: round(amount * sqft), unit: `per piece (${round(sqft)} sq ft × ${round(amount)})`, total: round(amount * sqft * qty) };
        break;
      case "per_running_ft":
        if (!perimeter) return { error: `Enter a size to price ${choice.label}.` };
        line = { label, qty, rate: round(amount * perimeter), unit: `per piece (${round(perimeter)} running ft × ${round(amount)})`, total: round(amount * perimeter * qty) };
        break;
      case "flat": line = { label, qty: 1, rate: round(amount), unit: "one time", total: round(amount) }; break;
      case "percent": line = { label, qty: 1, rate: round(amount), unit: "% of price", total: round(base * amount / 100) }; break;
      default: line = { label, qty, rate: 0, unit: "included", total: 0 };
    }
    lines.push(line);
  }
  return { lines, total: round(lines.reduce((s, l) => s + l.total, 0)), chosen: resolved.picks };
}

module.exports = { PRICE_TYPES, SIZE_PRICE_TYPES, optionApplies, optionsForItem, resolveSelection, priceOptions };
