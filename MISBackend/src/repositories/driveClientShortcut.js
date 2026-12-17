/**
 * driveClientShortcut.js
 *
 * Bookkeeping for the "3 Clients" Drive folder: one folder per customer,
 * holding Google Drive *shortcuts* (never copies) to that customer's design
 * files and Printing order folders in "1 Month".
 *
 *   DriveClientFolder    customer → their folder inside "3 Clients"
 *   DriveClientShortcut  one row per 1 Month file/folder that has a shortcut
 *
 * Drive is the real store; these rows only let a sweep find what it already
 * made without listing every folder again, and let a renamed file or a
 * customer change move/rename its shortcut instead of making a second one.
 */

const mongoose = require('mongoose');

const DriveClientFolderSchema = new mongoose.Schema(
  {
    customerUuid: { type: String, required: true, unique: true },
    folderId: { type: String, required: true },
    folderName: { type: String, default: '' },
  },
  { timestamps: true }
);

const DriveClientShortcutSchema = new mongoose.Schema(
  {
    // The 1 Month file or folder the shortcut points at. A Drive ID survives
    // renames and moves, so a file that later leaves 1 Month keeps its shortcut.
    targetId: { type: String, required: true, unique: true },
    targetKind: { type: String, enum: ['file', 'folder'], default: 'file' },
    shortcutId: { type: String, required: true },
    clientFolderId: { type: String, required: true },
    customerUuid: { type: String, required: true, index: true },
    name: { type: String, default: '' },
    orderNumber: { type: Number, default: null },
  },
  { timestamps: true }
);

module.exports = {
  DriveClientFolder: mongoose.model('DriveClientFolder', DriveClientFolderSchema),
  DriveClientShortcut: mongoose.model('DriveClientShortcut', DriveClientShortcutSchema),
};
