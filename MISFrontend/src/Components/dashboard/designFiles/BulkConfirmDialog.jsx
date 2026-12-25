import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, IconButton, LinearProgress, MenuItem, Paper, Stack, TextField, Tooltip, Typography, createFilterOptions,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import axios from '../../../apiClient';
import { fetchAssignees } from '../../../services/assigneeService';
import { STAGE_TO_CAPABILITY } from '../../../constants/orderStages';
import { loadConfirmOptions } from '../confirmOrderOptionsCache';
import { buildRow, rowPayload, rowProblem } from './bulkConfirmRows';

// Thousands of customers in up to 25 pickers: draw only the first matches.
const firstMatches = createFilterOptions({ limit: 60 });
const customerLabel = (c) => `${c.Customer_name}${c.Mobile ? ` — ${c.Mobile}` : ''}`;
const money = (value) => `₹${Number(value || 0).toLocaleString('en-IN')}`;

/** Confirms several archive files as MIS orders, one after another. */
export default function BulkConfirmDialog({ files, cacheScope = 'current-user', onConfirmed, onClose }) {
  const [rows, setRows] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [items, setItems] = useState([]);
  const [assignees, setAssignees] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [progress, setProgress] = useState(null);

  useEffect(() => {
    let active = true;
    // Same lists (and the same cache) as the single confirm window.
    Promise.all([
      loadConfirmOptions(cacheScope, 'customers', () =>
        axios.get('/api/customers/GetCustomerList').then((res) => res.data?.result || [])),
      loadConfirmOptions(cacheScope, 'items', () =>
        axios.get('/api/items/GetItemList').then((res) => res.data?.result || [])),
      loadConfirmOptions(cacheScope, 'assignees', () =>
        fetchAssignees().then((res) => (res.data?.result || []).filter((a) => a.type === 'payable'))
          .catch(() => [])),
    ]).then(([customerRows, itemRows, assigneeRows]) => {
      if (!active) return;
      setCustomers(customerRows);
      setItems(itemRows);
      const capability = STAGE_TO_CAPABILITY.print;
      const printers = assigneeRows.filter((a) => a.capabilities?.includes(capability));
      setAssignees(printers.length ? printers : assigneeRows);
      setRows(files.map((file) => buildRow(file, customerRows)));
    }).catch((err) => {
      if (active) setLoadError(err?.response?.data?.message || 'Could not load customers and items. Close and try again.');
    });
    return () => { active = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- the files are fixed while the window is open

  const itemNames = useMemo(() => [...new Set(items.map((i) => String(i.Item_name || '').trim()).filter(Boolean))], [items]);
  const itemNameSet = useMemo(() => new Set(itemNames.map((name) => name.toLowerCase())), [itemNames]);

  const list = rows || [];
  const patch = (fileId, change) =>
    setRows((prev) => prev.map((row) => (row.file.fileId === fileId ? { ...row, ...change } : row)));
  const edit = (fileId, change) => patch(fileId, { ...change, status: 'edit', message: '' });

  const busy = Boolean(progress);
  const done = list.filter((row) => row.status === 'done');
  const ready = list.filter((row) => row.status !== 'done' && !rowProblem(row, itemNameSet, list));
  const total = ready.reduce((sum, row) => sum + (row.rate !== '' ? Number(row.qty) * Number(row.rate) : 0), 0);

  const confirmReady = async () => {
    const queue = ready;
    setProgress({ at: 0, of: queue.length });
    // One at a time: each confirm takes an order number, renames a Drive file
    // and may post a bill. A row that fails stays here; the rest carry on.
    for (let i = 0; i < queue.length; i += 1) {
      const row = queue[i];
      const { fileId, fileName } = row.file;
      setProgress({ at: i + 1, of: queue.length });
      patch(fileId, { status: 'sending', message: '' });
      try {
        const { data } = await axios.post('/api/design-files/confirm-final', rowPayload(row));
        const notes = [
          `Order #${data.orderNumber} confirmed`,
          data.invoicePosted ? `bill ${money(data.itemsTotal)} posted` : '',
          Number(data.itemsTotal) > 0 && !data.invoicePosted ? 'BILL NOT POSTED — tell Accounts' : '',
          data.renamed ? '' : 'file could not be renamed',
          data.printFolderName ? `Printing/${data.printFolderName}` : 'Printing folder not made',
        ].filter(Boolean);
        patch(fileId, { status: 'done', message: notes.join(' · ') });
        onConfirmed({
          fileId,
          orderNumber: data.orderNumber,
          orderUuid: data.orderUuid,
          newName: data.renamed ? data.newName : fileName,
          stage: data.stage || 'print',
          customerName: row.customer.Customer_name,
        });
      } catch (err) {
        patch(fileId, {
          status: 'failed',
          message: err?.response?.data?.message
            || 'No answer from the server. It may have been confirmed: close this window and press Refresh to check.',
        });
      }
    }
    setProgress(null);
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="lg" fullWidth>
      <DialogTitle>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography fontWeight={700}>Confirm {files.length} files together</Typography>
          <IconButton size="small" aria-label="Close" onClick={onClose} disabled={busy}><CloseRoundedIcon fontSize="small" /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent>
        {loadError && <Alert severity="error">{loadError}</Alert>}
        {!rows && !loadError && <Stack alignItems="center" sx={{ py: 5 }}><CircularProgress size={26} /></Stack>}
        {rows && (
          <Stack spacing={1}>
            <Typography variant="body2" color="text.secondary">
              Check the customer and item in each row. Enter a rate only if you want the bill posted now;
              leave it empty to bill later. Close the files in CorelDRAW first.
            </Typography>
            <TextField select size="small" label="Assign all to" value="" disabled={busy} sx={{ width: { xs: '100%', sm: 240 } }}
              onChange={(event) => {
                const { value } = event.target;
                setRows((prev) => prev.map((row) => (row.status === 'done' ? row : { ...row, assigneeId: value === 'none' ? '' : value })));
              }}>
              <MenuItem value="none"><em>Unassigned</em></MenuItem>
              {assignees.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
            </TextField>

            {rows.map((row) => {
              const { file } = row;
              const problem = rowProblem(row, itemNameSet, rows);
              const locked = busy || row.status === 'done';
              return (
                <Paper key={file.fileId} variant="outlined" data-testid={`bulk-row-${file.fileId}`}
                  sx={{ p: 1.25, borderRadius: 2, borderColor: row.status === 'done' ? 'success.light' : row.status === 'failed' ? 'error.light' : 'divider' }}>
                  <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                    <Typography variant="body2" fontWeight={700} sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                      {file.fileName}
                      <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                        {file.archiveDate} · {file.orderUuid ? `Order #${file.orderNumber}` : 'will get a new order number'}
                      </Typography>
                    </Typography>
                    {row.status === 'sending' && <CircularProgress size={16} />}
                    {!locked && (
                      <Tooltip title="Remove from this list">
                        <IconButton size="small" aria-label={`Remove ${file.fileName}`}
                          onClick={() => setRows((prev) => prev.filter((other) => other.file.fileId !== file.fileId))}>
                          <CloseRoundedIcon sx={{ fontSize: 16 }} />
                        </IconButton>
                      </Tooltip>
                    )}
                  </Stack>
                  {row.status !== 'done' && (
                    <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', md: '2.2fr 2fr 80px 90px 1.3fr' } }}>
                      <Autocomplete size="small" options={customers} value={row.customer} disabled={locked}
                        sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}
                        filterOptions={firstMatches} getOptionLabel={customerLabel}
                        getOptionKey={(c) => c.Customer_uuid}
                        isOptionEqualToValue={(a, b) => a.Customer_uuid === b.Customer_uuid}
                        onChange={(_, customer) => edit(file.fileId, { customer, suggested: false })}
                        renderInput={(params) => (
                          <TextField {...params} label="Customer *" color={row.suggested ? 'warning' : undefined} focused={row.suggested || undefined}
                            helperText={row.suggested ? 'Suggested from the file, please check' : ''} />
                        )} />
                      <Autocomplete size="small" freeSolo options={itemNames} inputValue={row.item} disabled={locked}
                        sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}
                        filterOptions={firstMatches}
                        onInputChange={(_, item, reason) => { if (reason !== 'reset' || item) edit(file.fileId, { item }); }}
                        renderInput={(params) => <TextField {...params} label="Item *" />} />
                      <TextField size="small" label="Qty" type="number" value={row.qty} disabled={locked}
                        onChange={(event) => edit(file.fileId, { qty: event.target.value })} />
                      <TextField size="small" label="Rate ₹" type="number" value={row.rate} disabled={locked}
                        onChange={(event) => edit(file.fileId, { rate: event.target.value })} />
                      <TextField select size="small" label="Assign to" value={row.assigneeId} disabled={locked}
                        sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}
                        onChange={(event) => edit(file.fileId, { assigneeId: event.target.value })}>
                        <MenuItem value=""><em>Unassigned</em></MenuItem>
                        {assignees.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
                      </TextField>
                    </Box>
                  )}
                  {row.message && (
                    <Alert severity={row.status === 'done' ? 'success' : 'error'} sx={{ mt: 1, py: 0 }}>{row.message}</Alert>
                  )}
                  {!row.message && problem && (
                    <Typography variant="caption" color="warning.dark">{problem}</Typography>
                  )}
                </Paper>
              );
            })}
          </Stack>
        )}
      </DialogContent>
      {busy && <LinearProgress variant="determinate" value={((progress.at - 1) / progress.of) * 100} />}
      <DialogActions sx={{ px: 3, py: 1.5, flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          {busy
            ? `Confirming ${progress.at} of ${progress.of}… keep this window open`
            : `${done.length} confirmed · ${ready.length} ready · ${list.length - done.length - ready.length} need details${total ? ` · bills ${money(total)}` : ''}`}
        </Typography>
        <Button onClick={onClose} disabled={busy}>Close</Button>
        <Button variant="contained" color="warning" disabled={busy || !ready.length} onClick={confirmReady}>
          Confirm {ready.length} {ready.length === 1 ? 'order' : 'orders'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
