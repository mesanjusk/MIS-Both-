const mongoose = require('mongoose');

/**
 * One collection for the operational audit trails that used to be separate
 * collections: Team Operations changes, Social Media changes and WhatsApp
 * order-command actions. Each keeps its own model (OperationsAuditLog,
 * SocialAuditLog, WhatsAppActionLog) as a Mongoose discriminator with its
 * original fields; `logKind` tells them apart and every query through a
 * model is filtered by it.
 *
 * Not merged here on purpose:
 *   - transactionaudits — the append-only financial audit stays on its own.
 *   - dashboardActivityLogs — it has a 90-day TTL index, which would also
 *     expire the audit rows if they shared a collection.
 *
 * Data is moved by scripts/migrate-collection-consolidation.js.
 */
const AuditLogSchema = new mongoose.Schema({}, {
  collection: 'audit_logs',
  discriminatorKey: 'logKind',
  timestamps: true,
});
AuditLogSchema.index({ logKind: 1, createdAt: -1 });

const AuditLog = mongoose.models.AuditLog || mongoose.model('AuditLog', AuditLogSchema);

function defineAuditLog(modelName, logKind, schema) {
  if (mongoose.models[modelName]) return mongoose.models[modelName];
  return AuditLog.discriminator(modelName, schema, logKind);
}

module.exports = { AuditLog, defineAuditLog };
