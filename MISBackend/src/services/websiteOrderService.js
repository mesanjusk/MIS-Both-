// Orders placed on sanjusk.in are normal MIS orders.
//
// The website keeps its cart orders in this same database (web_cart_orders).
// Once a minute:
//   1. each new one becomes an MIS order, made by the same function as the New
//      Order screen, and is marked with the MIS order number;
//   2. news from the customer (proof approved, note…) is copied to the MIS order;
//   3. the MIS stage and total are written back, so the customer's order page
//      follows the work without anyone updating the website.
// Nothing is ever deleted, and an order is never made twice: the website order
// is claimed first and orders.website.orderUuid is unique.

const mongoose = require("mongoose");
const { v4: uuid } = require("uuid");
const Orders = require("../repositories/order");
const Customers = require("../repositories/customer");
const Items = require("../repositories/items");
const ItemDesign = require("../repositories/itemDesign");
const ItemPriceTable = require("../repositories/itemPriceTable");
const { createOrder } = require("./orderCreateService");
const { DESIGN_FIELDS, activeOptions, designOf, loadWeddingParent } = require("./lineData");
const { buildCustomerPhoneQuery } = require("./whatsappIdentityService");
const { listCards } = require("../utils/weddingCardItems");
const { moneyOf, orderBody, orderLine, websiteInfo, websiteStage } = require("../utils/websiteOrder");
const logger = require("../utils/logger");

const COLLECTION = "web_cart_orders";
const EVERY_MS = 60 * 1000;
const CLAIM_MS = 10 * 60 * 1000; // a claim left by a restart is tried again
const LOOK_BACK_DAYS = 45;
const PER_RUN = 10;
const NO_NUMBER = "Website customer (no mobile number)";

const cart = () => mongoose.connection.db.collection(COLLECTION);
const daysAgo = (n) => new Date(Date.now() - n * 86400000);

/** The MIS customer with this mobile number, or a new one. */
async function customerFor({ name, mobile } = {}) {
  if (!mobile) {
    const shared = await Customers.findOne({ Customer_name: NO_NUMBER }).lean();
    return shared || Customers.create({ Customer_uuid: uuid(), Customer_name: NO_NUMBER, Customer_group: "Customer", Status: "active", Tags: ["website"] });
  }
  // Saved as 9000044444, 919000044444 or +919000044444.
  const known = await Customers.findOne(buildCustomerPhoneQuery(`91${mobile}`)).lean();
  if (known) return known;
  const wanted = String(name || "").trim().slice(0, 100) || `Website ${mobile}`;
  const taken = await Customers.findOne({ Customer_name: wanted }).select("_id").lean();
  return Customers.create({ Customer_uuid: uuid(), Customer_name: taken ? `${wanted} ${mobile}` : wanted, Mobile_number: mobile, Customer_group: "Customer", Status: "active", Tags: ["website"] });
}

/** MIS item, card number, price list, add-ons and design behind each website line. */
async function linesFor(order) {
  const lines = order.lines || [];
  const designIds = lines.map((l) => l.design?.designUuid).filter(Boolean);
  const [designs, options, parent] = await Promise.all([
    designIds.length ? ItemDesign.find({ designUuid: { $in: designIds } }).select(DESIGN_FIELDS).lean() : [],
    activeOptions(), loadWeddingParent(),
  ]);
  const ids = [...new Set([...lines.map((l) => l.itemUuid), ...designs.map((d) => d.itemUuid)].filter(Boolean))];
  const [items, tables] = await Promise.all([
    Items.find({ Item_uuid: { $in: ids } }).select("Item_uuid Item_name Item_group itemType unit").lean(),
    ItemPriceTable.find({ itemUuid: { $in: ids }, status: "active" }).lean(),
  ]);
  const cards = parent ? listCards(parent) : [];
  return lines.map((line) => {
    const picked = designs.find((d) => d.designUuid === line.design?.designUuid);
    const itemUuid = line.itemUuid || picked?.itemUuid || "";
    if (parent && itemUuid === parent.Item_uuid) {
      const ref = line.card || picked?.cardRef;
      const card = cards.find((c) => c.ref === ref) || cards.find((c) => c.title === line.title);
      if (!card) return orderLine(line);
      return orderLine(line, { item: parent, card, table: null, options, design: designOf(picked, itemUuid, card) ? picked : null });
    }
    const item = items.find((i) => i.Item_uuid === itemUuid);
    if (!item) return orderLine(line);
    return orderLine(line, { item, card: null, table: tables.find((t) => t.itemUuid === itemUuid) || null, options, design: designOf(picked, itemUuid, null) ? picked : null });
  });
}

const linkOf = (o) => ({ "mis.orderUuid": o.Order_uuid, "mis.orderNumber": o.Order_Number, "mis.stage": o.stage, "mis.linkedAt": new Date() });

