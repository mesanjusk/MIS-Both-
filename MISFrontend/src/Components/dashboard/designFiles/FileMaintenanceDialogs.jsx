import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import CleaningServicesRoundedIcon from '@mui/icons-material/CleaningServicesRounded';
import TagRoundedIcon from '@mui/icons-material/TagRounded';
import axios from '../../../apiClient';
import { triggerDownload } from './designFileUtils';

// ─── Create new design file dialog (the "+" button) ───────────────────────────
export function CreateFileDialog({ open, onClose, onSuccess }) {
  const [fileName, setFileName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (!open) { setFileName(''); setError(''); } }, [open]);

  const handleSubmit = async () => {
    if (!fileName.trim() || submitting) return;
    setSubmitting(true); setError('');
    try {
      const res = await axios.post('/api/design-files/create-file', { fileName: fileName.trim() });
      onSuccess(`Created "${res.data?.file?.name}" in New Design`, 'success');
      onClose();
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Failed to create file');
    } finally { setSubmitting(false); }
  };

  return (
    <Dialog open={open} onClose={submitting ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography fontWeight={700}>New Design File</Typography>
          <IconButton size="small" onClick={onClose} disabled={submitting}><CloseRoundedIcon fontSize="small" /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent sx={{ pt: 1 }}>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, fontSize: 12 }}>
          Copies the design template into the &quot;1 - New Design&quot; Drive folder under the name you type — it&apos;ll sync down to the local folder like any other file.
        </Typography>
        <TextField
          autoFocus fullWidth size="small" label="File name"
          value={fileName} onChange={(e) => setFileName(e.target.value)}
          disabled={submitting}
          placeholder="e.g. Rahul Visiting Card"
          onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit(); }}
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={submitting}>Cancel</Button>
        <Button variant="contained" onClick={handleSubmit} disabled={!fileName.trim() || submitting}
          startIcon={submitting ? <CircularProgress size={14} /> : <AddRoundedIcon />}
        >
          Create
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ─── Design Board panel ───────────────────────────────────────────────────────
// Groups files into BOARD_COLUMNS by their real Drive-folder stage number —
// the same grouping the Workflow board's Design parent column used to show,
// but always accurate since it's sourced directly from this scan rather than
// a separate assigned-tasks query. No "move to stage" control here: a file's
// column is decided purely by which Drive folder it's physically in, synced
// automatically (see the backend's syncOrderStagesFromFolders).


// ─── Duplicate Printing folders ───────────────────────────────────────────────
/**
 * Finds order folders that exist twice inside one Printing folder and clears
 * the empty copies. Scans first; nothing on Drive changes until Clean up, and
 * a copy with anything inside it is never touched.
 */
