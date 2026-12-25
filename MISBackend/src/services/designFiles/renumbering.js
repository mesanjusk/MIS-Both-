// Finding, renaming and re-filing final design files after orders are renumbered.
const DesignFileLink = require('../../repositories/DesignFileLink');
const {
  buildOrderFolderName,
  ensurePrintingFolder,
  ensureOrderFolderInPrinting,
  listSubfolders,
  isOrderFolderName,
  parseFolderDate,
  monthFolderSortKey,
} = require('../driveArchiveFolderService');
const logger = require('../../utils/logger');
const { alreadyPrefixedWithOrder, listChildren, archiveSectionStage, extractOrderNumber } = require('./fileHelpers');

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

module.exports = {
  RENUMBER_CONCURRENCY,
  buildDesignFileName,
  renumberDesignFile,
  mapWithConcurrency,
  FINAL_STAGE,
  collectFinalDesignFiles,
  ensurePrintingFoldersForDate,
  FOLDER_MIME_TYPE,
};
