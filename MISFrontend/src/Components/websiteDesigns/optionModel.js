// Add-on options screen: pure helpers, unit-tested. The server checks
// everything again (MISBackend/src/utils/itemOptionForm.js).

export const PRICE_TYPES = [
  ['none', 'No extra charge'],
  ['per_piece', '₹ per piece'],
  ['per_sqft', '₹ per sq ft (size products)'],
  ['per_running_ft', '₹ per running ft of edge (size products)'],
  ['flat', '₹ one time per order line'],
  ['percent', '% of the product price'],
];
export const SCOPES = [['all', 'Every product'], ['group', 'Products in chosen item groups'], ['item', 'Chosen products only']];

// Ready-made starting points staff can pick from.
export const PRESETS = [
  { name: 'Printing sides', selection: 'one', required: true, choices: [['Single side', 'none', '', true], ['Front and back', 'per_piece', '']] },
  { name: 'Lamination', selection: 'one', choices: [['Without', 'none', '', true], ['Matte', 'per_piece', ''], ['Gloss', 'per_piece', '']] },
  { name: 'Print', selection: 'one', choices: [['Without print', 'none', '', true], ['With print', 'per_piece', '']] },
  { name: 'Packing', selection: 'one', choices: [['Without', 'none', '', true], ['With', 'per_piece', '']] },
  { name: 'Acrylic', selection: 'one', choices: [['Without', 'none', '', true], ['With', 'per_piece', '']] },
  { name: 'Doori', selection: 'one', choices: [['Without', 'none', '', true], ['With', 'per_piece', '']] },
  { name: 'Name label', selection: 'one', choices: [['Without', 'none', '', true], ['With', 'per_piece', '']] },
  { name: 'Finishing', selection: 'many', choices: [['Die cut', 'flat', ''], ['Rounded corners', 'per_piece', ''], ['Spot UV', 'per_piece', '']] },
  { name: 'Frame', selection: 'one', choices: [['No frame', 'none', '', true], ['With frame', 'per_running_ft', '']] },
  { name: 'Installation', selection: 'one', choices: [['Pick up from shop', 'none', '', true], ['With installation', 'flat', '']] },
  { name: 'Eyelets', selection: 'one', choices: [['No eyelets', 'none', '', true], ['With eyelets', 'per_piece', '']] },
];

const newId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : '');
export const COST_TYPES = [['none', 'No cost tracked'], ['per_piece', '₹ per piece'], ['per_sqft', '₹ per sq ft'], ['per_running_ft', '₹ per running ft'], ['flat', '₹ one time']];
export const emptyProduction = () => ({ executionMode: 'none', serviceItemUuid: '', vendorUuid: '', costType: 'none', costAmount: '' });
export const emptyChoice = (label = '', priceType = 'none', amount = '', isDefault = false) =>
  ({ choiceUuid: newId(), label, priceType, amount, isDefault, active: true, production: emptyProduction() });

export function emptyOption(preset) {
  return {
    optionUuid: '', name: preset?.name || '', help: '', scope: 'item', groupNames: [], itemUuids: [], excludeItemUuids: [],
    selection: preset?.selection || 'one', required: Boolean(preset?.required), status: 'active', sortOrder: 0, revision: 0,
    choices: preset ? preset.choices.map(([l, t, a, d]) => emptyChoice(l, t, a, Boolean(d))) : [emptyChoice()],
  };
}

export const fromView = (v) => ({
  ...emptyOption(), ...v,
  choices: (v.choices || []).map((c) => {
    const production = { ...emptyProduction(), ...(c.production || {}) };
    if (production.costType === 'none') production.costAmount = '';
    return { ...c, amount: c.priceType === 'none' ? '' : c.amount, production };
  }),
});

export function toPayload(o) {
  return {
    name: o.name.trim(), help: o.help.trim(), scope: o.scope, groupNames: o.groupNames, itemUuids: o.itemUuids,
    excludeItemUuids: o.excludeItemUuids, selection: o.selection, required: o.selection === 'one' && o.required,
    status: o.status, sortOrder: Number(o.sortOrder) || 0,
    choices: o.choices.map((c) => ({ choiceUuid: c.choiceUuid, label: c.label.trim(), priceType: c.priceType,
      amount: c.priceType === 'none' || c.amount === '' ? 0 : Number(c.amount), isDefault: c.isDefault, active: c.active,
      production: {
        executionMode: c.production.executionMode, serviceItemUuid: c.production.serviceItemUuid, vendorUuid: c.production.vendorUuid,
        costType: c.production.costType, costAmount: c.production.costType === 'none' || c.production.costAmount === '' ? 0 : Number(c.production.costAmount),
      } })),
  };
}

export function optionProblems(o) {
  const out = [];
  if (!o.name.trim()) out.push('Give the option a name.');
  if (o.scope === 'group' && !o.groupNames.length) out.push('Choose at least one item group.');
  if (o.scope === 'item' && !o.itemUuids.length) out.push('Choose at least one product.');
  if (!o.choices.length) out.push('Add at least one choice.');
  const seen = new Set();
  o.choices.forEach((c, i) => {
    const l = c.label.trim().toLowerCase();
    if (!l) out.push(`Choice ${i + 1} needs a name.`);
    else if (seen.has(l)) out.push(`Two choices are both called "${c.label.trim()}".`);
    seen.add(l);
    if (c.priceType !== 'none' && !(c.amount === '' || Number(c.amount) >= 0)) out.push(`Choice ${i + 1}: price must be 0 or more.`);
    if (c.production.costType !== 'none' && !(c.production.costAmount === '' || Number(c.production.costAmount) >= 0)) out.push(`Choice ${i + 1}: cost must be 0 or more.`);
  });
  if (o.selection === 'one' && o.choices.filter((c) => c.isDefault).length > 1) out.push('Only one choice can be the default.');
  return out;
}

/** A choice in use whose price was never entered: customers do not see it. */
export const priceMissing = (o) => (o.choices || []).some((c) => c.active !== false && c.priceType !== 'none' && !(Number(c.amount) > 0));

export function priceText(c) {
  const a = Number(c.amount) || 0;
  if (c.priceType !== 'none' && !a) return 'price missing';
  switch (c.priceType) {
    case 'per_piece': return `+₹${a} per piece`;
    case 'per_sqft': return `+₹${a} per sq ft`;
    case 'per_running_ft': return `+₹${a} per running ft`;
    case 'flat': return `+₹${a} one time`;
    case 'percent': return `+${a}%`;
    default: return 'No extra charge';
  }
}

export function scopeText(o, productName = (id) => id) {
  if (o.scope === 'all') return 'Every product' + (o.excludeItemUuids.length ? ` except ${o.excludeItemUuids.length}` : '');
  if (o.scope === 'group') return o.groupNames.join(', ');
  const names = o.itemUuids.slice(0, 3).map(productName);
  return names.join(', ') + (o.itemUuids.length > 3 ? ` +${o.itemUuids.length - 3} more` : '');
}
