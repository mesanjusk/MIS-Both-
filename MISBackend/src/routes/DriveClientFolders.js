/**
 * DriveClientFolders.js  —  /api/drive-client-folders  (admin)
 *
 * The "3 Clients" Drive folder: one folder per customer with shortcuts to
 * their files in 1 Month. See services/driveClientFolderService.js.
 *
 *   GET  /status          — on/off, 3 Clients folder, last run and its report
 *   POST /run  {dryRun}   — start a full run in the background; dryRun
 *                           (default true) only reports what would change.
 *                           A real run is also the one-time run for old data.
 *   PUT  /folder  {link}  — use this Drive folder as "3 Clients" (paste its link)
 *   PUT  /enabled {enabled} — switch the automatic part on or off (shortcuts
 *                           after Confirm Final + a sweep every 3 hours)
 */

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/authorize');
const ClientFolders = require('../services/driveClientFolderService');
const logger = require('../utils/logger');

router.use(requireAuth, requireAdmin);

router.get('/status', async (_req, res) => {
  try {
    const [result, driveAccount] = await Promise.all([ClientFolders.status(), ClientFolders.connectedAccountEmail()]);
    res.json({ success: true, result: { ...result, driveAccount } });
  } catch (err) {
    logger.error({ err: err?.message }, 'client-folders status failed');
    res.status(500).json({ success: false, message: 'Could not load client folder status' });
  }
});

router.post('/run', async (req, res) => {
  try {
    if (!process.env.DRIVE_ARCHIVE_FOLDER_ID) {
      return res.status(400).json({ success: false, message: 'DRIVE_ARCHIVE_FOLDER_ID (the 1 Month folder) is not configured' });
    }
    const dryRun = req.body?.dryRun !== false;
    const actor = req.user?.userName || req.user?.User_name || 'admin';
    const result = await ClientFolders.startSweep({ dryRun, actor });
    if (!result.started) return res.status(409).json({ success: false, message: result.message });
    return res.status(202).json({ success: true, dryRun });
  } catch (err) {
    logger.error({ err: err?.message }, 'client-folders run failed to start');
    return res.status(500).json({ success: false, message: err?.message || 'Could not start' });
  }
});

router.put('/folder', async (req, res) => {
  try {
    await ClientFolders.setClientsFolder(req.body?.link);
    res.json({ success: true, result: await ClientFolders.status() });
  } catch (err) {
    if (err.statusCode !== 400) logger.error({ err: err?.message }, 'client-folders set folder failed');
    res.status(err.statusCode || 500).json({ success: false, message: err?.message || 'Could not save the folder' });
  }
});

router.put('/enabled', async (req, res) => {
  try {
    await ClientFolders.setEnabled(req.body?.enabled === true);
    res.json({ success: true, result: await ClientFolders.status() });
  } catch (err) {
    logger.error({ err: err?.message }, 'client-folders toggle failed');
    res.status(500).json({ success: false, message: 'Could not save the setting' });
  }
});

module.exports = router;
