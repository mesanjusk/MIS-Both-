/**
 * DesignFiles.js  —  /api/design-files
 *
 * Watches the designer's synced Google Drive "0 Today" folder.
 * Subfolders identified by leading numeric prefix (1, 2, 3 …)
 *
 * Folder map (your actual structure):
 *   1 → New Design      2 → Old Design    3 → Hold
 *   4 → Ready2Print     5 → Final         6 → Printing
 *
 * AUTO-MATCH: Files named "153 - CustomerName - Details - Mobile"
 * Leading number = MIS Order_Number → auto-matched, zero manual work.
 *
 * Endpoints:
 *   GET /api/design-files/config-check
 *   GET /api/design-files/scan            — all files, auto-matched to orders
 *   GET /api/design-files/unmatched       — files with no matching MIS order
 *   GET /api/design-files/order/:uuid     — live stage of files for one order
 *   POST /api/design-files/auto-temp-orders — create temp orders for unmatched files
 *   GET /api/design-files/scan-archive    — scan month-wise archive folder
 *   GET /api/design-files/client-folders  — list 3 Clients (My Computer view)
 *   POST /api/design-files/move-to-print  — move an order to Print, assign it
 *                                           and name its Printing folder
 *   POST /api/design-files/temp-orders    — list / cancel / delete the
 *                                           placeholder "Temp" orders
 *   POST /api/design-files/cleanup-print-folders — trash empty duplicate order
 *                                           folders inside Printing
 *   POST /api/design-files/renumber       — renumber archive Final files and
 *                                           create their Printing folders
 *
 * Vendor bills and purchase orders are never raised from here: creating an
 * order only creates its empty "<orderNumber>" folder inside that day's
 * archive Printing folder (see services/driveArchiveFolderService.js), and
 * print jobs are always created by hand with a real vendor and amount.
 */

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/requirePermission');
const { requireAdmin } = require('../middleware/authorize');
const { getAuthorizedDriveClient } = require('../services/googleDriveOAuthService');
const Orders = require('../repositories/order');
const VendorMaster = require('../repositories/vendorMaster');
const DesignFileLink = require('../repositories/DesignFileLink');
const DesignProofLog = require('../repositories/DesignProofLog');
const Customers = require('../repositories/customer');
const Counter = require('../repositories/counter');
const Transaction = require('../repositories/transaction');
const Usertasks = require('../repositories/usertask');
const { upsertVendorJob } = require('../services/vendorJobService');
const { postCustomerInvoice } = require('../services/accountingPostingService');
const {
  buildOrderFolderName,
  countChildren,
  trashFolder,
  ensureArchiveOrderFolderSafe,
  ensurePrintingFolder,
  ensureOrderFolderInPrinting,
  listSubfolders,
  isOrderFolderName,
  parseFolderDate,
  monthFolderSortKey,
} = require('../services/driveArchiveFolderService');
const { assignOrderToUser } = require('../services/orderTaskService');
const { sendWhatsAppText } = require('../services/unifiedWhatsAppService');
const { normalizePhone } = require('../utils/phone');
const { updateOrderStage } = require('../services/orderLifecycleService');
const { ACCOUNT_PAYABLE_GROUP } = require('../constants/assignees');
const { ORDER_STAGES } = require('../constants/orderStages');
const { AppSetting } = require('../repositories/appSetting');
const logger = require('../utils/logger');

router.use(requireAuth);

// Design-file routes mutate Google Drive and send proofs to customers. They
// were login-only; the permission is permissive by default so existing design
// staff are unaffected, but it can now be withdrawn from an account.
const canManageDesignFiles = requirePermission('canManageDesignFiles');
const DesignIntake = require('../services/designIntakeService');
const ClientFolders = require('../services/driveClientFolderService');
const { confirmationUuid, selectExistingOrder } = require('../services/designConfirmationIdentity');
const WorkflowCustomer = require('../services/workflowCustomerAccountService');
const { checkLinePrices, isPriceAdmin } = require('../services/linePriceCheck');
const { normalizePriceChoice } = require('../utils/orderHelpers');
router.post('/customer-account', canManageDesignFiles, requirePermission('canEditOrders'), async (req, res, next) => {
  try {
    const { orderId, fileId, customerUuid } = req.body || {};
    res.json({ success: true, ...await WorkflowCustomer.changeCustomer({ orderId, fileId, customerUuid, actor: req.user }) });
  } catch (error) { next(error); }
});
router.post('/draft-customer-account', canManageDesignFiles, requirePermission('canCreateOrders'), requirePermission('canEditOrders'), async (req, res, next) => {
  try {
    const { fileId, customerUuid } = req.body || {};
    res.json({ success: true, ...await WorkflowCustomer.assignDraftCustomer({ fileId, customerUuid, actor: req.user }) });
  } catch (error) { next(error); }
});
router.get('/auto-intake', async (_req, res, next) => {
  try { res.json({ success: true, ...await DesignIntake.status() }); } catch (e) { next(e); }
});
router.patch('/auto-intake', requireAdmin, async (req, res, next) => {
  try {
    if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ success: false, message: 'enabled must be boolean' });
    const result = await DesignIntake.setEnabled(req.body.enabled);
    if (result.enabled) DesignIntake.tick().catch(() => {});
    res.json({ success: true, ...result });
  } catch (e) { next(e); }
});
router.post('/auto-intake/customer', canManageDesignFiles, requirePermission('canCreateOrders'), async (req, res, next) => {
  try {
    const { fileId, customerUuid } = req.body || {};
    if (typeof fileId !== 'string' || typeof customerUuid !== 'string') return res.status(400).json({ success: false, message: 'Select a file and customer' });
    res.json({ success: true, ...await DesignIntake.mapCustomer(fileId, customerUuid, req.user) });
  } catch (e) { next(e); }
});

// Optional labels in the Confirm Final popup. Each one maps to a canonical
// stage so production routing, stage history and reporting remain unchanged.
const CONFIRM_STAGE_SHORTCUTS_KEY = 'confirm_final_stage_shortcuts';

router.get('/confirm-stage-shortcuts', async (_req, res) => {
  try {
    const rows = await AppSetting.getSetting(CONFIRM_STAGE_SHORTCUTS_KEY, []);
    return res.json({ success: true, result: Array.isArray(rows) ? rows : [] });
  } catch (error) {
    logger.error({ error }, 'Failed to list Confirm Final stage shortcuts');
    return res.status(500).json({ success: false, message: 'Could not load stage shortcuts' });
  }
});

router.post('/confirm-stage-shortcuts', canManageDesignFiles, async (req, res) => {
  try {
    const label = String(req.body?.label || '').trim().replace(/\s+/g, ' ');
    const canonicalStage = String(req.body?.canonicalStage || '').trim();
    if (!label || label.length > 60 || !ORDER_STAGES.includes(canonicalStage)) {
      return res.status(400).json({ success: false, message: 'Enter a label and select a supported MIS stage' });
    }
    const prior = await AppSetting.getSetting(CONFIRM_STAGE_SHORTCUTS_KEY, []);
    const rows = Array.isArray(prior) ? prior : [];
    if (rows.some((row) => String(row.label || '').toLowerCase() === label.toLowerCase())) {
      return res.status(409).json({ success: false, message: 'Stage shortcut already exists' });
    }
    if (rows.length >= 50) {
      return res.status(409).json({ success: false, message: 'Maximum 50 stage shortcuts' });
    }
    const created = { id: uuidv4(), label, canonicalStage };
    await AppSetting.upsertSetting({
      key: CONFIRM_STAGE_SHORTCUTS_KEY,
      value: [...rows, created],
      description: 'Custom Confirm Final labels mapped to the canonical MIS workflow',
    });
    return res.status(201).json({ success: true, result: created });
  } catch (error) {
    logger.error({ error }, 'Failed to save Confirm Final stage shortcut');
    return res.status(500).json({ success: false, message: 'Could not save stage shortcut' });
  }
});

// ─── Stage config ─────────────────────────────────────────────────────────────
// Folder 7 (Approval) covers the MIS 'approval'/'customer' stages, which
// never had a physical folder before — create "7.Approval" alongside the
// existing 1-6 folders in Drive to use it. Folders 5 (Final) and 6
// (Printing) intentionally have no MIS-stage counterpart below: those are
// driven by the explicit Confirm Final / Create Print Job actions instead
// of by folder location.
const STAGE_LABELS = {
  1: 'New Design', 2: 'Old Design', 3: 'Hold',
  4: 'Ready2Print', 5: 'Final', 6: 'Printing', 7: 'Approval',
};
const STAGE_COLORS = {
  1: { bg: '#E3F2FD', color: '#0D47A1' },
  2: { bg: '#F3E5F5', color: '#4A148C' },
  3: { bg: '#FBE9E7', color: '#BF360C' },
  4: { bg: '#E8F5E9', color: '#1B5E20' },
  5: { bg: '#E0F2F1', color: '#004D40' },
  6: { bg: '#FCE4EC', color: '#880E4F' },
  7: { bg: '#FFF3E0', color: '#E65100' },
};
function stageLabel(n) { return STAGE_LABELS[n] || `Stage ${n}`; }
function stageColor(n) { return STAGE_COLORS[n] || { bg: '#F5F5F5', color: '#424242' }; }

// Folder → MIS order.stage, for auto-syncing order.stage to wherever a
// designer has physically moved the file in Drive — the folder is the
// source of truth for these stages, no manual "move to stage" needed.
const FOLDER_STAGE_TO_ORDER_STAGE = {
  1: 'new_design',
  2: 'old_design',
  3: 'hold',
  4: 'ready_to_print',
  7: 'approval',
};

// Stages a design-loop folder move is allowed to sync *out of* — anything
// already in production (print onward) or closed is left alone even if a
// stray file for that order still sits in an earlier design folder, so a
// forgotten Drive file can never drag a finished order backward.
const SYNCABLE_CURRENT_STAGES = new Set([
  'enquiry', 'quoted', 'approved',
  'new_design', 'old_design', 'approval', 'hold', 'customer', 'ready_to_print',
]);

// Writes each matched file's folder-detected stage back onto its linked
// order when the two disagree, so order.stage — used everywhere else in the
// app (reports, the Workflow board's Print/Post Print/Ready columns) —
// stays truthful once someone starts moving files between Drive folders
// instead of drifting from whatever stage the order was created at.
// Mutates matching entries of `files` in place with the new orderStage so
// the response this request returns is already up to date. Best-effort:
// failures are logged and skipped, never fail the scan itself.
async function syncOrderStagesFromFolders(files) {
  const candidates = files.filter((f) => {
    const target = FOLDER_STAGE_TO_ORDER_STAGE[f.stageNumber];
    return f.matched && f.orderUuid && target && target !== f.orderStage && SYNCABLE_CURRENT_STAGES.has(f.orderStage || 'enquiry');
  });
  if (!candidates.length) return;

  await Promise.allSettled(candidates.map(async (file) => {
    const target = FOLDER_STAGE_TO_ORDER_STAGE[file.stageNumber];
    try {
      await updateOrderStage({ orderId: file.orderUuid, stage: target });
      file.orderStage = target;
    } catch (err) {
      logger.warn('design-files/scan: folder-driven stage sync failed for order %s -> %s — %s', file.orderNumber, target, err?.message);
    }
  }));
}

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
      fields: 'nextPageToken, files(id,name,mimeType,modifiedTime,createdTime,size,shortcutDetails(targetId,targetMimeType))',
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

// ─── GET /api/design-files/config-check ──────────────────────────────────────
router.get('/config-check', (_req, res) => {
  return res.json({
    configured: !!process.env.DRIVE_DAILY_FOLDER_ID,
    archiveConfigured: !!process.env.DRIVE_ARCHIVE_FOLDER_ID,
    // The renumber / duplicate-folder / temp-order tools are one-time
    // cleanups. Set DESIGN_MAINTENANCE_TOOLS=false once the cleanup is done
    // and they disappear from the board — no code change needed.
    maintenanceTools: String(process.env.DESIGN_MAINTENANCE_TOOLS || 'true').toLowerCase() !== 'false',
  });
});

