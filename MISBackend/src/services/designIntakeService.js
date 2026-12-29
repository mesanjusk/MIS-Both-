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
function numberedArtwork(name) {
  if (!/\.cdr$/i.test(name || '') || /backup|\(copy\)| - copy|^~\$/i.test(name)) return null;
  const match = String(name).match(/^(?:ORD[- ]?)?(\d+)[\s_-]+(.+)\.cdr$/i);
  const number = Number(match?.[1]);
  const hint = match?.[2].trim().replace(/^[-_\s]+|[-_\s]+$/g, '');
  return Number.isSafeInteger(number) && number > 0 && hint ? { number, hint } : null;
}
function claimedName(name, number) {
  const artwork = numberedArtwork(name);
  return artwork?.number === number ? artwork.hint : '';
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
  return { enabled: s.enabled, configured: configured(), number: s.number || null, fileId: s.fileId || null, lastCheckedAt: s.lastCheckedAt || null, error: s.error || s.catchUpError || '' };
}
async function setEnabled(enabled) {
  await state();
  await AppSetting.updateOne({ key: KEY }, { $set: { 'value.enabled': Boolean(enabled) } });
  return status();
}
async function list(drive, folder) {
  const parents = (Array.isArray(folder) ? folder : [folder]).map(id => "'" + id + "' in parents").join(' or ');
  const result = [];
  let pageToken;
  do {
    const { data } = await drive.files.list({ q: '(' + parents + ') and trashed = false', fields: 'nextPageToken,files(id,name,mimeType,appProperties,trashed,parents)', pageSize: 1000, pageToken, supportsAllDrives: true, includeItemsFromAllDrives: true });
    result.push(...(data.files || [])); pageToken = data.nextPageToken;
  } while (pageToken);
  return result;
}
function occupiedNumbers(files) {
  return new Set(files.map(f => {
    if (f.mimeType === 'application/vnd.google-apps.folder' || f.trashed) return 0;
    const blank = String(f.name || '').match(/^(\d+)(?:[\s_-].*)?\.cdr$/i);
    return blank ? Number(blank[1]) : numberedArtwork(f.name)?.number || 0;
  }).filter(n => Number.isSafeInteger(n) && n > 0));
}
async function reserveNumber(files = []) {
  const last = await Orders.findOne({}, { Order_Number: 1 }).sort({ Order_Number: -1 }).lean();
  await Counter.updateOne({ _id: 'order_number' }, { $max: { seq: Number(last?.Order_Number || 0) } }, { upsert: true });
  const occupied = occupiedNumbers(files);
  for (let i = 0; i <= occupied.size; i++) {
    const counter = await Counter.findByIdAndUpdate('order_number', { $inc: { seq: 1 } }, { new: true }).lean();
    const number = Number(counter.seq);
    if (!occupied.has(number)) return number;
  }
  throw Error('Could not allocate an unused design number.');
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
// A designer may save straight into 5.Final without passing 1.New Design.
const FINAL_STAGE = 5;
const DESIGN_STAGES = { 1: ['new_design', 'New Design'], 2: ['old_design', 'Old Design'], 3: ['hold', 'Hold'], 4: ['ready_to_print', 'Ready2Print'], [FINAL_STAGE]: ['ready_to_print', 'Final'], 7: ['approval', 'Approval'] };
const RECOVERY_GRACE_MS = 90000;
function stageNumber(folder) {
  const match = String(folder?.name || '').match(/^(\d+)(?:\D|$)/);
  return Number(match?.[1] || 0);
}
function replacementCandidates(files, slot, original) {
  return files.filter(f => f.id !== original?.id && f.id !== slot.fileId && f.mimeType !== 'application/vnd.google-apps.folder' && !f.trashed && (!f.appProperties?.misIntakeSlot || f.appProperties.misIntakeSlot === slot.slotKey) && claimedName(f.name, slot.number));
}
// One job can have several artworks in 5.Final (front, back, sizes). They share
// one order, so only copies in the working folders need a person to choose:
// a working copy wins over Final, and Final alone gives its first file by name.
function claimable(candidates, finalFolderId) {
  const working = candidates.filter(f => !f.parents?.includes(finalFolderId));
  if (working.length || !finalFolderId) return working;
  return [...candidates].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).slice(0, 1);
}
const finalFolderIdOf = folders => folders.find(f => stageNumber(f) === FINAL_STAGE)?.id || null;
async function createClaimedOrder(slot, file, hint, stage = 1) {
  const [orderStage, stageLabel] = DESIGN_STAGES[stage] || DESIGN_STAGES[1];
  const [existing, linked, otherOrder] = await Promise.all([
    Orders.findOne({ Order_Number: slot.number }).lean(),
    Links.findOne({ driveFileId: file.id }).lean(),
    Orders.findOne({ 'driveFile.fileId': file.id, Order_Number: { $ne: slot.number } }).lean(),
  ]);
  if (otherOrder || (linked?.orderUuid && linked.orderUuid !== existing?.Order_uuid)) throw Error('Design file is already linked to another order; resolve manually.');
  if (existing && existing.driveFile?.fileId !== file.id) throw Error('Reserved number belongs to a different order; resolve manually.');
  if (existing && !existing.isTemporary) return false;
  let order = existing;
  if (!order) {
    const customer = await placeholderCustomer();
    order = await Orders.create({ Order_uuid: randomUUID(), Order_Number: slot.number, Customer_uuid: customer.Customer_uuid, orderNote: '[TEMP] ' + hint, orderMode: 'note', stage: orderStage, isTemporary: true, autoDesignIntake: true, autoDesignName: hint, driveFile: { status: 'created', fileId: file.id, name: file.name, folderId: file.parents?.[0], webViewLink: 'https://drive.google.com/file/d/' + file.id + '/view' } });
    logger.info({ orderNumber: slot.number }, 'automatic design intake order created');
    await audit('/api/design-files/auto-intake/create-order');
  }
  await Links.updateOne({ driveFileId: file.id, $or: [{ orderUuid: null }, { orderUuid: order.Order_uuid }] }, { $set: { orderUuid: order.Order_uuid, orderNumber: slot.number, fileName: file.name, stageNumber: stage, stageLabel, customerName: order.autoDesignName || hint, customerUuid: order.Customer_uuid }, $setOnInsert: { linkStatus: 'draft' } }, { upsert: true });
  return !existing;
}

