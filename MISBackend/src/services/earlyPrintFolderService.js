/**
 * earlyPrintFolderService.js
 *
 * Gives printing staff a folder as soon as a design reaches "0 Today/5.Final",
 * without waiting for the order to be confirmed:
 *
 *   0 Today/5.Final/1669 Sagrika Hotel VC.cdr
 *   0 Today/6.Printing/1669 Sagrika Hotel VC      ← made here
 *
 * Confirming the order renames it to "1669 <assignee> - <customer>", wherever
 * the folder has moved to by then (driveArchiveFolderService).
 *
 * Only files whose number belongs to a temporary order get a folder: confirming
 * keeps that number, while a file with no order may be given a different one.
 */
const Orders = require('../repositories/order');
const Links = require('../repositories/DesignFileLink');
const { getAuthorizedDriveClient } = require('./googleDriveOAuthService');
const { ensureEarlyOrderFolder, findDailyPrintingFolder, listSubfolders } = require('./driveArchiveFolderService');
const { extractOrderNumber, listChildren, DRIVE_FOLDER_MIME } = require('./designFiles/fileHelpers');
const logger = require('../utils/logger');

const CHECK_INTERVAL_MS = 60 * 1000;
const isFinalName = (name) => /^\s*(?:\d+\s*[.\-_ ]\s*)?final\b/i.test(String(name || ''));

/** "1669 - Sagrika Hotel VC.cdr" → "Sagrika Hotel VC" */
const nameWithoutNumber = (fileName) => String(fileName || '')
  .replace(/\.cdr$/i, '')
  .replace(/^(?:ORD-?)?\d+[\s\-_]*/i, '')
  .trim();

async function createEarlyPrintFolders(drive) {
  const finalFolder = (await listSubfolders(drive, process.env.DRIVE_DAILY_FOLDER_ID)).find((f) => isFinalName(f.name));
  if (!finalFolder) return [];

  const files = (await listChildren(drive, finalFolder.id))
    .filter((f) => f.mimeType !== DRIVE_FOLDER_MIME && /\.cdr$/i.test(f.name) && nameWithoutNumber(f.name))
    .map((f) => ({ ...f, number: extractOrderNumber(f.name) }))
    .filter((f) => f.number);
  if (!files.length) return [];

  const orders = await Orders.find(
    { Order_Number: { $in: files.map((f) => f.number) }, isTemporary: true },
    { Order_Number: 1, Order_uuid: 1 }
  ).lean();
  if (!orders.length) return [];
  const orderByNumber = new Map(orders.map((o) => [Number(o.Order_Number), o]));

  const links = await Links.find(
    { $or: [{ driveFileId: { $in: files.map((f) => f.id) } }, { orderUuid: { $in: orders.map((o) => o.Order_uuid) } }] },
    { driveFileId: 1, orderUuid: 1, printFolderId: 1 }
  ).lean();
  const orderOfFile = new Map(links.filter((l) => l.orderUuid).map((l) => [l.driveFileId, l.orderUuid]));
  // Already made once: if someone deleted it, it stays deleted.
  const done = new Set(links.filter((l) => l.printFolderId).map((l) => l.orderUuid));

  const todo = files.filter((file) => {
    const order = orderByNumber.get(file.number);
    if (!order || done.has(order.Order_uuid)) return false;
    if (orderOfFile.has(file.id) && orderOfFile.get(file.id) !== order.Order_uuid) return false;
    done.add(order.Order_uuid); // one folder per order, however many files it has
    return true;
  });
  if (!todo.length) return [];

  const printing = await findDailyPrintingFolder(drive);
  if (!printing) return [];

  const created = [];
  for (const file of todo) {
    try {
      const folder = await ensureEarlyOrderFolder(drive, printing.id, file.number, nameWithoutNumber(file.name));
      // A confirm that ran meanwhile has already saved its own.
      await Links.updateMany(
        { orderUuid: orderByNumber.get(file.number).Order_uuid, printFolderId: null },
        { $set: { printFolderId: folder.id } }
      );
      if (folder.created) created.push(folder.name);
    } catch (err) {
      logger.warn({ orderNumber: file.number, err: err?.message }, '[early-print-folder] could not create folder');
    }
  }
  if (created.length) logger.info({ created }, '[early-print-folder] folders created');
  return created;
}

let running = false;
let lastError = '';
async function tick() {
  if (running) return;
  running = true;
  try {
    await createEarlyPrintFolders(await getAuthorizedDriveClient());
    lastError = '';
  } catch (err) {
    // Say it once, not every minute while Drive is disconnected.
    const message = String(err?.message || err).slice(0, 200);
    if (message !== lastError) logger.warn({ err: message }, '[early-print-folder] check failed');
    lastError = message;
  } finally {
    running = false;
  }
}

function initEarlyPrintFolders() {
  if (!process.env.DRIVE_DAILY_FOLDER_ID || process.env.DRIVE_EARLY_PRINT_FOLDERS === 'false') return;
  setInterval(tick, CHECK_INTERVAL_MS).unref();
  tick();
}

module.exports = { initEarlyPrintFolders, createEarlyPrintFolders, nameWithoutNumber };
