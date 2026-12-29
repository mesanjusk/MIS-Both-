// Turns an order placed on sanjusk.in (web_cart_orders) into what the New Order
// screen sends, and MIS progress back into the website's words.
// Pure functions, no database access; services/websiteOrderService.js does that.

const { quoteLine } = require("./lineQuote");

const text = (v, max = 300) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const money = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const FT = { ft: 1, in: 1 / 12, cm: 1 / 30.48, mm: 1 / 304.8 };

const designText = (d) => (d ? [text(d.name, 80), d.code && d.code !== d.name ? `(${text(d.code, 40)})` : ""].filter(Boolean).join(" ") : "");
const sizeText = (o) => (o.width && o.height ? `${o.width} x ${o.height} ${o.sizeUnit || ""}`.trim() : "");

/** What the customer picked, in the shape MIS keeps on a bill line. */
function choiceOf(line, { card, table }) {
  const o = line.options || {}, choice = { values: o.choices || {} };
  if (o.width && o.height) {
    // A price list has its own unit; everything else is measured in feet here.
    const k = table ? 1 : FT[o.sizeUnit] || 1;
    choice.width = Math.round(o.width * k * 1000) / 1000;
    choice.height = Math.round(o.height * k * 1000) / 1000;
  }
  if (line.design?.designUuid) choice.designUuid = line.design.designUuid;
  if (card) {
    choice.card = card.ref;
    choice.services = (o.selected || []).filter((s) => s !== "card");
  }
  if (o.addons && Object.keys(o.addons).length) choice.addons = Object.fromEntries(Object.entries(o.addons).map(([k, v]) => [k, [v].flat()]));
  return choice;
}

/**
 * One order line. The amount is the one the customer was shown.
 * data: { item, card, table, options, design } from MIS, or {} when the item is gone.
 */
function orderLine(line, data = {}) {
  const { item, card, table, design } = data;
  const o = line.options || {}, qty = Number(o.qty) || 1;
  const total = line.priceOnRequest || line.estimate == null ? 0 : money(line.estimate);
  const row = { Item: card ? card.itemName : text(item?.Item_name || line.title || "Website order", 160), Quantity: qty, Rate: total ? Math.round((total / qty) * 10000) / 10000 : 0, Amount: total };
  const said = [designText(line.design), sizeText(o), ...(line.addons || []).map((a) => text(a, 120))];
  let remark = said.filter(Boolean).join(" · ");
  if (item) {
    const choice = choiceOf(line, { card, table });
    let q = quoteLine({ ...data, qty, choice: { ...choice, baseRate: total ? 1 : 0 } });
    if (!card && !table && total && !q.error) {
      // The rate without add-ons is what is left of the website's price.
      choice.baseRate = Math.max(0, Math.round(((total - q.addonsTotal) / qty) * 10000) / 10000);
      q = quoteLine({ ...data, qty, choice });
    }
    if (card || table || choice.designUuid || choice.addons) row.priceChoice = choice;
    if (q.summary && design) remark = [q.summary, card || table ? "" : sizeText(o)].filter(Boolean).join(" · ");
    else if (q.summary && (card || table)) remark = q.summary;
  }
  const note = text(line.print?.notes, 200);
  row.Remark = [remark, note && `Note: ${note}`].filter(Boolean).join(" · ") || text(line.title, 160);
  return row;
}

/** What staff need to see on the MIS order. Names, dates and links only; no browser or retry keys. */
function websiteInfo(order) {
  const news = [];
  for (const a of order.approvals || []) {
    const what = a.kind === "proof" ? "the proof" : `the price${a.paise ? ` ₹${(a.paise / 100).toLocaleString("en-IN")}` : ""}`;
    news.push({ at: a.at, text: `${a.decision === "approved" ? "Customer approved" : "Customer asked to change"} ${what}${a.note ? `: ${text(a.note)}` : ""}` });
  }
  for (const h of order.stageHistory || []) if (/^Website (published|paused)/.test(h.note || "")) news.push({ at: h.at, text: text(h.note) });
  return {
    orderUuid: order.orderUuid, orderNumber: order.orderNumber, placedAt: order.createdAt,
    name: text(order.customer?.name, 80), mobile: text(order.customer?.mobile, 15),
    estimate: money(order.estimate || 0), needsQuote: Boolean(order.needsQuote), notes: String(order.notes || "").trim().slice(0, 1000),
    delivery: order.delivery?.method === "delivery" ? [order.delivery.address, order.delivery.city, order.delivery.pincode].map((x) => text(x, 400)).filter(Boolean).join(", ") : "",
    weddingDate: text(order.weddingDate, 10), neededBy: text(order.neededBy, 10),
    lines: (order.lines || []).map((l) => ({
      title: text(l.title, 160), design: designText(l.design), qty: Number(l.options?.qty) || 1, image: text(l.design?.image || l.images?.[0], 400),
      artwork: Boolean(l.print), photos: (l.photos || []).length, website: Boolean(l.website),
    })),
    news: news.sort((a, b) => new Date(a.at) - new Date(b.at)).slice(-20),
    changedAt: order.updatedAt || order.createdAt,
  };
}

/** The body of POST /addOrder. */
function orderBody(order, { customerUuid, items }) {
  const first = order.lines?.[0], more = (order.lines?.length || 1) - 1;
  const head = first ? `${text(first.title, 100)}${first.design ? ` ${designText(first.design)}` : ""} x ${Number(first.options?.qty) || 1}${more > 0 ? ` and ${more} more` : ""}` : "Website order";
  const due = /^\d{4}-\d\d-\d\d$/.test(order.neededBy || "") ? order.neededBy : null;
  return {
    Customer_uuid: customerUuid, orderMode: "items", stage: "new_design", Items: items,
    orderNote: `${head} (sanjusk.in ${order.orderNumber})`, ...(due ? { dueDate: due } : {}), createdBy: "sanjusk.in",
  };
}

// MIS stage → the website's own stage, as the customer reads it.
const WEBSITE_STAGE = {
  enquiry: "new", quoted: "new", approved: "new", new_design: "new", old_design: "old_design", approval: "proof_sent", hold: "hold", customer: "hold",
  ready_to_print: "ready_for_print", print: "printing", fitting: "post_print", bind_packing: "fitting", ready: "ready", delivered: "delivered", paid: "delivered",
  lost: "cancelled", cancelled: "cancelled",
};
const websiteStage = (stage) => WEBSITE_STAGE[stage] || "new";

/** Total and payment as MIS has them now. */
function moneyOf(order) {
  const amount = [...(order.Items || []).map((i) => i.Amount), ...(order.extraCharges || []).map((c) => c.amount)].reduce((s, n) => s + (Number(n) || 0), 0);
  return { amount: money(amount), paid: order.billStatus === "paid" || order.manualBillStatus === "paid" };
}

module.exports = { choiceOf, orderLine, websiteInfo, orderBody, websiteStage, moneyOf };
