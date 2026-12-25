// Shared helpers for reading design files in Drive and joining them to orders.
const Orders = require('../../repositories/order');
const DesignFileLink = require('../../repositories/DesignFileLink');
const Customers = require('../../repositories/customer');
const Counter = require('../../repositories/counter');

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** "2.Old Design" → 2 */
function folderStageNumber(name = '') {
  const m = String(name).match(/^(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * Extract MIS order number from filename.
 * Handles: "153 - Name", "153-Name", "153_Name", "ORD153", "ORD-153"
 */
function extractOrderNumber(fileName = '') {
  const m = String(fileName).match(/^(\d+)\s*[-_\s]/);
  if (m) return parseInt(m[1], 10);
  const m2 = String(fileName).match(/ORD[-]?(\d+)/i);
  if (m2) return parseInt(m2[1], 10);
  return null;
}

/**
 * Returns true only if the filename already starts with EXACTLY the given
 * order number followed by a separator (space, dash, underscore).
 * Prevents "1534 - file.cdr" from being considered already-prefixed for order #153.
 */
function alreadyPrefixedWithOrder(fileName, orderNumber) {
  if (!fileName || orderNumber == null) return false;
  return new RegExp(`^${orderNumber}[\\s\\-_]`).test(String(fileName));
}

/**
 * Returns true for backup/temp files that should never appear in the scan.
 * Patterns:
 *   ~$*           — Office lock files (Word, Excel, CorelDraw)
 *   .*            — hidden / system dot-files
 *   *.bak *.tmp *.~ — explicit backup extensions
 *   * - Copy*     — Windows "copy" duplicates
 *   Copy of *     — macOS "copy" duplicates
 *   *(copy)*      — generic copy suffix
 *   *backup*      — any file with "backup" in the name
 *   *.lck         — lock files
 */
function isBackupFile(name = '') {
  const n = String(name);
  const bare = n.toLowerCase();
  // OS clutter that Windows/Drive drop into every folder
  if (bare === 'thumbs.db' || bare === 'desktop.ini' || bare === '.ds_store') return true;
  if (n.startsWith('~$')) return true;
  if (n.startsWith('.')) return true;
  const lower = n.toLowerCase();
  if (lower.endsWith('.bak') || lower.endsWith('.tmp') || lower.endsWith('.~') || lower.endsWith('.lck')) return true;
  if (lower.includes(' - copy') || lower.startsWith('copy of ')) return true;
  if (lower.includes('(copy)') || lower.includes('backup')) return true;
  return false;
}

/**
 * List ALL immediate children of a Drive folder (excludes backup files).
 *
 * Drive returns at most one page per call — and may return fewer items than
 * pageSize even when more exist — so every page must be followed. Without
 * this loop a busy folder silently stopped at the first page, which is what
 * made a whole archive look like it held exactly 500 files.
 */
async function listChildren(drive, folderId, mimeTypeFilter = null) {
  const q = [`'${folderId}' in parents`, `trashed = false`];
  if (mimeTypeFilter) q.push(`mimeType = '${mimeTypeFilter}'`);

  const files = [];
  let pageToken;
  do {
    const res = await drive.files.list({
      q: q.join(' and '),
      fields: 'nextPageToken, files(id,name,mimeType,modifiedTime,createdTime,size,appProperties,shortcutDetails(targetId,targetMimeType))',
      pageSize: 1000,
      pageToken,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    files.push(...(res.data.files || []));
    pageToken = res.data.nextPageToken || null;
  } while (pageToken);

  // Skip backup/temp files — folders are never filtered by name, a folder
  // called "Copy of ..." is still a real folder that must be walked.
  if (mimeTypeFilter === 'application/vnd.google-apps.folder') return files;
  return files.filter((f) => f.mimeType === 'application/vnd.google-apps.folder' || !isBackupFile(f.name));
}

/**
 * Fixed UUID reserved for the auto-generated "Temp – Design File" customer.
 * Override via TEMP_CUSTOMER_UUID env var if you want to use an existing customer.
 */
const TEMP_CUSTOMER_UUID = process.env.TEMP_CUSTOMER_UUID || 'ffffffff-0000-temp-0000-d51gn00000001';

/** Find or create the placeholder customer used for temporary orders. */
async function getOrCreateTempCustomer() {
  const existing = await Customers.findOne({ Customer_uuid: TEMP_CUSTOMER_UUID }).lean();
  if (existing) return existing;
  return Customers.create({
    Customer_uuid: TEMP_CUSTOMER_UUID,
    Customer_name: 'Temp – Design File',
    Customer_group: 'Temp',
    Mobile_number: '0000000000',
    Status: 'Active',
  });
}

/**
 * The design file an order was born from, stored on the order so every
 * screen can say where it came from — an unnamed temp order is otherwise
 * impossible to trace back to its file.
 */
function driveFileRef(fileId, fileName) {
  return {
    status: 'skipped',
    fileId: fileId || null,
    name: fileName || null,
    webViewLink: fileId ? `https://drive.google.com/file/d/${fileId}/view` : null,
  };
}

/** Get the next order number using the shared counter. */
async function nextOrderNumber() {
  const lastOrder = await Orders.findOne({}, { Order_Number: 1 }).sort({ Order_Number: -1 }).lean();
  const seed = Number(lastOrder?.Order_Number || 0);
  await Counter.updateOne({ _id: 'order_number' }, { $max: { seq: seed } }, { upsert: true });
  const updated = await Counter.findByIdAndUpdate(
    'order_number',
    { $inc: { seq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  ).lean();
  return Number(updated?.seq || 1);
}

// ─── New helpers ──────────────────────────────────────────────────────────────

function sanitize(v) {
  return String(v || '').replace(/[\\/:*?"<>|#%{}~&]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Augment a flat file list with DesignFileLink matches for files that were not
 * auto-matched by filename. Returns the enriched array with `matched` updated.
 * Also handles draft links (no orderUuid yet) and print job metadata.
 */
async function applyLinks(enriched) {
  const unmatchedIds = enriched.filter((f) => !f.matched).map((f) => f.fileId);
  if (!unmatchedIds.length) return enriched;

  const links = await DesignFileLink.find(
    { driveFileId: { $in: unmatchedIds } },
    { driveFileId: 1, orderUuid: 1, orderNumber: 1, linkStatus: 1, customerName: 1, printJobId: 1, printJobNumber: 1 }
  ).lean();
  if (!links.length) return enriched;

  const linkMap = {};
  links.forEach((l) => { linkMap[l.driveFileId] = l; });

  const linkedUuids = links.map((l) => l.orderUuid).filter(Boolean);
  const linkedOrders = linkedUuids.length
    ? await Orders.find({ Order_uuid: { $in: linkedUuids } }, { Order_uuid: 1, Order_Number: 1, stage: 1, Amount: 1, isTemporary: 1, autoDesignIntake: 1, driveFile: 1 }).lean()
    : [];
  const orderByUuid = {};
  linkedOrders.forEach((o) => { orderByUuid[o.Order_uuid] = o; });

  return enriched.map((file) => {
    if (file.matched) return file;
    const link = linkMap[file.fileId];
    if (!link) return file;

    // Draft — tracked but no order yet
    if (!link.orderUuid) {
      return { ...file, isDraft: true, linkStatus: 'draft', linkedViaLink: true };
    }

    const order = orderByUuid[link.orderUuid];
    if (!order) return file;
    return {
      ...file,
      matched: true,
      orderUuid: order.Order_uuid,
      orderNumber: order.Order_Number,
      orderStage: order.stage,
      orderAmount: order.Amount,
      isTemporaryOrder: Boolean(order.isTemporary),
      autoDesignIntake: Boolean(order.autoDesignIntake && order.driveFile?.fileId === file.fileId),
      isDraft: link.linkStatus === 'draft',
      customerName: link.customerName || null,
      linkStatus: link.linkStatus || 'confirmed',
      linkedViaManual: true,
      printJobId: link.printJobId || null,
      printJobNumber: link.printJobNumber || null,
    };
  });
}

/**
 * Merges assignedTo/assignedToName onto every file that has an active
 * DesignFileLink assignment, regardless of whether the file is matched to a
 * real order — assignment is independent of the order-matching lifecycle.
 */
async function applyAssignments(enriched) {
  const ids = enriched.map((f) => f.fileId);
  if (!ids.length) return enriched;

  const links = await DesignFileLink.find(
    { driveFileId: { $in: ids }, assignedTo: { $ne: null } },
    { driveFileId: 1, assignedTo: 1, assignedToType: 1, assignedToName: 1, assignedBy: 1, assignedAt: 1 }
  ).lean();
  if (!links.length) return enriched;

  const map = {};
  links.forEach((l) => { map[l.driveFileId] = l; });

  return enriched.map((file) => {
    const link = map[file.fileId];
    if (!link) return file;
    return {
      ...file,
      assignedTo: String(link.assignedTo),
      assignedToType: link.assignedToType || 'user',
      assignedToName: link.assignedToName,
      assignedBy: link.assignedBy,
      assignedAt: link.assignedAt,
    };
  });
}

// ─── GET /api/design-files/client-folders ────────────────────────────────────
/**
 * Lists the "3 Clients" Drive folder for the My Computer view: customer
 * folders, then the files (shortcuts to 1 Month) inside one of them.
 *   ?folderId=  a folder inside 3 Clients (omit for 3 Clients itself)
 * Only 3 Clients and folders under it can be listed. A shortcut is returned
 * with its target's id, so opening it opens the real file in 1 Month.
 */
const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const DRIVE_SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';
const CLIENT_FOLDER_MAX_DEPTH = 4;

/** Folder names from 3 Clients down to folderId, or null when it is not inside. */
async function clientFolderPath(drive, folderId, rootId) {
  const trail = [];
  let current = folderId;
  for (let depth = 0; depth < CLIENT_FOLDER_MAX_DEPTH; depth += 1) {
    const { data } = await drive.files.get({ fileId: current, fields: 'id,name,mimeType,parents,trashed', supportsAllDrives: true });
    if (!data || data.trashed || data.mimeType !== DRIVE_FOLDER_MIME) return null;
    trail.unshift({ id: data.id, name: data.name });
    const parents = data.parents || [];
    if (parents.includes(rootId)) return trail;
    if (!parents.length) return null;
    [current] = parents;
  }
  return null;
}

// ─── GET /api/design-files/scan-archive ──────────────────────────────────────
/**
 * Scans the month-wise archive folder with 3-level traversal:
 *   Archive Root → Month Folder → Date Subfolders → Final/Printing Subfolders → Files
 *
 * Returns data grouped by date for the frontend to render as collapsible date groups.
 */

/** Identify section type from archive subfolder name (Final / Printing) */
function archiveSectionStage(name = '') {
  const lower = name.toLowerCase();
  if (lower.includes('final')) return 5;
  if (lower.includes('print')) return 6;
  return null;
}

module.exports = {
  folderStageNumber,
  extractOrderNumber,
  listChildren,
  TEMP_CUSTOMER_UUID,
  applyLinks,
  applyAssignments,
  alreadyPrefixedWithOrder,
  sanitize,
  getOrCreateTempCustomer,
  driveFileRef,
  nextOrderNumber,
  isBackupFile,
  DRIVE_FOLDER_MIME,
  DRIVE_SHORTCUT_MIME,
  clientFolderPath,
  archiveSectionStage,
};
