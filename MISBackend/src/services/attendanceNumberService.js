const Attendance = require('../repositories/attendance');
const { createSequenceAllocator } = require('./sequenceAllocator');

module.exports = createSequenceAllocator({
  counterId: 'attendance_record_number',
  model: Attendance,
  field: 'Attendance_Record_ID',
});
