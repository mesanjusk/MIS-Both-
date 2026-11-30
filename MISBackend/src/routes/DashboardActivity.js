const express = require('express');
const mongoose = require('mongoose');
const { requireAuth } = require('../middleware/auth');
const { requireAdminOrOwner } = require('../middleware/authorize');
const Activity = require('../repositories/dashboardActivityLog');
const { PAGES } = require('../constants/frontendPages');
const router = express.Router();
const allowedPages = new Set(PAGES.map((p) => p.path));
router.use(requireAuth);

router.post('/page', (req, res) => {
  const page = req.body?.page;
  if (typeof page !== 'string' || !allowedPages.has(page) || ['/', '/login', '/register', '/invoice/:shareToken', '/upi/collect/:transactionRef'].includes(page)) {
    return res.status(400).json({ success: false });
  }
  req.auditPage = page;
  return res.status(204).end();
});

router.post('/logout', (req, res) => {
  req.auditLogout = true;
  return res.status(204).end();
});

const escapeRegex = (s) => s.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
router.get('/', requireAdminOrOwner, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    const filter = {};
    for (const [field, key] of [['actorName', 'user'], ['module', 'module']]) {
      const value = req.query[key];
      if (typeof value === 'string' && value.trim()) filter[field] = { $regex: escapeRegex(value.trim().slice(0, 100)), $options: 'i' };
    }
    if (['GET','POST','PUT','PATCH','DELETE','LOGIN','LOGOUT','PAGE','HEAD'].includes(req.query.method)) filter.method = req.query.method;
    if (['success','failed','aborted'].includes(req.query.outcome)) filter.outcome = req.query.outcome;
    const from = typeof req.query.from === 'string' ? new Date(req.query.from) : new Date(Date.now() - 7 * 86400000);
    const to = typeof req.query.to === 'string' ? new Date(req.query.to) : new Date();
    if (!Number.isFinite(+from) || !Number.isFinite(+to) || +to < +from || +to - +from > 91 * 86400000) return res.status(400).json({ success: false, message: 'Select a valid range up to 90 days.' });
    filter.createdAt = { $gte: from, $lte: to };
    const limit = 100;
    if (req.query.cursor) {
      if (typeof req.query.cursor !== 'string' || !/^[a-f0-9]{24}$/i.test(req.query.cursor)) return res.status(400).json({ success: false, message: 'Invalid cursor' });
      const previous = await Activity.findById(req.query.cursor).select('createdAt').lean();
      if (!previous) return res.status(400).json({ success: false, message: 'Cursor expired; refresh the log.' });
      filter.$or = [{ createdAt: { $lt: previous.createdAt } }, { createdAt: previous.createdAt, _id: { $lt: new mongoose.Types.ObjectId(req.query.cursor) } }];
    }
    const rows = await Activity.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
    const result = rows.slice(0, limit);
    return res.json({ success: true, result, nextCursor: rows.length > limit ? String(result[result.length - 1]._id) : null });
  } catch (error) { return next(error); }
});
module.exports = router;