// ─── GET /api/design-files/scan ──────────────────────────────────────────────
router.get('/scan', async (_req, res) => {
  try {
    const dailyFolderId = process.env.DRIVE_DAILY_FOLDER_ID;
    if (!dailyFolderId) {
      return res.status(400).json({ success: false, message: 'DRIVE_DAILY_FOLDER_ID not configured' });
    }

    const drive = await getAuthorizedDriveClient();

    // 1. Get all numbered subfolders
    const allFolders = await listChildren(drive, dailyFolderId, 'application/vnd.google-apps.folder');
    const numbered = allFolders
      .map((f) => ({ ...f, stageNumber: folderStageNumber(f.name) }))
      .filter((f) => f.stageNumber !== null)
      .sort((a, b) => a.stageNumber - b.stageNumber);

    // 2. List files in all subfolders in parallel (backup files already excluded by listChildren)
    const folderScans = await Promise.all(
      numbered.map(async (folder) => {
        const files = await listChildren(drive, folder.id);
        return files.map((file) => ({
          fileId: file.id,
          fileName: file.name,
          mimeType: file.mimeType,
          modifiedTime: file.modifiedTime,
          createdTime: file.createdTime,
          size: file.size || null,
          folderName: folder.name,
          stageNumber: folder.stageNumber,
          stageLabel: stageLabel(folder.stageNumber),
          stageColor: stageColor(folder.stageNumber),
          extractedOrderNumber: extractOrderNumber(file.name),
        }));
      })
    );

    const allFiles = folderScans.flat().filter(f => !(f.stageNumber === 1 && /^\d+\.cdr$/i.test(f.fileName)));

    // 3. Batch-fetch all matching orders from MIS (by filename-extracted number)
    const orderNumbers = [...new Set(allFiles.map((f) => f.extractedOrderNumber).filter(Boolean))];
    const orders = allFiles.length
      ? await Orders.find(
          { $or: [{ Order_Number: { $in: orderNumbers } }, { autoDesignIntake: true, 'driveFile.fileId': { $in: allFiles.map(f => f.fileId) } }] },
          { Order_uuid: 1, Order_Number: 1, stage: 1, Amount: 1, orderNote: 1, isTemporary: 1, Customer_uuid: 1, autoDesignIntake: 1, autoDesignName: 1, driveFile: 1 }
        ).lean()
      : [];
    const orderByNumber = {};
    orders.forEach((o) => { orderByNumber[o.Order_Number] = o; });
    const intakeByFileId = new Map(orders.filter(o => o.autoDesignIntake && o.driveFile?.fileId).map(o => [o.driveFile.fileId, o]));

    // Customer names for the assign menu / row badges — orders only carry
    // Customer_uuid, so resolve display names once per batch here.
    const customerUuids = [...new Set(orders.map((o) => o.Customer_uuid).filter(Boolean))];
    const customerNameByUuid = {};
    if (customerUuids.length) {
      const customerDocs = await Customers.find(
        { Customer_uuid: { $in: customerUuids } },
        { Customer_uuid: 1, Customer_name: 1 }
      ).lean();
      customerDocs.forEach((c) => { customerNameByUuid[c.Customer_uuid] = c.Customer_name; });
    }

    // 4. Enrich files with matched order data (filename-based matching)
    let enriched = allFiles.map((file) => {
      const numericMatch = file.extractedOrderNumber ? orderByNumber[file.extractedOrderNumber] || null : null;
      const order = intakeByFileId.get(file.fileId) || (numericMatch?.autoDesignIntake ? null : numericMatch);
      return {
        ...file,
        matched: !!order,
        orderUuid: order?.Order_uuid || null,
        orderNumber: order?.Order_Number || file.extractedOrderNumber || null,
        orderStage: order?.stage || null,
        orderAmount: order?.Amount || null,
        isTemporaryOrder: order?.isTemporary || false,
        autoDesignIntake: !!order?.autoDesignIntake && order?.driveFile?.fileId === file.fileId,
        customerName: order ? (order.autoDesignIntake && order.Customer_uuid === TEMP_CUSTOMER_UUID ? order.autoDesignName : customerNameByUuid[order.Customer_uuid]) || null : null,
        linkedViaManual: false,
      };
    });

    // 5. For still-unmatched files, check DesignFileLink (manual links override)
    enriched = await applyLinks(enriched);

    // 5b. Merge in any file assignments (independent of order-matching)
    enriched = await applyAssignments(enriched);

    // 5c. Auto-sync order.stage to match wherever the file physically sits
    // in Drive (design-loop folders only — see syncOrderStagesFromFolders).
    await syncOrderStagesFromFolders(enriched);

    // 6. Build summary
    const summary = {
      total: enriched.length,
      matched: enriched.filter((f) => f.matched).length,
      unmatched: enriched.filter((f) => !f.matched).length,
      byStage: {},
    };
    numbered.forEach((folder) => {
      const stageFiles = enriched.filter((f) => f.stageNumber === folder.stageNumber);
      summary.byStage[folder.stageNumber] = {
        label: stageLabel(folder.stageNumber),
        count: stageFiles.length,
        matched: stageFiles.filter((f) => f.matched).length,
      };
    });

    // 7. Stale draft links — draft records whose file is no longer visible in today's Drive scan
    const currentFileIds = new Set(enriched.map((f) => f.fileId));
    const staleLinks = await DesignFileLink.find(
      { linkStatus: 'draft', driveFileId: { $nin: [...currentFileIds] } },
      { driveFileId: 1, fileName: 1, stageNumber: 1, stageLabel: 1, linkedAt: 1 }
    ).lean();

    return res.json({ success: true, files: enriched, summary, staleLinks });
  } catch (err) {
    logger.error({ err }, 'design-files/scan error');
    if (err?.reconnectRequired) {
      return res.status(401).json({ success: false, message: 'Google Drive disconnected. Please reconnect.', reconnectRequired: true });
    }
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── GET /api/design-files/order/:orderUuid ──────────────────────────────────
router.get('/order/:orderUuid', async (req, res) => {
  try {
    const order = await Orders.findOne({ Order_uuid: req.params.orderUuid }, { Order_Number: 1 }).lean();
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

    const dailyFolderId = process.env.DRIVE_DAILY_FOLDER_ID;
    if (!dailyFolderId) return res.json({ success: true, files: [] });

    const drive = await getAuthorizedDriveClient();
    const allFolders = await listChildren(drive, dailyFolderId, 'application/vnd.google-apps.folder');
    const numbered = allFolders
      .map((f) => ({ ...f, stageNumber: folderStageNumber(f.name) }))
      .filter((f) => f.stageNumber !== null);

    const matches = [];
    await Promise.all(
      numbered.map(async (folder) => {
        const files = await listChildren(drive, folder.id);
        files.forEach((file) => {
          if (extractOrderNumber(file.name) === order.Order_Number) {
            matches.push({
              fileId: file.id,
              fileName: file.name,
              modifiedTime: file.modifiedTime,
              createdTime: file.createdTime,
              stageNumber: folder.stageNumber,
              stageLabel: stageLabel(folder.stageNumber),
              stageColor: stageColor(folder.stageNumber),
              folderName: folder.name,
            });
          }
        });
      })
    );

    matches.sort((a, b) => a.stageNumber - b.stageNumber);
    return res.json({ success: true, orderNumber: order.Order_Number, files: matches });
  } catch (err) {
    logger.error({ err }, 'design-files/order error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── GET /api/design-files/orders/search?q= ──────────────────────────────────
router.get('/orders/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const num = Number(q);
    const filter = q
      ? {
          $or: [
            ...(Number.isFinite(num) && num > 0 ? [{ Order_Number: num }] : []),
            { orderNote: { $regex: q, $options: 'i' } },
          ],
        }
      : {};
    const orders = await Orders.find(filter, {
      Order_uuid: 1, Order_Number: 1, orderNote: 1, stage: 1, isTemporary: 1, Customer_uuid: 1,
    })
      .sort({ Order_Number: -1 })
      .limit(20)
      .lean();

    const cuuids = [...new Set(orders.map((o) => o.Customer_uuid).filter(Boolean))];
    const custDocs = cuuids.length
      ? await Customers.find({ Customer_uuid: { $in: cuuids } }, { Customer_uuid: 1, Customer_name: 1 }).lean()
      : [];
    const custMap = {};
    custDocs.forEach((c) => { custMap[c.Customer_uuid] = c.Customer_name; });

    return res.json({
      success: true,
      result: orders.map((o) => ({ ...o, customerName: custMap[o.Customer_uuid] || null })),
    });
  } catch (err) {
    logger.error({ err }, 'design-files/orders/search error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/link-order ───────────────────────────────────────
router.post('/link-order', canManageDesignFiles, async (req, res) => {
  try {
    const { fileIds, orderUuid, files: filesMeta = [] } = req.body || {};
    if (!Array.isArray(fileIds) || !fileIds.length) {
      return res.status(400).json({ success: false, message: 'fileIds required' });
    }
    if (!orderUuid) {
      return res.status(400).json({ success: false, message: 'orderUuid required' });
    }

    const order = await Orders.findOne({ Order_uuid: orderUuid }, {
      Order_uuid: 1, Order_Number: 1, Customer_uuid: 1, orderNote: 1,
    }).lean();
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

    const metaMap = {};
    filesMeta.forEach((f) => { if (f?.fileId) metaMap[f.fileId] = f; });

    // Save link records first — link always succeeds even if rename fails
    const ops = fileIds.map((fileId) => {
      const meta = metaMap[fileId] || {};
      return {
        updateOne: {
          filter: { driveFileId: fileId },
          update: {
            $set: {
              orderUuid: order.Order_uuid,
              orderNumber: order.Order_Number,
              fileName: meta.fileName || null,
              stageNumber: meta.stageNumber || null,
              stageLabel: meta.stageLabel || null,
              linkedAt: new Date(),
            },
          },
          upsert: true,
        },
      };
    });

    await DesignFileLink.bulkWrite(ops);

    // Drive rename — isolated so it can never cause a 500 on the link itself
    const renameResults = {};
    try {
      let drive = null;
      try { drive = await getAuthorizedDriveClient(); } catch (_) { /* no Drive auth — skip */ }

      if (drive) {
        for (const fileId of fileIds) {
          const meta = metaMap[fileId] || {};
          const currentName = meta.fileName || '';

          if (alreadyPrefixedWithOrder(currentName, order.Order_Number)) {
            renameResults[fileId] = { status: 'skipped' };
            continue;
          }

          const newName = `${order.Order_Number} - ${currentName}`;
          try {
            await drive.files.update({
              fileId,
              supportsAllDrives: true,
              requestBody: { name: newName },
              fields: 'id,name',
            });
            await DesignFileLink.updateOne({ driveFileId: fileId }, { $set: { fileName: newName } });
            renameResults[fileId] = { status: 'renamed', newName };
          } catch (renameErr) {
            const msg = renameErr?.errors?.[0]?.message || renameErr?.message || 'Rename failed';
            logger.warn('design-files/link-order: Drive rename failed for %s — %s', fileId, msg);
            renameResults[fileId] = { status: 'failed', error: msg };
          }
        }
      }
    } catch (renameBlockErr) {
      logger.warn('design-files/link-order: rename block error — %s', renameBlockErr?.message);
    }

    return res.json({ success: true, linked: fileIds.length, orderNumber: order.Order_Number, renameResults });
  } catch (err) {
    logger.error({ err }, 'design-files/link-order error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/rename-file ──────────────────────────────────────
/**
 * Retry just the Drive rename for a single file (e.g. after closing it in CorelDraw).
 * Body: { fileId, fileName, orderNumber }
 */
router.post('/rename-file', canManageDesignFiles, async (req, res) => {
  try {
    const { fileId, fileName, orderNumber } = req.body || {};
    if (!fileId) return res.status(400).json({ success: false, message: 'fileId required' });
    if (!fileName) return res.status(400).json({ success: false, message: 'fileName required' });
    if (orderNumber == null) return res.status(400).json({ success: false, message: 'orderNumber required' });

    if (alreadyPrefixedWithOrder(fileName, orderNumber)) {
      return res.json({ success: true, status: 'skipped', message: `Filename already starts with Order #${orderNumber}` });
    }

    const newName = `${orderNumber} - ${fileName}`;

    let drive;
    try {
      drive = await getAuthorizedDriveClient();
    } catch (authErr) {
      if (authErr?.reconnectRequired) {
        return res.status(401).json({ success: false, message: 'Google Drive disconnected. Please reconnect.', reconnectRequired: true });
      }
      throw authErr;
    }

    try {
      await drive.files.update({
        fileId,
        supportsAllDrives: true,
        requestBody: { name: newName },
        fields: 'id,name',
      });
    } catch (renameErr) {
      const msg = renameErr?.errors?.[0]?.message || renameErr.message || 'Rename failed';
      logger.warn({ fileId, err: renameErr }, 'design-files/rename-file: Drive rename failed');
      return res.json({
        success: false,
        status: 'failed',
        message: `File linked to Order #${orderNumber} but rename failed — please close the file in CorelDraw and try again, or rename manually`,
        driveError: msg,
      });
    }

    // Update stored fileName
    await DesignFileLink.updateOne({ driveFileId: fileId }, { $set: { fileName: newName } });

    return res.json({ success: true, status: 'renamed', newName });
  } catch (err) {
    logger.error({ err }, 'design-files/rename-file error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/create-file ──────────────────────────────────────
/**
 * "+" button next to Refresh — copies the same template file used by
 * /orders/new into the "1 New Design" Drive folder, renamed to whatever the
 * user typed. Google Drive Desktop then syncs it down to the local machine
 * the same way order-created files already do.
 *
 * Body: { fileName }
 */
router.post('/create-file', canManageDesignFiles, async (req, res) => {
  try {
    const fileName = String(req.body?.fileName || '').trim();
    if (!fileName) return res.status(400).json({ success: false, message: 'fileName required' });

    const templateFileId = process.env.DRIVE_TEMPLATE_FILE_ID;
    if (!templateFileId) return res.status(400).json({ success: false, message: 'DRIVE_TEMPLATE_FILE_ID not configured' });

    const dailyFolderId = process.env.DRIVE_DAILY_FOLDER_ID;
    if (!dailyFolderId) return res.status(400).json({ success: false, message: 'DRIVE_DAILY_FOLDER_ID not configured' });

    let drive;
    try {
      drive = await getAuthorizedDriveClient();
    } catch (authErr) {
      if (authErr?.reconnectRequired) {
        return res.status(401).json({ success: false, message: 'Google Drive disconnected. Please reconnect.', reconnectRequired: true });
      }
      throw authErr;
    }

    const allFolders = await listChildren(drive, dailyFolderId, 'application/vnd.google-apps.folder');
    const newDesignFolder = allFolders.find((f) => folderStageNumber(f.name) === 1);
    if (!newDesignFolder) {
      return res.status(404).json({ success: false, message: '"1 - New Design" folder not found in Drive' });
    }

    const safeName = sanitize(fileName);
    const finalName = /\.[a-zA-Z0-9]{2,5}$/.test(safeName) ? safeName : `${safeName}.cdr`;

    const response = await drive.files.copy({
      fileId: templateFileId,
      supportsAllDrives: true,
      requestBody: { name: finalName, parents: [newDesignFolder.id] },
      fields: 'id,name,parents,webViewLink',
    });

    return res.json({ success: true, file: response.data });
  } catch (err) {
    logger.error({ err }, 'design-files/create-file error');
    if (err?.reconnectRequired) {
      return res.status(401).json({ success: false, message: 'Google Drive disconnected. Please reconnect.', reconnectRequired: true });
    }
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/assign ───────────────────────────────────────────
/**
 * Assigns a design file to an Account Payable party (Customers, tagged with
 * the 'design' capability — same source as the order task-assign menu, see
 * MISBackend/src/routes/Assignees.js) — works even if the file has no MIS
 * order yet (standalone assignment tracked on DesignFileLink). If the file
 * is already linked to a real order, also runs the existing order-level
 * assignment (dashboard task lists). Either way, the Drive file is renamed
 * to tag the assignee's name so the assignment is visible in the local
 * (Drive Desktop synced) folder too.
 *
 * Body: { fileId, fileName, orderUuid?, orderNumber?, assigneeId, assignedBy }
 */
router.post('/assign', canManageDesignFiles, async (req, res) => {
  try {
    const { fileId, fileName, orderUuid, assigneeId, assignedBy } = req.body || {};
    if (!fileId) return res.status(400).json({ success: false, message: 'fileId required' });
    if (!assigneeId) return res.status(400).json({ success: false, message: 'assigneeId required' });

    const party = await Customers.findById(assigneeId);
    if (!party) return res.status(404).json({ success: false, message: 'Account Payable party not found' });

    const resolvedAssignedBy = assignedBy || req.user?.userName || 'System';

    await DesignFileLink.updateOne(
      { driveFileId: fileId },
      {
        $set: {
          assignedTo: party._id,
          assignedToType: 'vendor',
          assignedToName: party.Customer_name,
          assignedBy: resolvedAssignedBy,
          assignedAt: new Date(),
          ...(fileName ? { fileName } : {}),
        },
        $setOnInsert: { linkStatus: 'draft' },
      },
      { upsert: true }
    );

    if (orderUuid) {
      try {
        await assignOrderToUser({ orderId: orderUuid, vendorId: party._id, assignedBy: resolvedAssignedBy, via: 'design-file' });
      } catch (orderErr) {
        logger.warn('design-files/assign: order-level assign failed — %s', orderErr.message);
      }
    }

    // Rename Drive file to tag the assignee — isolated, never fails the assign.
    let renamed = false;
    let newName = fileName || null;
    try {
      const drive = await getAuthorizedDriveClient();
      const current = fileName || '';
      const alreadyTagged = new RegExp(`\\[${party.Customer_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`, 'i').test(current);
      if (current && !alreadyTagged) {
        const dot = current.lastIndexOf('.');
        const base = dot !== -1 ? current.slice(0, dot) : current;
        const ext = dot !== -1 ? current.slice(dot) : '';
        newName = `${base} [${party.Customer_name}]${ext}`;
        await drive.files.update({
          fileId,
          supportsAllDrives: true,
          requestBody: { name: newName },
          fields: 'id,name',
        });
        await DesignFileLink.updateOne({ driveFileId: fileId }, { $set: { fileName: newName } });
        renamed = true;
      }
    } catch (renameErr) {
      logger.warn('design-files/assign: Drive rename failed — %s', renameErr?.message);
    }

    return res.json({ success: true, assignedToName: party.Customer_name, renamed, newName });
  } catch (err) {
    logger.error({ err }, 'design-files/assign error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/move-to-print ────────────────────────────────────
/**
 * Design Board → Print in one step: moves the file's order to the 'print'
 * stage, assigns it to the chosen Account Payable party, and makes sure that
 * order's folder in the date's Printing folder is named "<orderNumber>
 * <assignee>" (e.g. "793 Anand").
 *
 * Body: { fileId, fileName, orderUuid, orderNumber, assigneeId }
 */
router.post('/move-to-print', canManageDesignFiles, async (req, res) => {
  try {
    const { fileId, fileName, orderUuid, assigneeId } = req.body || {};
    if (!fileId) return res.status(400).json({ success: false, message: 'fileId required' });
    if (!orderUuid) return res.status(400).json({ success: false, message: 'This file is not linked to an order yet' });
    if (!assigneeId) return res.status(400).json({ success: false, message: 'assigneeId required' });

    const party = await Customers.findById(assigneeId);
    if (!party) return res.status(404).json({ success: false, message: 'Account Payable party not found' });

    const assignedBy = req.user?.userName || 'System';

    await updateOrderStage({ orderId: orderUuid, stage: 'print' });

    await assignOrderToUser({ orderId: orderUuid, vendorId: party._id, assignedBy, via: 'design-file' });

    await DesignFileLink.updateOne(
      { driveFileId: fileId },
      {
        $set: {
          assignedTo: party._id,
          assignedToType: 'vendor',
          assignedToName: party.Customer_name,
          assignedBy,
          assignedAt: new Date(),
          ...(fileName ? { fileName } : {}),
        },
        $setOnInsert: { linkStatus: 'draft' },
      },
      { upsert: true }
    );

    const order = await Orders.findOne({ Order_uuid: orderUuid }, { Order_Number: 1, Customer_uuid: 1 }).lean();
    const orderCustomer = order?.Customer_uuid
      ? await Customers.findOne({ Customer_uuid: order.Customer_uuid }, { Customer_name: 1 }).lean()
      : null;
    const printFolder = await ensureArchiveOrderFolderSafe({
      orderNumber: order?.Order_Number ?? req.body?.orderNumber ?? null,
      fileId,
      label: [party.Customer_name, orderCustomer?.Customer_name],
    });
    if (printFolder?.orderFolderId) {
      await DesignFileLink.updateOne(
        { driveFileId: fileId },
        { $set: { printFolderId: printFolder.orderFolderId } }
      );
    }
    ClientFolders.syncConfirmedFile({ fileId, printFolderId: printFolder?.orderFolderId || null });

    return res.json({
      success: true,
      stage: 'print',
      assignedToName: party.Customer_name,
      orderNumber: order?.Order_Number ?? null,
      printFolderName: printFolder?.orderFolderName || null,
    });
  } catch (err) {
    logger.error({ err }, 'design-files/move-to-print error');
    const status = err?.statusCode || 500;
    return res.status(status).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/auto-temp-orders ─────────────────────────────────
/**
 * For each unmatched file passed in, creates a temporary placeholder order and
 * a DesignFileLink record so the file is tracked in MIS immediately.
 * The user can open the temp order later and fill in the real customer/amount.
 *
 * Body: { files: [{ fileId, fileName, stageNumber, stageLabel, stageColor }], fromArchive }
 * fromArchive: the files came from the Design Files "Archive" tab (already-
 * printed historical jobs), so the new order skips design and starts at
 * 'print' instead of the usual 'new_design'.
 */
router.post('/auto-temp-orders', canManageDesignFiles, async (req, res) => {
  try {
    const { files = [], fromArchive } = req.body || {};
    const initialStage = fromArchive ? 'print' : 'new_design';
    if (!Array.isArray(files) || !files.length) {
      return res.status(400).json({ success: false, message: 'files array is required' });
    }

    // Skip files that already have a DesignFileLink record
    const fileIds = files.map((f) => f.fileId).filter(Boolean);
    const existingLinks = await DesignFileLink.find(
      { driveFileId: { $in: fileIds } },
      { driveFileId: 1 }
    ).lean();
    const alreadyLinked = new Set(existingLinks.map((l) => l.driveFileId));
    const intake = await DesignIntake.status();
    const toProcess = files.filter((f) => f.fileId && f.fileId !== intake.fileId && !/^\d+\.cdr$/i.test(f.fileName || '') && !alreadyLinked.has(f.fileId));

    if (!toProcess.length) {
      return res.json({ success: true, created: 0, message: 'All files already linked' });
    }

    const tempCustomer = await getOrCreateTempCustomer();
    const results = [];

    // One Drive client for the whole batch — used for the per-order Printing
    // folders below and reused by the rename block further down. Null when
    // Drive is not connected; every Drive step then simply skips.
    let batchDrive = null;
    try { batchDrive = await getAuthorizedDriveClient(); } catch (_) { /* no Drive auth */ }

    for (const file of toProcess) {
      const orderNum = await nextOrderNumber();
      const orderUuid = uuidv4();

      const order = new Orders({
        Order_uuid: orderUuid,
        Order_Number: orderNum,
        Customer_uuid: tempCustomer.Customer_uuid,
        orderNote: `[TEMP] ${file.fileName || file.fileId}`,
        orderMode: 'note',
        stage: initialStage,
        stageHistory: [{ stage: initialStage, timestamp: new Date() }],
        priority: 'medium',
        isTemporary: true,
        driveFile: driveFileRef(file.fileId, file.fileName),
      });
      await order.save();

      await DesignFileLink.updateOne(
        { driveFileId: file.fileId },
        {
          $set: {
            orderUuid,
            orderNumber: orderNum,
            fileName: file.fileName || null,
            stageNumber: file.stageNumber || null,
            stageLabel: file.stageLabel || null,
            linkedAt: new Date(),
          },
        },
        { upsert: true }
      );

      // Empty folder named after the order number in the Printing folder
      // beside the file — best effort, never fails the order creation.
      const printFolder = await ensureArchiveOrderFolderSafe({
        orderNumber: orderNum,
        fileId: file.fileId,
        drive: batchDrive,
      });
      if (printFolder?.orderFolderId) {
        await DesignFileLink.updateOne(
          { driveFileId: file.fileId },
          { $set: { printFolderId: printFolder.orderFolderId } }
        );
      }

      results.push({
        fileId: file.fileId,
        orderNumber: orderNum,
        orderUuid,
        printFolderId: printFolder?.orderFolderId || null,
      });
    }

    // Drive rename — isolated so it can never cause a 500 on the order creation
    const renameResults = {};
    try {
      const drive = batchDrive;

      if (drive) {
        for (const result of results) {
          const fileMeta = toProcess.find((f) => f.fileId === result.fileId);
          const currentName = fileMeta?.fileName || '';

          if (alreadyPrefixedWithOrder(currentName, result.orderNumber)) {
            renameResults[result.fileId] = { status: 'skipped' };
            continue;
          }

          const newName = `${result.orderNumber} - ${currentName}`;
          try {
            await drive.files.update({
              fileId: result.fileId,
              supportsAllDrives: true,
              requestBody: { name: newName },
              fields: 'id,name',
            });
            await DesignFileLink.updateOne({ driveFileId: result.fileId }, { $set: { fileName: newName } });
            renameResults[result.fileId] = { status: 'renamed', newName };
          } catch (renameErr) {
            const msg = renameErr?.errors?.[0]?.message || renameErr?.message || 'Rename failed';
            logger.warn('design-files/auto-temp-orders: Drive rename failed for %s — %s', result.fileId, msg);
            renameResults[result.fileId] = { status: 'failed', error: msg };
          }
        }
      }
    } catch (renameBlockErr) {
      logger.warn('design-files/auto-temp-orders: rename block error — %s', renameBlockErr?.message);
    }

    return res.json({ success: true, created: results.length, orders: results, renameResults });
  } catch (err) {
    logger.error({ err }, 'design-files/auto-temp-orders error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/auto-scan-link ───────────────────────────────────
/**
 * Called automatically from the frontend after every scan (stages 1-7).
 * Creates a draft DesignFileLink the first time a file is seen, and on every
 * subsequent call updates lastSeenAt (a heartbeat proving the file was still
 * scanned) and, when the file's folder/stage has changed since the last scan,
 * appends to fileStageHistory and resets stageEnteredAt. Without this update
 * step a file's recorded stage/timestamps would freeze at whatever they were
 * the first time it was spotted, which is why "how long has this file been
 * stuck" was previously unanswerable from the data.
 *
 * Body: { files: [{ fileId, fileName, stageNumber, stageLabel }] }
 */
// Every new design file that syncs in from Drive is auto-assigned to this
// Account Payable party by default (tagged with the 'design' capability,
// same source as the design assign menu) — an admin can still reassign it,
// but nothing should ever land unassigned. Resolved by name each call
// (cheap single lookup) rather than cached, since which party holds this
// name can change.
const DEFAULT_DESIGN_ASSIGNEE_NAME = 'Sk Sai';

router.post('/auto-scan-link', canManageDesignFiles, async (req, res) => {
  try {
    const { files = [] } = req.body || {};
    if (!Array.isArray(files) || !files.length) {
      return res.json({ success: true, updated: 0 });
    }

    const eligible = files.filter((f) => f.fileId && f.stageNumber >= 1 && f.stageNumber <= 7);
    if (!eligible.length) {
      return res.json({ success: true, updated: 0 });
    }

    const defaultAssignee = await Customers.findOne({
      Customer_group: ACCOUNT_PAYABLE_GROUP,
      Customer_name: new RegExp(`^${DEFAULT_DESIGN_ASSIGNEE_NAME}$`, 'i'),
    }, { Customer_name: 1 }).lean();

    const now = new Date();
    const ops = eligible.map((f) => {
      const isNewDocCondition = { $eq: [{ $ifNull: ['$firstSeenAt', null] }, null] };
      return {
        updateOne: {
          filter: { driveFileId: f.fileId },
          update: [
            {
              $set: {
                fileName: f.fileName || null,
                linkStatus: { $ifNull: ['$linkStatus', 'draft'] },
                lastSeenAt: now,
                firstSeenAt: { $ifNull: ['$firstSeenAt', now] },
                stageEnteredAt: {
                  $cond: [{ $eq: ['$stageNumber', f.stageNumber || null] }, { $ifNull: ['$stageEnteredAt', now] }, now],
                },
                fileStageHistory: {
                  $cond: [
                    { $eq: ['$stageNumber', f.stageNumber || null] },
                    { $ifNull: ['$fileStageHistory', []] },
                    {
                      $concatArrays: [
                        { $ifNull: ['$fileStageHistory', []] },
                        [{ stageNumber: f.stageNumber || null, stageLabel: f.stageLabel || null, enteredAt: now }],
                      ],
                    },
                  ],
                },
                stageNumber: f.stageNumber || null,
                stageLabel: f.stageLabel || null,
                ...(defaultAssignee ? {
                  assignedTo: { $cond: [isNewDocCondition, defaultAssignee._id, '$assignedTo'] },
                  assignedToType: { $cond: [isNewDocCondition, 'vendor', { $ifNull: ['$assignedToType', 'user'] }] },
                  assignedToName: { $cond: [isNewDocCondition, defaultAssignee.Customer_name, '$assignedToName'] },
                } : {}),
              },
            },
          ],
          upsert: true,
        },
      };
    });

    await DesignFileLink.bulkWrite(ops);

    return res.json({ success: true, updated: eligible.length });
  } catch (err) {
    logger.error({ err }, 'design-files/auto-scan-link error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── GET /api/design-files/pending ────────────────────────────────────────────
/**
 * "Not yet finalized" view — every tracked file still sitting in stages 1-4
 * (i.e. not yet in Final/Printing and not yet confirmed as a real order),
 * with aging computed from fileStageHistory/stageEnteredAt so stuck files are
 * visible instead of looking identical to freshly-arrived ones.
 */
const AGING_HOURS = { amber: Number(process.env.STUCK_FILE_AMBER_HOURS || 48), red: Number(process.env.STUCK_FILE_RED_HOURS || 96) };

router.get('/pending', async (_req, res) => {
  try {
    const links = await DesignFileLink.find({
      linkStatus: { $ne: 'confirmed' },
      stageNumber: { $gte: 1, $lte: 4 },
    }).lean();

    const now = Date.now();
    const rows = links.map((l) => {
      const stageHours = l.stageEnteredAt ? (now - new Date(l.stageEnteredAt).getTime()) / 3600000 : null;
      const totalHours = l.firstSeenAt ? (now - new Date(l.firstSeenAt).getTime()) / 3600000 : null;
      let severity = 'ok';
      if (stageHours != null) {
        if (stageHours >= AGING_HOURS.red) severity = 'red';
        else if (stageHours >= AGING_HOURS.amber) severity = 'amber';
      }
      return {
        driveFileId: l.driveFileId,
        fileName: l.fileName,
        stageNumber: l.stageNumber,
        stageLabel: l.stageLabel,
        linkStatus: l.linkStatus,
        orderUuid: l.orderUuid,
        orderNumber: l.orderNumber,
        customerUuid: l.customerUuid,
        customerName: l.customerName,
        assignedToName: l.assignedToName,
        firstSeenAt: l.firstSeenAt,
        stageEnteredAt: l.stageEnteredAt,
        lastSeenAt: l.lastSeenAt,
        daysInStage: stageHours != null ? +(stageHours / 24).toFixed(1) : null,
        daysSinceFirstSeen: totalHours != null ? +(totalHours / 24).toFixed(1) : null,
        severity,
        proofStatus: l.proofStatus,
        proofRevisionCount: l.proofRevisionCount,
        lastProofSentAt: l.lastProofSentAt,
        lastCustomerResponseAt: l.lastCustomerResponseAt,
      };
    });

    rows.sort((a, b) => (b.daysInStage || 0) - (a.daysInStage || 0));
    return res.json({ success: true, count: rows.length, files: rows, thresholds: AGING_HOURS });
  } catch (err) {
    logger.error({ err }, 'design-files/pending error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/send-proof ───────────────────────────────────────
/**
 * Records that a proof was sent to the customer for a design file and
 * notifies them over WhatsApp. Also creates/refreshes a follow-up Usertask
 * for the assignee so a forgotten follow-up shows up on their task list
 * instead of silently sitting until the customer happens to respond.
 *
 * Body: { fileId, fileName, orderUuid, orderNumber, customerUuid, customerName,
 *         mobileNumber, note, mediaLink }
 */
router.post('/send-proof', canManageDesignFiles, async (req, res) => {
  try {
    const { fileId, fileName, orderUuid, orderNumber, customerUuid, customerName, mobileNumber, note, mediaLink } = req.body || {};
    if (!fileId) return res.status(400).json({ success: false, message: 'fileId required' });

    let mobile = normalizePhone(mobileNumber);
    let resolvedCustomerName = customerName || null;
    if (!mobile && customerUuid) {
      const customer = await Customers.findOne({ Customer_uuid: customerUuid }).lean();
      mobile = normalizePhone(customer?.Mobile_number);
      resolvedCustomerName = resolvedCustomerName || customer?.Customer_name || null;
    }
    if (!mobile) {
      return res.status(400).json({ success: false, message: 'A customer mobile number is required to send a proof' });
    }

    const link = await DesignFileLink.findOne({ driveFileId: fileId }).lean();
    const revisionNumber = (link?.proofRevisionCount || 0) + 1;
    const now = new Date();

    const messageBody = [
      `Hi ${resolvedCustomerName || ''},`.trim(),
      `Here is the design proof${orderNumber ? ` for Order #${orderNumber}` : ''}${revisionNumber > 1 ? ` (revision ${revisionNumber})` : ''}.`,
      note ? `Note: ${note}` : null,
      mediaLink ? `View: ${mediaLink}` : null,
      'Please reply with "OK" to approve, or let us know what changes you need.',
    ].filter(Boolean).join('\n');

    try {
      await sendWhatsAppText({ to: mobile, body: messageBody, source: 'DESIGN_PROOF', activity: 'DESIGN_PROOF', contactName: resolvedCustomerName });
    } catch (sendErr) {
      logger.error({ err: sendErr }, 'design-files/send-proof: WhatsApp send failed');
      return res.status(502).json({ success: false, message: sendErr.message || 'Failed to send WhatsApp message' });
    }

    await DesignFileLink.updateOne(
      { driveFileId: fileId },
      {
        $set: {
          fileName: fileName || link?.fileName || null,
          orderUuid: orderUuid || link?.orderUuid || null,
          orderNumber: orderNumber || link?.orderNumber || null,
          customerUuid: customerUuid || link?.customerUuid || null,
          customerName: resolvedCustomerName || link?.customerName || null,
          proofStatus: 'awaiting_response',
          proofRevisionCount: revisionNumber,
          lastProofSentAt: now,
          lastProofSentBy: req.user?._id || null,
          lastNudgeAt: null,
          nudgeCount: 0,
        },
      },
      { upsert: true }
    );

    await DesignProofLog.create({
      proofUuid: uuidv4(),
      driveFileId: fileId,
      fileName: fileName || link?.fileName || null,
      orderUuid: orderUuid || link?.orderUuid || null,
      orderNumber: orderNumber || link?.orderNumber || null,
      customerUuid: customerUuid || link?.customerUuid || null,
      customerName: resolvedCustomerName || link?.customerName || null,
      mobileNumber: mobile,
      revisionNumber,
      sentAt: now,
      sentBy: req.user?._id || null,
      sentByName: req.user?.userName || req.user?.User_name || null,
      note: note || '',
      mediaLink: mediaLink || null,
      status: 'awaiting_response',
    });

    // Follow-up reminder so a forgotten check-in surfaces on the assignee's
    // task list instead of depending on someone remembering.
    try {
      const assigneeName = link?.assignedToName || req.user?.userName || req.user?.User_name || null;
      if (assigneeName) {
        const taskName = `Follow up on proof — ${fileName || link?.fileName || fileId}${orderNumber ? ` (Order #${orderNumber})` : ''}`;
        const existing = await Usertasks.findOne({ Usertask_name: taskName, Status: { $in: ['Pending', 'pending'] } }).lean();
        if (!existing) {
          const nextNumber = await (async () => {
            const doc = await Counter.findByIdAndUpdate('usertask_number', { $inc: { seq: 1 } }, { new: true, upsert: true, setDefaultsOnInsert: true }).lean();
            return Number(doc?.seq || 1);
          })();
          await Usertasks.create({
            Usertask_uuid: uuidv4(),
            Usertask_Number: nextNumber,
            User: assigneeName,
            Usertask_name: taskName,
            Date: now,
            Time: now.toLocaleTimeString('en-US', { hour12: false }),
            Deadline: new Date(now.getTime() + 24 * 60 * 60 * 1000),
            Remark: `Proof sent to ${resolvedCustomerName || mobile}. Check for a response within 24h and follow up if there's none.`,
            Status: 'Pending',
          });
        }
      }
    } catch (taskErr) {
      logger.error({ err: taskErr }, 'design-files/send-proof: follow-up task creation failed (non-fatal)');
    }

    return res.json({ success: true, revisionNumber, proofStatus: 'awaiting_response' });
  } catch (err) {
    logger.error({ err }, 'design-files/send-proof error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/proof-response ───────────────────────────────────
/**
 * Manual override for recording how the customer responded to a proof, for
 * when it comes in as a phone call or the auto-detected WhatsApp reply
 * needs correcting.
 *
 * Body: { fileId, outcome: 'approved' | 'changes_requested', note }
 */
router.post('/proof-response', async (req, res) => {
  try {
    const { fileId, outcome, note } = req.body || {};
    if (!fileId) return res.status(400).json({ success: false, message: 'fileId required' });
    if (!['approved', 'changes_requested'].includes(outcome)) {
      return res.status(400).json({ success: false, message: 'outcome must be approved or changes_requested' });
    }

    const now = new Date();
    await DesignFileLink.updateOne(
      { driveFileId: fileId },
      { $set: { proofStatus: outcome, lastCustomerResponseAt: now } }
    );

    const latestProof = await DesignProofLog.findOne({ driveFileId: fileId }).sort({ sentAt: -1 });
    if (latestProof) {
      latestProof.status = outcome;
      latestProof.respondedAt = now;
      latestProof.responseNote = note || '';
      latestProof.respondedVia = 'manual';
      await latestProof.save();
    }

    return res.json({ success: true, proofStatus: outcome });
  } catch (err) {
    logger.error({ err }, 'design-files/proof-response error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/confirm-final ────────────────────────────────────
/**
 * Confirms a Final (stage 5) file as a real MIS order.
 * Creates the order and renames the Drive file.
 *
 * Body: { fileId, fileName, customerUuid, itemDetails, mobileNumber, fromArchive }
 * fromArchive: the file came from the Design Files "Archive" tab (already-
 * printed historical jobs), so the new order skips design and starts at
 * 'print' instead of the usual 'new_design'.
 */
router.post('/confirm-final', canManageDesignFiles, async (req, res) => {
  try {
    const {
      fileId, fileName, customerUuid, itemDetails, mobileNumber, orderMode, items, orderUuid: expectedOrderUuid,
      fromArchive, stage, assigneeId, extraCharges,
    } = req.body || {};
    // Stage is picked in the confirm dialog; the old fromArchive default is
    // still what applies when nothing was chosen.
    const requestedStage = String(stage || '').trim();
    const initialStage = ORDER_STAGES.includes(requestedStage)
      ? requestedStage
      : (fromArchive ? 'print' : 'new_design');

    if (!fileId) return res.status(400).json({ success: false, message: 'fileId required' });
    if (!fileName) return res.status(400).json({ success: false, message: 'fileName required' });
    if (!customerUuid) return res.status(400).json({ success: false, message: 'customerUuid required' });

    const isDetailed = orderMode === 'items' && Array.isArray(items) && items.length > 0;
    if (!isDetailed && !itemDetails) {
      return res.status(400).json({ success: false, message: 'itemDetails required' });
    }

    const customer = await Customers.findOne({ Customer_uuid: customerUuid }).lean();
    if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });

    // Resolve every existing order, not only the automatic intake subtype.
    // The archive may contain a copied CDR with a new Drive ID: use its actual
    // filename (never the client-supplied filename) to find the numbered order.
    const drive = await getAuthorizedDriveClient();
    const { data: actual } = await drive.files.get({ fileId, fields: 'id,name,parents,trashed,mimeType', supportsAllDrives: true });
    if (actual.trashed || !actual.parents?.length || actual.mimeType === 'application/vnd.google-apps.folder' || fileId === process.env.DRIVE_TEMPLATE_FILE_ID || /^\d+\.cdr$/i.test(actual.name) || isBackupFile(actual.name)) return res.status(400).json({ success: false, message: 'Select an actual design file, not a folder, blank or backup.' });
    const actualNumber = extractOrderNumber(actual.name);
    const link = await DesignFileLink.findOne({ driveFileId: fileId }).lean();
    const [directOrders, linkedOrder, numberedOrder] = await Promise.all([
      Orders.find({ $or: [{ 'driveFile.fileId': fileId }, { Order_uuid: confirmationUuid(fileId) }] }).limit(3).lean(),
      link?.orderUuid ? Orders.findOne({ Order_uuid: link.orderUuid }).lean() : null,
      actualNumber ? Orders.findOne({ Order_Number: actualNumber }).lean() : null,
    ]);
    const intakeOrder = selectExistingOrder({ directOrders, linkedOrder, link, numberedOrder, expectedOrderUuid });
    if (!intakeOrder) {
      const reserved = await DesignIntake.status();
      if (fileId === reserved.fileId || (actualNumber && actualNumber === reserved.number)) return res.status(409).json({ success: false, message: 'This number is reserved for automatic intake. Refresh after the order has synchronized.' });
      // A genuinely unlinked legacy file may still be confirmed for the first time.
      // Do not allocate a different number if the UI already reported a linked order.
    } else if (WorkflowCustomer.hasPostedBill(intakeOrder) || await Transaction.exists(WorkflowCustomer.ledgerFilter(intakeOrder))) {
      return res.status(409).json({ success: false, message: 'This draft already has customer accounting entries. Ask Accounts to verify them before confirmation.' });
    }
    // Order.Items — the same shape the delivery report's invoice writes, so
    // a detailed order confirmed here already reads as invoiced there
    // instead of asking for the sale to be entered a second time. Lines picked
    // from an item's "Options & prices" get the price list's rate, the same
    // check billing and new orders run; it runs before a number is taken.
    const itemLines = isDetailed ? await checkLinePrices(items.map((it) => {
      const priceChoice = normalizePriceChoice(it?.priceChoice);
      return {
        Item: it.itemName || it.Item_name || '',
        Item_uuid: it.Item_uuid || '',
        Quantity: Number(it.qty || 1),
        Rate: Number(it.rate || 0),
        Amount: Number(it.amount || 0),
        Priority: 'Normal',
        Remark: it.remark || '',
        ...(priceChoice ? { priceChoice } : {}),
      };
    }), {
      admin: isPriceAdmin(req),
      user: req.user?.userName || '',
      previous: intakeOrder?.Items || [],
    }) : [];
    const orderNum = intakeOrder ? intakeOrder.Order_Number : await nextOrderNumber();
    const orderUuid = intakeOrder ? intakeOrder.Order_uuid : confirmationUuid(fileId);
    const noteText = isDetailed ? '' : (itemDetails || '');
    const firstItemName = isDetailed ? (items[0]?.itemName || items[0]?.Item_name || 'Design') : '';

    const orderDoc = {
      Order_uuid: orderUuid,
      Order_Number: orderNum,
      Customer_uuid: customerUuid,
      orderNote: noteText,
      orderMode: isDetailed ? 'items' : 'note',
      Remark: noteText,
      stage: initialStage,
      priority: intakeOrder?.priority || 'medium',
      stageHistory: [...(intakeOrder?.stageHistory || []), { stage: initialStage, timestamp: new Date() }],
      driveFile: { ...driveFileRef(fileId, actual.name), status: 'created', folderId: actual.parents[0] },
    };
    if (isDetailed) {
      orderDoc.Items = itemLines; // built and price-checked above
      // Freight, packing and the like arrive as their own lines so they show
      // on the order exactly as they were entered.
      (Array.isArray(extraCharges) ? extraCharges : [])
        .filter((c) => c && (c.label || '').trim() && Number(c.amount) > 0)
        .forEach((c) => orderDoc.Items.push({
          Item: String(c.label).trim(),
          Item_uuid: '',
          Quantity: 1,
          Rate: Number(c.amount),
          Amount: Number(c.amount),
          Priority: 'Normal',
          Remark: 'Additional charge',
        }));
    }
    if (intakeOrder) {
      // Promote the same order atomically; a concurrent confirmation must not duplicate it.
      const updated = await Orders.findOneAndUpdate({ _id: intakeOrder._id, isTemporary: true, Customer_uuid: intakeOrder.Customer_uuid, autoDesignPendingCustomer: null, $or: [{ autoDesignRenameLease: null }, { autoDesignRenameLease: { $lt: new Date() } }] }, { $set: { ...orderDoc, isTemporary: false, autoDesignName: customer.Customer_name } }, { new: true, runValidators: true });
      if (!updated) return res.status(409).json({ success: false, message: 'Order already confirmed; refresh.' });
    } else {
      const order = new Orders(orderDoc);
      try { await order.save(); } catch (err) {
        if (err.code === 11000 && await Orders.exists({ Order_uuid: orderUuid })) return res.status(409).json({ success: false, message: 'This design is already being confirmed. Refresh to open its existing order.' });
        throw err;
      }
    }

    // Detailed billing posts the customer sale exactly once, keyed by the
    // order uuid, so the delivery report shows the invoice as already made.
    const itemsTotal = (orderDoc.Items || []).reduce((sum, it) => sum + (Number(it.Amount) || 0), 0);
    let invoicePosted = false;
    if (itemsTotal > 0) {
      try {
        await postCustomerInvoice({
          amount: itemsTotal,
          orderUuid,
          orderNumber: orderNum,
          customerUuid,
          description: `Order #${orderNum} - ${customer.Customer_name}`,
          createdBy: req.user?.userName || 'System',
          sourceSuffix: orderUuid,
        });
        invoicePosted = true;
      } catch (acctErr) {
        logger.warn({ acctErr }, 'confirm-final: customer invoice post failed (non-fatal)');
      }
    }

    // Build new filename
    const descPart = isDetailed ? sanitize(firstItemName) : sanitize(itemDetails);
    const dotIdx = actual.name.lastIndexOf('.');
    const ext = dotIdx !== -1 ? actual.name.slice(dotIdx + 1) : '';
    const mobile = mobileNumber || customer.Mobile_number || '';
    const newName = [
      orderNum,
      '-',
      sanitize(customer.Customer_name),
      '-',
      descPart,
      '-',
      sanitize(mobile),
    ].join(' ').replace(/\s+-\s+-\s+/g, ' - ') + (ext ? `.${ext}` : '');

    // Upsert DesignFileLink
    await DesignFileLink.updateOne(
      { driveFileId: fileId },
      {
        $set: {
          linkStatus: 'confirmed',
          orderUuid,
          orderNumber: orderNum,
          customerUuid,
          customerName: customer.Customer_name,
          fileName: newName,
          linkedAt: new Date(),
        },
      },
      { upsert: true }
    );

    // Drive rename — isolated, never fails the confirm
    let renamed = false;
    const renameResults = {};
    try {
      let drive = null;
      try { drive = await getAuthorizedDriveClient(); } catch (_) {}
      if (drive) {
        try {
          await drive.files.update({
            fileId,
            supportsAllDrives: true,
            requestBody: { name: newName },
            fields: 'id,name',
          });
          await DesignFileLink.updateOne({ driveFileId: fileId }, { $set: { fileName: newName } });
          await Orders.updateOne({ Order_uuid: orderUuid }, { $set: { 'driveFile.name': newName } });
          renamed = true;
          renameResults[fileId] = { status: 'renamed', newName };
        } catch (renameErr) {
          logger.warn('design-files/confirm-final: Drive rename failed for %s — %s', fileId, renameErr?.message);
          await DesignFileLink.updateOne({ driveFileId: fileId }, { $set: { renameStatus: 'failed' } });
          renameResults[fileId] = { status: 'failed', error: renameErr?.message };
        }
      }
    } catch (renameBlockErr) {
      logger.warn('rename block error — %s', renameBlockErr?.message);
    }

    // Assign the order and the file to the chosen Account Payable party.
    let assigneeName = null;
    if (assigneeId) {
      try {
        const party = await Customers.findById(assigneeId);
        if (party) {
          assigneeName = party.Customer_name;
          await DesignFileLink.updateOne(
            { driveFileId: fileId },
            {
              $set: {
                assignedTo: party._id,
                assignedToType: 'vendor',
                assignedToName: party.Customer_name,
                assignedBy: req.user?.userName || 'System',
                assignedAt: new Date(),
              },
            }
          );
          await assignOrderToUser({
            orderId: orderUuid,
            vendorId: party._id,
            assignedBy: req.user?.userName || 'System',
            via: 'design-file',
          });
        }
      } catch (assignErr) {
        logger.warn('design-files/confirm-final: assign failed — %s', assignErr?.message);
      }
    }

    // Every new order gets an empty folder in the Printing folder of the same
    // date folder the design file lives in, named "<orderNumber> <assignee>"
    // — best effort, never fails the confirm (see driveArchiveFolderService).
    const printFolder = await ensureArchiveOrderFolderSafe({
      orderNumber: orderNum,
      fileId,
      label: [assigneeName, customer.Customer_name],
    });
    if (printFolder?.orderFolderId) {
      await DesignFileLink.updateOne(
        { driveFileId: fileId },
        { $set: { printFolderId: printFolder.orderFolderId } }
      );
    }

    // Shortcuts in the customer's "3 Clients" folder. In the background: it
    // only runs once switched on, and never delays or fails the confirm.
    ClientFolders.syncConfirmedFile({ fileId, printFolderId: printFolder?.orderFolderId || null });

    return res.json({
      success: true,
      orderNumber: orderNum,
      orderUuid,
      reusedExistingOrder: Boolean(intakeOrder),
      newName,
      renamed,
      stage: initialStage,
      assignedToName: assigneeName,
      itemsTotal,
      invoicePosted,
      printFolderId: printFolder?.orderFolderId || null,
      printFolderName: printFolder?.orderFolderName || null,
    });
  } catch (err) {
    logger.error({ err }, 'design-files/confirm-final error');
    return res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/update-print-job ─────────────────────────────────
/**
 * Updates an existing print job with real vendor and amount.
 *
 * Body: { printJobId, vendorUuid, amount, notes }
 */
router.post('/update-print-job', canManageDesignFiles, async (req, res) => {
  try {
    const { printJobId, vendorUuid, amount, notes } = req.body || {};

    if (!printJobId) return res.status(400).json({ success: false, message: 'printJobId required' });
    if (!vendorUuid) return res.status(400).json({ success: false, message: 'vendorUuid required' });
    if (amount == null) return res.status(400).json({ success: false, message: 'amount required' });

    const vendor = await VendorMaster.findOne({ Vendor_uuid: vendorUuid }).lean();
    if (!vendor) return res.status(404).json({ success: false, message: 'Vendor not found' });

    const resolvedAmount = Number(amount);

    await upsertVendorJob({
      jobCategory: 'printing',
      jobUuid: printJobId,
      vendorUuid: vendor.Vendor_uuid,
      vendorName: vendor.Vendor_name,
      amount: resolvedAmount,
      notes: notes || undefined,
      status: 'draft',
      postAccountingBill: false,
      referenceType: 'print_job',
    });

    return res.json({ success: true });
  } catch (err) {
    logger.error({ err }, 'design-files/update-print-job error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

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

router.get('/client-folders', async (req, res) => {
  try {
    const { clientsFolderId } = await ClientFolders.status();
    if (!clientsFolderId) {
      return res.json({ success: true, configured: false, path: [], folders: [], files: [] });
    }
    const requested = String(req.query?.folderId || '').trim();
    if (requested && !/^[A-Za-z0-9_-]{10,100}$/.test(requested)) {
      return res.status(400).json({ success: false, message: 'Invalid folder' });
    }
    const drive = await getAuthorizedDriveClient();
    let folderId = clientsFolderId;
    let path = [];
    if (requested && requested !== clientsFolderId) {
      path = await clientFolderPath(drive, requested, clientsFolderId);
      if (!path) return res.status(404).json({ success: false, message: 'That folder is not inside 3 Clients.' });
      folderId = requested;
    }

    const children = [];
    let pageToken;
    do {
      const { data } = await drive.files.list({
        q: `'${folderId}' in parents and trashed = false`,
        fields: 'nextPageToken, files(id,name,mimeType,modifiedTime,shortcutDetails(targetId,targetMimeType))',
        pageSize: 1000,
        pageToken,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });
      children.push(...(data.files || []));
      pageToken = data.nextPageToken || null;
    } while (pageToken);

    const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base', numeric: true });
    const folders = [];
    const files = [];
    for (const child of children) {
      const isShortcut = child.mimeType === DRIVE_SHORTCUT_MIME;
      const targetMime = isShortcut ? child.shortcutDetails?.targetMimeType : child.mimeType;
      // Folder shortcuts would lead outside 3 Clients; only real sub-folders are browsable.
      if (child.mimeType === DRIVE_FOLDER_MIME) folders.push({ id: child.id, name: child.name });
      else if (targetMime !== DRIVE_FOLDER_MIME) {
        const fileId = isShortcut ? child.shortcutDetails?.targetId : child.id;
        if (fileId) files.push({ fileId, fileName: child.name, modifiedTime: child.modifiedTime || null, shortcut: isShortcut });
      }
    }
    folders.sort(byName);
    files.sort((a, b) => String(b.fileName || '').localeCompare(String(a.fileName || ''), undefined, { numeric: true }));
    return res.json({ success: true, configured: true, path, folders, files });
  } catch (err) {
    logger.error({ err: err?.message }, 'design-files/client-folders error');
    return res.status(err?.reconnectRequired ? 401 : 500).json({
      success: false,
      reconnectRequired: Boolean(err?.reconnectRequired),
      message: err?.message || 'Could not list 3 Clients',
    });
  }
});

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

router.get('/scan-archive', async (_req, res) => {
  try {
    const archiveFolderId = process.env.DRIVE_ARCHIVE_FOLDER_ID;
    if (!archiveFolderId) {
      return res.status(400).json({ success: false, message: 'DRIVE_ARCHIVE_FOLDER_ID not configured' });
    }

    const drive = await getAuthorizedDriveClient();

    // 1. Get ALL month subfolders, sorted chronologically
    const monthSubfolders = await listChildren(drive, archiveFolderId, 'application/vnd.google-apps.folder');
    if (!monthSubfolders.length) {
      return res.json({ success: true, months: [], dates: [], summary: { total: 0, unmatched: 0 } });
    }

    monthSubfolders.sort((a, b) => {
      const [ya, ma] = monthFolderSortKey(a.name);
      const [yb, mb] = monthFolderSortKey(b.name);
      return ya !== yb ? ya - yb : ma - mb;
    });

    const allFilesFlat = [];
    const allDateGroups = [];

    // 2. For each month folder, scan all date subfolders
    for (const monthFolder of monthSubfolders) {
      const dateFolders = await listChildren(drive, monthFolder.id, 'application/vnd.google-apps.folder');
      dateFolders.sort((a, b) => b.name.localeCompare(a.name));

      const monthDateGroups = await Promise.all(
        dateFolders.map(async (dateFolder) => {
          const sectionFolders = await listChildren(drive, dateFolder.id, 'application/vnd.google-apps.folder');

          const sections = await Promise.all(
            sectionFolders.map(async (sectionFolder) => {
              const sectionStageNum = archiveSectionStage(sectionFolder.name);
              const files = await listChildren(drive, sectionFolder.id);
              const mapped = files.map((file) => ({
                fileId: file.id,
                fileName: file.name,
                modifiedTime: file.modifiedTime,
                createdTime: file.createdTime,
                size: file.size || null,
                dateFolderName: dateFolder.name,
                monthFolderName: monthFolder.name,
                sectionFolderName: sectionFolder.name,
                stageNumber: sectionStageNum,
                stageLabel: sectionStageNum ? stageLabel(sectionStageNum) : sectionFolder.name,
                stageColor: sectionStageNum ? stageColor(sectionStageNum) : null,
                extractedOrderNumber: extractOrderNumber(file.name),
              }));
              allFilesFlat.push(...mapped);
              return {
                sectionName: sectionFolder.name,
                stageNumber: sectionStageNum,
                stageLabel: sectionStageNum ? stageLabel(sectionStageNum) : sectionFolder.name,
                stageColor: sectionStageNum ? stageColor(sectionStageNum) : null,
                files: mapped,
              };
            })
          );

          // Flat files directly in the date folder (no section subfolder)
          const flatFiles = (await listChildren(drive, dateFolder.id)).filter(
            (f) => f.mimeType !== 'application/vnd.google-apps.folder'
          );
          const flatMapped = flatFiles.map((file) => ({
            fileId: file.id,
            fileName: file.name,
            modifiedTime: file.modifiedTime,
            createdTime: file.createdTime,
            size: file.size || null,
            dateFolderName: dateFolder.name,
            monthFolderName: monthFolder.name,
            sectionFolderName: null,
            stageNumber: null,
            stageLabel: null,
            stageColor: null,
            extractedOrderNumber: extractOrderNumber(file.name),
          }));
          if (flatMapped.length) {
            allFilesFlat.push(...flatMapped);
            sections.push({ sectionName: 'Other', stageNumber: null, stageLabel: null, stageColor: null, files: flatMapped });
          }

          const fileCount = sections.reduce((s, sec) => s + sec.files.length, 0);
          return {
            dateName: dateFolder.name,
            monthName: monthFolder.name,
            dateFolderId: dateFolder.id,
            sections: sections.filter((s) => s.files.length > 0),
            fileCount,
          };
        })
      );

      allDateGroups.push(...monthDateGroups.filter((d) => d.fileCount > 0));
    }

    // Sort all date groups newest-first across all months
    allDateGroups.sort((a, b) => {
      const da = parseFolderDate(a.dateName);
      const db = parseFolderDate(b.dateName);
      if (!da && !db) return 0;
      if (!da) return 1;
      if (!db) return -1;
      return db - da;
    });

    // 3. Batch-match by order number across all files
    const orderNumbers = [...new Set(allFilesFlat.map((f) => f.extractedOrderNumber).filter(Boolean))];
    const orders = orderNumbers.length
      ? await Orders.find(
          { Order_Number: { $in: orderNumbers } },
          { Order_uuid: 1, Order_Number: 1, stage: 1, Amount: 1, isTemporary: 1, Customer_uuid: 1 }
        ).lean()
      : [];
    const orderByNumber = {};
    orders.forEach((o) => { orderByNumber[o.Order_Number] = o; });

    const archiveCustomerUuids = [...new Set(orders.map((o) => o.Customer_uuid).filter(Boolean))];
    const archiveCustomerNameByUuid = {};
    if (archiveCustomerUuids.length) {
      const customerDocs = await Customers.find(
        { Customer_uuid: { $in: archiveCustomerUuids } },
        { Customer_uuid: 1, Customer_name: 1 }
      ).lean();
      customerDocs.forEach((c) => { archiveCustomerNameByUuid[c.Customer_uuid] = c.Customer_name; });
    }

    function enrichFile(file) {
      const order = file.extractedOrderNumber ? orderByNumber[file.extractedOrderNumber] || null : null;
      return {
        ...file,
        matched: !!order,
        orderUuid: order?.Order_uuid || null,
        orderNumber: order?.Order_Number || file.extractedOrderNumber || null,
        orderStage: order?.stage || null,
        orderAmount: order?.Amount || null,
        isTemporaryOrder: order?.isTemporary || false,
        customerName: order ? archiveCustomerNameByUuid[order.Customer_uuid] || null : null,
      };
    }

    // 4. Apply enrichment to the nested structure
    const enrichedDates = allDateGroups.map((dateGroup) => ({
      ...dateGroup,
      sections: dateGroup.sections.map((section) => ({
        ...section,
        files: section.files.map(enrichFile),
      })),
    }));

    // 5. Apply DesignFileLink matches for archive files
    const allEnrichedFlat = enrichedDates.flatMap((d) => d.sections.flatMap((s) => s.files));
    let linkedEnrichedFlat = await applyLinks(allEnrichedFlat);
    linkedEnrichedFlat = await applyAssignments(linkedEnrichedFlat);
    const linkedById = {};
    linkedEnrichedFlat.forEach((f) => { linkedById[f.fileId] = f; });

    const finalDates = enrichedDates.map((dateGroup) => ({
      ...dateGroup,
      sections: dateGroup.sections.map((section) => ({
        ...section,
        files: section.files.map((f) => linkedById[f.fileId] || f),
      })),
    }));

    const summary = {
      total: linkedEnrichedFlat.length,
      matched: linkedEnrichedFlat.filter((f) => f.matched).length,
      unmatched: linkedEnrichedFlat.filter((f) => !f.matched).length,
    };

    return res.json({
      success: true,
      months: monthSubfolders.map((m) => m.name),
      dates: finalDates,
      summary,
    });
  } catch (err) {
    logger.error({ err }, 'design-files/scan-archive error');
    if (err?.reconnectRequired) {
      return res.status(401).json({ success: false, message: 'Google Drive disconnected. Please reconnect.', reconnectRequired: true });
    }
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/create-print-job ─────────────────────────────────
router.post('/create-print-job', async (req, res) => {
  try {
    const { orderUuid, vendorUuid, vendorName, items = [], totalAmount, notes } = req.body || {};

    if (!vendorUuid) return res.status(400).json({ success: false, message: 'vendorUuid required' });
    if (!items.length) return res.status(400).json({ success: false, message: 'items required' });

    // Validate: orderUuid is required and must have a confirmed Final design file
    if (!orderUuid) {
      return res.status(422).json({ success: false, message: 'An order must be linked to create a print bill', code: 'ORDER_REQUIRED' });
    }
    const confirmedFinal = await DesignFileLink.findOne({ orderUuid, stageNumber: 5, linkStatus: 'confirmed' }).lean();
    if (!confirmedFinal) {
      const orderDoc = await Orders.findOne({ Order_uuid: orderUuid }, { Order_Number: 1 }).lean();
      return res.status(422).json({
        success: false,
        message: `Order #${orderDoc?.Order_Number || orderUuid} has no confirmed Final design file. Confirm the Final design first before creating a print bill.`,
        code: 'NO_CONFIRMED_FINAL',
      });
    }

    const [order, vendorFromMaster, vendorFromCustomer] = await Promise.all([
      orderUuid ? Orders.findOne({ Order_uuid: orderUuid }, { Order_uuid: 1, Order_Number: 1 }).lean() : null,
      VendorMaster.findOne({ Vendor_uuid: vendorUuid }, { Vendor_uuid: 1, Vendor_name: 1 }).lean(),
      Customers.findOne({ Customer_uuid: vendorUuid, PartyRoles: 'vendor' }, { Customer_uuid: 1, Customer_name: 1 }).lean(),
    ]);
    if (orderUuid && !order) return res.status(404).json({ success: false, message: 'Order not found' });
    const vendorDoc = vendorFromMaster
      ? { Vendor_uuid: vendorFromMaster.Vendor_uuid, Vendor_name: vendorFromMaster.Vendor_name }
      : vendorFromCustomer
        ? { Vendor_uuid: vendorFromCustomer.Customer_uuid, Vendor_name: vendorFromCustomer.Customer_name }
        : null;
    if (!vendorDoc) return res.status(404).json({ success: false, message: 'Vendor not found' });

    const resolvedVendorName = vendorDoc.Vendor_name || vendorName || '';
    const resolvedTotal = Number(totalAmount) || items.reduce((s, i) => s + (Number(i.amount) || 0), 0);

    const { job } = await upsertVendorJob({
      jobCategory: 'printing',
      vendorUuid: vendorDoc.Vendor_uuid,
      vendorName: resolvedVendorName,
      orderUuid: order?.Order_uuid || '',
      orderNumber: order?.Order_Number ?? null,
      jobType: 'printing',
      amount: resolvedTotal,
      status: 'draft',
      notes: notes || JSON.stringify(items.map((i) => ({
        file: i.fileName, qty: i.qty, rate: i.rate, amount: i.amount,
      }))),
      // Vendor bills are raised manually from the Purchase Order screens —
      // creating a print job never posts to accounting on its own.
      postAccountingBill: false,
      referenceType: 'print_job',
    });

    return res.json({
      success: true,
      workId: job._id,
      printJobUuid: job.job_uuid,
      totalAmount: resolvedTotal,
      orderNumber: order?.Order_Number ?? null,
    });
  } catch (err) {
    logger.error({ err }, 'design-files/create-print-job error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/validate-print-jobs ──────────────────────────────
router.post('/validate-print-jobs', async (req, res) => {
  try {
    const { files = [] } = req.body || {};
    const results = await Promise.all(
      files.map(async (f) => {
        if (!f.orderUuid) return { fileId: f.fileId, valid: false, reason: 'No order linked' };
        const confirmed = await DesignFileLink.findOne({
          orderUuid: f.orderUuid,
          stageNumber: 5,
          linkStatus: 'confirmed',
        }).lean();
        return {
          fileId: f.fileId,
          orderNumber: f.orderNumber,
          valid: !!confirmed,
          reason: confirmed ? null : `Order #${f.orderNumber || f.orderUuid} has no confirmed Final design file`,
        };
      })
    );
    return res.json({ results });
  } catch (err) {
    logger.error({ err }, 'design-files/validate-print-jobs error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── Design file renumbering ─────────────────────────────────────────────────
/**
 * One naming rule for every design file: "<orderNumber> - <rest of name>".
 * Used by the confirm/auto-temp flows and by the bulk renumber endpoint below,
 * so the scheme lives in exactly one place.
 *
 * Only the archive's Final folders are renumbered. Printing files keep their
 * own naming (see rename-print-file) and the daily "0 Today" folders are left
 * alone entirely.
 */

const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
const RENUMBER_CONCURRENCY = 4;

/** Strips a leading "<digits><separator>" from a file name. */
function stripLeadingOrderNumber(name = '') {
  return String(name).replace(/^\s*\d+\s*[-_\s]\s*/, '').trim();
}

/** Builds the order-number-prefixed name for a design file. */
function buildDesignFileName(fileName, orderNumber) {
  const base = stripLeadingOrderNumber(fileName) || String(fileName || '').trim();
  return `${orderNumber} - ${base}`;
}

/**
 * Renames one design file onto the order-number scheme unless it already
 * carries the right prefix. Returns { status, newName } with status
 * 'renamed' | 'already-ok' | 'failed'.
 */
async function renumberDesignFile(drive, { fileId, fileName, orderNumber, kind = 'file' }) {
  if (alreadyPrefixedWithOrder(fileName, orderNumber)) {
    return { status: 'already-ok', newName: fileName };
  }
  const newName = buildDesignFileName(fileName, orderNumber);
  if (!drive) return { status: 'failed', newName, error: 'Drive not connected' };
  try {
    await drive.files.update({
      fileId,
      supportsAllDrives: true,
      requestBody: { name: newName },
      fields: 'id,name',
    });
    // Job folders are not design files — they never get a DesignFileLink row,
    // their number lives in the folder name itself.
    if (kind !== 'folder') {
      await DesignFileLink.updateOne({ driveFileId: fileId }, { $set: { fileName: newName } });
    }
    return { status: 'renamed', newName };
  } catch (err) {
    logger.warn('design-files/renumber: Drive rename failed for %s — %s', fileId, err?.message);
    return { status: 'failed', newName, error: err?.message || 'Rename failed' };
  }
}

/** Runs fn over items with at most `limit` concurrent in-flight calls. */
async function mapWithConcurrency(items, limit, fn) {
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const idx = next++;
      await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

const FINAL_STAGE = 5;

const SHORTCUT_MIME_TYPE = 'application/vnd.google-apps.shortcut';
const FINAL_SEARCH_DEPTH = 4;

/** A child that behaves like a folder — including a shortcut pointing at one. */
function asFolder(child) {
  if (child.mimeType === FOLDER_MIME_TYPE) return { id: child.id, name: child.name };
  if (child.mimeType === SHORTCUT_MIME_TYPE && child.shortcutDetails?.targetMimeType === FOLDER_MIME_TYPE) {
    return { id: child.shortcutDetails.targetId, name: child.name };
  }
  return null;
}

function isPrintingFolderName(name = '') {
  return String(name).toLowerCase().includes('print');
}

/**
 * Finds every Final folder below `parent`, however deep the month folder
 * happens to be organised — flat date folders, an extra week/section level,
 * or shortcuts all resolve the same way. The folder that *contains* a Final
 * folder is its date folder, which is where the sibling Printing folder is,
 * so nothing here assumes a fixed number of levels.
 *
 * Printing folders are never descended into.
 */
async function findFinalFolders(drive, parent, path, depth, out) {
  if (depth > FINAL_SEARCH_DEPTH) return;

  const children = await listChildren(drive, parent.id);
  const folders = children.map(asFolder).filter(Boolean);

  for (const folder of folders) {
    if (isPrintingFolderName(folder.name)) continue;
    if (archiveSectionStage(folder.name) === FINAL_STAGE) {
      out.push({ finalFolder: folder, dateFolder: parent, path: `${path}/${folder.name}` });
      continue;
    }
    await findFinalFolders(drive, folder, `${path}/${folder.name}`, depth + 1, out);
  }
}

/**
 * What a Final folder holds, as renumbering sees it:
 *
 *  - files sitting directly in Final   → the design files themselves
 *  - folders sitting directly in Final → one job each ("Satish Guruji - I card
 *    - 9673415158"), whose *folder* carries the number
 *
 * Nothing deeper is returned. Files below a job folder are that job's working
 * material — customer photos, name lists, scans — and renaming those would be
 * wrong. A job folder's number comes from its own name, or from a numbered
 * design file sitting directly inside it.
 */
async function itemsInFinalFolder(drive, finalFolder) {
  const items = [];
  const children = await listChildren(drive, finalFolder.id);

  for (const child of children) {
    const folder = asFolder(child);
    if (!folder) {
      if (child.mimeType === SHORTCUT_MIME_TYPE) continue;
      items.push({ kind: 'file', id: child.id, name: child.name, hintOrderNumber: null });
      continue;
    }

    // Number hint from a numbered design file directly inside the job folder.
    let hintOrderNumber = null;
    if (!extractOrderNumber(folder.name)) {
      const inner = await listChildren(drive, folder.id);
      for (const f of inner) {
        const num = f.mimeType !== FOLDER_MIME_TYPE ? extractOrderNumber(f.name) : null;
        if (num) { hintOrderNumber = num; break; }
      }
    }
    items.push({ kind: 'folder', id: folder.id, name: folder.name, hintOrderNumber });
  }
  return items;
}

/**
 * Every file inside the archive's Final folders, e.g.
 *   <archive>/04 April 2026/01.04.2026/Final/*
 *
 * Each row carries the folder that holds the Final folder, because that is
 * where the matching Printing folder lives. The daily "0 Today" tree and
 * every Printing folder are deliberately never walked.
 *
 * Returns { rows, scan } where `scan` reports, per month folder, how many
 * child folders and Final folders were seen and what those child folders are
 * called — so a month organised differently is visible instead of silent.
 */
async function collectFinalDesignFiles(drive) {
  const archiveFolderId = process.env.DRIVE_ARCHIVE_FOLDER_ID;
  if (!archiveFolderId) return { rows: [], scan: { months: [], datesWithoutFinal: [] } };

  const rows = [];
  const scan = { months: [], datesWithoutFinal: [] };

  const rootChildren = await listChildren(drive, archiveFolderId);
  const months = rootChildren.map(asFolder).filter(Boolean);
  months.sort((a, b) => {
    const [ya, ma] = monthFolderSortKey(a.name);
    const [yb, mb] = monthFolderSortKey(b.name);
    return ya !== yb ? ya - yb : ma - mb;
  });

  for (const month of months) {
    const monthChildren = await listChildren(drive, month.id);
    const childFolders = monthChildren.map(asFolder).filter(Boolean);

    const monthStat = {
      name: month.name,
      dateFolders: childFolders.length,
      finalFolders: 0,
      files: 0,
      emptyDates: [],
      sampleFolders: childFolders.slice(0, 12).map((f) => f.name),
    };

    // Walked child by child so a child folder that leads to no Final folder
    // at all can be named in the report instead of silently contributing 0.
    for (const child of childFolders) {
      if (isPrintingFolderName(child.name)) continue;

      const childPath = `${month.name}/${child.name}`;
      const finals = [];
      if (archiveSectionStage(child.name) === FINAL_STAGE) {
        finals.push({ finalFolder: child, dateFolder: month, path: childPath });
      } else {
        await findFinalFolders(drive, child, childPath, 2, finals);
      }

      if (!finals.length) {
        scan.datesWithoutFinal.push(childPath);
        continue;
      }
      monthStat.finalFolders += finals.length;

      let itemsHere = 0;
      for (const { finalFolder, dateFolder, path } of finals) {
        const items = await itemsInFinalFolder(drive, finalFolder);
        items.forEach((item) => {
          rows.push({
            fileId: item.id,
            fileName: item.name,
            kind: item.kind,
            hintOrderNumber: item.hintOrderNumber,
            location: path,
            dateFolderId: dateFolder.id,
            dateFolderName: dateFolder.name,
            monthFolderName: month.name,
          });
          monthStat.files += 1;
          itemsHere += 1;
        });
      }
      // A date whose Final folder held nothing is worth naming — that is
      // usually a sync gap between the office PC and Drive.
      if (itemsHere === 0) monthStat.emptyDates.push(child.name);
    }

    scan.months.push(monthStat);
  }

  return { rows, scan };
}

/**
 * Makes sure every order number found in a date's Final files has a folder of
 * that name in the same date's Printing folder. Mutates each row's
 * folderStatus: 'exists' | 'pending' | 'created' | 'failed'.
 */
async function ensurePrintingFoldersForDate(drive, dateFolderId, rows, { dryRun, labelForRow = null }) {
  // Only a real date folder gets a Printing folder — a Final folder or some
  // in-between folder must never grow one of its own.
  const dateName = rows[0]?.dateFolderName;
  if (!parseFolderDate(dateName)) {
    rows.forEach((r) => {
      r.folderStatus = 'skipped';
      r.folderError = `"${dateName}" is not a date folder`;
    });
    return;
  }

  const setAll = (subset, status, error) => subset.forEach((r) => {
    r.folderStatus = status;
    if (error) r.folderError = error;
  });

  let printing = null;
  try {
    printing = await ensurePrintingFolder(drive, dateFolderId, { create: !dryRun });
  } catch (err) {
    logger.warn('design-files/renumber: Printing folder lookup failed — %s', err?.message);
    setAll(rows, 'failed', err?.message || 'Printing folder lookup failed');
    return;
  }

  // Dry run on a date that has no Printing folder yet: nothing exists, so
  // every number is reported as still to be created.
  const existing = printing ? await listSubfolders(drive, printing.id) : [];

  const numbers = [...new Set(rows.map((r) => r.orderNumber))];
  for (const orderNumber of numbers) {
    const rowsForNumber = rows.filter((r) => r.orderNumber === orderNumber);

    const label = labelForRow ? labelForRow(rowsForNumber[0]) : null;
    const desiredName = buildOrderFolderName(orderNumber, label);
    rowsForNumber.forEach((r) => { r.folderName = desiredName; });

    const match = existing.find((f) => isOrderFolderName(f.name, orderNumber));
    // An existing folder still counts as work when its name is only part of
    // what it should be ("793" → "793 Anand - Ramesh Traders").
    if (match && !(String(match.name).trim() !== desiredName && desiredName.startsWith(String(match.name).trim()))) {
      setAll(rowsForNumber, 'exists');
      continue;
    }
    if (dryRun) {
      setAll(rowsForNumber, 'pending');
      continue;
    }
    try {
      const made = await ensureOrderFolderInPrinting(drive, printing.id, orderNumber, label);
      const idx = existing.findIndex((f) => f.id === made.id);
      if (idx >= 0) existing[idx] = { id: made.id, name: made.name };
      else existing.push({ id: made.id, name: made.name });
      setAll(rowsForNumber, made.created ? 'created' : made.renamed ? 'renamed' : 'exists');
    } catch (err) {
      logger.warn('design-files/renumber: folder %s failed — %s', orderNumber, err?.message);
      setAll(rowsForNumber, 'failed', err?.message || 'Folder creation failed');
    }
  }
}

// ─── POST /api/design-files/renumber ─────────────────────────────────────────
/**
 * Renumbers the archive's Final design files and gives each one a folder of
 * the same number in that date's Printing folder:
 *
 *   1 Month/04 April 2026/01.04.2026/Final/153 - Customer - Card.cdr
 *   1 Month/04 April 2026/01.04.2026/Printing/153      ← created here
 *
 * Body: { dryRun: boolean }  — dryRun (default true) only reports.
 *
 * Only the direct contents of a Final folder are touched: its design files,
 * and any job folder sitting in it (the folder itself is renamed, never the
 * working files inside it).
 *
 * A file's number comes from its DesignFileLink first and from the number
 * already in its name otherwise — and only counts when a live order carries
 * that number, so a number left behind by a deleted order is replaced rather
 * than trusted. A file with neither gets a brand-new
 * temporary order (same shape as auto-temp-orders: temp customer, stage
 * 'print', dated from its date folder) so that it can be numbered too —
 * pass createOrders: false to skip those files instead.
 *
 * Printing files and the daily "0 Today" folders are never touched.
 */
router.post('/renumber', requireAdmin, async (req, res) => {
  try {
    if (!process.env.DRIVE_ARCHIVE_FOLDER_ID) {
      return res.status(400).json({ success: false, message: 'DRIVE_ARCHIVE_FOLDER_ID not configured' });
    }
    const dryRun = req.body?.dryRun !== false;
    const createOrders = req.body?.createOrders !== false;
    const drive = await getAuthorizedDriveClient();

    const { rows: collected, scan } = await collectFinalDesignFiles(drive);
    const byId = new Map();
    collected.forEach((f) => { if (!byId.has(f.fileId)) byId.set(f.fileId, f); });
    const files = [...byId.values()];

    const links = files.length
      ? await DesignFileLink.find(
          { driveFileId: { $in: files.map((f) => f.fileId) } },
          { driveFileId: 1, orderNumber: 1, assignedToName: 1 }
        ).lean()
      : [];
    const orderNumberByFileId = {};
    const assigneeByFileId = {};
    links.forEach((l) => {
      if (l.orderNumber != null) orderNumberByFileId[l.driveFileId] = l.orderNumber;
      if (l.assignedToName) assigneeByFileId[l.driveFileId] = l.assignedToName;
    });

    // A number in a file name only counts when an order actually carries it.
    // Deleting a temp order leaves its number stranded on the file; treating
    // that as valid would keep the stale number forever.
    const candidateNumbers = [...new Set(files
      .map((f) => orderNumberByFileId[f.fileId] ?? extractOrderNumber(f.fileName) ?? f.hintOrderNumber)
      .filter(Boolean))];
    const liveOrders = candidateNumbers.length
      ? await Orders.find({ Order_Number: { $in: candidateNumbers } }, { Order_Number: 1 }).lean()
      : [];
    const liveNumbers = new Set(liveOrders.map((o) => o.Order_Number));

    const report = files.map((file) => {
      const resolved = orderNumberByFileId[file.fileId]
        ?? extractOrderNumber(file.fileName)
        ?? file.hintOrderNumber
        ?? null;
      const staleNumber = Boolean(resolved) && !liveNumbers.has(resolved);
      const orderNumber = staleNumber ? null : resolved;

      if (!orderNumber) {
        return {
          ...file,
          orderNumber: null,
          newName: null,
          status: 'no-order',
          staleNumber,
          staleValue: staleNumber ? resolved : null,
          folderStatus: null,
        };
      }
      const alreadyOk = alreadyPrefixedWithOrder(file.fileName, orderNumber);
      return {
        ...file,
        orderNumber,
        newName: alreadyOk ? file.fileName : buildDesignFileName(file.fileName, orderNumber),
        status: alreadyOk ? 'already-ok' : 'pending',
        staleNumber: false,
        folderStatus: null,
      };
    });

    // Files with no order at all get one before anything else runs, so the
    // rename and the Printing folder below treat them like any other file.
    if (!dryRun && createOrders) {
      const missing = report.filter((r) => r.status === 'no-order');
      if (missing.length) {
        const tempCustomer = await getOrCreateTempCustomer();
        // Sequential on purpose — every order takes the next number.
        for (const row of missing) {
          try {
            const orderNum = await nextOrderNumber();
            const orderUuid = uuidv4();
            const folderDate = parseFolderDate(row.dateFolderName);

            const order = new Orders({
              Order_uuid: orderUuid,
              Order_Number: orderNum,
              Customer_uuid: tempCustomer.Customer_uuid,
              orderNote: `[TEMP] ${row.dateFolderName} ${row.fileName}`,
              orderMode: 'note',
              stage: 'print',
              stageHistory: [{ stage: 'print', timestamp: folderDate || new Date() }],
              priority: 'medium',
              isTemporary: true,
              driveFile: driveFileRef(row.fileId, row.fileName),
            });
            await order.save();
            // Archive files belong to the day their folder is named after,
            // not to the day the renumber happened to run.
            if (folderDate) {
              await Orders.collection.updateOne({ _id: order._id }, { $set: { createdAt: folderDate } });
            }

            if (row.kind !== 'folder') {
              await DesignFileLink.updateOne(
                { driveFileId: row.fileId },
                {
                  $set: {
                    orderUuid,
                    orderNumber: orderNum,
                    fileName: row.fileName,
                    stageNumber: FINAL_STAGE,
                    stageLabel: stageLabel(FINAL_STAGE),
                    linkedAt: new Date(),
                  },
                },
                { upsert: true }
              );
            }

            row.orderNumber = orderNum;
            row.orderCreated = true;
            row.status = 'pending';
            row.newName = buildDesignFileName(row.fileName, orderNum);
          } catch (err) {
            logger.warn('design-files/renumber: temp order failed for %s — %s', row.fileId, err?.message);
            row.status = 'failed';
            row.error = err?.message || 'Could not create order';
          }
        }
      }
    }

    // Renames next, so a folder is only ever created for a file that is
    // (or already was) correctly numbered.
    if (!dryRun) {
      const pending = report.filter((r) => r.status === 'pending');
      await mapWithConcurrency(pending, RENUMBER_CONCURRENCY, async (row) => {
        const result = await renumberDesignFile(drive, {
          fileId: row.fileId,
          fileName: row.fileName,
          orderNumber: row.orderNumber,
          kind: row.kind,
        });
        row.status = result.status;
        row.newName = result.newName;
        if (result.error) row.error = result.error;
      });
    }

    // Folder names carry the same "<number> <assignee> - <customer>" shape the
    // confirm and move-to-print flows use, resolved from the order behind each
    // number.
    const numbered = report.filter((r) => r.orderNumber != null && r.status !== 'failed');
    const numbers = [...new Set(numbered.map((r) => r.orderNumber))];
    const orderDocs = numbers.length
      ? await Orders.find({ Order_Number: { $in: numbers } }, { Order_Number: 1, Customer_uuid: 1 }).lean()
      : [];
    const customerUuidByNumber = {};
    orderDocs.forEach((o) => { customerUuidByNumber[o.Order_Number] = o.Customer_uuid; });
    const uuids = [...new Set(Object.values(customerUuidByNumber).filter(Boolean))];
    const customerNameByUuid = {};
    if (uuids.length) {
      const docs = await Customers.find({ Customer_uuid: { $in: uuids } }, { Customer_uuid: 1, Customer_name: 1 }).lean();
      docs.forEach((c) => { customerNameByUuid[c.Customer_uuid] = c.Customer_name; });
    }
    const labelForRow = (row) => [
      assigneeByFileId[row.fileId] || null,
      customerNameByUuid[customerUuidByNumber[row.orderNumber]] || null,
    ];

    // One Printing folder pass per date folder.
    const byDate = new Map();
    numbered.forEach((row) => {
      if (!byDate.has(row.dateFolderId)) byDate.set(row.dateFolderId, []);
      byDate.get(row.dateFolderId).push(row);
    });
    for (const [dateFolderId, rows] of byDate) {
      await ensurePrintingFoldersForDate(drive, dateFolderId, rows, { dryRun, labelForRow });
    }

    const summary = report.reduce(
      (acc, row) => {
        acc[row.status] = (acc[row.status] || 0) + 1;
        if (row.folderStatus) acc.folders[row.folderStatus] = (acc.folders[row.folderStatus] || 0) + 1;
        return acc;
      },
      { total: report.length, folders: {} }
    );
    // Folder counts are per file above; report distinct order folders too.
    summary.folderNumbers = new Set(numbered.map((r) => r.orderNumber)).size;
    summary.ordersCreated = report.filter((r) => r.orderCreated).length;
    summary.jobFolders = report.filter((r) => r.kind === 'folder').length;
    summary.staleNumbers = report.filter((r) => r.staleNumber).length;

    return res.json({ success: true, dryRun, createOrders, summary, scan, files: report });
  } catch (err) {
    logger.error({ err }, 'design-files/renumber error');
    if (err?.reconnectRequired) {
      return res.status(401).json({ success: false, message: 'Google Drive disconnected. Please reconnect.', reconnectRequired: true });
    }
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/cleanup-print-folders ────────────────────────────
/**
 * Finds order folders that exist more than once inside the same Printing
 * folder and clears the empty copies.
 *
 * Body: { dryRun: boolean }  — dryRun (default true) only reports.
 *
 * Rules, in order:
 *   - the copy holding the most files is the one that stays; ties go to the
 *     oldest folder, so the original survives
 *   - a copy with anything inside it is NEVER touched, it is reported for a
 *     person to merge by hand
 *   - an empty copy is moved to the Drive trash, not deleted outright, so a
 *     mistake can be undone from Drive
 *
 * A date folder holding two Printing folders is reported the same way and
 * never merged automatically.
 */
router.post('/cleanup-print-folders', requireAdmin, async (req, res) => {
  try {
    const archiveFolderId = process.env.DRIVE_ARCHIVE_FOLDER_ID;
    if (!archiveFolderId) {
      return res.status(400).json({ success: false, message: 'DRIVE_ARCHIVE_FOLDER_ID not configured' });
    }
    const dryRun = req.body?.dryRun !== false;
    const drive = await getAuthorizedDriveClient();

    const groups = [];
    const printingDuplicates = [];
    const stats = {
      months: 0, dates: 0, printingFolders: 0, orderFolders: 0,
      duplicateGroups: 0, emptyCopies: 0, copiesWithFiles: 0, trashed: 0, failed: 0,
    };

    const months = await listChildren(drive, archiveFolderId, FOLDER_MIME_TYPE);
    months.sort((a, b) => {
      const [ya, ma] = monthFolderSortKey(a.name);
      const [yb, mb] = monthFolderSortKey(b.name);
      return ya !== yb ? ya - yb : ma - mb;
    });

    for (const month of months) {
      stats.months += 1;
      const dateFolders = await listChildren(drive, month.id, FOLDER_MIME_TYPE);

      for (const dateFolder of dateFolders) {
        stats.dates += 1;
        const sections = await listChildren(drive, dateFolder.id, FOLDER_MIME_TYPE);
        const printFolders = sections.filter((f) => String(f.name).toLowerCase().includes('print'));

        if (printFolders.length > 1) {
          printingDuplicates.push({
            month: month.name,
            date: dateFolder.name,
            folders: printFolders.map((f) => f.name),
          });
        }

        for (const printing of printFolders) {
          stats.printingFolders += 1;
          const orderFolders = await listChildren(drive, printing.id, FOLDER_MIME_TYPE);
          stats.orderFolders += orderFolders.length;

          // Group by the order number the folder name starts with.
          const byNumber = new Map();
          orderFolders.forEach((f) => {
            const match = String(f.name).trim().match(/^(\d+)(?:[\s\-_].*)?$/);
            if (!match) return;
            const key = String(Number(match[1]));
            if (!byNumber.has(key)) byNumber.set(key, []);
            byNumber.get(key).push(f);
          });

          for (const [orderNumber, folders] of byNumber) {
            if (folders.length < 2) continue;
            stats.duplicateGroups += 1;

            const counts = await Promise.all(folders.map((f) => countChildren(drive, f.id).catch(() => null)));
            const ranked = folders
              .map((f, i) => ({ id: f.id, name: f.name, createdTime: f.createdTime || null, children: counts[i] }))
              .sort((a, b) => ((b.children ?? 0) - (a.children ?? 0))
                || String(a.createdTime || '').localeCompare(String(b.createdTime || '')));

            const keep = ranked[0];
            const entries = [{ ...keep, action: 'keep' }];

            for (const copy of ranked.slice(1)) {
              if (copy.children === null) {
                stats.failed += 1;
                entries.push({ ...copy, action: 'skipped', reason: 'could not read contents' });
                continue;
              }
              if (copy.children > 0) {
                stats.copiesWithFiles += 1;
                entries.push({ ...copy, action: 'kept-has-files', reason: `${copy.children} item(s) inside — merge by hand` });
                continue;
              }
              stats.emptyCopies += 1;
              if (dryRun) {
                entries.push({ ...copy, action: 'will-trash' });
                continue;
              }
              try {
                await trashFolder(drive, copy.id);
                stats.trashed += 1;
                entries.push({ ...copy, action: 'trashed' });
              } catch (err) {
                stats.failed += 1;
                entries.push({ ...copy, action: 'failed', reason: err?.message || 'Trash failed' });
              }
            }

            groups.push({
              month: month.name,
              date: dateFolder.name,
              printingFolder: printing.name,
              orderNumber: Number(orderNumber),
              folders: entries,
            });
          }
        }
      }
    }

    return res.json({ success: true, dryRun, stats, groups, printingDuplicates });
  } catch (err) {
    logger.error({ err }, 'design-files/cleanup-print-folders error');
    if (err?.reconnectRequired) {
      return res.status(401).json({ success: false, message: 'Google Drive disconnected. Please reconnect.', reconnectRequired: true });
    }
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/design-files/temp-orders ──────────────────────────────────────
/**
 * The placeholder orders the design flow created for files with no number of
 * their own ("Temp – Design File"). Lists them, and cancels or deletes the
 * ones that carry nothing.
 *
 * Body: { action: 'preview' | 'cancel' | 'delete', orderUuids?: [] }
 *
 * An order is only ever touched when it is empty of real work: no items, no
 * amount, and no accounting entry against it. Anything else is reported and
 * left exactly as it is. Drive is never touched by this endpoint — no file is
 * renamed, moved or removed, whichever action is chosen.
 */
router.post('/temp-orders', requireAdmin, async (req, res) => {
  try {
    const action = ['preview', 'cancel', 'delete'].includes(req.body?.action) ? req.body.action : 'preview';
    const only = Array.isArray(req.body?.orderUuids) && req.body.orderUuids.length
      ? new Set(req.body.orderUuids.map(String))
      : null;

    const orders = await Orders.find(
      { isTemporary: true },
      {
        Order_uuid: 1, Order_Number: 1, stage: 1, Items: 1, saleSubtotal: 1,
        Amount: 1, orderNote: 1, createdAt: 1, driveFile: 1,
      }
    ).sort({ Order_Number: 1 }).lean();

    const uuids = orders.map((o) => o.Order_uuid).filter(Boolean);
    const postedRows = uuids.length
      ? await Transaction.aggregate([
          { $match: { Order_uuid: { $in: uuids } } },
          { $group: { _id: '$Order_uuid', entries: { $sum: 1 } } },
        ])
      : [];
    const entriesByOrder = new Map(postedRows.map((r) => [r._id, r.entries]));

    const links = uuids.length
      ? await DesignFileLink.find({ orderUuid: { $in: uuids } }, { orderUuid: 1, fileName: 1, driveFileId: 1 }).lean()
      : [];
    const linkByOrder = new Map(links.map((l) => [l.orderUuid, l]));

    const report = [];
    let cancelled = 0;
    let deleted = 0;

    for (const order of orders) {
      const link = linkByOrder.get(order.Order_uuid);
      const itemCount = (order.Items || []).length;
      const amount = Number(order.saleSubtotal)
        || (order.Items || []).reduce((sum, it) => sum + (Number(it.Amount) || 0), 0)
        || Number(order.Amount) || 0;
      const entries = entriesByOrder.get(order.Order_uuid) || 0;

      const row = {
        orderUuid: order.Order_uuid,
        orderNumber: order.Order_Number,
        stage: order.stage || '',
        createdAt: order.createdAt,
        sourceFile: order.driveFile?.name || link?.fileName || null,
        itemCount,
        amount: +amount.toFixed(2),
        ledgerEntries: entries,
        action: 'pending',
      };

      // Anything with real work on it is out of scope, always.
      if (itemCount > 0 || amount > 0 || entries > 0) {
        row.action = 'kept';
        row.reason = [
          itemCount ? `${itemCount} item(s)` : null,
          amount ? `amount ${amount}` : null,
          entries ? `${entries} ledger entr${entries === 1 ? 'y' : 'ies'}` : null,
        ].filter(Boolean).join(', ');
        report.push(row);
        continue;
      }
      if (order.stage === 'cancelled') {
        row.action = 'already-cancelled';
        report.push(row);
        continue;
      }
      if (only && !only.has(String(order.Order_uuid))) {
        row.action = 'not-selected';
        report.push(row);
        continue;
      }

      if (action === 'preview') {
        row.action = 'will-clear';
        report.push(row);
        continue;
      }

      try {
        if (action === 'cancel') {
          await Orders.updateOne(
            { Order_uuid: order.Order_uuid },
            {
              $set: { stage: 'cancelled' },
              $push: { stageHistory: { stage: 'cancelled', timestamp: new Date() } },
            }
          );
          cancelled += 1;
          row.action = 'cancelled';
        } else {
          await Orders.deleteOne({ Order_uuid: order.Order_uuid });
          // The file keeps its name; only the link back to the deleted order
          // is cleared, so the file simply reads as unlinked again.
          await DesignFileLink.updateMany(
            { orderUuid: order.Order_uuid },
            { $set: { orderUuid: null, orderNumber: null, linkStatus: 'draft' } }
          );
          deleted += 1;
          row.action = 'deleted';
        }
      } catch (err) {
        row.action = 'failed';
        row.reason = err?.message || 'Update failed';
      }
      report.push(row);
    }

    const summary = report.reduce(
      (acc, row) => { acc[row.action] = (acc[row.action] || 0) + 1; return acc; },
      { total: report.length, cancelled, deleted }
    );

    return res.json({ success: true, action, summary, orders: report });
  } catch (err) {
    logger.error({ err }, 'design-files/temp-orders error');
    return res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
