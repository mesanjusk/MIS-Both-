const { AppSetting } = require('../repositories/appSetting');
const Orders = require('../repositories/order');
const Links = require('../repositories/DesignFileLink');
const { getAuthorizedDriveClient } = require('./googleDriveOAuthService');
const logger = require('../utils/logger');

const KEY = 'design_order_coverage';
const INTAKE_KEY = 'automatic_design_intake_v1';
const FOLDER = 'application/vnd.google-apps.folder';
const SCAN_INTERVAL_MS = 24 * 60 * 60 * 1000;
const BATCH_SIZE = 20;

async function scanRoot(drive, rootId, area) {
  const files = [];
  const pending = new Map([[rootId, null]]);
  const visited = new Set();
  const stageFolders = new Set();
  while (pending.size) {
    const batch = [...pending].slice(0, BATCH_SIZE);
    const stages = new Map(batch);
    for (const [id] of batch) {
      pending.delete(id);
      visited.add(id);
    }
    const parents = batch.map(([id]) => `'${id}' in parents`).join(' or ');
    let pageToken;
    do {
      const { data } = await drive.files.list({
        q: `(${parents}) and trashed = false`, fields: 'nextPageToken,incompleteSearch,files(id,name,mimeType,parents)',
        pageSize: 1000, pageToken, supportsAllDrives: true, includeItemsFromAllDrives: true,
      });
      if (data.incompleteSearch) throw Error(`Drive returned an incomplete ${area} listing.`);
      for (const item of data.files || []) {
        const parent = item.parents?.find(id => stages.has(id));
        if (!parent) continue;
        if (item.mimeType === FOLDER) {
          if (parent === rootId) stageFolders.add(item.id);
          const stage = area === 'daily' && parent === rootId ? Number(item.name.match(/^(\d+)/)?.[1]) || null : stages.get(parent);
          if (!visited.has(item.id)) pending.set(item.id, stage);
        } else if (/\.cdr$/i.test(item.name) && !/^\.|^~\$|backup|\(copy\)| - copy|^copy of /i.test(item.name)) {
          files.push({ id: item.id, name: item.name, area, stage: stages.get(parent), directStage: stageFolders.has(parent) });
        }
      }
      pageToken = data.nextPageToken;
    } while (pageToken);
  }
  return files;
}

