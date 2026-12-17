// Options & prices for one item: checking a saved table, reading rows pasted
// from Excel, narrowing choices in asking order and pricing a pick.
//
// Three pricing modes:
//   pack  - fixed rate per row for a pack (Art Card 8 x 10, 1000 pcs = 3300).
//           Other quantities use the pack's rate per piece (1500 -> 3.30 x 1500).
//   piece - rate per piece; a row's qty is the lowest quantity for that rate.
//   sqft  - rate per square foot; width x height typed in the size unit
//           (feet or inches), with an optional minimum sq ft per piece.
//
// Pure functions only: no database, no request objects.

const { randomUUID: uuid } = require("crypto");

const MODES = ["pack", "sqft", "piece"];
const UNITS = ["in", "ft", ""];
const MAX_OPTIONS = 10;
const MAX_ROWS = 3000;
const KEY = /^[a-z][a-z0-9_]{0,29}$/;

const text = (v, max = 60) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const round = (n, places = 2) => {
  const f = 10 ** places;
  return Math.round((Number(n) + Number.EPSILON) * f) / f;
};
// "8 X 10", "8x10" and "8 × 10" are the same size; case and spaces never matter.
const matchKey = (v) => text(v).toLowerCase().replace(/\s*[x×*]\s*/g, "x");
const keyFor = (name) => text(name, 40).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "o_$1").slice(0, 30) || "option";
const num = (v) => {
  if (v === "" || v == null) return NaN;
  return Number(String(v).replace(/[₹,\s]/g, ""));
};
const valuesOf = (row) => (row.values instanceof Map ? Object.fromEntries(row.values) : { ...(row.values || {}) });
const asked = (table) => (table.options || []).filter((o) => o.ask);
const isSize = (o) => /^size$/i.test(o.name) || o.key === "size";

/** Check and clean a table sent by the Options & prices screen. */
function normalizeTable(input = {}) {
  const errors = [];
  const mode = MODES.includes(input.mode) ? input.mode : "pack";
  const sizeUnit = UNITS.includes(input.sizeUnit) ? input.sizeUnit : "";
  if (mode === "sqft" && !sizeUnit) errors.push("Choose feet or inches for square-foot pricing.");

  const options = [];
  const keys = new Set();
  for (const o of (Array.isArray(input.options) ? input.options : []).slice(0, MAX_OPTIONS + 1)) {
    const name = text(o?.name, 40);
    if (!name) continue;
    let key = KEY.test(o?.key || "") ? o.key : keyFor(name);
    while (keys.has(key)) key = `${key.slice(0, 27)}_${keys.size}`;
    keys.add(key);
    options.push({ key, name, ask: o?.ask !== false });
  }
  if (options.length > MAX_OPTIONS) errors.push(`At most ${MAX_OPTIONS} options.`);
  const names = new Set();
  for (const o of options) {
    if (names.has(o.name.toLowerCase())) errors.push(`Option "${o.name}" is listed twice.`);
    names.add(o.name.toLowerCase());
  }

  const rawRows = Array.isArray(input.rows) ? input.rows : [];
  if (rawRows.length > MAX_ROWS) errors.push(`At most ${MAX_ROWS} price rows.`);
  const rows = [];
  const problems = [];
  rawRows.slice(0, MAX_ROWS).forEach((r, i) => {
    const n = i + 1;
    const values = {};
    const raw = r?.values || {};
    for (const o of options) {
      const v = text(raw[o.key], 60);
      if (v) values[o.key] = v;
      else if (o.ask) problems.push(`Row ${n}: ${o.name} is empty.`);
    }
    const rate = num(r?.rate);
    if (!(rate > 0)) problems.push(`Row ${n}: rate must be more than 0.`);
    let qty = 1;
    if (mode !== "sqft") {
      qty = num(r?.qty);
      if (!Number.isInteger(qty) || qty < 1) problems.push(`Row ${n}: quantity must be a whole number of 1 or more.`);
    }
    const days = r?.days === "" || r?.days == null ? 0 : num(r.days);
    if (!Number.isInteger(days) || days < 0 || days > 365) problems.push(`Row ${n}: dispatch days must be 0 to 365.`);
    const cost = r?.cost === "" || r?.cost == null ? 0 : num(r.cost);
    if (!(cost >= 0)) problems.push(`Row ${n}: cost cannot be negative.`);
    const minSqft = mode === "sqft" && r?.minSqft !== "" && r?.minSqft != null ? num(r.minSqft) : 0;
    if (!(minSqft >= 0)) problems.push(`Row ${n}: minimum sq ft cannot be negative.`);
    rows.push({
      rowUuid: typeof r?.rowUuid === "string" && /^[0-9a-f-]{36}$/.test(r.rowUuid) ? r.rowUuid : uuid(),
      values, qty: Number.isFinite(qty) ? qty : 1, rate: round(rate || 0, 4), minSqft: round(minSqft || 0, 4),
      days: Number.isFinite(days) ? days : 0, cost: round(cost || 0, 4), active: r?.active !== false,
    });
  });

  // Same answers (and same quantity) twice would give two prices.
  const seen = new Map();
  rows.forEach((r, i) => {
    if (!r.active) return;
    const k = asked({ options }).map((o) => matchKey(r.values[o.key])).join("|") + (mode === "sqft" ? "" : `#${r.qty}`);
    if (seen.has(k)) problems.push(`Rows ${seen.get(k) + 1} and ${i + 1} have the same choices${mode === "sqft" ? "" : " and quantity"}.`);
    else seen.set(k, i);
  });
  if (problems.length) errors.push(...problems.slice(0, 20), ...(problems.length > 20 ? [`…and ${problems.length - 20} more.`] : []));
  if (!rows.length) errors.push("Add at least one price row.");

  return { errors, table: { mode, sizeUnit, options, rows, status: input.status === "off" ? "off" : "active" } };
}