export function CleanupFoldersDialog({ open, onClose, onSuccess }) {
  const [report, setReport] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (!open) { setReport(null); setError(''); } }, [open]);

  const run = async (dryRun) => {
    if (dryRun) setScanning(true); else setCleaning(true);
    setError('');
    try {
      const res = await axios.post('/api/design-files/cleanup-print-folders', { dryRun });
      setReport(res.data);
      if (!dryRun) {
        const n = res.data?.stats?.trashed || 0;
        onSuccess(`${n} empty duplicate folder${n === 1 ? '' : 's'} moved to Drive trash`, n ? 'success' : 'info');
      }
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Scan failed');
    } finally { setScanning(false); setCleaning(false); }
  };

  const stats = report?.stats || {};
  const groups = report?.groups || [];
  const printingDuplicates = report?.printingDuplicates || [];
  const toTrash = groups.reduce(
    (n, g) => n + g.folders.filter((f) => f.action === 'will-trash').length, 0
  );

  const exportReport = () => {
    const head = ['Month', 'Date', 'Printing folder', 'Order', 'Folder name', 'Items inside', 'Action', 'Note'];
    const body = groups.flatMap((g) => g.folders.map((f) => [
      g.month, g.date, g.printingFolder, g.orderNumber, f.name,
      f.children ?? '', f.action, f.reason || '',
    ]));
    const csv = [head, ...body]
      .map((cols) => cols.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    triggerDownload(csv, `duplicate-folders-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv');
  };

  const actionColor = (action) => (
    action === 'keep' ? 'success.main'
      : action === 'kept-has-files' ? 'warning.main'
      : action === 'trashed' ? 'info.main'
      : action === 'failed' || action === 'skipped' ? 'error.main'
      : 'text.secondary'
  );

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontSize: 15, fontWeight: 700 }}>Duplicate Printing folders</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Looks through every date&apos;s <strong>Printing</strong> folder for an order number that has
          more than one folder. The copy holding the most files stays (ties go to the oldest), an
          empty copy is moved to the <strong>Drive trash</strong> so it can be restored, and{' '}
          <strong>a copy with anything inside it is never touched</strong> — it is listed for you to
          merge by hand.
        </Typography>

        <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} flexWrap="wrap">
          <Button
            size="small" variant="outlined" onClick={() => run(true)} disabled={scanning || cleaning}
            startIcon={scanning ? <CircularProgress size={12} /> : <CleaningServicesRoundedIcon sx={{ fontSize: '14px !important' }} />}
          >
            Scan
          </Button>
          {groups.length > 0 && (
            <Button size="small" onClick={exportReport} startIcon={<FileDownloadRoundedIcon sx={{ fontSize: '14px !important' }} />}>
              CSV
            </Button>
          )}
        </Stack>

        {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
        {(scanning || cleaning) && <LinearProgress sx={{ mb: 1.5, height: 2 }} />}

        {report && (
          <>
            <Stack direction="row" spacing={0.75} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
              <Chip size="small" label={`${stats.dates || 0} dates · ${stats.orderFolders || 0} order folders`} />
              <Chip size="small" color={stats.duplicateGroups ? 'warning' : 'success'}
                label={`${stats.duplicateGroups || 0} duplicated order${stats.duplicateGroups === 1 ? '' : 's'}`} />
              {toTrash > 0 && <Chip size="small" color="primary" label={`${toTrash} empty to remove`} />}
              {stats.trashed > 0 && <Chip size="small" color="info" label={`${stats.trashed} moved to trash`} />}
              {stats.copiesWithFiles > 0 && <Chip size="small" color="warning" variant="outlined" label={`${stats.copiesWithFiles} hold files — kept`} />}
              {stats.failed > 0 && <Chip size="small" color="error" label={`${stats.failed} failed`} />}
            </Stack>

            {printingDuplicates.length > 0 && (
              <Alert severity="warning" sx={{ mb: 1.5, fontSize: 12 }}>
                {printingDuplicates.length} date folder{printingDuplicates.length === 1 ? ' has' : 's have'} more
                than one Printing folder — left alone, merge by hand:{' '}
                {printingDuplicates.slice(0, 5).map((d) => `${d.date} (${d.folders.join(', ')})`).join(' · ')}
                {printingDuplicates.length > 5 ? ' …' : ''}
              </Alert>
            )}

            {groups.length === 0 ? (
              <Alert severity="success">No order number has a duplicate folder.</Alert>
            ) : (
              <Box sx={{ maxHeight: 340, overflowY: 'auto' }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>Date</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>Order</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>Folder</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }} align="right">Inside</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>Action</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {groups.flatMap((g) => g.folders.map((f, i) => (
                      <TableRow key={f.id}>
                        <TableCell sx={{ fontSize: 11, color: 'text.secondary' }}>{i === 0 ? g.date : ''}</TableCell>
                        <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>{i === 0 ? g.orderNumber : ''}</TableCell>
                        <TableCell sx={{ fontSize: 11 }}>{f.name}</TableCell>
                        <TableCell sx={{ fontSize: 11 }} align="right">{f.children ?? '?'}</TableCell>
                        <TableCell sx={{ fontSize: 11, color: actionColor(f.action) }}>
                          {f.action}{f.reason ? ` — ${f.reason}` : ''}
                        </TableCell>
                      </TableRow>
                    )))}
                  </TableBody>
                </Table>
              </Box>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onClose}>Close</Button>
        <Button
          size="small" variant="contained" color="warning"
          disabled={!report?.dryRun || toTrash === 0 || cleaning || scanning}
          onClick={() => run(false)}
          startIcon={cleaning ? <CircularProgress size={12} color="inherit" /> : null}
        >
          Clean up ({toTrash})
        </Button>
      </DialogActions>
    </Dialog>
  );
}


// ─── Temp orders ──────────────────────────────────────────────────────────────
/**
 * The placeholder "Temp – Design File" orders the design flow created for
 * files that had no number. Lists them with the file each came from, then
 * cancels or deletes the ones that carry nothing at all.
 *
 * An order with items, an amount or a ledger entry is never touched, and no
 * Drive file is renamed, moved or removed by any of this.
 */
export function TempOrdersDialog({ open, onClose, onSuccess }) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => { if (!open) { setReport(null); setError(''); } }, [open]);

  const run = async (action) => {
    if (action === 'preview') setLoading(true); else setBusy(action);
    setError('');
    try {
      const res = await axios.post('/api/design-files/temp-orders', { action });
      setReport(res.data);
      if (action !== 'preview') {
        const n = action === 'cancel' ? res.data?.summary?.cancelled : res.data?.summary?.deleted;
        onSuccess(`${n || 0} temp order${n === 1 ? '' : 's'} ${action === 'cancel' ? 'cancelled' : 'deleted'}`, (n ? 'success' : 'info'));
      }
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Failed');
    } finally { setLoading(false); setBusy(''); }
  };

  const summary = report?.summary || {};
  const orders = report?.orders || [];
  const clearable = orders.filter((o) => o.action === 'will-clear');
  const kept = orders.filter((o) => o.action === 'kept');

  const exportReport = () => {
    const head = ['Order', 'Stage', 'From file', 'Items', 'Amount', 'Ledger entries', 'Action', 'Reason'];
    const body = orders.map((o) => [
      o.orderNumber, o.stage, o.sourceFile || '', o.itemCount, o.amount, o.ledgerEntries,
      o.action, o.reason || '',
    ]);
    const csv = [head, ...body]
      .map((cols) => cols.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    triggerDownload(csv, `temp-orders-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv');
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontSize: 15, fontWeight: 700 }}>Temp orders</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Placeholder orders created for a design file that had no order number — they show on the
          board as <strong>Temp – Design File</strong>. Only an order carrying <strong>nothing</strong>{' '}
          (no items, no amount, no ledger entry) can be cleared; anything with real work on it is
          listed and left alone. <strong>No Drive file is renamed, moved or deleted by this.</strong>
        </Typography>

        <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} flexWrap="wrap">
          <Button
            size="small" variant="outlined" onClick={() => run('preview')} disabled={loading || !!busy}
            startIcon={loading ? <CircularProgress size={12} /> : null}
          >
            Scan
          </Button>
          {orders.length > 0 && (
            <Button size="small" onClick={exportReport} startIcon={<FileDownloadRoundedIcon sx={{ fontSize: '14px !important' }} />}>
              CSV
            </Button>
          )}
        </Stack>

        {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
        {(loading || busy) && <LinearProgress sx={{ mb: 1.5, height: 2 }} />}

        {report && (
          <>
            <Stack direction="row" spacing={0.75} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
              <Chip size="small" label={`${summary.total || 0} temp orders`} />
              {clearable.length > 0 && <Chip size="small" color="primary" label={`${clearable.length} empty`} />}
              {kept.length > 0 && <Chip size="small" color="warning" variant="outlined" label={`${kept.length} hold work — kept`} />}
              {summary.cancelled > 0 && <Chip size="small" color="info" label={`${summary.cancelled} cancelled`} />}
              {summary.deleted > 0 && <Chip size="small" color="error" label={`${summary.deleted} deleted`} />}
              {summary['already-cancelled'] > 0 && <Chip size="small" variant="outlined" label={`${summary['already-cancelled']} already cancelled`} />}
            </Stack>

            {orders.length === 0 ? (
              <Alert severity="success">No temp orders at all.</Alert>
            ) : (
              <Box sx={{ maxHeight: 340, overflowY: 'auto' }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>Order</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>Stage</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>From file</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }} align="right">Amount</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>Action</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {orders.slice(0, 400).map((o) => (
                      <TableRow key={o.orderUuid}>
                        <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>#{o.orderNumber}</TableCell>
                        <TableCell sx={{ fontSize: 11, color: 'text.secondary' }}>{o.stage}</TableCell>
                        <TableCell sx={{ fontSize: 11 }}>{o.sourceFile || '—'}</TableCell>
                        <TableCell sx={{ fontSize: 11 }} align="right">{o.amount ? `₹${o.amount}` : '—'}</TableCell>
                        <TableCell sx={{ fontSize: 11, color: o.action === 'kept' ? 'warning.main' : o.action === 'failed' ? 'error.main' : 'text.secondary' }}>
                          {o.action}{o.reason ? ` — ${o.reason}` : ''}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onClose}>Close</Button>
        <Button
          size="small" variant="outlined" color="warning"
          disabled={!clearable.length || !!busy || loading}
          onClick={() => run('cancel')}
        >
          Cancel {clearable.length || ''}
        </Button>
        <Button
          size="small" variant="contained" color="error"
          disabled={!clearable.length || !!busy || loading}
          onClick={() => run('delete')}
        >
          Delete {clearable.length || ''}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ─── Renumber design files ────────────────────────────────────────────────────
/**
 * Renumbers the archive's Final files to "<orderNumber> - <name>" and creates
 * a folder of the same number in that date's Printing folder. Always previews
 * first (server-side dry run) — nothing in Drive changes until Apply.
 */
export function RenumberDialog({ open, onClose, onSuccess }) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) { setReport(null); setError(''); }
  }, [open]);

  const run = async (dryRun) => {
    if (dryRun) setLoading(true); else setApplying(true);
    setError('');
    try {
      const res = await axios.post('/api/design-files/renumber', { dryRun });
      setReport(res.data);
      if (!dryRun) {
        const renamed = res.data?.summary?.renamed || 0;
        const folders = res.data?.summary?.folders?.created || 0;
        onSuccess(
          `${renamed} file${renamed === 1 ? '' : 's'} renumbered · ${folders} Printing folder${folders === 1 ? '' : 's'} created`,
          renamed || folders ? 'success' : 'info'
        );
      }
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Renumber failed');
    } finally {
      setLoading(false); setApplying(false);
    }
  };

  const summary = report?.summary || {};
  const folderCounts = summary.folders || {};
  const rows = report?.files || [];
  const pendingRenames = rows.filter((r) => r.status === 'pending');
  const pendingFolders = rows.filter((r) => r.folderStatus === 'pending');
  const failed = rows.filter((r) => r.status === 'failed' || r.folderStatus === 'failed');
  const noOrder = rows.filter((r) => r.status === 'no-order');
  const todo = pendingRenames.length
    + noOrder.length
    + new Set(pendingFolders.map((r) => r.orderNumber)).size;
  const visible = [...new Map(
    [...failed, ...pendingRenames, ...noOrder, ...pendingFolders].map((r) => [r.fileId, r])
  ).values()];

  const exportReport = () => {
    const head = ['Type', 'Rename', 'Folder', 'Printing folder', 'Order', 'Location', 'Current name', 'New name', 'Error'];
    const body = rows.map((r) => [
      r.kind || 'file', r.status, r.folderStatus || '', r.folderName || '', r.orderNumber ?? '',
      r.location || '', r.fileName || '', r.newName || '', r.error || r.folderError || '',
    ]);
    const csv = [head, ...body]
      .map((cols) => cols.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    triggerDownload(csv, `design-renumber-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv');
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontSize: 15, fontWeight: 700 }}>Renumber Final files</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Goes through every <strong>Final</strong> folder in the archive, renames what sits{' '}
          <strong>directly</strong> in it to <strong>&lt;order number&gt; - &lt;name&gt;</strong>, and
          creates that order&apos;s folder in the <strong>Printing</strong> folder of the same date, named{' '}
          <strong>&lt;order number&gt; &lt;assignee&gt; - &lt;customer&gt;</strong>. A job folder inside Final is renamed as a folder — the working files inside it
          (photos, name lists, scans) are never touched.
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          e.g. <code>04 April 2026 / 01.04.2026 / Final / 153 - ….cdr</code> →{' '}
          <code>04 April 2026 / 01.04.2026 / Printing / 153</code>. A file with no order at all
          gets a new temporary order (dated from its own date folder) so it can be numbered too.
          Printing files and the daily folders are never touched, and no file is ever deleted —
          this only renames and creates folders.
        </Typography>

        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap">
          <Button
            size="small" variant="outlined" onClick={() => run(true)} disabled={loading || applying}
            startIcon={loading ? <CircularProgress size={12} /> : <TagRoundedIcon sx={{ fontSize: '14px !important' }} />}
          >
            Preview
          </Button>
          {rows.length > 0 && (
            <Button size="small" onClick={exportReport} startIcon={<FileDownloadRoundedIcon sx={{ fontSize: '14px !important' }} />}>
              CSV
            </Button>
          )}
        </Stack>

        {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
        {(loading || applying) && <LinearProgress sx={{ mb: 1.5, height: 2 }} />}

        {report && (
          <>
            <Stack direction="row" spacing={0.75} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
              <Chip size="small" label={`${summary.total || 0} Final files`} />
              {summary.pending > 0 && <Chip size="small" color="primary" label={`${summary.pending} to rename`} />}
              {summary.renamed > 0 && <Chip size="small" color="success" label={`${summary.renamed} renamed`} />}
              {summary['already-ok'] > 0 && <Chip size="small" variant="outlined" label={`${summary['already-ok']} already numbered`} />}
              {summary['no-order'] > 0 && (
                <Chip size="small" color="warning" label={`${summary['no-order']} need a new order`} />
              )}
              {summary.staleNumbers > 0 && (
                <Chip size="small" color="warning" variant="outlined"
                  label={`${summary.staleNumbers} carry a number with no order`} />
              )}
              {summary.ordersCreated > 0 && (
                <Chip size="small" color="success" label={`${summary.ordersCreated} orders created`} />
              )}
              {summary.jobFolders > 0 && (
                <Chip size="small" variant="outlined" label={`${summary.jobFolders} job folders`} />
              )}
              {folderCounts.pending > 0 && <Chip size="small" color="primary" variant="outlined" label={`${new Set(pendingFolders.map((r) => r.orderNumber)).size} folders to create`} />}
              {folderCounts.created > 0 && <Chip size="small" color="success" variant="outlined" label={`${folderCounts.created} folders created`} />}
              {folderCounts.renamed > 0 && <Chip size="small" color="info" variant="outlined" label={`${folderCounts.renamed} folders renamed`} />}
              {folderCounts.exists > 0 && <Chip size="small" variant="outlined" label={`${folderCounts.exists} folders already there`} />}
              {(summary.failed > 0 || folderCounts.failed > 0) && (
                <Chip size="small" color="error" label={`${(summary.failed || 0) + (folderCounts.failed || 0)} failed`} />
              )}
            </Stack>

            {/* What was actually walked — one row per month folder, so a
                month or a date folder that was missed is visible at a glance. */}
            {report.scan?.months?.length > 0 && (
              <Box sx={{ mb: 1.5 }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>Month folder</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }} align="right">Dates</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }} align="right">Final folders</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }} align="right">Files</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {report.scan.months.map((m) => (
                      <TableRow key={m.name}>
                        <TableCell sx={{ fontSize: 11 }}>
                          {m.name}
                          {/* When a month yields nothing, show what its child
                              folders are actually called — that is usually the
                              whole explanation. */}
                          {m.finalFolders === 0 && m.sampleFolders?.length > 0 && (
                            <Typography variant="caption" sx={{ display: 'block', color: 'warning.main', fontSize: 10 }}>
                              contains: {m.sampleFolders.join(', ')}
                              {m.dateFolders > m.sampleFolders.length ? ' …' : ''}
                            </Typography>
                          )}
                          {m.emptyDates?.length > 0 && (
                            <Typography variant="caption" sx={{ display: 'block', color: 'text.disabled', fontSize: 10 }}>
                              empty Final: {m.emptyDates.slice(0, 10).join(', ')}
                              {m.emptyDates.length > 10 ? ` … (+${m.emptyDates.length - 10})` : ''}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell sx={{ fontSize: 11 }} align="right">{m.dateFolders}</TableCell>
                        <TableCell sx={{ fontSize: 11, color: m.finalFolders === 0 ? 'warning.main' : 'inherit' }} align="right">{m.finalFolders}</TableCell>
                        <TableCell sx={{ fontSize: 11, fontWeight: 700 }} align="right">{m.files}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {report.scan.datesWithoutFinal?.length > 0 && (
                  <Alert severity="warning" sx={{ mt: 1, fontSize: 11, py: 0.25 }}>
                    {report.scan.datesWithoutFinal.length} date folder
                    {report.scan.datesWithoutFinal.length === 1 ? '' : 's'} have no Final folder:{' '}
                    {report.scan.datesWithoutFinal.slice(0, 8).join(', ')}
                    {report.scan.datesWithoutFinal.length > 8 ? ' …' : ''}
                  </Alert>
                )}
              </Box>
            )}

            {visible.length > 0 && (
              <Box sx={{ maxHeight: 320, overflowY: 'auto' }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>Date folder</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>Current name</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>New name</TableCell>
                      <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>Printing folder</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {visible.slice(0, 200).map((r) => (
                      <TableRow key={r.fileId}>
                        <TableCell sx={{ fontSize: 11, color: 'text.secondary' }}>{r.dateFolderName}</TableCell>
                        <TableCell sx={{ fontSize: 11 }}>
                          {r.kind === 'folder' && (
                            <FolderOpenRoundedIcon sx={{ fontSize: 12, mr: 0.4, verticalAlign: 'middle', color: 'warning.main' }} />
                          )}
                          {r.fileName}
                        </TableCell>
                        <TableCell sx={{ fontSize: 11, color: r.status === 'failed' ? 'error.main' : 'success.main' }}>
                          {r.status === 'failed' ? (r.error || 'Rename failed')
                            : r.status === 'no-order'
                              ? (r.staleNumber ? `#${r.staleValue} no longer exists — new number` : 'new order number')
                            : r.status === 'pending' || r.status === 'renamed' ? r.newName : '—'}
                        </TableCell>
                        <TableCell sx={{ fontSize: 11, color: r.folderStatus === 'failed' ? 'error.main' : 'text.secondary' }}>
                          {r.folderStatus === 'failed' ? (r.folderError || 'Failed')
                            : r.folderStatus === 'exists' ? 'already there'
                            : r.folderName ? `Printing/${r.folderName}`
                            : r.orderNumber != null ? `Printing/${r.orderNumber}` : '—'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {visible.length > 200 && (
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', p: 1 }}>
                    Showing first 200 — download the CSV for the full list.
                  </Typography>
                )}
              </Box>
            )}

            {report.dryRun && todo === 0 && !error && (
              <Alert severity="success">
                Nothing to do — every Final file is numbered and has its Printing folder.
              </Alert>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onClose}>Close</Button>
        <Button
          size="small" variant="contained" color="warning"
          disabled={!report?.dryRun || todo === 0 || applying || loading}
          onClick={() => run(false)}
          startIcon={applying ? <CircularProgress size={12} color="inherit" /> : null}
        >
          Apply ({todo})
        </Button>
      </DialogActions>
    </Dialog>
  );
}