function fileNumber(name) {
  const match = String(name).match(/^(?:ORD[- ]?)?(\d+)(?=[\s_.-]|$)/i);
  const number = Number(match?.[1]);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function classifyFiles(files, orders, links, slot, templateId) {
  const ordersByNumber = new Map(orders.map(order => [order.Order_Number, order]));
  const ordersById = new Map(orders.map(order => [order.Order_uuid, order]));
  const direct = new Map(orders.filter(order => order.driveFile?.fileId).map(order => [order.driveFile.fileId, order]));
  const linked = new Map(links.map(link => [link.driveFileId, link]));
  const missing = [];
  const byNumber = new Map();
  const stats = { linked: 0, matchedByNumber: 0, blank: 0, unnumberedDaily: 0, unnumberedArchive: 0 };
  for (const file of files) {
    const number = fileNumber(file.name);
    if (file.id === templateId || (file.id === slot.fileId && /^\d+\.cdr$/i.test(file.name))) {
      stats.blank++;
      continue;
    }
    const link = linked.get(file.id);
    const exact = direct.get(file.id) || (link?.orderUuid && ordersById.get(link.orderUuid));
    if (exact) {
      stats.linked++;
      if (number && exact.Order_Number !== number) missing.push({ number, order: exact.Order_Number, area: file.area, reason: 'number_differs_from_link' });
      continue;
    }
    if (!number) {
      stats[file.area === 'daily' ? 'unnumberedDaily' : 'unnumberedArchive']++;
      continue;
    }
    if (/^\d+\.cdr$/i.test(file.name) && file.area === 'daily' && file.stage === 1) {
      stats.blank++;
      continue;
    }
    if (ordersByNumber.has(number)) {
      stats.matchedByNumber++;
      continue;
    }
    const candidates = byNumber.get(number) || [];
    candidates.push(file);
    byNumber.set(number, candidates);
  }
  for (const [number, candidates] of byNumber) {
    const active = candidates.filter(file => file.area === 'daily' && file.directStage && [1, 2, 3, 4, 7].includes(file.stage));
    const file = active[0] || candidates[0];
    const reason = active.length > 1 ? 'multiple_active_files'
      : !active.length ? file.area === 'archive' ? 'archive_file_without_order' : 'outside_intake_stage'
        : number < slot.catchUpFrom ? 'before_catch_up_start'
          : 'active_file_without_order';
    missing.push({ number, area: file.area, stage: file.stage, reason });
  }
  return { stats, missing: missing.sort((a, b) => a.number - b.number) };
}

async function inspectOrderFiles(drive, files, orders, links) {
  const present = new Set(files.map(file => file.id));
  const linksByOrder = new Map();
  for (const link of links) {
    if (!link.orderUuid) continue;
    const ids = linksByOrder.get(link.orderUuid) || [];
    ids.push(link.driveFileId);
    linksByOrder.set(link.orderUuid, ids);
  }
  const records = orders.map(order => ({
    number: order.Order_Number,
    ids: [...new Set([order.driveFile?.fileId, ...(linksByOrder.get(order.Order_uuid) || [])].filter(Boolean))],
    status: order.driveFile?.status,
  }));
  const remaining = records.filter(record => record.ids.length && !record.ids.some(id => present.has(id)));
  const missing = [];
  const unverified = [];
  for (let i = 0; i < remaining.length; i += 6) {
    await Promise.all(remaining.slice(i, i + 6).map(async record => {
      let failed = false;
      for (const fileId of record.ids) {
        try {
          const { data } = await drive.files.get({ fileId, fields: 'id,trashed', supportsAllDrives: true });
          if (!data.trashed) return;
        } catch (e) {
          if (Number(e.response?.status || e.code) !== 404) failed = true;
        }
      }
      (failed ? unverified : missing).push(record.number);
    }));
  }
  const sort = values => values.sort((a, b) => a - b);
  return {
    checked: records.filter(record => record.ids.length).length,
    missing: sort(missing), unverified: sort(unverified),
    failedCopy: sort(records.filter(record => !record.ids.length && record.status === 'failed').map(record => record.number)),
    noReference: records.filter(record => !record.ids.length).length,
  };
}

let running = false;
async function runCoverage() {
  if (running) return;
  running = true;
  try {
    const previous = await AppSetting.getSetting(KEY);
    if (previous?.checkedAt && Date.now() - new Date(previous.checkedAt).getTime() < SCAN_INTERVAL_MS) return;
    const drive = await getAuthorizedDriveClient();
    const [daily, archive, orders, links, slot] = await Promise.all([
      scanRoot(drive, process.env.DRIVE_DAILY_FOLDER_ID, 'daily'),
      process.env.DRIVE_ARCHIVE_FOLDER_ID ? scanRoot(drive, process.env.DRIVE_ARCHIVE_FOLDER_ID, 'archive') : [],
      Orders.find({}, { Order_Number: 1, Order_uuid: 1, driveFile: 1 }).lean(),
      Links.find({ orderUuid: { $type: 'string', $ne: '' } }, { driveFileId: 1, orderUuid: 1 }).lean(),
      AppSetting.getSetting(INTAKE_KEY, {}),
    ]);
    const files = [...new Map([...archive, ...daily].map(file => [file.id, file])).values()];
    const designFiles = classifyFiles(files, orders, links, slot, process.env.DRIVE_TEMPLATE_FILE_ID);
    const orderFiles = await inspectOrderFiles(drive, files, orders, links);
    const summary = { checkedAt: new Date(), orderCount: orders.length, dailyFileCount: daily.length, archiveFileCount: archive.length, archiveConfigured: Boolean(process.env.DRIVE_ARCHIVE_FOLDER_ID), designFiles, orderFiles };
    await AppSetting.upsertSetting({ key: KEY, value: summary, description: 'Read-only comparison of Drive CDRs and MIS order references' });
    logger.info({
      orderCount: summary.orderCount, dailyFileCount: summary.dailyFileCount, archiveFileCount: summary.archiveFileCount,
      archiveConfigured: summary.archiveConfigured, ...designFiles.stats, referencedOrders: orderFiles.checked, ordersWithoutReference: orderFiles.noReference,
      fileExceptions: designFiles.missing.length, missingReferences: orderFiles.missing.length,
      unverifiedReferences: orderFiles.unverified.length, failedCopies: orderFiles.failedCopy.length,
    }, 'design coverage scan completed');
    for (const [reason, issues] of [['file_exceptions', designFiles.missing], ['references_missing_or_inaccessible', orderFiles.missing], ['references_unverified', orderFiles.unverified], ['failed_copies', orderFiles.failedCopy]]) {
      for (let i = 0; i < issues.length; i += 40) logger.info({ reason, issues: issues.slice(i, i + 40) }, 'design coverage exceptions');
    }
  } catch (e) {
    logger.warn({ message: String(e.message).slice(0, 200) }, 'design coverage scan failed');
  } finally {
    running = false;
  }
}

function initDesignCoverage() {
  if (!process.env.DRIVE_DAILY_FOLDER_ID || process.env.DRIVE_DESIGN_COVERAGE_ENABLED !== 'true') return;
  setInterval(runCoverage, 60 * 60 * 1000).unref();
  runCoverage();
}

module.exports = { initDesignCoverage, classifyFiles, inspectOrderFiles };
