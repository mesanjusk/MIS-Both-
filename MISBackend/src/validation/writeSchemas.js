/**
 * Shape checks for the write endpoints that money and orders flow through.
 *
 * These reject what no handler can process — an object where a value belongs, an
 * impossible date, an amount that is not a number — with a clear 400 instead of
 * a 500 or a silently stored zero. They do not coerce, and unknown fields pass
 * through, so valid requests reach the handlers unchanged. "Field X is required"
 * messages stay in the handlers that already produce them.
 */
const { z } = require('zod');

const MAX_TEXT = 10000;
const MAX_ROWS = 500;

const scalar = z.union([z.string().max(MAX_TEXT), z.number(), z.boolean()]).nullish();
const text = z.string().max(MAX_TEXT).nullish();
const rows = z.array(z.object({}).passthrough()).max(MAX_ROWS).nullish();

const isBlank = (value) => value === null || value === undefined || value === '';
const date = scalar.refine(
  (value) => isBlank(value) || !Number.isNaN(new Date(value).getTime()),
  'Must be a valid date'
);
const amount = scalar.refine(
  (value) => isBlank(value) || (typeof value !== 'boolean' && Number.isFinite(Number(value))),
  'Must be a number'
);

const order = z.object({
  Customer_uuid: text,
  Items: rows,
  Steps: rows,
  Status: rows,
  vendorAssignments: rows,
  orderNote: text,
  Remark: text,
  stage: text,
  priority: text,
  dueDate: date,
  Delivery_Date: date,
}).passthrough();

const orderDelivery = z.object({
  Customer_uuid: text,
  Items: rows,
  extraCharges: rows,
  invoiceTxnUuid: text,
  invoiceTxnId: amount,
}).passthrough();

const transaction = z.object({
  Description: text,
  Transaction_date: date,
  Payment_mode: text,
  Order_uuid: text,
  Order_number: scalar,
  Customer_uuid: text,
  Source: text,
  // Multipart forms send the journal as a JSON string; the handler parses it.
  Journal_entry: z.union([z.string(), z.array(z.object({}).passthrough()).max(MAX_ROWS)]).nullish(),
}).passthrough();

const customer = z.object({
  Customer_name: text,
  Mobile_number: scalar,
  Email: text,
  Customer_group: text,
  Opening_balance: amount,
  Opening_balance_type: text,
  Opening_balance_date: date,
}).passthrough();

const openingBalance = z.object({
  accountUuid: text,
  amount,
  side: text,
  date,
}).passthrough();

module.exports = { order, orderDelivery, transaction, customer, openingBalance };
