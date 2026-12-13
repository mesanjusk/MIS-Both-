/** Parse "DD.MM.YYYY" from a notes string into a UTC midnight Date. */
function parseDateFromNotes(notes = '') {
  const m = String(notes).match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (!m) return null;
  const d = new Date(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

module.exports = { parseDateFromNotes };