const HEADERS = [
  [/^(qty|quantity|pack|packqty|minqty|minimumqty|fromqty)$/, "qty"],
  [/^(rate|price|amount|sellingrate|salerate|mrp)$/, "rate"],
  [/^(dispatchdays|days|dispatch|deliverydays|delivery)$/, "days"],
  [/^(cost|costprice|purchaserate|purchase|purchaseprice|ourcost)$/, "cost"],
  [/^(minsqft|minimumsqft|minbillingsqft|minarea)$/, "minSqft"],
  [/^(proceed|srno|sr|no|sno|action|)$/, "skip"],
];
const headerRole = (h) => {
  const k = String(h || "").toLowerCase().replace(/[^a-z]/g, "");
  for (const [re, role] of HEADERS) if (re.test(k)) return role;
  return "option";
};

/**
 * Read rows copied from Excel (tab separated) or a CSV. The first line is the
 * headings. Columns named Qty / Rate / Dispatch days / Cost / Min sq ft are
 * read as such; every other column is an option. Size is asked first; a
 * column whose value always follows an earlier column (printing colour
 * follows print side) is marked "not asked".
 */
function parsePastedTable(pasted, mode = "pack") {
  const lines = String(pasted || "").replace(/\r/g, "").split("\n").filter((l) => l.trim());
  if (lines.length < 2) return { error: "Paste the heading row and at least one price row." };
  const sep = lines[0].includes("\t") ? "\t" : ",";
  const split = (l) => l.split(sep).map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
  const heads = split(lines[0]);
  const roles = heads.map(headerRole);
  if (!roles.includes("rate")) return { error: 'No "Rate" column found. Name the price column Rate.' };
  if (mode !== "sqft" && !roles.includes("qty")) return { error: 'No "Quantity" column found.' };

  const keys = new Set();
  let options = [];
  heads.forEach((h, i) => {
    if (roles[i] !== "option") return;
    let key = keyFor(h);
    while (keys.has(key)) key = `${key.slice(0, 27)}_${keys.size}`;
    keys.add(key);
    options.push({ key, name: text(h, 40), ask: true, col: i });
  });
  if (options.length > MAX_OPTIONS) return { error: `At most ${MAX_OPTIONS} option columns.` };
  const at = (role) => roles.indexOf(role);
  const rows = lines.slice(1).map((l) => {
    const c = split(l);
    const values = {};
    for (const o of options) if (c[o.col]) values[o.key] = text(c[o.col]);
    const get = (role) => (at(role) >= 0 ? c[at(role)] ?? "" : "");
    return { values, qty: get("qty"), rate: get("rate"), days: get("days"), cost: get("cost"), minSqft: get("minSqft") };
  });

  // Size first, then the columns in pasted order.
  options = [...options.filter(isSize), ...options.filter((o) => !isSize(o))];
  // Not asked: a column with more than one value that always follows one earlier asked column.
  for (let i = 0; i < options.length; i += 1) {
    const o = options[i];
    const distinct = new Set(rows.map((r) => matchKey(r.values[o.key])));
    if (distinct.size < 2) continue;
    const follows = options.slice(0, i).find((p) => p.ask && rows.every((r, _j, all) => all
      .filter((s) => matchKey(s.values[p.key]) === matchKey(r.values[p.key]))
      .every((s) => matchKey(s.values[o.key]) === matchKey(r.values[o.key]))));
    if (follows) { o.ask = false; o.follows = follows.name; }
  }
  const { errors, table } = normalizeTable({ mode, options: options.map(({ key, name, ask }) => ({ key, name, ask })), rows });
  return {
    table,
    errors,
    report: {
      rows: table.rows.length,
      options: options.map((o) => ({ name: o.name, ask: o.ask, follows: o.follows || "", values: new Set(rows.map((r) => matchKey(r.values[o.key])).filter(Boolean)).size })),
      skipped: heads.filter((_h, i) => roles[i] === "skip").filter(Boolean),
    },
  };
}

const rowMatches = (row, picks, options) => options.every((o) => !picks[o.key] || matchKey(valuesOf(row)[o.key]) === matchKey(picks[o.key]));

/**
 * The asked options in order, each with the values still possible after the
 * earlier answers. A list with one value is answered for the user.
 */
