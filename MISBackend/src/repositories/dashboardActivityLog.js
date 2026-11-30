const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  actorId: { type: String, default: '' },
  actorName: { type: String, default: '' },
  actorRole: { type: String, default: '' },
  method: { type: String, required: true },
  route: { type: String, required: true },
  module: { type: String, required: true },
  status: { type: Number, required: true },
  outcome: { type: String, enum: ['success', 'failed', 'aborted'], required: true },
  durationMs: Number,
  createdAt: { type: Date, default: Date.now, required: true },
}, { collection: 'dashboardActivityLogs', versionKey: false });

// Operational history, not the permanent financial ledger. No raw payloads.
schema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });
schema.index({ createdAt: -1, _id: -1 });
schema.index({ actorId: 1, createdAt: -1 });
module.exports = mongoose.model('DashboardActivityLog', schema);
