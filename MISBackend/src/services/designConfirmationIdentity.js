const { v5: uuidv5 } = require('uuid');
const confirmationUuid = fileId => uuidv5('mis-confirm-design:' + fileId, uuidv5.URL);
const conflict = message => Object.assign(new Error(message), { statusCode: 409 });
function selectExistingOrder({ directOrders = [], linkedOrder, link, numberedOrder, expectedOrderUuid }) {
  const candidates = [...directOrders, ...(linkedOrder ? [linkedOrder] : []), ...(numberedOrder ? [numberedOrder] : [])];
  const byUuid = new Map(candidates.map(order => [order.Order_uuid, order]));
  if (link?.orderUuid && !linkedOrder) throw conflict('The design link points to a missing order. Repair the link before confirming.');
  if (byUuid.size > 1) throw conflict('This file is linked to conflicting order numbers. Resolve the existing orders before confirming; no new number was allocated.');
  const order = byUuid.values().next().value || null;
  if (expectedOrderUuid && order?.Order_uuid !== expectedOrderUuid) throw conflict('The order link has changed. Refresh the design board before confirming.');
  if (order?.autoDesignPendingCustomer || (order?.autoDesignRenameLease && new Date(order.autoDesignRenameLease) > new Date())) throw conflict('Customer rename is pending. Resolve it before confirming.');
  if (order && !order.isTemporary) throw conflict('Order #' + order.Order_Number + ' is already confirmed. Use the existing MIS order.');
  return order;
}
module.exports = { confirmationUuid, selectExistingOrder };
