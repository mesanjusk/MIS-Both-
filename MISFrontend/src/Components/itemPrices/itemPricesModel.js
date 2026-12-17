// Options & prices screen: plain helpers, no React.

export const MODES = [
  { value: 'pack', label: 'Fixed rate per pack', help: 'Art card, flyers: one rate for e.g. 1000 pcs. Other quantities use that rate per piece.' },
  { value: 'sqft', label: 'Rate per sq ft', help: 'Flex, vinyl: width × height typed at billing, rate per sq ft, minimum sq ft per piece.' },
  { value: 'piece', label: 'Rate per piece', help: 'Mugs, ID cards: rate per piece, lower rates from higher quantities.' },
];

export const UNITS = [
  { value: 'in', label: 'Inches' },
  { value: 'ft', label: 'Feet' },
  { value: '', label: 'No size (pieces)' },
];

export const MAX_OPTIONS = 10;

export const emptyTable = () => ({ mode: 'pack', sizeUnit: 'in', options: [{ key: 'size', name: 'Size', ask: true }], rows: [], status: 'active', revision: 0 });

export const modeLabel = (mode) => MODES.find((m) => m.value === mode)?.label || '';
export const unitLabel = (unit) => UNITS.find((u) => u.value === unit)?.label || '';
export const qtyLabel = (mode) => (mode === 'pack' ? 'Pack qty' : mode === 'piece' ? 'From qty' : '');
export const rateLabel = (mode) => (mode === 'pack' ? 'Rate for pack' : mode === 'piece' ? 'Rate / pc' : 'Rate / sq ft');

/** One line for the item screen: "58 rows · Fixed rate per pack · Inches · asks Size, GSM…". */
export function summary(table) {
  if (!table || !table.rows?.length) return 'Not set. Add sizes, GSM, paper… and their rates here, not as new items.';
  const asked = table.options.filter((o) => o.ask).map((o) => o.name);
  return [
    `${table.rows.length} price row${table.rows.length === 1 ? '' : 's'}`,
    modeLabel(table.mode),
    table.sizeUnit ? unitLabel(table.sizeUnit) : '',
    asked.length ? `asks ${asked.join(', ')}` : '',
    table.status === 'off' ? 'switched off' : '',
  ].filter(Boolean).join(' · ');
}

const keyFor = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'o_$1').slice(0, 30) || 'option';

export function addOption(table, name) {
  const clean = String(name || '').trim().slice(0, 40);
  if (!clean || table.options.length >= MAX_OPTIONS) return table;
  if (table.options.some((o) => o.name.toLowerCase() === clean.toLowerCase())) return table;
  let key = keyFor(clean);
  const keys = new Set(table.options.map((o) => o.key));
  for (let i = 2; keys.has(key); i += 1) key = `${keyFor(clean).slice(0, 27)}_${i}`;
  return { ...table, options: [...table.options, { key, name: clean, ask: true }] };
}

export function updateOption(table, key, patch) {
  return { ...table, options: table.options.map((o) => (o.key === key ? { ...o, ...patch } : o)) };
}

/** Remove an option and its values from every row. */
export function removeOption(table, key) {
  return {
    ...table,
    options: table.options.filter((o) => o.key !== key),
    rows: table.rows.map((r) => {
      const values = { ...r.values };
      delete values[key];
      return { ...r, values };
    }),
  };
}

export function moveOption(table, key, dir) {
  const i = table.options.findIndex((o) => o.key === key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= table.options.length) return table;
  const options = table.options.slice();
  [options[i], options[j]] = [options[j], options[i]];
  return { ...table, options };
}

export function addRow(table, copyFrom) {
  const base = copyFrom ? { ...copyFrom, values: { ...copyFrom.values }, rowUuid: undefined } : { values: {}, qty: table.mode === 'pack' ? 1000 : 1, rate: '', days: '', cost: '', minSqft: '' };
  return { ...table, rows: [...table.rows, { ...base, active: true }] };
}

export function updateRow(table, index, patch) {
  return { ...table, rows: table.rows.map((r, i) => (i === index ? { ...r, ...patch, values: { ...r.values, ...(patch.values || {}) } } : r)) };
}

export function removeRow(table, index) {
  return { ...table, rows: table.rows.filter((_r, i) => i !== index) };
}

/** Rows whose any value contains the search text; keeps each row's position for editing. */
export function filterRows(rows, search) {
  const q = String(search || '').trim().toLowerCase();
  const all = rows.map((row, index) => ({ row, index }));
  if (!q) return all;
  return all.filter(({ row }) => Object.values(row.values || {}).some((v) => String(v).toLowerCase().includes(q))
    || [row.qty, row.rate].some((v) => String(v ?? '').includes(q)));
}

/** What the save call sends. */
export function payload(table) {
  return {
    mode: table.mode, sizeUnit: table.sizeUnit, status: table.status || 'active', expectedRevision: table.revision || 0,
    options: table.options.map(({ key, name, ask }) => ({ key, name, ask })),
    rows: table.rows.map((r) => ({ rowUuid: r.rowUuid, values: r.values, qty: r.qty, rate: r.rate, days: r.days, cost: r.cost, minSqft: r.minSqft, active: r.active !== false })),
  };
}