function choicesFor(table, picked = {}) {
  const live = (table.rows || []).filter((r) => r.active !== false);
  const out = [];
  const picks = {};
  for (const o of asked(table)) {
    const rows = live.filter((r) => rowMatches(r, picks, asked(table)));
    const byKey = new Map();
    for (const r of rows) {
      const v = valuesOf(r)[o.key];
      if (v && !byKey.has(matchKey(v))) byKey.set(matchKey(v), v);
    }
    const values = [...byKey.values()];
    const want = picked[o.key] && byKey.get(matchKey(picked[o.key]));
    const value = want || (values.length === 1 ? values[0] : "");
    if (value) picks[o.key] = value;
    out.push({ key: o.key, name: o.name, values, value, unit: isSize(o) ? table.sizeUnit : "" });
    if (!value) {
      // Later options cannot be narrowed until this one is answered.
      for (const later of asked(table).slice(asked(table).indexOf(o) + 1)) out.push({ key: later.key, name: later.name, values: [], value: "", unit: isSize(later) ? table.sizeUnit : "" });
      break;
    }
  }
  const matching = live.filter((r) => rowMatches(r, picks, asked(table)));
  const quantities = table.mode === "sqft" ? [] : [...new Set(matching.map((r) => r.qty))].sort((a, b) => a - b);
  return { options: out, quantities, complete: out.every((o) => o.value) };
}

/**
 * Price one pick. Returns { error } or the amount, the rate per piece (what a
 * bill line stores), dispatch days and a summary of every option value.
 */
function quote(table, { values = {}, qty, width, height } = {}) {
  if (!table || table.status === "off") return { error: "This item has no options and prices." };
  const Q = Number(qty);
  if (!Number.isInteger(Q) || Q < 1) return { error: "Enter a quantity of 1 or more." };
  const options = asked(table);
  const missing = options.find((o) => !text(values[o.key]));
  if (missing) return { error: `Choose ${missing.name}.` };
  const rows = (table.rows || []).filter((r) => r.active !== false && options.every((o) => matchKey(valuesOf(r)[o.key]) === matchKey(values[o.key])));
  if (!rows.length) return { error: "No price for this choice. Enter the rate by hand.", noRow: true };

  let row;
  let amount;
  let sqft = null;
  if (table.mode === "sqft") {
    const w = Number(width), h = Number(height);
    if (!(w > 0) || !(h > 0)) return { error: `Enter width and height in ${table.sizeUnit === "in" ? "inches" : "feet"}.` };
    [row] = rows;
    const area = table.sizeUnit === "in" ? (w * h) / 144 : w * h;
    sqft = Math.max(area, Number(row.minSqft) || 0);
    amount = sqft * row.rate * Q;
  } else if (table.mode === "piece") {
    const usable = rows.filter((r) => r.qty <= Q).sort((a, b) => b.qty - a.qty);
    if (!usable.length) return { error: `Minimum quantity is ${Math.min(...rows.map((r) => r.qty))}.` };
    [row] = usable;
    amount = row.rate * Q;
  } else {
    // Exact pack, else the biggest pack not above the quantity, else the
    // smallest pack; always at that pack's rate per piece.
    row = rows.find((r) => r.qty === Q)
      || rows.filter((r) => r.qty <= Q).sort((a, b) => b.qty - a.qty)[0]
      || [...rows].sort((a, b) => a.qty - b.qty)[0];
    amount = row.qty === Q ? row.rate : (row.rate / row.qty) * Q;
  }
  amount = round(amount, 2);
  const all = valuesOf(row);
  const parts = (table.options || []).filter((o) => all[o.key]).map((o) => (isSize(o) && table.sizeUnit ? `${all[o.key]} ${table.sizeUnit}` : all[o.key]));
  if (table.mode === "sqft") parts.unshift(`${width} × ${height} ${table.sizeUnit}`);
  return {
    amount,
    rate: round(amount / Q, 4),
    qty: Q,
    days: row.days || 0,
    rowUuid: row.rowUuid,
    values: all,
    sqft: sqft == null ? undefined : round(sqft, 4),
    summary: parts.join(" · "),
    exactPack: table.mode === "pack" ? row.qty === Q : undefined,
  };
}

/** What staff other than admins may see: no cost. */
function publicTable(t, { withCost = false } = {}) {
  if (!t) return null;
  return {
    priceTableUuid: t.priceTableUuid, itemUuid: t.itemUuid, itemName: t.itemName || "", mode: t.mode, sizeUnit: t.sizeUnit || "",
    options: (t.options || []).map((o) => ({ key: o.key, name: o.name, ask: o.ask !== false })),
    rows: (t.rows || []).map((r) => {
      const out = { rowUuid: r.rowUuid, values: valuesOf(r), qty: r.qty, rate: r.rate, minSqft: r.minSqft || 0, days: r.days || 0, active: r.active !== false };
      if (withCost) out.cost = r.cost || 0;
      return out;
    }),
    status: t.status || "active", revision: t.revision || 1, updatedAt: t.updatedAt, updatedBy: t.updatedBy || "",
  };
}

module.exports = { MODES, UNITS, MAX_ROWS, MAX_OPTIONS, matchKey, normalizeTable, parsePastedTable, choicesFor, quote, publicTable };
