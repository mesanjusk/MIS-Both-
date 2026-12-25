import { isConfirmedArchiveOrder } from '../archiveFolderStatus';
import { fetchAssignees } from '../../../services/assigneeService';

// Printing (stage 6) — its files are hidden in the Archive tab, which lists
// design files only.
export const PRINTING_STAGE_NUMBER = 6;

// ─── Helpers ──────────────────────────────────────────────────────────────────
export function alreadyPrefixedWithOrder(fileName, orderNumber) {
  if (!fileName || orderNumber == null) return false;
  return new RegExp(`^${orderNumber}[\\s\\-_]`).test(String(fileName));
}

export function pjLabel(num) {
  return `PJ-${String(num).padStart(3, '0')}`;
}

// Creation date only — deliberately not modifiedTime, which changes every
// time the file is edited or moved between stage folders and would make a
// card's date jump around instead of anchoring to when the file first
// showed up.
export function formatCreatedDate(createdTime) {
  if (!createdTime) return null;
  const d = new Date(createdTime);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

export function buildCSV(files) {
  const header = ['File Name', 'Stage', 'Order #', 'Status', 'Print Job'];
  const rows = files.map((f) => [
    f.fileName || '',
    f.stageLabel || '',
    f.orderNumber || '',
    f.matched ? 'Matched' : f.isDraft ? 'Draft' : 'Unmatched',
    f.printJobNumber != null ? pjLabel(f.printJobNumber) : '',
  ]);
  return [header, ...rows]
    .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
    .join('\n');
}

// ─── Design assignees cache (for the Assign menu — shared across every file
// row) ─── Sourced from Account Payable parties tagged with the 'design'
// capability, same as the order task-assign menu (see
// MISBackend/src/routes/Assignees.js) — not employees.
let _designAssigneesPromise = null;
function loadPayablesCached() {
  if (!_designAssigneesPromise) {
    _designAssigneesPromise = fetchAssignees()
      .then((res) => res.data?.result || [])
      .catch(() => { _designAssigneesPromise = null; return []; });
  }
  return _designAssigneesPromise;
}

/**
 * Account Payable parties tagged with a capability. Nobody tagged for that
 * stage yet → the full payable list, so the picker is never a dead end.
 */
export function loadAssigneesFor(capability) {
  return loadPayablesCached().then((list) => {
    const tagged = list.filter((a) => a.capabilities?.includes(capability));
    return tagged.length ? tagged : list;
  });
}

export function loadDesignAssigneesCached() {
  return loadPayablesCached().then((list) => list.filter((a) => a.capabilities?.includes('design')));
}

export function triggerDownload(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

export function openPrintWindow(files, tabLabel) {
  const rows = files.map((f) => `
    <tr>
      <td>${(f.fileName || '').replace(/</g, '&lt;')}</td>
      <td>${f.stageLabel || ''}</td>
      <td>${f.orderNumber || ''}</td>
      <td style="color:${f.matched ? '#2e7d32' : '#e65100'}">${f.matched ? 'Matched' : f.isDraft ? 'Draft' : 'Unmatched'}</td>
      <td>${f.printJobNumber != null ? pjLabel(f.printJobNumber) : ''}</td>
    </tr>`).join('');
  const html = `<!DOCTYPE html><html><head><title>Design Files — ${tabLabel}</title>
    <style>
      body{font-family:Arial,sans-serif;font-size:12px;margin:20px}
      h2{font-size:14px;margin-bottom:8px}
      table{border-collapse:collapse;width:100%}
      th,td{border:1px solid #ddd;padding:5px 8px;text-align:left}
      th{background:#f5f5f5;font-weight:bold}
      tr:nth-child(even){background:#fafafa}
    </style></head><body>
    <h2>Design Files — ${tabLabel} &nbsp;&nbsp; <small style="font-weight:normal;color:#888">${new Date().toLocaleString()}</small></h2>
    <table><thead><tr><th>File Name</th><th>Stage</th><th>Order #</th><th>Status</th><th>Print Job</th></tr></thead>
    <tbody>${rows}</tbody></table></body></html>`;
  const w = window.open('', '_blank');
  if (w) { w.document.write(html); w.document.close(); w.print(); }
}

// ─── List row ─────────────────────────────────────────────────────────────────
/** A file confirmed as a real MIS order — not a draft, not a temp order. */
export function isConfirmedOrder(file) {
  return isConfirmedArchiveOrder(file);
}

export function rowColors(file, checked) {
  const hasPrintJob = file.printJobNumber != null;
  const hasRealOrder = isConfirmedOrder(file);
  const isTempOrder = file.isTemporaryOrder;
  const isUnmatched = !file.matched && !file.isDraft;
  if (checked)      return { bg: 'primary.50',   bgHover: 'primary.100',   border: 'primary.main'  };
  // Confirmed orders read green first — that is the state people scan for.
  if (hasRealOrder) return { bg: '#e8f5e9',       bgHover: '#c8e6c9',       border: 'success.300'   };
  if (hasPrintJob)  return { bg: '#f3e5f5',       bgHover: '#e1bee7',       border: '#ce93d8'       };
  if (isTempOrder)  return { bg: 'warning.50',    bgHover: 'warning.100',   border: 'warning.200'   };
  if (isUnmatched)  return { bg: 'warning.50',    bgHover: 'warning.100',   border: 'warning.200'   };
  return              { bg: 'transparent',        bgHover: 'action.hover',  border: 'divider'       };
}
