/*
 * One-time: create a shareable invoice (public_invoices) for every order with
 * billable items that does not have one yet. Orders that already have an
 * invoice are skipped, so it is safe to re-run.
 * Formerly POST /api/public-invoices/migrate.
 *
 *   node scripts/one-time/create-public-invoices.js           # report
 *   node scripts/one-time/create-public-invoices.js --apply   # write
 */
const { run } = require('./_run');
const PublicInvoice = require('../../src/repositories/publicInvoice');
const Orders = require('../../src/repositories/order');
const Customers = require('../../src/repositories/customer');
const { loadProfileSnapshot } = require('../../src/routes/PublicInvoice');

run('create-public-invoices', async ({ apply }) => {
  const { storeName, addressLines, phone, email, gst, upiId, upiName } = await loadProfileSnapshot();
  const orders = await Orders.find({
    'Items.0': { $exists: true },
    Items: { $elemMatch: { Amount: { $gt: 0 } } },
  }).sort({ createdAt: -1 }).lean();

  const uuids = [...new Set(orders.map((o) => o.Customer_uuid).filter(Boolean))];
  const customers = await Customers.find({ Customer_uuid: { $in: uuids } }).select('Customer_uuid Customer_name').lean();
  const customerMap = Object.fromEntries(customers.map((c) => [c.Customer_uuid, c]));
  const existing = new Set((await PublicInvoice.find({ docType: { $ne: 'receipt' } }, { orderNumber: 1 }).lean())
    .map((d) => String(d.orderNumber)));

  const docs = [];
  let skipped = 0;
  for (const order of orders) {
    const num = String(order.Order_Number || '');
    if (existing.has(num)) { skipped += 1; continue; }
    const items = (order.Items || []).filter((i) => Number(i.Amount) > 0).map((i) => ({
      Item: i.Item || '', Quantity: i.Quantity || 0, Rate: i.Rate || 0, Amount: i.Amount || 0, Remark: i.Remark || '',
    }));
    docs.push({
      docType: 'invoice',
      orderNumber: num,
      partyName: customerMap[order.Customer_uuid]?.Customer_name || order.Customer_uuid || 'Customer',
      dateStr: new Date(order.createdAt || Date.now()).toLocaleDateString('en-GB'),
      storeName, addressLines, phone, email, gst, upiId, upiName,
      items,
      extraCharges: Array.isArray(order.extraCharges) ? order.extraCharges : [],
      grandTotal: items.reduce((s, i) => s + Number(i.Amount), 0),
      cloudinaryUrl: '',
    });
  }
  if (apply) {
    for (let i = 0; i < docs.length; i += 50) {
      await PublicInvoice.insertMany(docs.slice(i, i + 50), { ordered: false });
    }
  }
  return {
    invoicedOrders: orders.length,
    alreadyHaveInvoice: skipped,
    missingInvoice: docs.length,
    created: apply ? docs.length : 0,
    alreadyComplete: docs.length === 0,
  };
});
