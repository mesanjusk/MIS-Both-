const Orders = require('../repositories/order');
const Customers = require('../repositories/customer');
const Links = require('../repositories/DesignFileLink');
const Transaction = require('../repositories/transaction');
const { getAuthorizedDriveClient } = require('./googleDriveOAuthService');
const { tierFor } = require('../utils/roleHierarchy');
const logger = require('../utils/logger');
const mongoose = require('mongoose');

const fail = (message, statusCode = 409) => Object.assign(new Error(message), { statusCode });
const safeName = value => String(value || '').replace(/[\\/:*?"<>|#%{}~&]/g, ' ').replace(/\s+/g, ' ').trim();
const hasPostedBill = order => Boolean(order.invoiceTxnUuid || order.invoiceTxnId || order.billPaidTxnUuid || order.billPaidTxnId || order.billPaidAt || order.billStatus === 'paid' || order.manualBillPaid || order.manualBillStatus === 'paid');
const hasBillableItems = order => Number(order.Amount || 0) > 0 || Number(order.saleSubtotal || 0) > 0 || (order.Items || []).some(item => Number(item.Amount || 0) > 0) || (order.extraCharges || []).some(item => Number(item.amount || 0) > 0);
const ledgerFilter = order => ({ Order_uuid: order.Order_uuid, $or: [{ Source: /^business:customer_/i }, { Customer_uuid: { $ne: null, $exists: true } }] });
function assertCanChange(order, actor) {
  if (hasPostedBill(order)) throw fail('This order has a posted invoice or payment. Ask Accounts to correct the ledger before changing the customer.');
  if ((!order.isTemporary || hasBillableItems(order)) && tierFor(actor?.userGroup || actor?.User_group) < 4) throw fail('Only an admin or owner can change the customer on a real or billable order.', 403);
}
function fileHasNumber(name, number) {
  const match = String(name || '').match(/^(\d+)(?:[\s_-]+.+)?\.cdr$/i);
  return Boolean(match && Number(match[1]) === Number(number));
}
async function changeCustomer({ orderId, fileId, customerUuid, actor }) {
  if (typeof orderId !== 'string' || !orderId || typeof customerUuid !== 'string' || !customerUuid) throw fail('Choose an existing order and customer.', 400);
  const order = await Orders.findOne(mongoose.isValidObjectId(orderId) ? { _id: orderId } : { Order_uuid: orderId }).lean();
  if (!order) throw fail('Order not found. Link this design to an order first.', 404);
  const customer = await Customers.findOne({ Customer_uuid: customerUuid }).lean();
  if (!customer || String(customer.Customer_group || '').toLowerCase() === 'temp' || String(customer.Status || '').toLowerCase() === 'inactive') throw fail('Select an active actual customer account.', 400);
  const changing = order.Customer_uuid !== customerUuid;
  if (changing) {
    assertCanChange(order, actor);
    if (await Transaction.exists(ledgerFilter(order))) throw fail('Customer ledger entries exist for this order. Ask Accounts to correct them first.');
  } else if ((!order.isTemporary || hasBillableItems(order)) && tierFor(actor?.userGroup || actor?.User_group) < 4) {
    throw fail('Only an admin or owner can change a real or billable order.', 403);
  }
  if (order.autoDesignPendingCustomer || (order.autoDesignRenameLease && new Date(order.autoDesignRenameLease) > new Date())) throw fail('Another customer rename is pending. Refresh and retry.');
  const links = await Links.find({ orderUuid: order.Order_uuid }).lean();
  const candidates = links.filter(link => /\.cdr$/i.test(link.fileName || ''));
  const primary = order.driveFile?.fileId;
  const selected = fileId || primary || (candidates.length === 1 ? candidates[0].driveFileId : null);
  let drive, current, name;
  let warning = !selected && candidates.length > 1 ? 'Account updated. Multiple linked CDRs exist; select the specific design file to rename it.' : '';
  if (selected) {
    drive = await getAuthorizedDriveClient();
    current = (await drive.files.get({ fileId: selected, fields: 'id,name,parents,trashed,mimeType', supportsAllDrives: true })).data;
    const link = await Links.findOne({ driveFileId: selected }).lean();
    if (link?.orderUuid && link.orderUuid !== order.Order_uuid) throw fail('This file belongs to another order.');
    if (selected !== primary && !links.some(l => l.driveFileId === selected) && !fileHasNumber(current.name, order.Order_Number)) throw fail('File is not linked to this order.');
    if (current.trashed || !current.parents?.[0]) throw fail('The linked Drive file is missing or trashed.');
    if (/\.cdr$/i.test(current.name)) {
      if (selected === process.env.DRIVE_TEMPLATE_FILE_ID || /^\d+\.cdr$/i.test(current.name)) throw fail('The blank template cannot be assigned to a customer.');
      const prefix = String(current.name).match(/^(\d+)[\s_-]+/);
      if (prefix && Number(prefix[1]) !== Number(order.Order_Number)) throw fail('The file number belongs to another order. Correct the link first.');
      name = order.Order_Number + ' ' + safeName(customer.Customer_name) + '.cdr';
      if (current.name !== name) {
        const escaped = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        const folder = String(current.parents[0]).replace(/'/g, "\\'");
        const { data } = await drive.files.list({ q: "'" + folder + "' in parents and trashed = false and name = '" + escaped + "'", fields: 'files(id)', supportsAllDrives: true, includeItemsFromAllDrives: true });
        if ((data.files || []).some(f => f.id !== selected)) throw fail('A CDR with the new filename already exists.');
      }
    } else if (fileId) throw fail('Select a CorelDRAW file.', 400);
  }
  // Compare-and-set protects the order against another mapping or a newly
  // recorded invoice. Never change stage, invoice, receipts, assignment or items.
  const filter = { _id: order._id, Customer_uuid: order.Customer_uuid, autoDesignPendingCustomer: null,
    $or: [{ autoDesignRenameLease: null }, { autoDesignRenameLease: { $lt: new Date() } }] };
  if (changing) Object.assign(filter, { invoiceTxnUuid: order.invoiceTxnUuid || null, invoiceTxnId: order.invoiceTxnId || null,
    billPaidTxnUuid: order.billPaidTxnUuid || null, billPaidTxnId: order.billPaidTxnId || null, billPaidAt: order.billPaidAt || null, billStatus: { $ne: 'paid' }, manualBillPaid: { $ne: true }, manualBillStatus: { $ne: 'paid' } });
  const patch = { Customer_uuid: customerUuid, ...(order.autoDesignIntake ? { autoDesignName: customer.Customer_name } : {}) };
  const result = await Orders.updateOne(filter, { $set: patch });
  if (!result.matchedCount) throw fail('Order changed while saving. Refresh and retry.');
  try {
    await Links.updateMany({ orderUuid: order.Order_uuid }, { $set: { customerUuid, customerName: customer.Customer_name } });
    if (name) {
      if (current.name !== name) await drive.files.update({ fileId: selected, supportsAllDrives: true, requestBody: { name }, fields: 'id,name' });
      await Links.updateOne({ driveFileId: selected, $or: [{ orderUuid: order.Order_uuid }, { orderUuid: null }] }, { $set: { orderUuid: order.Order_uuid, orderNumber: order.Order_Number, customerUuid, customerName: customer.Customer_name, fileName: name } }, { upsert: true });
      if (!primary || selected === primary) {
        const driveFile = { ...(order.driveFile || {}), status: 'created', fileId: selected, name, folderId: current.parents[0], webViewLink: 'https://drive.google.com/file/d/' + selected + '/view' };
        await Orders.updateOne({ _id: order._id, Customer_uuid: customerUuid }, { $set: { driveFile } });
        patch.driveFile = driveFile;
      }
    }
  } catch (err) {
    logger.warn({ orderNumber: order.Order_Number, message: String(err.message).slice(0, 250) }, 'workflow customer account saved; file metadata sync incomplete');
    warning = 'Customer account saved, but Drive/link synchronization failed. Select the same customer again to retry.';
  }
  logger.info({ orderNumber: order.Order_Number, actorId: actor?.id || '' }, 'workflow customer account updated');
  return { orderNumber: order.Order_Number, customerName: customer.Customer_name, patch, name: warning ? null : name || null, warning };
}
module.exports = { changeCustomer, hasPostedBill, hasBillableItems, assertCanChange, fileHasNumber, ledgerFilter };
