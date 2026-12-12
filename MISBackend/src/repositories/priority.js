const mongoose = require('mongoose');

const PrioritySchema=new mongoose.Schema({
    Priority_uuid: { type: String },
    Priority_name: { type: String, required: true }
 })

// Index for quick retrieval
PrioritySchema.index({ Priority_name: 1 });
PrioritySchema.index({ Priority_uuid: 1 });

 const { defineLookup } = require('./lookup');
// Stored in the shared `lookups` collection (was `priorities`).
 const Priority = defineLookup('Priority', 'priority', PrioritySchema);

module.exports = Priority;
