const mongoose = require('mongoose');

const TaskgroupSchema=new mongoose.Schema({
    Task_group_uuid: { type: String },
    Task_group: { type: String, required: true },
    Id: { type: Number, required: true }
 })

// Indexes for task group usage
TaskgroupSchema.index({ Task_group: 1 });
TaskgroupSchema.index({ Task_group_uuid: 1 });
TaskgroupSchema.index({ Id: 1 });

const { defineLookup } = require('./lookup');
// Stored in the shared `lookups` collection. The old model was registered as
// " Taskgroup" (leading space), so its rows live in a collection literally
// named " taskgroups"; the migration script reads from that name.
const Taskgroup = defineLookup('Taskgroup', 'taskgroup', TaskgroupSchema);

module.exports = Taskgroup;
