const Activity = require('../repositories/dashboardActivityLog');
const logger = require('../utils/logger');

// Only static mount prefixes from the application are accepted. Never store
// raw paths, URL parameters, query strings, headers, request or response bodies.
const modules = new Set('users usergroup customers customergroup mobile-visibility tasks taskgroup items itemgroup rate-cards priority orders enquiry payment_mode transaction attendance vendors assignees note usertasks orders-migrate paymentfollowup dashboard whatsapp whatsapp-action-log contacts calllogs leads upi business-control business-profile network-files sanjusk web-orders public-invoices workflow-audit admin workflow-templates purchaseorder scheduler stock diary bank-statement accounts sop operations office-ai google-drive gmail design-files drive-folder-report reports api-usage social activity-log chat flow'.split(' '));
function activityEntry(req, status, durationMs, aborted = false) {
  const raw = String(req.originalUrl || '').split('?')[0];
  const match = /^\/api\/([^/]+)(?:\/|$)/i.exec(raw);
  if (!match || req.method === 'OPTIONS') return null;
  const module = modules.has(match[1].toLowerCase()) ? match[1].toLowerCase() : 'other';
  const login = /^\/api\/users\/login\/?$/i.test(raw) && req.method === 'POST';
  if (!req.user?.id && !login) return null;
  const template = typeof req.route?.path === 'string' ? req.route.path : '';
  // Express route templates come from server code; never interpolate params.
  const staticBase = '/api/' + module;
  const route = template.startsWith('/api/') ? template : staticBase + (template === '/' ? '' : template.startsWith('/') ? template : '');
  return {
    actorId: String(req.user?.id || ''),
    actorName: String(req.user?.userName || ''),
    actorRole: String(req.user?.userGroup || ''),
    method: req.auditPage ? 'PAGE' : req.auditLogout ? 'LOGOUT' : login ? 'LOGIN' : req.method,
    route: req.auditPage || (login ? '/api/users/login' : route),
    module: req.auditPage ? 'page' : module,
    status, durationMs,
    outcome: aborted ? 'aborted' : status >= 400 || (login && req.auditLogin !== 'success') ? 'failed' : 'success',
    createdAt: new Date(),
  };
}

let pending = 0;
function dashboardActivityMiddleware(req, res, next) {
  const start = process.hrtime.bigint();
  let recorded = false;
  function record(aborted) {
    if (recorded) return;
    recorded = true;
    try {
      const entry = activityEntry(req, aborted ? 499 : res.statusCode, Math.round(Number(process.hrtime.bigint() - start) / 1e6), aborted);
      if (!entry) return;
      // Bound outstanding writes during a DB outage; do not block business requests.
      if (pending >= 200) {
        logger.warn('dashboard activity write backlog full; event skipped');
        return;
      }
      pending++;
      Promise.resolve().then(() => Activity.create(entry))
        .catch(() => logger.warn('dashboard activity log write failed'))
        .finally(() => { pending--; });
    } catch {
      logger.warn('dashboard activity record failed');
    }
  }
  res.once('finish', () => record(false));
  res.once('close', () => record(!res.writableFinished));
  next();
}
module.exports = { dashboardActivityMiddleware, activityEntry };
