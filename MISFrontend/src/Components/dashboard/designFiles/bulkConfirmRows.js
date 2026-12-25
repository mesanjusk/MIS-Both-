// Rules for "Confirm selected together", kept apart from the dialog so they can be tested.
export const MAX_BULK_CONFIRM = 25;

const clean = (value) => String(value || '').trim();
const lower = (value) => clean(value).toLowerCase();

/** "1669 - Sagrika Hotel VC.cdr" → "Sagrika Hotel VC" */
export function fileTitle(fileName) {
  const base = clean(fileName).replace(/\.[a-z0-9]{2,4}$/i, '');
  return base.replace(/^(?:ORD-?)?\d+[\s\-_]+/i, '').replace(/\s+/g, ' ').trim() || base;
}

/**
 * The customer already on the draft order, or the one whose full name starts
 * the file name. Two customers with the same name → no guess.
 */
export function suggestCustomer(file, customers) {
  const only = (name) => {
    const hits = customers.filter((c) => lower(c.Customer_name) === lower(name));
    return hits.length === 1 ? hits[0] : null;
  };
  const drafted = file.customerName && only(file.customerName);
  if (drafted && !/^temp\b/i.test(drafted.Customer_name)) return drafted;

  const title = lower(fileTitle(file.fileName));
  const starts = customers.filter((c) => {
    const name = lower(c.Customer_name);
    return name.length >= 4 && !/^temp\b/.test(name) && (title === name || title.startsWith(`${name} `));
  });
  if (!starts.length) return null;
  const longest = starts.reduce((a, b) => (clean(b.Customer_name).length > clean(a.Customer_name).length ? b : a));
  return only(longest.Customer_name);
}

export function buildRow(file, customers) {
  const customer = suggestCustomer(file, customers);
  const title = fileTitle(file.fileName);
  // "Sagrika Hotel VC" with customer "Sagrika Hotel" leaves "VC" as the item.
  const rest = customer && lower(title).startsWith(`${lower(customer.Customer_name)} `)
    ? title.slice(clean(customer.Customer_name).length).replace(/^[\s\-_]+/, '')
    : '';
  return {
    file, customer, suggested: Boolean(customer), item: rest || title,
    qty: '', rate: '', assigneeId: '', status: 'edit', message: '',
  };
}

/** Why a row cannot be sent yet, or '' when it is ready. */
export function rowProblem(row, itemNames, rows = [row]) {
  if (row.status === 'done') return '';
  if (!row.customer) return 'Choose the customer';
  if (!clean(row.item)) return 'Enter the item';
  if (row.qty !== '' && !(Number(row.qty) > 0)) return 'Quantity must be more than 0';
  if (row.rate !== '' && !(Number(row.rate) > 0)) return 'Rate must be more than 0, or empty';
  if (row.rate !== '') {
    if (row.qty === '') return 'Enter the quantity for the bill';
    if (!itemNames.has(lower(row.item))) return 'To bill now, choose an item from the list';
  }
  const uuid = row.file.orderUuid;
  if (uuid && rows.find((other) => other.file.orderUuid === uuid) !== row) {
    return `Order #${row.file.orderNumber} is already in another row. Remove this one`;
  }
  return '';
}

/** The request body for one row — the same one the single confirm window sends. */
export function rowPayload(row) {
  const { file, customer } = row;
  const billed = row.rate !== '';
  const qty = Number(row.qty);
  const rate = Number(row.rate);
  const item = clean(row.item);
  return {
    fileId: file.fileId,
    fileName: file.fileName,
    orderUuid: file.orderUuid || undefined,
    customerUuid: customer.Customer_uuid,
    mobileNumber: clean(customer.Mobile),
    orderMode: billed ? 'items' : 'note',
    itemDetails: billed ? '' : `${item}${row.qty !== '' ? ` Qty ${qty}` : ''}`,
    items: billed
      ? [{ itemName: item, qty, rate, amount: Math.round(qty * rate * 100) / 100, remark: fileTitle(file.fileName) }]
      : [],
    extraCharges: [],
    stage: 'print',
    assigneeId: row.assigneeId || null,
    fromArchive: true,
  };
}