async function catchUpOrders({ drive, stageFiles, designFolders, slot, save }) {
  const counter = await Counter.findById('order_number').lean();
  const seq = Math.max(Number(counter?.seq || 0), slot.number || 0, slot.reuseNextNumber || 0);
  let from = slot.catchUpFrom;
  if (!from) {
    // The starting point protects older files from accidental historical import.
    const recoveryFrom = Number(process.env.DRIVE_INTAKE_RECOVERY_FROM);
    if (Number.isSafeInteger(recoveryFrom) && recoveryFrom > 0) from = recoveryFrom;
    else if (slot.number) from = slot.number;
    else {
      const last = await Orders.findOne({}, { Order_Number: 1 }).sort({ Order_Number: -1 }).lean();
      from = Math.max(seq, Number(last?.Order_Number || 0)) + 1;
    }
    await save({ catchUpFrom: from });
  }

  const byNumber = new Map();
  for (const file of stageFiles) {
    if (file.trashed || file.mimeType === 'application/vnd.google-apps.folder' || file.id === process.env.DRIVE_TEMPLATE_FILE_ID || file.id === slot.fileId || file.id === slot.saveAsFileId) continue;
    const artwork = numberedArtwork(file.name);
    if (!artwork || artwork.number < from) continue;
    const number = artwork.number;
    const group = byNumber.get(number) || [];
    group.push(file);
    byNumber.set(number, group);
  }
  // Beyond numbers MIS already allocated, accept only a consecutive sequence
  // of numbered artworks so an unrelated high filename cannot jump the counter.
  let through = seq;
  while (byNumber.has(through + 1)) through++;
  const numbers = [...byNumber.keys()].filter(number => number <= through && number !== slot.number && number !== slot.reuseNextNumber).sort((a, b) => a - b);
  const issues = [];
  const finalFolderId = finalFolderIdOf(designFolders);
  const recovered = [];
  if (numbers.length) {
    const existing = await Orders.find({ Order_Number: { $in: numbers } }, { Order_Number: 1, Order_uuid: 1, driveFile: 1, isTemporary: 1, autoDesignIntake: 1 }).lean();
    const orders = new Map(existing.map(order => [order.Order_Number, order]));
    const linkedFileIds = existing.filter(order => order.autoDesignIntake && order.isTemporary && order.driveFile?.fileId).map(order => order.driveFile.fileId);
    const links = linkedFileIds.length ? await Links.find({ driveFileId: { $in: linkedFileIds } }, { driveFileId: 1, orderUuid: 1 }).lean() : [];
    const linked = new Map(links.map(link => [link.driveFileId, link.orderUuid]));
    if (through > seq) await Counter.updateOne({ _id: 'order_number' }, { $max: { seq: through } }, { upsert: true });
    for (const number of numbers) {
      const order = orders.get(number);
      // The order's own file may be any of them; a new order takes one.
      const candidates = order ? byNumber.get(number) : claimable(byNumber.get(number), finalFolderId);
      const file = order ? candidates.find(candidate => candidate.id === order.driveFile?.fileId) : candidates.length === 1 ? candidates[0] : null;
      if (!file) {
        // More artworks of an existing order, finished in Final: nothing to resolve.
        if (order && candidates.every(candidate => candidate.parents?.includes(finalFolderId))) continue;
        issues.push(order ? `#${number} already belongs to another order` : `#${number} has multiple artworks`);
        continue;
      }
      if (order && (!order.autoDesignIntake || !order.isTemporary || linked.get(file.id) === order.Order_uuid)) continue;
      try {
        const current = await getIntakeFile(drive, file.id);
        const stage = stageNumber(designFolders.find(folder => current?.parents?.includes(folder.id)));
        const hint = claimedName(current?.name, number);
        if (!current || current.trashed || !DESIGN_STAGES[stage] || !hint) continue;
        if (await createClaimedOrder({ number }, current, hint, stage)) recovered.push(number);
      } catch (e) {
        issues.push(`#${number}: ${String(e.message).slice(0, 150)}`);
      }
    }
  }
  const warning = issues.join('; ').slice(0, 300);
  if (warning !== (slot.catchUpError || '')) {
    await save({ catchUpError: warning });
    if (warning) logger.warn({ issues: warning }, 'automatic design intake catch-up needs review');
  }
  if (recovered.length) logger.info({ orderNumbers: recovered }, 'automatic design intake recovered missed orders');
}
function saveAsRetirement(original, template, slot, folderId, hasReference) {
  // Only the worker's exact reserved blank can be retired. A moved, renamed,
  // already-trashed or otherwise linked original is not touched.
  if (!original || original.trashed || original.id !== slot.fileId || original.id === template?.id ||
      original.name?.toLowerCase() !== blankName(slot.number) || !original.parents?.includes(folderId)) return 'leave';
  if (hasReference) return 'conflict';
  // A size match alone is not proof of unchanged artwork. Missing checksums,
  // a changed template or a modified original must preserve the original.
  if (original.appProperties?.misIntakeSlot === slot.slotKey && original.md5Checksum &&
      original.md5Checksum === template?.md5Checksum && String(original.size) === String(template?.size)) return 'reuse';
  return 'backup';
}
async function getIntakeFile(drive, id) {
  try {
    return (await drive.files.get({ fileId: id, fields: 'id,name,mimeType,trashed,parents,appProperties,md5Checksum,size', supportsAllDrives: true })).data;
  } catch (e) { if (Number(e.code || e.response?.status) === 404) return null; throw e; }
}
function recoveredBlankNumber(original, template, slot, folderId) {
  // Recover only the known reserved file, never an unrelated numbered CDR.
  // Verify bytes rather than relying on the file's name or size alone.
  if (!original || original.trashed || original.id !== slot.fileId || original.id === template?.id ||
      !original.parents?.includes(folderId) || !original.md5Checksum || original.md5Checksum !== template?.md5Checksum ||
      String(original.size) !== String(template?.size)) return null;
  const match = String(original.name || '').match(/^(\d+)\.cdr$/i);
  const number = Number(match?.[1]);
  return Number.isSafeInteger(number) && number > Number(slot.number) ? number : null;
}
async function hasBlankReferences(id) {
  return Boolean(await Orders.exists({ 'driveFile.fileId': id }) ||
    await Links.exists({ driveFileId: id, $or: [{ orderUuid: { $ne: null } }, { printJobId: { $ne: null } }, { proofStatus: { $nin: [null, 'none'] } }] }));
}
async function recoverRenamedBlank({ drive, slot, save, folder, dailyFolders, files, file }) {
  const current = await getIntakeFile(drive, file.id);
  const template = await getIntakeFile(drive, process.env.DRIVE_TEMPLATE_FILE_ID);
  const next = recoveredBlankNumber(current, template, slot, folder.id);
  if (!next || await hasBlankReferences(file.id)) return false;
  const previous = slot.number;
  const candidates = claimable(replacementCandidates(files, slot, file), finalFolderIdOf(dailyFolders));
  if (candidates.length > 1) throw Error('Multiple saved artworks for previous reserved number; resolve before recovery.');
  if (candidates.length === 1) {
    const candidate = candidates[0];
    const stage = stageNumber(dailyFolders.find(f => candidate.parents?.includes(f.id)));
    await createClaimedOrder(slot, candidate, claimedName(candidate.name, previous), stage);
  }
  const previousOrder = await Orders.findOne({ Order_Number: previous }).lean();
  if (previousOrder?.driveFile?.fileId === file.id) throw Error('Previous order references the blank; cannot recover automatically.');
  const siblings = await list(drive, folder.id);
  if (siblings.some(f => f.id !== file.id && f.name.toLowerCase() === blankName(next))) throw Error('Multiple numeric blanks have the recovered number.');
  const key = current.appProperties?.misIntakeSlot || slot.slotKey || randomUUID();
  if (current.appProperties?.misIntakeSlot !== key) {
    await drive.files.update({ fileId: current.id, supportsAllDrives: true, requestBody: { appProperties: { ...current.appProperties, misIntakeSlot: key } }, fields: 'id,appProperties' });
  }
  // Never reuse the abandoned number. Keep the counter at least as high as
  // the actual blank, and record the unresolved prior reservation in state.
  await Counter.updateOne({ _id: 'order_number' }, { $max: { seq: next } }, { upsert: true });
  await save({ number: next, slotKey: key, fileId: current.id, missingSince: null, saveAsFileId: null, reuseNextNumber: null, reuseNextKey: null,
    ...(previousOrder ? {} : { lastUnclaimedReservation: { number: previous, at: new Date(), reason: 'known blank renamed before artwork was linked' } }),
    lastCheckedAt: new Date(), error: '' });
  logger.info({ previousNumber: previous, orderNumber: next, previousOrderFound: Boolean(previousOrder) }, 'automatic design intake recovered renamed blank reservation');
  return true;
}
async function finishBlankReuse({ drive, slot, save, folder }) {
  const next = slot.reuseNextNumber;
  const nextKey = slot.reuseNextKey;
  const original = await getIntakeFile(drive, slot.fileId);
  const template = await getIntakeFile(drive, process.env.DRIVE_TEMPLATE_FILE_ID);
  const hasReference = Boolean(await Orders.exists({ 'driveFile.fileId': slot.fileId }) ||
    await Links.exists({ driveFileId: slot.fileId, $or: [{ orderUuid: { $ne: null } }, { printJobId: { $ne: null } }, { proofStatus: { $nin: [null, 'none'] } }] }));
  if (hasReference) throw Error('Original blank has business references; cannot recycle.');
  // A lost Drive response or a restart after rename must not allocate again.
  // A designer may already have named the next blank before state is committed.
  const alreadyRenamed = original && !original.trashed && original.parents?.includes(folder.id) &&
    original.appProperties?.misIntakeSlot === nextKey &&
    (original.name.toLowerCase() === blankName(next) || claimedName(original.name, next));
  let reused = Boolean(alreadyRenamed);
  if (!reused) {
    const action = saveAsRetirement(original, template, slot, folder.id, hasReference);
    if (action === 'reuse') {
      const siblings = await list(drive, folder.id);
      if (siblings.some(f => f.id !== slot.fileId && occupiedNumbers([f]).has(next)) ||
          await Orders.exists({ Order_Number: next })) throw Error('Next reserved number already in use; review before recycling blank.');
      await drive.files.update({ fileId: original.id, supportsAllDrives: true, requestBody: {
        name: blankName(next), appProperties: { ...original.appProperties, misIntakeSlot: nextKey }
      }, fields: 'id,name,appProperties' });
      reused = true;
    } else if (action === 'backup') {
      // The old blank was edited during the transition. Preserve it and use
      // the already reserved next number for a fresh master-template copy.
      await drive.files.update({ fileId: original.id, supportsAllDrives: true, requestBody: { name: 'Backup_of_' + slot.number + '_' + original.id + '.cdr' }, fields: 'id,name' });
    } else if (action === 'conflict') {
      throw Error('Original blank is linked; review before recycling.');
    }
  }
  await save({ number: next, fileId: reused ? slot.fileId : null, slotKey: nextKey, missingSince: null, saveAsFileId: null,
    reuseNextNumber: null, reuseNextKey: null, lastCheckedAt: new Date(), error: '' });
  logger.info({ orderNumber: next, reused }, 'automatic design intake Save As blank recycled');
  return true; // use a fresh Drive listing on the next tick
}
async function completeSaveAs({ drive, slot, save, folder, dailyFolders }) {
  // Persist the Save As identity before creating an order or retiring a
  // blank. A restart between any two operations resumes the same claim.
  const candidate = await getIntakeFile(drive, slot.saveAsFileId);
  if (!candidate || candidate.trashed || !claimedName(candidate.name, slot.number)) throw Error('Save As artwork missing or renamed to another number; restore the artwork before continuing.');
  const stage = stageNumber(dailyFolders.find(f => candidate.parents?.includes(f.id)));
  const existing = await Orders.findOne({ Order_Number: slot.number }).lean();
  if (!DESIGN_STAGES[stage] && existing?.driveFile?.fileId !== candidate.id) throw Error('Save As artwork moved before order creation; restore it to a design stage.');
  await createClaimedOrder(slot, candidate, claimedName(candidate.name, slot.number), DESIGN_STAGES[stage] ? stage : 1);
  const original = await getIntakeFile(drive, slot.fileId);
  const template = await getIntakeFile(drive, process.env.DRIVE_TEMPLATE_FILE_ID);
  const hasReference = Boolean(await Orders.exists({ 'driveFile.fileId': slot.fileId }) ||
    await Links.exists({ driveFileId: slot.fileId, $or: [{ orderUuid: { $ne: null } }, { printJobId: { $ne: null } }, { proofStatus: { $nin: [null, 'none'] } }] }));
  const retirement = saveAsRetirement(original, template, slot, folder.id, hasReference);
  if (retirement === 'conflict') throw Error('Original numbered blank is linked to an order or proof; review before retiring it.');
  if (retirement === 'reuse') {
    const siblings = await list(drive, folder.id);
    // Reserve with the shared counter before renaming; retain the intent
    // across restarts, with a new slot marker so recovery cannot reuse the art.
    await save({ reuseNextNumber: await reserveNumber(siblings), reuseNextKey: randomUUID() });
    return finishBlankReuse({ drive, slot, save, folder });
  } else if (retirement === 'backup') {
    const name = 'Backup_of_' + slot.number + '_' + original.id + '.cdr';
    await drive.files.update({ fileId: original.id, supportsAllDrives: true, requestBody: { name }, fields: 'id,name' });
  }
  logger.info({ orderNumber: slot.number, retirement }, 'automatic design intake Save As claim completed');
  await save({ number: null, fileId: null, slotKey: null, missingSince: null, saveAsFileId: null });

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
    const dailyFolders = (await list(drive, process.env.DRIVE_DAILY_FOLDER_ID)).filter(f => f.mimeType === 'application/vnd.google-apps.folder');
    const folders = dailyFolders.filter(f => stageNumber(f) === 1);
    if (folders.length !== 1) throw Error('Expected exactly one 1 New Design folder.');
    const folder = folders[0];
    // Drive Desktop can replace the file ID and move its artwork in the same
    // sync. Use the same stage listing for replacement recovery and renames.
    const designFolders = dailyFolders.filter(f => DESIGN_STAGES[stageNumber(f)]);
    const stageFiles = await list(drive, designFolders.map(f => f.id));
    const files = stageFiles.filter(f => f.parents?.includes(folder.id));
    try { await catchUpOrders({ drive, stageFiles, designFolders, slot, save }); }
    catch (e) { logger.warn({ message: String(e.message).slice(0, 200) }, 'design intake catch-up retry failed'); }
    try { await reconcileNames(stageFiles); }
    catch (e) { logger.warn({ message: String(e.message).slice(0, 200) }, 'design intake name reconciliation failed'); }
    const pending = await Orders.find({ autoDesignIntake: true, isTemporary: true, autoDesignPendingCustomer: { $type: 'string', $ne: '' } }).select('_id').limit(20).lean();
    for (const order of pending) {
      try { await applyPendingRename(order._id, drive); }
      catch (e) { logger.warn({ message: String(e.message).slice(0, 200) }, 'pending customer rename retry failed'); }
    }
    if (slot.number && slot.reuseNextNumber) {
      await finishBlankReuse({ drive, slot, save, folder });
      return;
    }
    if (slot.number && slot.saveAsFileId) {
      if (await completeSaveAs({ drive, slot, save, folder, dailyFolders })) return;
    }
    if (slot.number) {
      // Recover the same copy after a lost API response, using persistent Drive metadata.
      const tagged = files.filter(f => f.appProperties?.misIntakeSlot === slot.slotKey);
      // Some copy mechanisms preserve appProperties. The known original plus
      // one exact-number named artwork is a legitimate Save As, not two blanks.
      if (tagged.length > 1) {
        const knownBlank = tagged.find(f => f.id === slot.fileId && f.name.toLowerCase() === blankName(slot.number));
        if (!knownBlank || tagged.length !== 2 || replacementCandidates(tagged, slot, knownBlank).length !== 1) throw Error('Duplicate template copies detected; resolve manually.');
      }
      let file = slot.fileId
        ? stageFiles.find(f => f.id === slot.fileId) || await getIntakeFile(drive, slot.fileId)
        : tagged[0];
      const stage = file && !file.trashed ? stageNumber(dailyFolders.find(f => file.parents?.includes(f.id))) : 0;
      const inNewDesign = stage === 1;
      // A numbered file renamed and moved into a supported design stage is still
      // the same job. Desktop save-as can also replace a Drive ID: recover only
      // a unique exact-number claim, never an arbitrary unnumbered design.
      if (slot.fileId && !inNewDesign && !(DESIGN_STAGES[stage] && claimedName(file?.name, slot.number))) {
        const candidates = claimable(replacementCandidates(stageFiles, slot, file), finalFolderIdOf(dailyFolders));
        if (candidates.length > 1) throw Error('Multiple replacement files have the reserved number; resolve manually.');
        if (candidates.length === 1 && !(file && !file.trashed && claimedName(file.name, slot.number))) {
          await save({ saveAsFileId: candidates[0].id, missingSince: null });
          await completeSaveAs({ drive, slot, save, folder, dailyFolders });
          return;
        } else {
          // Allow Desktop sync to settle. Then release the abandoned reservation
          // without moving, deleting, or reusing the original file or its number.
          const missingSince = slot.missingSince ? new Date(slot.missingSince) : new Date();
          if (!slot.missingSince) await save({ missingSince });
          if (Date.now() - missingSince.getTime() < RECOVERY_GRACE_MS) throw Error('Reserved file outside New Design; checking for replacement during sync grace period.');
          logger.warn({ orderNumber: slot.number, fileName: file?.name || '', reason: file?.trashed ? 'trashed' : file ? 'moved' : 'missing' }, 'automatic design intake released abandoned reservation');
          await save({ number: null, fileId: null, slotKey: null, missingSince: null });
          file = null;
        }
      }
      if (file && slot.number) {
        if (!slot.fileId) await save({ fileId: file.id });
        if (stage === 1 && /^\d+\.cdr$/i.test(file.name) && file.name.toLowerCase() !== blankName(slot.number)) {
          if (await recoverRenamedBlank({ drive, slot, save, folder, dailyFolders, files: stageFiles, file })) return;
          throw Error('Reserved #' + slot.number + ' file is named ' + file.name + '; cannot verify it as an unchanged unused blank.');
        }
        if (stage === 1 && file.name.toLowerCase() === blankName(slot.number)) {
          const candidates = claimable(replacementCandidates(stageFiles, slot, file), finalFolderIdOf(dailyFolders));
          if (candidates.length > 1) throw Error('Multiple Save As artworks have the reserved number; resolve manually.');
          if (candidates.length === 1) {
            await save({ saveAsFileId: candidates[0].id });
            if (await completeSaveAs({ drive, slot, save, folder, dailyFolders })) return;
          } else {
            // A completed order can already own this number even if its
            // artwork has left the scanned design folders. Recycle only
            // a verified, unreferenced blank; never create another order.
            const owner = await Orders.findOne({ Order_Number: slot.number }).lean();
            if (owner) {
              const original = await getIntakeFile(drive, file.id);
              const template = await getIntakeFile(drive, process.env.DRIVE_TEMPLATE_FILE_ID);
              if (saveAsRetirement(original, template, slot, folder.id, await hasBlankReferences(file.id)) !== 'reuse') throw Error('Number already belongs to an order; the original blank cannot be safely recycled.');
              await save({ reuseNextNumber: await reserveNumber(await list(drive, folder.id)), reuseNextKey: randomUUID() });
              await finishBlankReuse({ drive, slot, save, folder });
              return;
            }
            await save({ lastCheckedAt: new Date(), error: '', missingSince: null });
            return;
          }
        } else {
          const hint = claimedName(file.name, slot.number);
          if (!hint || !DESIGN_STAGES[stage]) throw Error('Keep the reserved number and add a customer name before .cdr.');
          await createClaimedOrder(slot, file, hint, stage);
          await save({ number: null, fileId: null, slotKey: null, missingSince: null, saveAsFileId: null });
        }
      }
    }
    if (!slot.number) {
      // Keep any unregistered blanks intact. Reserve a number unused by the
      // orders and stage files so they cannot block template replenishment.
      await save({ number: await reserveNumber(stageFiles), slotKey: randomUUID(), fileId: null, missingSince: null, saveAsFileId: null });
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
module.exports = { initDesignIntake, tick, status, setEnabled, mapCustomer, claimedName, blankName, stateFields, stageNumber, replacementCandidates, saveAsRetirement, occupiedNumbers, recoveredBlankNumber };
