const { randomUUID, createHash } = require('node:crypto');
const { AppSetting } = require('../repositories/appSetting');
const EmailHistory = require('../repositories/EmailHistory');
const { PRINT_SOURCE } = require('./printSentService');
const sanjusk = require('./sanjuskApiService');
const { normalizePhone } = require('../utils/phone');
const { recentPrintDates, printDateRange } = require('../utils/printSentDates');
const logger = require('../utils/logger');

const prefix = 'print_sent_whatsapp_vendor:';
const vendorFilter = { key: /^print_sent_whatsapp_vendor:/ };
const MINUTE = 60_000;
const vendorKey = (phone) => `${prefix}${phone}`;
const whatsappRecipient = (phone) => `whatsapp:${phone}`;
const internationalNumber = /^[1-9]\d{7,14}$/;

function vendorPhone(input) {
  if (typeof input !== 'string' || input.length > 40 || !/^\+?[\d().\s-]+$/.test(input.trim())) return '';
  const digits = normalizePhone(input);
  const phone = digits.startsWith('00') ? digits.slice(2)
    : digits.length === 10 && !input.trim().startsWith('+') ? `91${digits}` : digits;
  return internationalNumber.test(phone) ? phone : '';
}

function publicVendor({ key, value }) {
  return {
    phone: key.slice(prefix.length), name: value.name,
    lastSyncAt: value.lastSyncAt || null, syncError: value.syncError || '',
  };
}

async function listVendors() {
  const vendors = await AppSetting.find(vendorFilter).select('key value').sort({ 'value.name': 1 }).lean();
  return vendors.map(publicVendor);
}

async function saveVendor(phone, name) {
  const key = vendorKey(phone);
  const updates = { $set: { 'value.name': name }, $setOnInsert: { description: 'Print Sent WhatsApp vendor' } };
  // The scheduler updates the cursor independently of the editable name.
  try {
    const vendor = await AppSetting.findOneAndUpdate({ key }, updates, { upsert: true, new: true, setDefaultsOnInsert: false }).lean();
    return publicVendor(vendor);
  } catch (error) {
    if (error.code !== 11000) throw error;
    const vendor = await AppSetting.findOneAndUpdate({ key }, updates, { new: true }).lean();
    if (!vendor) throw error;
    return publicVendor(vendor);
  }
}

const removeVendor = (phone) => AppSetting.deleteOne({ key: vendorKey(phone) });

function printDocument(row, phone, name) {
  const id = row?.messageId || row?.id;
  if (!id || row.direction !== 'outgoing' || row.type !== 'document' || normalizePhone(row.to) !== phone
    || ['failed', 'pending', 'queued', 'cancelled'].includes(row.status)) return null;
  const stamp = row.timestamp || row.createdAt;
  const sentAt = new Date(stamp);
  if (!stamp || !Number.isFinite(sentAt.getTime())) return null;
  const hash = createHash('sha256').update(`${phone}:${id}`).digest('hex');
  return {
    emailId: `print-whatsapp-${hash}`, source: PRINT_SOURCE, channel: 'whatsapp', status: 'sent',
    toEmail: whatsappRecipient(phone), toName: name, sentAt,
    attachments: [{
      originalName: String(row.filename || '').trim().slice(0, 500) || 'WhatsApp document',
      mimeType: String(row.mimeType || '').slice(0, 120), storageMethod: 'whatsapp_document',
    }],
  };
}

async function syncVendor(id, now = new Date()) {
  const lease = randomUUID();
  const vendor = await AppSetting.findOneAndUpdate({ _id: id, ...vendorFilter, $or: [
    { 'value.leaseUntil': null }, { 'value.leaseUntil': { $lt: now } },
  ] }, { $set: { 'value.lease': lease, 'value.leaseUntil': new Date(now.getTime() + 2 * MINUTE), 'value.lastAttemptAt': now } },
  { new: true }).lean();
  if (!vendor) return;
  const active = { _id: id, 'value.lease': lease };
  try {
    const { phone, name } = publicVendor(vendor);
    const firstDay = printDateRange(recentPrintDates(now).at(-1)).$gte;
    const since = vendor.value.since || new Date(firstDay.getTime() - 1).toISOString();
    const page = await sanjusk.listMessages({
      since, afterId: vendor.value.afterId, phone, direction: 'outgoing', limit: 200, requireEnabled: false,
    });
    if (!Array.isArray(page?.data) || (page.data.length && !Number.isFinite(Date.parse(page.nextSince)))) {
      throw new Error('Invalid WhatsApp message page');
    }
    if (!await AppSetting.exists(active)) return;
    const inserts = new Map();
    for (const row of page.data) {
      const entry = printDocument(row, phone, name);
      if (entry) inserts.set(entry.emailId, entry);
    }
    if (inserts.size) {
      await EmailHistory.bulkWrite([...inserts.values()].map((entry) => ({
        updateOne: { filter: { emailId: entry.emailId }, update: { $setOnInsert: entry }, upsert: true, timestamps: false },
      })), { ordered: false });
    }
    const updates = { 'value.lastSyncAt': new Date(), 'value.syncError': '' };
    if (page.data.length) {
      updates['value.since'] = page.nextSince;
      updates['value.afterId'] = page.nextAfterId || '';
    } else if (!vendor.value.since) {
      // Keep the original window across downtime, even if the first page was empty.
      updates['value.since'] = since;
    }
    await AppSetting.updateOne(active, { $set: updates });
  } catch (error) {
    const status = error.statusCode || error.status;
    const message = [401, 403, 409].includes(status) ? 'Check the WhatsApp connection in Admin → API.'
      : 'WhatsApp sync failed. MIS will retry automatically.';
    await AppSetting.updateOne(active, { $set: { 'value.syncError': message } });
  } finally {
    await AppSetting.updateOne(active, { $unset: { 'value.lease': '', 'value.leaseUntil': '' } });
  }
}

function initPrintSentWhatsAppSync() {
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      const vendors = await AppSetting.find(vendorFilter).select('_id').sort({ 'value.lastAttemptAt': 1, _id: 1 }).limit(10).lean();
      const results = await Promise.allSettled(vendors.map(({ _id }) => syncVendor(_id)));
      if (results.some((result) => result.status === 'rejected')) logger.warn('[print-sent] WhatsApp vendor sync could not complete');
    } catch (error) {
      logger.warn({ code: error.code }, '[print-sent] WhatsApp sync sweep failed');
    } finally {
      running = false;
    }
  };
  setInterval(sweep, MINUTE).unref();
  void sweep();
}

module.exports = { initPrintSentWhatsAppSync, listVendors, saveVendor, removeVendor, syncVendor, printDocument, vendorPhone, whatsappRecipient };
