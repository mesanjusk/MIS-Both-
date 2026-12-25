// Admin-only clean-up of design files, mounted by DesignFiles.js on the same
// /api/design-files path (which applies requireAuth).
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { requireAdmin } = require('../middleware/authorize');
const { getAuthorizedDriveClient } = require('../services/googleDriveOAuthService');
const Orders = require('../repositories/order');
const DesignFileLink = require('../repositories/DesignFileLink');
const Customers = require('../repositories/customer');
const Transaction = require('../repositories/transaction');
const { countChildren, trashFolder, parseFolderDate, monthFolderSortKey } = require('../services/driveArchiveFolderService');
const logger = require('../utils/logger');
const { stageLabel } = require('../services/designFiles/stages');
const {
  extractOrderNumber,
  alreadyPrefixedWithOrder,
  getOrCreateTempCustomer,
  driveFileRef,
  nextOrderNumber,
  listChildren,
} = require('../services/designFiles/fileHelpers');
const {
  RENUMBER_CONCURRENCY,
  buildDesignFileName,
  renumberDesignFile,
  mapWithConcurrency,
  FINAL_STAGE,
  collectFinalDesignFiles,
  ensurePrintingFoldersForDate,
  FOLDER_MIME_TYPE,
} = require('../services/designFiles/renumbering');

const router = express.Router();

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