/** Makes the MIS order for one website order. Returns its number, or null when another run has it. */
async function importOne(orderUuid, now = new Date()) {
  const claimed = await cart().findOneAndUpdate(
    { orderUuid, "mis.orderUuid": { $exists: false }, $or: [{ "mis.claimedAt": { $exists: false } }, { "mis.claimedAt": { $lt: new Date(now - CLAIM_MS) } }] },
    { $set: { "mis.claimedAt": now } }, { returnDocument: "after", includeResultMetadata: false },
  );
  if (!claimed) return null;
  let made = await Orders.findOne({ "website.orderUuid": orderUuid }).select("Order_uuid Order_Number stage").lean();
  if (!made) {
    const customer = await customerFor({ name: claimed.customer?.name, mobile: claimed.customer?.mobile });
    const body = orderBody(claimed, { customerUuid: customer.Customer_uuid, items: await linesFor(claimed) });
    // The website already worked the price out on its server, so it is kept.
    const { status, data } = await createOrder(body, { admin: true, user: "sanjusk.in", website: websiteInfo(claimed) });
    if (status !== 200) throw new Error(data.message);
    made = data.result;
  }
  await cart().updateOne({ orderUuid }, { $set: linkOf(made) });
  return made.Order_Number;
}

async function importNew() {
  const waiting = await cart().find({ "mis.orderUuid": { $exists: false }, stage: { $nin: ["cancelled", "delivered"] }, createdAt: { $gte: daysAgo(LOOK_BACK_DAYS) } })
    .project({ orderUuid: 1, orderNumber: 1 }).sort({ createdAt: 1 }).limit(PER_RUN).toArray();
  const numbers = [];
  for (const { orderUuid, orderNumber } of waiting) {
    try {
      const n = await importOne(orderUuid);
      if (n) { numbers.push(n); logger.info({ websiteOrder: orderNumber, order: n }, "[website-orders] added to MIS"); }
    } catch (err) {
      // It stays claimed for a few minutes and is then tried again.
      logger.error({ websiteOrder: orderNumber, err: err?.message }, "[website-orders] could not be added; it will be tried again");
    }
  }
  return numbers;
}

/** Customer news to MIS, MIS progress to the website. */
async function syncLinked(now = new Date()) {
  const linked = await cart().find({ "mis.orderUuid": { $type: "string" }, $or: [{ stage: { $nin: ["delivered", "cancelled"] } }, { stageUpdatedAt: { $gte: daysAgo(LOOK_BACK_DAYS) } }] })
    .project({ "lines.print": 0, "lines.options": 0, idempotencyKey: 0, guestKey: 0 }).sort({ createdAt: -1 }).limit(500).toArray();
  if (!linked.length) return 0;
  const orders = await Orders.find({ Order_uuid: { $in: linked.map((o) => o.mis.orderUuid) } })
    .select("Order_uuid Order_Number Customer_uuid stage Items.Amount extraCharges billStatus manualBillStatus website").lean();
  const byUuid = new Map(orders.map((o) => [o.Order_uuid, o]));
  let changed = 0;
  for (const web of linked) {
    const order = byUuid.get(web.mis.orderUuid);
    if (!order) continue;
    const { news, name, mobile, changedAt } = websiteInfo(web);
    const lateNumber = Boolean(mobile && order.website && !order.website.mobile);
    if (order.website && (lateNumber || +new Date(changedAt || 0) > +new Date(order.website.changedAt || 0))) {
      const set = { "website.news": news, "website.name": name, "website.mobile": mobile, "website.changedAt": changedAt };
      // The number came after the order: move it off the shared customer, unless staff already did.
      if (lateNumber && order.Customer_uuid === (await customerFor()).Customer_uuid) set.Customer_uuid = (await customerFor({ name, mobile })).Customer_uuid;
      await Orders.updateOne({ _id: order._id }, { $set: set });
    }
    const { amount, paid } = moneyOf(order), stage = websiteStage(order.stage);
    const moved = order.stage !== web.mis.stage;
    if (!moved && web.mis.amount === amount && web.mis.paid === paid) continue;
    changed += 1;
    // `updatedAt` stays: it marks what the customer or website staff changed.
    await cart().updateOne({ orderUuid: web.orderUuid }, {
      $set: { "mis.stage": order.stage, "mis.amount": amount, "mis.paid": paid, "mis.syncedAt": now, ...(moved && stage !== web.stage ? { stage, stageUpdatedAt: now } : {}) },
      ...(moved && stage !== web.stage ? { $push: { stageHistory: { $each: [{ stage, note: "", by: "MIS", at: now }], $slice: -200 } } } : {}),
    });
  }
  return changed;
}

let running = false;
async function runWebsiteOrderSync() {
  if (running || mongoose.connection.readyState !== 1) return null;
  running = true;
  try {
    const added = await importNew();
    return { added, changed: await syncLinked() };
  } catch (err) {
    logger.error({ err: err?.message }, "[website-orders] sync failed");
    return null;
  } finally { running = false; }
}

function initWebsiteOrderSync() {
  void runWebsiteOrderSync();
  setInterval(runWebsiteOrderSync, EVERY_MS).unref();
}

module.exports = { customerFor, importOne, importNew, syncLinked, runWebsiteOrderSync, initWebsiteOrderSync };
