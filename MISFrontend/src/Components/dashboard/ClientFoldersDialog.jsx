import { useCallback, useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
  Stack,
  Switch,
  TextField,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import axios from '../../apiClient';

const REASONS = {
  no_order_number: 'No order number in the name',
  order_not_found: 'No MIS order with this number',
  temporary_order: 'Temporary order (customer not mapped yet)',
  customer_not_found: 'Order has no known customer',
};

const ACTIONS = { created: 'New shortcut', renamed: 'Renamed', moved: 'Moved to new customer' };

const cell = { fontSize: 11, py: 0.5 };
const head = { ...cell, fontWeight: 700 };

/**
 * "3 Clients" in Google Drive: one folder per customer with shortcuts (not
 * copies) to that customer's files and Printing folders in 1 Month.
 * Preview first; Create shortcuts is also the one-time run for old data.
 */
export default function ClientFoldersDialog({ open, onClose, onSuccess }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [folderLink, setFolderLink] = useState('');
  const [savingFolder, setSavingFolder] = useState(false);
  const pollRef = useRef(null);
  const wasRunning = useRef(false);

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get('/api/drive-client-folders/status');
      const next = data.result;
      setStatus(next);
      if (wasRunning.current && !next.running && next.lastRun?.status === 'done' && !next.lastRun.dryRun) {
        const created = next.lastRun.report?.shortcutsCreated || 0;
        onSuccess(`${created} shortcut${created === 1 ? '' : 's'} added to customer folders`, created ? 'success' : 'info');
      }
      wasRunning.current = next.running;
      return next;
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Could not load status');
      return null;
    }
  }, [onSuccess]);

  useEffect(() => {
    if (!open) return undefined;
    setError('');
    load();
    pollRef.current = setInterval(() => {
      if (wasRunning.current) load();
    }, 3000);
    return () => clearInterval(pollRef.current);
  }, [open, load]);

  const run = async (dryRun) => {
    setBusy(true);
    setError('');
    try {
      await axios.post('/api/drive-client-folders/run', { dryRun });
      wasRunning.current = true;
      await load();
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Could not start');
    } finally {
      setBusy(false);
    }
  };

  const saveFolder = async () => {
    setSavingFolder(true);
    setError('');
    try {
      const { data } = await axios.put('/api/drive-client-folders/folder', { link: folderLink });
      setStatus(data.result);
      setFolderLink('');
      onSuccess(`Using "${data.result.clientsFolderName || '3 Clients'}" for customer folders`, 'success');
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Could not save the folder');
    } finally {
      setSavingFolder(false);
    }
  };

  const toggle = async (enabled) => {
    setError('');
    try {
      const { data } = await axios.put('/api/drive-client-folders/enabled', { enabled });
      setStatus(data.result);
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Could not save');
    }
  };

  const running = Boolean(status?.running);
  const last = status?.lastRun;
  const report = last?.status === 'done' ? last.report : null;

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontSize: 15, fontWeight: 700 }}>Customer folders (3 Clients)</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Makes a <strong>3 Clients</strong> folder next to <strong>1 Month</strong>, with one folder per
          customer. Each customer folder holds <strong>shortcuts</strong> to that customer&apos;s design files
          and Printing folders in 1 Month — not copies. Opening a shortcut opens the original file, it uses no
          space, and it keeps working after the file is renamed or moved. Nothing in 1 Month is changed.
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          The customer comes from MIS: the confirmed design file, else the order number at the start of the
          name, else the customer name after the number. Files of temporary orders are added once a real
          customer is mapped.
        </Typography>

        {status && !status.configured && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>The 1 Month folder (DRIVE_ARCHIVE_FOLDER_ID) is not configured on the server.</Alert>
        )}
        {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}

        <Box sx={{ mb: 1.5, p: 1, border: 1, borderColor: 'divider', borderRadius: 1 }}>
          <Typography variant="body2" sx={{ mb: 0.75 }}>
            <strong>3 Clients folder:</strong>{' '}
            {status?.clientsFolderId
              ? (
                <a href={`https://drive.google.com/drive/folders/${status.clientsFolderId}`} target="_blank" rel="noreferrer">
                  {status.clientsFolderName || 'open in Drive'}
                </a>
              )
              : 'not set up yet'}
          </Typography>
          {status && !status.clientsFolderId && (
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.75 }}>
              1. In Google Drive, create a folder named <strong>3 Clients</strong> next to 1 Month.<br />
              2. Share it as Editor with {status.driveAccount ? <strong>{status.driveAccount}</strong> : 'the Google account connected to MIS'} (skip this if that account owns it).<br />
              3. Paste its link here and press Use folder, then press Create shortcuts now.
            </Typography>
          )}
          {!status?.clientsFolderFixed && (
            <Stack direction="row" spacing={1}>
              <TextField
                size="small"
                fullWidth
                placeholder="Paste a Google Drive folder link to use it as 3 Clients"
                value={folderLink}
                onChange={(e) => setFolderLink(e.target.value)}
                inputProps={{ style: { fontSize: 12 } }}
              />
              <Button size="small" variant="outlined" onClick={saveFolder} disabled={!folderLink.trim() || savingFolder || running}>
                Use folder
              </Button>
            </Stack>
          )}
        </Box>

        <FormControlLabel
          sx={{ mb: 1 }}
          control={<Switch size="small" checked={Boolean(status?.enabled)} onChange={(e) => toggle(e.target.checked)} disabled={!status} />}
          label={
            <Typography variant="body2">
              Keep up to date automatically — after every Confirm Final / Move to Print, and a full check every 3 hours
            </Typography>
          }
        />

        <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
          <Button size="small" variant="outlined" onClick={() => run(true)} disabled={busy || running || !status?.configured}>
            Preview
          </Button>
          <Button size="small" variant="contained" onClick={() => run(false)} disabled={busy || running || !status?.configured}>
            Create shortcuts now
          </Button>
        </Stack>

        {running && (
          <Box sx={{ mb: 1.5 }}>
            <LinearProgress sx={{ height: 2, mb: 0.5 }} />
            <Typography variant="caption" color="text.secondary">
              {last?.dryRun ? 'Previewing' : 'Creating shortcuts'} — going through every folder in 1 Month. A first run over old data can take several minutes; you can close this window.
            </Typography>
          </Box>
        )}

        {last?.status === 'failed' && !running && <Alert severity="error" sx={{ mb: 1.5 }}>Last run failed: {last.error}</Alert>}

        {report && !running && (
          <>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.75 }}>
              {report.dryRun ? 'Preview' : 'Last run'} {last.actor === 'auto' ? '(automatic)' : ''} ·{' '}
              {new Date(last.finishedAt).toLocaleString()}
              {report.dryRun ? ' — nothing was changed in Drive' : ''}
            </Typography>
            <Stack direction="row" spacing={0.75} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
              <Chip size="small" label={`${report.scanned} items in 1 Month`} />
              <Chip size="small" color="success" variant="outlined" label={`${report.matched} matched to a customer`} />
              {report.clientsFolder?.wouldCreate && <Chip size="small" color="primary" label="3 Clients folder to create" />}
              {report.foldersCreated > 0 && (
                <Chip size="small" color="primary" label={`${report.foldersCreated} customer folders ${report.dryRun ? 'to create' : 'created'}`} />
              )}
              {report.shortcutsCreated > 0 && (
                <Chip size="small" color="primary" label={`${report.shortcutsCreated} shortcuts ${report.dryRun ? 'to create' : 'created'}`} />
              )}
              {report.shortcutsRenamed > 0 && <Chip size="small" color="info" variant="outlined" label={`${report.shortcutsRenamed} renamed`} />}
              {report.shortcutsMoved > 0 && <Chip size="small" color="info" variant="outlined" label={`${report.shortcutsMoved} moved`} />}
              {report.alreadyThere > 0 && <Chip size="small" variant="outlined" label={`${report.alreadyThere} already there`} />}
              {report.unmatched > 0 && <Chip size="small" color="warning" label={`${report.unmatched} without a customer`} />}
              {report.failed > 0 && <Chip size="small" color="error" label={`${report.failed} failed`} />}
            </Stack>

            {report.clientsFolder?.needsLocation && (
              <Alert severity="warning" sx={{ mb: 1.5 }}>
                Drive does not show which folder holds 1 Month to the Google account connected to MIS, so 3 Clients
                cannot be created next to it automatically. Create a folder named <strong>3 Clients</strong> in Drive
                where you want it (e.g. next to 0 Today and 1 Month), copy its link, paste it above and press
                Use folder. Then run Create shortcuts.
              </Alert>
            )}

            {report.failures?.length > 0 && (
              <Alert severity="error" sx={{ mb: 1.5 }}>
                {report.failures.slice(0, 5).map((f) => `${f.name}: ${f.error}`).join(' · ')}
              </Alert>
            )}

            {report.changes?.length > 0 && (
              <Box sx={{ mb: 1.5, maxHeight: 240, overflow: 'auto' }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell sx={head}>Customer folder</TableCell>
                      <TableCell sx={head}>Shortcut</TableCell>
                      <TableCell sx={head}>Change</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {report.changes.map((c, i) => (
                      <TableRow key={`${c.name}-${i}`}>
                        <TableCell sx={cell}>{c.customer}</TableCell>
                        <TableCell sx={cell}>{c.kind === 'folder' ? '📁 ' : ''}{c.name}</TableCell>
                        <TableCell sx={cell}>{ACTIONS[c.action] || c.action}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            )}

            {report.unmatchedItems?.length > 0 && (
              <Box sx={{ maxHeight: 200, overflow: 'auto' }}>
                <Typography variant="caption" sx={{ fontWeight: 700 }}>Not linked to a customer yet</Typography>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell sx={head}>Name</TableCell>
                      <TableCell sx={head}>Where</TableCell>
                      <TableCell sx={head}>Why</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {report.unmatchedItems.map((u, i) => (
                      <TableRow key={`${u.path}-${i}`}>
                        <TableCell sx={cell}>{u.name}</TableCell>
                        <TableCell sx={cell}>{u.path}</TableCell>
                        <TableCell sx={cell}>{REASONS[u.reason] || u.reason}</TableCell>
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
      </DialogActions>
    </Dialog>
  );
}

ClientFoldersDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  onSuccess: PropTypes.func.isRequired,
};
