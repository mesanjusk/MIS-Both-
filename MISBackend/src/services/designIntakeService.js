const { randomUUID } = require('node:crypto');
const { AppSetting } = require('../repositories/appSetting');
const Counter = require('../repositories/counter');
const Orders = require('../repositories/order');
const Customers = require('../repositories/customer');
const Links = require('../repositories/DesignFileLink');
const Activity = require('../repositories/dashboardActivityLog');
const { getAuthorizedDriveClient } = require('./googleDriveOAuthService');
const logger = require('../utils/logger');

const KEY = 'automatic_design_intake_v1';
const TEMP = process.env.TEMP_CUSTOMER_UUID || 'ffffffff-0000-temp-0000-d51gn00000001';
const configured = () => Boolean(process.env.DRIVE_DAILY_FOLDER_ID && process.env.DRIVE_TEMPLATE_FILE_ID);
const blankName = (n) => n + '.cdr';
const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|#%{}~&]/g, ' ').replace(/\s+/g, ' ').trim();
function claimedName(name, number) {
  if (!/\.cdr$/i.test(name || '') || /backup|\(copy\)| - copy|^~\$/i.test(name)) return '';
  const m = String(name).match(/^(\d+)[\s_-]+(.+)\.cdr$/i);
  return m && Number(m[1]) === number ? m[2].trim().replace(/^[-_\s]+|[-_\s]+$/g, '') : '';
}
// Store one namespaced document in the already-existing app_settings collection.
// Do not register a new Mongoose collection on Atlas free-tier deployments.
function stateFields(values) {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => ['value.' + key, value]));
}
async function state() {
  await AppSetting.updateOne({ key: KEY }, { $setOnInsert: { value: { enabled: true }, description: 'Automatic CorelDRAW intake queue and lease' } }, { upsert: true });
  return (await AppSetting.findOne({ key: KEY }).lean()).value;
}
async function status() {
  const s = await state();
  return { enabled: s.enabled, configured: configured(), number: s.number || null, fileId: s.fileId || null, lastCheckedAt: s.lastCheckedAt || null, error: s.error || '' };
}
async function setEnabled(enabled) {
  await state();
  await AppSetting.updateOne({ key: KEY }, { $set: { 'value.enabled': Boolean(enabled) } });
  return status();
}
async function list(drive, folder) {
  const result = [];
  let pageToken;
  do {
    const { data } = await drive.files.list({ q: "'" + folder + "' in parents and trashed = false", fields: 'nextPageToken,files(id,name,mimeType,appProperties,trashed,parents)', pageSize: 1000, pageToken, supportsAllDrives: true, includeItemsFromAllDrives: true });
    result.push(...(data.files || [])); pageToken = data.nextPageToken;
  } while (pageToken);
  return result;
}
async function reserveNumber() {
  const last = await Orders.findOne({}, { Order_Number: 1 }).sort({ Order_Number: -1 }).lean();
  await Counter.updateOne({ _id: 'order_number' }, { $max: { seq: Number(last?.Order_Number || 0) } }, { upsert: true });
  const counter = await Counter.findByIdAndUpdate('order_number', { $inc: { seq: 1 } }, { new: true }).lean();
  return Number(counter.seq);
}
async function audit(route, actor = null, outcome = 'success') {
  try { await Activity.create({ actorId: actor?.id || '', actorName: actor?.userName || 'System (Drive sync)', actorRole: actor?.userGroup || 'system', method: 'POST', route, module: 'design-files', status: outcome === 'success' ? 200 : 500, outcome, durationMs: 0 }); }
  catch { logger.warn('design intake audit write failed'); }
}
async function placeholderCustomer() {
  const existing = await Customers.findOne({ Customer_uuid: TEMP }).lean();
  if (existing) return existing;
  return Customers.findOneAndUpdate({ Customer_uuid: TEMP }, { $setOnInsert: { Customer_uuid: TEMP, Customer_name: 'Temp – Design File', Customer_group: 'Temp', Mobile_number: '0000000000', Status: 'Active' } }, { upsert: true, new: true }).lean();
}
async function createClaimedOrder(slot, file, hint) {
  const existing = await Orders.findOne({ Order_Number: slot.number }).lean();
  if (existing && (!existing.autoDesignIntake || existing.driveFile?.fileId !== file.id)) throw Error('Reserved number belongs to a different order; resolve manually.');
  if (existing && !existing.isTemporary) return;
  let order = existing;
  if (!order) {
    const customer = await placeholderCustomer();
    order = await Orders.create({ Order_uuid: randomUUID(), Order_Number: slot.number, Customer_uuid: customer.Customer_uuid, orderNote: '[TEMP] ' + hint, orderMode: 'note', stage: 'new_design', isTemporary: true, autoDesignIntake: true, autoDesignName: hint, driveFile: { status: 'created', fileId: file.id, name: file.name, folderId: file.parents?.[0], webViewLink: 'https://drive.google.com/file/d/' + file.id + '/view' } });
    await audit('/api/design-files/auto-intake/create-order');
  }
  await Links.updateOne({ driveFileId: file.id }, { $set: { orderUuid: order.Order_uuid, orderNumber: slot.number, fileName: file.name, stageNumber: 1, stageLabel: 'New Design', customerName: order.autoDesignName || hint, customerUuid: order.Customer_uuid }, $setOnInsert: { linkStatus: 'draft' } }, { upsert: true });
}
async function reconcileNames(files) {
  const ids = files.map(f => f.id);
  const orders = await Orders.find({ autoDesignIntake: true, isTemporary: true, 'driveFile.fileId': { $in: ids } }).lean();
  const byId = new Map(files.map(f => [f.id, f]));
  for (const order of orders) {
    const file = byId.get(order.driveFile.fileId);
    if (!file || order.autoDesignPendingCustomer || file.name === order.driveFile.name) continue;
    const hint = claimedName(file.name, order.Order_Number);
    if (!hint) continue; // never let a filename change the reserved order number
    const mapped = order.Customer_uuid !== TEMP;
    const changed = await Orders.updateOne({ _id: order._id, isTemporary: true, Customer_uuid: order.Customer_uuid, 'driveFile.name': order.driveFile.name }, { $set: { 'driveFile.name': file.name, autoDesignName: hint, ...(!mapped ? { orderNote: '[TEMP] ' + hint } : {}) } });
    if (changed.modifiedCount) {
      await Links.updateOne({ driveFileId: file.id, orderUuid: order.Order_uuid }, { $set: { fileName: file.name, ...(!mapped ? { customerName: hint } : {}) } });
      await audit('/api/design-files/auto-intake/local-rename');
    }
  }
}
let running = false;
async function tick() {
  if (running || !configured()) return;
  running = true;
  const lease = randomUUID();
  let locked = false;
  try {
    await state();
    const claimed = await AppSetting.findOneAndUpdate({ key: KEY, 'value.enabled': true, $or: [{ 'value.leaseUntil': null }, { 'value.leaseUntil': { $lt: new Date() } }] }, { $set: { 'value.lease': lease, 'value.leaseUntil': new Date(Date.now() + 10 * 60000) } }, { new: true }).lean();
    const slot = claimed?.value;
    if (!slot) return;
    locked = true;
    const save = async (values) => {
      const changed = await AppSetting.updateOne({ key: KEY, 'value.lease': lease }, { $set: stateFields(values) });
      if (!changed.matchedCount) throw Error('Design intake lease lost');
      Object.assign(slot, values);
    };
    const drive = await getAuthorizedDriveClient();
    const folders = (await list(drive, process.env.DRIVE_DAILY_FOLDER_ID)).filter(f => f.mimeType === 'application/vnd.google-apps.folder' && /^1(?:\D|$)/.test(f.name));
    if (folders.length !== 1) throw Error('Expected exactly one 1 New Design folder.');
    const folder = folders[0];
    const files = await list(drive, folder.id);
    await reconcileNames(files);
    const pending = await Orders.find({ autoDesignIntake: true, isTemporary: true, autoDesignPendingCustomer: { $type: 'string', $ne: '' } }).select('_id').limit(20).lean();
    for (const order of pending) {
      try { await applyPendingRename(order._id, drive); }
      catch (e) { logger.warn({ message: String(e.message).slice(0, 200) }, 'pending customer rename retry failed'); }
    }
    if (slot.number) {
      // Recover the same copy after a lost API response, using persistent Drive metadata.
      const tagged = files.filter(f => f.appProperties?.misIntakeSlot === slot.slotKey);
      if (tagged.length > 1) throw Error('Duplicate template copies detected; resolve manually.');
      let file = files.find(f => f.id === slot.fileId) || tagged[0];
      if (!file && slot.fileId) {
        try { file = (await drive.files.get({ fileId: slot.fileId, fields: 'id,name,trashed,parents,appProperties', supportsAllDrives: true })).data; }
        catch (e) { if (Number(e.code || e.response?.status) !== 404) throw e; }
        if (!file || file.trashed) throw Error('Reserved file missing or trashed; restore it before continuing.');
        if (!file.parents?.includes(folder.id)) throw Error('Reserved file moved out of New Design; move it back before continuing.');
      }
      if (file) {
        if (!slot.fileId) await save({ fileId: file.id });
        if (file.name.toLowerCase() === blankName(slot.number)) {
          await save({ lastCheckedAt: new Date(), error: '' });
          return;
        }
        const hint = claimedName(file.name, slot.number);
        if (!hint) throw Error('Keep the reserved number and add a customer name before .cdr.');
        await createClaimedOrder(slot, file, hint);
        await save({ number: null, fileId: null, slotKey: null });
      }
    }
    if (!slot.number) {
      // Never overwrite or silently adopt an old/manual numeric file.
      const unknownBlank = files.find(f => /^\d+\.cdr$/i.test(f.name) && f.id !== slot.fileId && !f.appProperties?.misIntakeSlot);
      if (unknownBlank) throw Error('Existing unregistered numbered blank in New Design: ' + unknownBlank.name + '. Move it aside before automatic intake.');
      await save({ number: await reserveNumber(), slotKey: randomUUID(), fileId: null });
    }
    const name = blankName(slot.number);
    if (files.some(f => f.name.toLowerCase() === name)) throw Error('Reserved filename already exists; resolve manually.');
    const { data: copy } = await drive.files.copy({ fileId: process.env.DRIVE_TEMPLATE_FILE_ID, supportsAllDrives: true, requestBody: { name, parents: [folder.id], appProperties: { misIntakeSlot: slot.slotKey } }, fields: 'id,name' });
    await save({ fileId: copy.id, lastCheckedAt: new Date(), error: '' });
    logger.info({ fileName: name, orderNumber: slot.number }, 'automatic design intake template created');
    await audit('/api/design-files/auto-intake/create-template');
  } catch (e) {
    logger.warn({ message: String(e.message).slice(0, 300) }, 'automatic design intake paused/retry');
    if (locked) {
      const previous = await AppSetting.findOne({ key: KEY }).select('value.error').lean().catch(() => null);
      const message = String(e.message).slice(0, 300);
      await AppSetting.updateOne({ key: KEY, 'value.lease': lease }, { $set: { 'value.error': message, 'value.lastCheckedAt': new Date() } }).catch(() => {});
      if (previous?.value?.error !== message) await audit('/api/design-files/auto-intake/sync-error', null, 'failed');
    }
  } finally {
    if (locked) await AppSetting.updateOne({ key: KEY, 'value.lease': lease }, { $unset: { 'value.lease': 1, 'value.leaseUntil': 1 } }).catch(() => {});
    running = false;
  }
}
async function applyPendingRename(orderId, drive, actor) {
  const token = randomUUID();
  const order = await Orders.findOneAndUpdate({ _id: orderId, isTemporary: true, autoDesignPendingCustomer: { $type: 'string', $ne: '' }, $or: [{ autoDesignRenameLease: null }, { autoDesignRenameLease: { $lt: new Date() } }] }, { $set: { autoDesignRenameToken: token, autoDesignRenameLease: new Date(Date.now() + 120000) } }, { new: true });
  if (!order) return null;
  try {
    const fileId = order.driveFile.fileId;
    const customerUuid = order.autoDesignPendingCustomer;
    const customer = await Customers.findOne({ Customer_uuid: customerUuid }).lean();
    if (!customer || customerUuid === TEMP) throw Object.assign(Error('Selected customer no longer exists.'), { statusCode: 400 });
    const name = order.Order_Number + ' ' + safeName(customer.Customer_name) + '.cdr';
    const { data: current } = await drive.files.get({ fileId, fields: 'id,name,trashed,parents', supportsAllDrives: true });
    if (current.trashed || !current.parents?.[0] || !claimedName(current.name, order.Order_Number)) throw Object.assign(Error('File missing or number changed; restore the original number.'), { statusCode: 409 });
    const siblings = await list(drive, current.parents[0]);
    if (siblings.some(f => f.id !== fileId && f.name.toLowerCase() === name.toLowerCase())) throw Object.assign(Error('Another file already has this name.'), { statusCode: 409 });
    if (current.name !== name) await drive.files.update({ fileId, supportsAllDrives: true, requestBody: { name }, fields: 'id,name' });
    await Links.updateOne({ driveFileId: fileId, orderUuid: order.Order_uuid }, { $set: { customerUuid, customerName: customer.Customer_name, fileName: name } });
    const updated = await Orders.updateOne({ _id: order._id, isTemporary: true, autoDesignRenameToken: token, autoDesignPendingCustomer: customerUuid }, { $set: { Customer_uuid: customerUuid, autoDesignName: customer.Customer_name, 'driveFile.name': name, orderNote: '[TEMP] ' + customer.Customer_name, autoDesignPendingCustomer: null } });
    if (!updated.matchedCount) throw Error('Order changed during rename; refresh.');
    await audit('/api/design-files/auto-intake/map-customer', actor);
    return { orderNumber: order.Order_Number, customerName: customer.Customer_name, name };
  } finally {
    await Orders.updateOne({ _id: order._id, autoDesignRenameToken: token }, { $set: { autoDesignRenameLease: null, autoDesignRenameToken: null } });
  }
}
async function mapCustomer(fileId, customerUuid, actor) {
  const customer = await Customers.findOne({ Customer_uuid: customerUuid }).lean();
  if (!customer || customerUuid === TEMP) throw Object.assign(Error('Select an existing actual customer.'), { statusCode: 400 });
  const order = await Orders.findOneAndUpdate({ autoDesignIntake: true, isTemporary: true, 'driveFile.fileId': fileId, stage: { $in: ['new_design','old_design','approval','hold','customer','ready_to_print'] }, $and: [{ $or: [{ autoDesignPendingCustomer: null }, { autoDesignPendingCustomer: customerUuid }] }, { $or: [{ autoDesignRenameLease: null }, { autoDesignRenameLease: { $lt: new Date() } }] }] }, { $set: { autoDesignPendingCustomer: customerUuid } }, { new: true });
  if (!order) throw Object.assign(Error('Design order unavailable or another customer rename is pending.'), { statusCode: 409 });
  const drive = await getAuthorizedDriveClient();
  const result = await applyPendingRename(order._id, drive, actor);
  if (!result) throw Object.assign(Error('Rename queued; refresh shortly.'), { statusCode: 409 });
  return result;
}
function initDesignIntake() {
  if (!configured()) return;
  const timer = setInterval(() => tick().catch(() => {}), 30000);
  timer.unref?.();
  tick().catch(() => {});
}
module.exports = { initDesignIntake, tick, status, setEnabled, mapCustomer, claimedName, blankName, stateFields };
