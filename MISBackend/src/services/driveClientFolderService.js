/**
 * driveClientFolderService.js
 *
 * Keeps a "3 Clients" folder next to "1 Month" in Drive:
 *
 *   Daily Work
 *   ├── 0 Today
 *   ├── 1 Month                      (DRIVE_ARCHIVE_FOLDER_ID)
 *   │   └── 04 April 2026 / 01.04.2026 / Final / 153 - Ramesh - Card.cdr
 *   │                               / Printing / 153 Vendor - Ramesh
 *   └── 3 Clients                    (DRIVE_CLIENTS_FOLDER_ID, or found/created here)
 *       └── Ramesh
 *           ├── 153 - Ramesh - Card.cdr      ← shortcut, not a copy
 *           └── 153 Vendor - Ramesh          ← shortcut to the Printing folder
 *
 * A shortcut is a pointer to the original Drive item: opening it opens the
 * file in 1 Month, it takes no storage, and it keeps working when the file
 * is renamed or moved out of 1 Month later. Deleting a shortcut never touches
 * the original. This service never copies, moves or deletes anything in
 * 1 Month; it only creates folders and shortcuts inside 3 Clients.
 *
 * Which customer a 1 Month item belongs to comes from MIS, not from guessing:
 *   1. the file's DesignFileLink (set by Confirm Final / auto intake),
 *   2. else the order number at the start of the name → that order's customer,
 *   3. else the name part after the number ("153 - Ramesh - …") when exactly
 *      one customer has that name.
 * Temporary orders (placeholder customer) are skipped until a real customer
 * is mapped; the next sweep picks them up.
 *
 * Three ways it runs:
 *   - right after Confirm Final, for that one file and its Printing folder;
 *   - a sweep every 3 hours, which catches new files from auto intake,
 *     renames and customers mapped later;
 *   - on demand from the Design Files screen (Preview first, then Apply) —
 *     this is also the one-time run for old data.
 * The automatic parts only run once an admin has switched them on.
 */

const { AppSetting } = require('../repositories/appSetting');
const Orders = require('../repositories/order');
const Customers = require('../repositories/customer');
const DesignFileLink = require('../repositories/DesignFileLink');
const { DriveClientFolder, DriveClientShortcut } = require('../repositories/driveClientShortcut');
const { getAuthorizedDriveClient } = require('./googleDriveOAuthService');
const logger = require('../utils/logger');

const SETTING_KEY = 'drive_client_shortcuts';
const CLIENTS_FOLDER_NAME = '3 Clients';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';
const TEMP_CUSTOMER_UUID = process.env.TEMP_CUSTOMER_UUID || 'ffffffff-0000-temp-0000-d51gn00000001';
const SWEEP_INTERVAL_MS = 3 * 60 * 60 * 1000;
const REPORT_LIST_LIMIT = 300;

// ─── Names ───────────────────────────────────────────────────────────────────

