// Checks and cleans what the Add-on options screen sends before it is saved
// to item_options. Pure functions, no database access.

const { v4: uuid } = require("uuid");
const { PRICE_TYPES } = require("./optionPricing");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (v, max) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const list = (v, max, n) => [...new Set((Array.isArray(v) ? v : []).map((x) => text(x, max)).filter(Boolean))].slice(0, n);
const LIMITS = Object.freeze({ choices: 20, groups: 200, items: 2000 });

/** normalizeOptionForm(body) -> { errors: string[], option } */
function normalizeOptionForm(body = {}) {
  const b = body && typeof body === "object" ? body : {};
  const errors = [];
  const option = {
    name: text(b.name, 60),
    help: text(b.help, 200),
    scope: ["all", "group", "item"].includes(b.scope) ? b.scope : "item",
    groupNames: list(b.groupNames, 80, LIMITS.groups),
    itemUuids: list(b.itemUuids, 60, LIMITS.items),
    excludeItemUuids: list(b.excludeItemUuids, 60, LIMITS.items),
    selection: b.selection === "many" ? "many" : "one",
    required: b.required === true,
    status: b.status === "hidden" ? "hidden" : "active",
    sortOrder: Number.isSafeInteger(Number(b.sortOrder)) ? Math.max(-100000, Math.min(100000, Number(b.sortOrder))) : 0,
  };
  if (!option.name) errors.push("Give the option a name, e.g. Printing sides.");
  if (option.scope === "group" && !option.groupNames.length) errors.push("Choose at least one item group.");
  if (option.scope === "item" && !option.itemUuids.length) errors.push("Choose at least one product.");
  if (option.scope !== "item") option.itemUuids = [];
  if (option.scope !== "group") option.groupNames = [];
  if (option.scope === "item") option.excludeItemUuids = [];

  const raw = Array.isArray(b.choices) ? b.choices : [];
  if (!raw.length) errors.push("Add at least one choice.");
  if (raw.length > LIMITS.choices) errors.push(`At most ${LIMITS.choices} choices.`);
  const seen = new Set();
  const labels = new Set();
  option.choices = raw.slice(0, LIMITS.choices).map((c, i) => {
    const label = text(c?.label, 60);
    if (!label) errors.push(`Choice ${i + 1} needs a name.`);
    else if (labels.has(label.toLowerCase())) errors.push(`Two choices are both called "${label}".`);
    labels.add(label.toLowerCase());
    let choiceUuid = text(c?.choiceUuid, 40);
    if (!UUID.test(choiceUuid) || seen.has(choiceUuid)) choiceUuid = uuid();
    seen.add(choiceUuid);
    const priceType = PRICE_TYPES.includes(c?.priceType) ? c.priceType : "none";
    const amount = c?.amount === "" || c?.amount == null ? 0 : Number(c.amount);
    if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) errors.push(`Choice ${i + 1}: price must be 0 or more.`);
    if (priceType === "percent" && amount > 1000) errors.push(`Choice ${i + 1}: percentage is too high.`);
    const pr = c?.production && typeof c.production === "object" ? c.production : {};
    const costAmount = pr.costAmount === "" || pr.costAmount == null ? 0 : Number(pr.costAmount);
    if (!Number.isFinite(costAmount) || costAmount < 0 || costAmount > 10000000) errors.push(`Choice ${i + 1}: cost must be 0 or more.`);
    const executionMode = ["in_house", "vendor"].includes(pr.executionMode) ? pr.executionMode : "none";
    const costType = ["per_piece", "per_sqft", "per_running_ft", "flat"].includes(pr.costType) ? pr.costType : "none";
    const production = {
      executionMode,
      serviceItemUuid: executionMode === "none" ? "" : text(pr.serviceItemUuid, 60),
      vendorUuid: executionMode === "vendor" ? text(pr.vendorUuid, 60) : "",
      costType,
      costAmount: costType === "none" || !Number.isFinite(costAmount) ? 0 : Math.round(costAmount * 100) / 100,
    };
    return {
      choiceUuid, label, priceType, production,
      amount: priceType === "none" || !Number.isFinite(amount) ? 0 : Math.round(amount * 100) / 100,
      isDefault: c?.isDefault === true, active: c?.active !== false,
    };
  });
  const defaults = option.choices.filter((c) => c.isDefault);
  if (option.selection === "one" && defaults.length > 1) errors.push("Only one choice can be the default.");
  if (defaults.some((c) => !c.active)) errors.push("The default choice must be in use.");
  return { errors, option };
}

module.exports = { normalizeOptionForm, LIMITS };