/** Characters Windows/Drive-for-desktop cannot keep in a folder name. */
const safeFolderName = (value) =>
  String(value || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

/** "153 - Ramesh - Card.cdr", "ORD-153 Ramesh.cdr", "153 Vendor - Ramesh" → 153 */
function orderNumberOf(name = '') {
  const match = String(name).match(/^\s*(?:ORD[-\s]?)?(\d{1,7})(?=\D|$)/i);
  const number = Number(match?.[1]);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

/** "153 - Ramesh Patil - Card - 98..." → "ramesh patil" (for the name fallback). */
function customerHintOf(name = '') {
  const base = String(name).replace(/\.[a-z0-9]{1,5}$/i, '');
  const parts = base.split(/\s+-\s+/);
  if (parts.length < 2 || !orderNumberOf(parts[0])) return '';
  return parts[1].trim().toLowerCase();
}

/** Folder names like "Final", "5.Final", "5 - Final". */
const isFinalFolderName = (name) => /^\s*(?:\d+\s*[.\-_ ]\s*)?final\b/i.test(String(name || ''));
/** "Printing", "6.Printing" — but not "Ready2Print". */
const isPrintingFolderName = (name) => /^\s*(?:\d+\s*[.\-_ ]\s*)?printing\b/i.test(String(name || ''));

// ─── Settings ────────────────────────────────────────────────────────────────

async function getState() {
  const stored = await AppSetting.getSetting(SETTING_KEY, null);
  return stored && typeof stored === 'object' ? { ...stored } : {};
}

async function saveState(patch) {
  const next = { ...(await getState()), ...patch };
  await AppSetting.upsertSetting({
    key: SETTING_KEY,
    value: next,
    description: '3 Clients Drive folder: customer folders with shortcuts to 1 Month files',
  });
  return next;
}

async function setEnabled(enabled) {
  return saveState({ enabled: Boolean(enabled) });
}

// ─── Drive helpers ───────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Retries Drive's rate-limit answers (429, 403 userRateLimitExceeded, 5xx). */
async function withRetry(fn, attempts = 5) {
  let delay = 1000;
  for (let i = 1; ; i += 1) {
    try {
      return await fn();
    } catch (err) {
      const code = Number(err?.status || err?.response?.status || err?.code);
      const reason = err?.errors?.[0]?.reason || err?.response?.data?.error?.errors?.[0]?.reason || '';
      const retryable = code === 429 || code >= 500 || (code === 403 && /rate|quota/i.test(reason));
      if (!retryable || i >= attempts) throw err;
      await sleep(delay);
      delay *= 2;
    }
  }
}

async function listChildren(drive, parentId, extraQuery = '') {
  const files = [];
  let pageToken;
  do {
    const res = await withRetry(() => drive.files.list({
      q: `'${parentId}' in parents and trashed = false${extraQuery}`,
      fields: 'nextPageToken, files(id,name,mimeType,shortcutDetails(targetId))',
      pageSize: 1000,
      pageToken,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    }));
    files.push(...(res.data.files || []));
    pageToken = res.data.nextPageToken || null;
  } while (pageToken);
  return files;
}

async function isLive(drive, fileId) {
  try {
    const { data } = await withRetry(() => drive.files.get({ fileId, fields: 'id,trashed', supportsAllDrives: true }));
    return Boolean(data && !data.trashed);
  } catch (err) {
    if (Number(err?.status || err?.response?.status || err?.code) === 404) return false;
    throw err;
  }
}

/** True when one of these parents is this folder or sits (up to 6 levels) inside it. */
async function isInside(drive, parents, folderId) {
  let current = parents?.[0];
  for (let depth = 0; current && depth < 6; depth += 1) {
    if (current === folderId) return true;
    const { data } = await withRetry(() => drive.files.get({ fileId: current, fields: 'id,parents', supportsAllDrives: true }));
    current = data?.parents?.[0];
  }
  return false;
}

/**
 * A customer folder made earlier is reused only while it is in the current
 * 3 Clients folder. After 3 Clients is changed to another folder, the old
 * customer folders still exist but are in the wrong place.
 */
async function isCurrentClientFolder(ctx, folderId) {
  if (!ctx.rootId) return false;
  try {
    const { data } = await withRetry(() => ctx.drive.files.get({ fileId: folderId, fields: 'id,trashed,parents', supportsAllDrives: true }));
    return Boolean(data && !data.trashed) && await isInside(ctx.drive, data.parents, ctx.rootId);
  } catch (err) {
    if (Number(err?.status || err?.response?.status || err?.code) === 404) return false;
    throw err;
  }
}

const escapeQuery = (value) => String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

const NEEDS_LOCATION_MESSAGE = 'Drive does not show which folder holds 1 Month to this Google account. '
  + 'In Drive, create a folder named "3 Clients" next to 1 Month and share it as Editor with the Google account '
  + 'connected to MIS. MIS then finds it by name, or paste its link in Customer folders.';

/** The folder that holds 1 Month, else the one that holds 0 Today (both normally sit in "Daily Work"). */
async function findParentFolder(drive) {
  for (const id of [process.env.DRIVE_ARCHIVE_FOLDER_ID, process.env.DRIVE_DAILY_FOLDER_ID]) {
    if (!id) continue;
    try {
      const { data } = await withRetry(() => drive.files.get({ fileId: id, fields: 'id,parents', supportsAllDrives: true }));
      if (data?.parents?.[0]) return data.parents[0];
    } catch (err) {
      logger.warn({ err: err?.message }, '[client-folders] could not read a folder parent');
    }
  }
  return null;
}

/**
 * The one "3 Clients" folder this account can add to, wherever it is. Used when
 * Drive hides the parent of 1 Month. Two or more matches are never guessed
 * between: the admin pastes the link of the right one instead.
 */
async function findSharedClientsFolder(drive) {
  const matches = [];
  let pageToken;
  do {
    const { data } = await withRetry(() => drive.files.list({
      q: `name = '${escapeQuery(CLIENTS_FOLDER_NAME)}' and mimeType = '${FOLDER_MIME}' and trashed = false`,
      fields: 'nextPageToken, files(id,name,capabilities(canAddChildren))',
      pageSize: 100,
      pageToken,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    }));
    matches.push(...(data.files || []));
    pageToken = data.nextPageToken || null;
  } while (pageToken);
  const usable = matches.filter((folder) => folder.capabilities?.canAddChildren === true);
  return usable.length === 1 ? usable[0] : null;
}

/** Folder ID from a Drive link ("…/folders/<id>?usp=…", "…open?id=<id>") or a bare ID. */
function folderIdFromLink(value = '') {
  const text = String(value).trim();
  const match = text.match(/\/folders\/([A-Za-z0-9_-]{10,})/) || text.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (match) return match[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(text) ? text : null;
}

/** Email of the Google account MIS's Drive connection uses, for messages. */
async function connectedAccountEmail() {
  try {
    const { getGoogleDriveConnectionStatus } = require('./googleDriveOAuthService');
    return (await getGoogleDriveConnectionStatus())?.email || null;
  } catch (_) {
    return null;
  }
}

/** Saves the "3 Clients" folder an admin picked by pasting its Drive link. */
async function setClientsFolder(link) {
  const id = folderIdFromLink(link);
  if (!id) throw Object.assign(new Error('Paste the link of a Google Drive folder'), { statusCode: 400 });
  if (id === process.env.DRIVE_ARCHIVE_FOLDER_ID || id === process.env.DRIVE_DAILY_FOLDER_ID) {
    throw Object.assign(new Error('Pick a separate folder, not 1 Month or 0 Today themselves'), { statusCode: 400 });
  }
  const drive = await getAuthorizedDriveClient();
  let data;
  try {
    ({ data } = await withRetry(() => drive.files.get({ fileId: id, fields: 'id,name,mimeType,trashed,capabilities(canAddChildren)', supportsAllDrives: true })));
  } catch (err) {
    if (Number(err?.status || err?.response?.status || err?.code) === 404) {
      const account = await connectedAccountEmail();
      throw Object.assign(new Error(account
        ? `The Google account connected to MIS (${account}) cannot open that folder. In Drive, share the folder with ${account} as Editor, then press Use folder again.`
        : 'The Google account connected to MIS cannot open that folder. Share it with that account as Editor first.'), { statusCode: 400 });
    }
    throw err;
  }
  if (!data || data.trashed || data.mimeType !== FOLDER_MIME) {
    throw Object.assign(new Error('That link is not a folder (or it is in the bin)'), { statusCode: 400 });
  }
  if (data.capabilities && data.capabilities.canAddChildren === false) {
    const account = await connectedAccountEmail();
    throw Object.assign(new Error(`The Google account connected to MIS${account ? ` (${account})` : ''} can view that folder but not add to it. Share it as Editor.`), { statusCode: 400 });
  }
  await saveState({ clientsFolderId: data.id, clientsFolderName: data.name });
  return { id: data.id, name: data.name };
}

/**
 * The "3 Clients" folder: DRIVE_CLIENTS_FOLDER_ID if set, else the one saved
 * from an earlier run, else a folder of that name beside 1 Month (created
 * when apply is true).
 */
async function resolveClientsRoot(drive, { apply }) {
  if (process.env.DRIVE_CLIENTS_FOLDER_ID) return { id: process.env.DRIVE_CLIENTS_FOLDER_ID, created: false };
  const state = await getState();
  if (state.clientsFolderId && await isLive(drive, state.clientsFolderId)) {
    return { id: state.clientsFolderId, created: false };
  }
  if (!process.env.DRIVE_ARCHIVE_FOLDER_ID) throw new Error('DRIVE_ARCHIVE_FOLDER_ID (the 1 Month folder) is not configured');
  const parentId = await findParentFolder(drive);
  if (!parentId) {
    // Drive does not show the parent of a folder that was shared on its own,
    // or of a shared drive's top folder. Use a "3 Clients" folder shared with
    // this account; without one, a preview still reports the rest.
    const shared = await findSharedClientsFolder(drive);
    if (shared) {
      await saveState({ clientsFolderId: shared.id, clientsFolderName: shared.name });
      return { id: shared.id, created: false };
    }
    if (!apply) return { id: null, created: false, needsLocation: true };
    throw new Error(NEEDS_LOCATION_MESSAGE);
  }
  const existing = await listChildren(drive, parentId,
    ` and mimeType = '${FOLDER_MIME}' and name = '${escapeQuery(CLIENTS_FOLDER_NAME)}'`);
  if (existing.length) {
    await saveState({ clientsFolderId: existing[0].id });
    return { id: existing[0].id, created: false };
  }
  if (!apply) return { id: null, created: false, wouldCreate: true };
  const { data } = await withRetry(() => drive.files.create({
    requestBody: { name: CLIENTS_FOLDER_NAME, mimeType: FOLDER_MIME, parents: [parentId] },
    fields: 'id',
    supportsAllDrives: true,
  }));
  await saveState({ clientsFolderId: data.id });
  return { id: data.id, created: true };
}

// ─── 1 Month scan ────────────────────────────────────────────────────────────

/**
 * Everything in 1 Month that should appear in a customer folder:
 *   - what sits directly in a Final folder (design files and job folders),
 *   - what sits directly in a Printing folder (per-order folders and files),
 *   - any other file whose name starts with an order number.
 * Final/Printing children are not opened: the shortcut to the folder already
 * leads to the working files inside it.
 */
async function scanArchive(drive, rootId) {
  const items = [];
  const pending = [{ id: rootId, name: '', path: '' }];
  let folders = 0;
  while (pending.length) {
    const folder = pending.shift();
    folders += 1;
    const children = await listChildren(drive, folder.id);
    const section = isFinalFolderName(folder.name) || isPrintingFolderName(folder.name);
    for (const child of children) {
      if (child.mimeType === SHORTCUT_MIME) continue;
      const isFolder = child.mimeType === FOLDER_MIME;
      const path = folder.path ? `${folder.path}/${child.name}` : child.name;
      if (section) {
        items.push({ id: child.id, name: child.name, kind: isFolder ? 'folder' : 'file', path });
      } else if (isFolder) {
        pending.push({ id: child.id, name: child.name, path });
      } else if (orderNumberOf(child.name)) {
        items.push({ id: child.id, name: child.name, kind: 'file', path });
      }
    }
  }
  return { items, folders };
}

// ─── Customer matching ───────────────────────────────────────────────────────

/** Loads what is needed to match a batch of items to customers in a few queries. */
async function buildMatcher(items) {
  const fileIds = items.map((item) => item.id);
  const numbers = [...new Set(items.map((item) => orderNumberOf(item.name)).filter(Boolean))];
  const [links, orders, customers] = await Promise.all([
    DesignFileLink.find({ driveFileId: { $in: fileIds }, customerUuid: { $type: 'string', $ne: '' } },
      { driveFileId: 1, customerUuid: 1 }).lean(),
    Orders.find({ Order_Number: { $in: numbers } },
      { Order_Number: 1, Customer_uuid: 1, isTemporary: 1 }).lean(),
    Customers.find({}, { Customer_uuid: 1, Customer_name: 1, Mobile_number: 1 }).lean(),
  ]);
  const linkByFile = new Map(links.map((link) => [link.driveFileId, link.customerUuid]));
  const orderByNumber = new Map(orders.map((order) => [Number(order.Order_Number), order]));
  const customerByUuid = new Map(customers.map((c) => [c.Customer_uuid, c]));
  const byName = new Map();
  for (const c of customers) {
    const key = String(c.Customer_name || '').trim().toLowerCase();
    if (!key) continue;
    byName.set(key, byName.has(key) ? null : c); // null marks an ambiguous name
  }
  const usable = (uuid) => (uuid && uuid !== TEMP_CUSTOMER_UUID ? customerByUuid.get(uuid) || null : null);

  return function match(item) {
    const orderNumber = orderNumberOf(item.name);
    const fromLink = usable(linkByFile.get(item.id));
    if (fromLink) return { customer: fromLink, orderNumber, via: 'design_link' };
    const order = orderNumber ? orderByNumber.get(orderNumber) : null;
    if (order && !order.isTemporary) {
      const fromOrder = usable(order.Customer_uuid);
      if (fromOrder) return { customer: fromOrder, orderNumber, via: 'order_number' };
    }
    const hint = customerHintOf(item.name);
    const fromName = hint ? byName.get(hint) : null;
    if (fromName && fromName.Customer_uuid !== TEMP_CUSTOMER_UUID) {
      return { customer: fromName, orderNumber, via: 'customer_name' };
    }
    let reason = 'no_order_number';
    if (orderNumber && !order) reason = 'order_not_found';
    else if (order && (order.isTemporary || order.Customer_uuid === TEMP_CUSTOMER_UUID)) reason = 'temporary_order';
    else if (order) reason = 'customer_not_found';
    return { customer: null, orderNumber, reason };
  };
}

// ─── Folders and shortcuts ───────────────────────────────────────────────────

/**
 * Per-run memory of Drive state so each customer folder is listed at most
 * once, however many of their files are processed.
 */
function createContext(drive, rootId, apply) {
  return {
    drive,
    rootId,
    apply,
    rootChildren: null, // name(lower) → [folder]
    folderShortcuts: new Map(), // folderId → Map(targetId → shortcut)
    folderNames: new Map(), // customerUuid → name chosen this run
    counts: { foldersCreated: 0, foldersRenamed: 0, shortcutsCreated: 0, shortcutsRenamed: 0, shortcutsMoved: 0, alreadyThere: 0 },
  };
}

async function rootFolders(ctx) {
  if (!ctx.rootChildren) {
    ctx.rootChildren = new Map();
    if (ctx.rootId) {
      const children = await listChildren(ctx.drive, ctx.rootId, ` and mimeType = '${FOLDER_MIME}'`);
      for (const child of children) {
        const key = child.name.toLowerCase();
        ctx.rootChildren.set(key, [...(ctx.rootChildren.get(key) || []), child]);
      }
    }
  }
  return ctx.rootChildren;
}

/** "Ramesh", or "Ramesh - 98xxxxxx" when another customer already uses "Ramesh". */
async function chooseFolderName(ctx, customer) {
  const base = safeFolderName(customer.Customer_name) || 'Customer';
  const takenByOther = await DriveClientFolder.exists({
    customerUuid: { $ne: customer.Customer_uuid },
    folderName: new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
  });
  if (!takenByOther) return base;
  const mobile = safeFolderName(customer.Mobile_number);
  return mobile ? `${base} - ${mobile}` : `${base} - ${String(customer.Customer_uuid).slice(0, 8)}`;
}

/** The customer's folder in 3 Clients: reuse, adopt one made by hand, or create. */
async function ensureClientFolder(ctx, customer) {
  const { drive } = ctx;
  const saved = await DriveClientFolder.findOne({ customerUuid: customer.Customer_uuid }).lean();
  if (saved && (ctx.folderNames.has(customer.Customer_uuid) || await isCurrentClientFolder(ctx, saved.folderId))) {
    const wanted = ctx.folderNames.get(customer.Customer_uuid) || await chooseFolderName(ctx, customer);
    ctx.folderNames.set(customer.Customer_uuid, wanted);
    if (wanted !== saved.folderName) {
      if (ctx.apply) {
        await withRetry(() => drive.files.update({ fileId: saved.folderId, requestBody: { name: wanted }, fields: 'id', supportsAllDrives: true }));
        await DriveClientFolder.updateOne({ _id: saved._id }, { $set: { folderName: wanted } });
      }
      ctx.counts.foldersRenamed += 1;
    }
    return { id: saved.folderId, name: wanted };
  }

  const name = await chooseFolderName(ctx, customer);
  ctx.folderNames.set(customer.Customer_uuid, name);
  const byName = await rootFolders(ctx);
  const sameName = byName.get(name.toLowerCase()) || [];
  // A folder someone already made by hand with exactly this name is adopted,
  // unless another customer's record already points at it.
  if (sameName.length === 1 && !await DriveClientFolder.exists({ folderId: sameName[0].id })) {
    if (ctx.apply) {
      await DriveClientFolder.updateOne({ customerUuid: customer.Customer_uuid },
        { $set: { folderId: sameName[0].id, folderName: name } }, { upsert: true });
    }
    return { id: sameName[0].id, name };
  }

  ctx.counts.foldersCreated += 1;
  if (!ctx.apply) {
    const planned = `planned:${customer.Customer_uuid}`;
    byName.set(name.toLowerCase(), [{ id: planned, name }]);
    return { id: planned, name, planned: true };
  }
  const { data } = await withRetry(() => drive.files.create({
    requestBody: { name, mimeType: FOLDER_MIME, parents: [ctx.rootId] },
    fields: 'id',
    supportsAllDrives: true,
  }));
  await DriveClientFolder.updateOne({ customerUuid: customer.Customer_uuid },
    { $set: { folderId: data.id, folderName: name } }, { upsert: true });
  byName.set(name.toLowerCase(), [{ id: data.id, name }]);
  ctx.folderShortcuts.set(data.id, new Map());
  return { id: data.id, name };
}

async function shortcutsIn(ctx, folderId) {
  if (!ctx.folderShortcuts.has(folderId)) {
    const map = new Map();
    if (!String(folderId).startsWith('planned:')) {
      const children = await listChildren(ctx.drive, folderId, ` and mimeType = '${SHORTCUT_MIME}'`);
      for (const child of children) {
        const targetId = child.shortcutDetails?.targetId;
        if (!targetId) continue;
        // Two shortcuts to the same file (e.g. a confirm and a sweep at the
        // same moment): keep one, bin the other. Only a shortcut is binned,
        // never the file it points at.
        if (map.has(targetId) && ctx.apply) {
          await withRetry(() => ctx.drive.files.update({ fileId: child.id, requestBody: { trashed: true }, fields: 'id', supportsAllDrives: true }))
            .catch((err) => logger.warn({ err: err?.message }, '[client-folders] duplicate shortcut not removed'));
          continue;
        }
        map.set(targetId, child);
      }
    }
    ctx.folderShortcuts.set(folderId, map);
  }
  return ctx.folderShortcuts.get(folderId);
}

/**
 * One shortcut per 1 Month item, in the right customer's folder, under the
 * item's current name. Returns 'created' | 'renamed' | 'moved' | 'exists'.
 */
async function ensureShortcut(ctx, { item, customer, orderNumber }) {
  const { drive } = ctx;
  const folder = await ensureClientFolder(ctx, customer);
  const inFolder = await shortcutsIn(ctx, folder.id);
  const saved = await DriveClientShortcut.findOne({ targetId: item.id }).lean();
  const record = (shortcutId) => DriveClientShortcut.updateOne({ targetId: item.id }, {
    $set: {
      targetKind: item.kind === 'folder' ? 'folder' : 'file',
      shortcutId,
      clientFolderId: folder.id,
      customerUuid: customer.Customer_uuid,
      name: item.name,
      orderNumber: orderNumber || null,
    },
  }, { upsert: true });

  // Already in this customer's folder (from the DB row or found in Drive).
  const present = inFolder.get(item.id);
  if (present) {
    let outcome = 'exists';
    if (present.name !== item.name) {
      if (ctx.apply) await withRetry(() => drive.files.update({ fileId: present.id, requestBody: { name: item.name }, fields: 'id', supportsAllDrives: true }));
      present.name = item.name;
      outcome = 'renamed';
    }
    if (ctx.apply && (!saved || saved.shortcutId !== present.id || saved.name !== item.name || saved.clientFolderId !== folder.id)) {
      await record(present.id);
    }
    return outcome;
  }

  // Shortcut exists in another customer's folder: the file's customer changed.
  if (saved && saved.clientFolderId !== folder.id && await isLive(drive, saved.shortcutId)) {
    if (ctx.apply) {
      await withRetry(() => drive.files.update({
        fileId: saved.shortcutId,
        addParents: folder.id,
        removeParents: saved.clientFolderId,
        requestBody: { name: item.name },
        fields: 'id',
        supportsAllDrives: true,
      }));
      await record(saved.shortcutId);
    }
    ctx.folderShortcuts.get(saved.clientFolderId)?.delete(item.id);
    inFolder.set(item.id, { id: saved.shortcutId, name: item.name });
    return 'moved';
  }

  if (!ctx.apply) {
    inFolder.set(item.id, { id: 'planned', name: item.name });
    return 'created';
  }
  const { data } = await withRetry(() => drive.files.create({
    requestBody: {
      name: item.name,
      mimeType: SHORTCUT_MIME,
      parents: [folder.id],
      shortcutDetails: { targetId: item.id },
    },
    fields: 'id',
    supportsAllDrives: true,
  }));
  await record(data.id);
  inFolder.set(item.id, { id: data.id, name: item.name });
  return 'created';
}

const COUNT_FOR = { created: 'shortcutsCreated', renamed: 'shortcutsRenamed', moved: 'shortcutsMoved', exists: 'alreadyThere' };

async function processItems(ctx, items, report) {
  const match = await buildMatcher(items);
  for (const item of items) {
    const { customer, orderNumber, reason, via } = match(item);
    if (!customer) {
      report.unmatched += 1;
      if (report.unmatchedItems.length < REPORT_LIST_LIMIT) {
        report.unmatchedItems.push({ name: item.name, path: item.path || '', orderNumber, reason });
      }
      continue;
    }
    report.matched += 1;
    report.matchedBy[via] = (report.matchedBy[via] || 0) + 1;
    try {
      const outcome = await ensureShortcut(ctx, { item, customer, orderNumber });
      ctx.counts[COUNT_FOR[outcome]] += 1;
      if (outcome !== 'exists' && report.changes.length < REPORT_LIST_LIMIT) {
        report.changes.push({
          action: outcome,
          name: item.name,
          kind: item.kind,
          customer: ctx.folderNames.get(customer.Customer_uuid) || customer.Customer_name,
        });
      }
    } catch (err) {
      report.failed += 1;
      if (report.failures.length < REPORT_LIST_LIMIT) {
        report.failures.push({ name: item.name, customer: customer.Customer_name, error: String(err?.message || err).slice(0, 200) });
      }
      logger.warn({ file: item.name, err: err?.message }, '[client-folders] shortcut failed');
    }
  }
}

const emptyReport = () => ({
  scanned: 0,
  scannedFolders: 0,
  matched: 0,
  matchedBy: {},
  unmatched: 0,
  failed: 0,
  unmatchedItems: [],
  changes: [],
  failures: [],
});

// ─── Full sweep (one-time old data + periodic) ───────────────────────────────

let running = null;
let indexesEnsured = false;

async function ensureIndexes() {
  if (indexesEnsured) return;
  // New, empty collections: safe to index in production too (autoIndex is off).
  await Promise.all([DriveClientFolder.createIndexes(), DriveClientShortcut.createIndexes()]);
  indexesEnsured = true;
}

async function runSweep({ dryRun = true, actor = 'system' } = {}) {
  const drive = await getAuthorizedDriveClient();
  if (!process.env.DRIVE_ARCHIVE_FOLDER_ID) throw new Error('DRIVE_ARCHIVE_FOLDER_ID (the 1 Month folder) is not configured');
  if (!dryRun) await ensureIndexes();
  const root = await resolveClientsRoot(drive, { apply: !dryRun });
  const ctx = createContext(drive, root.id, !dryRun);
  const report = emptyReport();
  const { items, folders } = await scanArchive(drive, process.env.DRIVE_ARCHIVE_FOLDER_ID);
  report.scanned = items.length;
  report.scannedFolders = folders;
  await processItems(ctx, items, report);
  return {
    dryRun,
    actor,
    clientsFolder: { id: root.id, name: CLIENTS_FOLDER_NAME, created: root.created, wouldCreate: Boolean(root.wouldCreate), needsLocation: Boolean(root.needsLocation) },
    ...ctx.counts,
    ...report,
  };
}

/**
 * Starts a sweep in the background (a big 1 Month tree takes longer than an
 * HTTP request may) and records progress and the result in app_settings.
 */
async function startSweep({ dryRun = true, actor = 'system' } = {}) {
  if (running) return { started: false, message: 'A run is already in progress' };
  const startedAt = new Date();
  await saveState({ lastRun: { status: 'running', dryRun, actor, startedAt } });
  running = runSweep({ dryRun, actor })
    .then((report) => saveState({ lastRun: { status: 'done', dryRun, actor, startedAt, finishedAt: new Date(), report } }))
    .then((state) => {
      const r = state.lastRun.report;
      logger.info({ dryRun, scanned: r.scanned, matched: r.matched, unmatched: r.unmatched, created: r.shortcutsCreated, failed: r.failed }, '[client-folders] sweep finished');
    })
    .catch((err) => {
      logger.error({ err: err?.message || err }, '[client-folders] sweep failed');
      return saveState({ lastRun: { status: 'failed', dryRun, actor, startedAt, finishedAt: new Date(), error: String(err?.message || err).slice(0, 300) } });
    })
    .finally(() => { running = null; });
  return { started: true };
}

async function status() {
  const state = await getState();
  return {
    enabled: Boolean(state.enabled),
    configured: Boolean(process.env.DRIVE_ARCHIVE_FOLDER_ID),
    clientsFolderId: process.env.DRIVE_CLIENTS_FOLDER_ID || state.clientsFolderId || null,
    clientsFolderName: process.env.DRIVE_CLIENTS_FOLDER_ID ? null : state.clientsFolderName || null,
    clientsFolderFixed: Boolean(process.env.DRIVE_CLIENTS_FOLDER_ID),
    running: Boolean(running),
    lastRun: state.lastRun || null,
    lastAutoSweepAt: state.lastAutoSweepAt || null,
  };
}

// ─── New files: right after Confirm Final ────────────────────────────────────

/**
 * Adds shortcuts for one confirmed design file and its Printing order folder.
 * Best effort: never throws, does nothing until the feature is switched on.
 */
async function syncConfirmedFile({ fileId, printFolderId = null } = {}) {
  try {
    if (!fileId) return null;
    const state = await getState();
    if (!state.enabled || !process.env.DRIVE_ARCHIVE_FOLDER_ID) return null;
    const drive = await getAuthorizedDriveClient();
    await ensureIndexes();
    const root = await resolveClientsRoot(drive, { apply: true });
    const ctx = createContext(drive, root.id, true);
    const items = [];
    for (const [id, kind] of [[fileId, 'file'], [printFolderId, 'folder']]) {
      if (!id) continue;
      const { data } = await withRetry(() => drive.files.get({ fileId: id, fields: 'id,name,trashed,parents', supportsAllDrives: true }));
      // Only 1 Month items: a file still in 0 Today gets its shortcut from the
      // sweep once it reaches 1 Month, so a working copy is never linked.
      if (data && !data.trashed && await isInside(drive, data.parents, process.env.DRIVE_ARCHIVE_FOLDER_ID)) {
        items.push({ id: data.id, name: data.name, kind });
      }
    }
    const report = emptyReport();
    await processItems(ctx, items, report);
    return { ...ctx.counts, ...report };
  } catch (err) {
    logger.warn({ fileId, err: err?.message }, '[client-folders] could not add shortcut after confirm');
    return null;
  }
}

// ─── Periodic sweep ──────────────────────────────────────────────────────────

let timerStarted = false;

async function autoSweepIfDue() {
  const state = await getState();
  if (!state.enabled || running) return;
  const last = state.lastAutoSweepAt ? new Date(state.lastAutoSweepAt).getTime() : 0;
  if (Date.now() - last < SWEEP_INTERVAL_MS) return;
  await saveState({ lastAutoSweepAt: new Date() });
  await startSweep({ dryRun: false, actor: 'auto' });
}

function initClientFolderSync() {
  if (timerStarted || !process.env.DRIVE_ARCHIVE_FOLDER_ID) return;
  timerStarted = true;
  setInterval(() => {
    autoSweepIfDue().catch((err) => logger.warn({ err: err?.message }, '[client-folders] auto sweep check failed'));
  }, 60 * 60 * 1000).unref();
}

module.exports = {
  CLIENTS_FOLDER_NAME,
  initClientFolderSync,
  syncConfirmedFile,
  startSweep,
  runSweep,
  status,
  setEnabled,
  setClientsFolder,
  connectedAccountEmail,
  folderIdFromLink,
  // exported for tests
  orderNumberOf,
  customerHintOf,
  isFinalFolderName,
  isPrintingFolderName,
  scanArchive,
  buildMatcher,
};
