import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import axios from '../../../apiClient';
import { pjLabel } from './designFileUtils';

// ─── Edit Print Job Dialog ────────────────────────────────────────────────────
export function EditPrintJobDialog({ open, file, onClose, onSuccess }) {
  const [vendor, setVendor] = useState(null);
  const [vendors, setVendors] = useState([]);
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [loadingVendors, setLoadingVendors] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) { setVendor(null); setAmount(''); setNotes(''); setError(''); return; }
    setLoadingVendors(true);
    axios.get('/api/vendors/masters', { params: { activeOnly: 'true' } })
      .then((r) => setVendors(r.data?.result || []))
      .catch(() => {})
      .finally(() => setLoadingVendors(false));
  }, [open]);

  const handleSubmit = async () => {
    if (!vendor || !file?.printJobId) return;
    setSubmitting(true); setError('');
    try {
      await axios.post('/api/design-files/update-print-job', {
        printJobId: file.printJobId,
        vendorUuid: vendor.Vendor_uuid,
        amount: Number(amount) || 0,
        notes,
      });
      onSuccess(`${pjLabel(file.printJobNumber)} updated`, 'success');
      onClose();
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Failed to update');
    } finally { setSubmitting(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography fontWeight={700}>
            Update {file?.printJobNumber != null ? pjLabel(file.printJobNumber) : 'Print Job'}
          </Typography>
          <IconButton size="small" onClick={onClose}><CloseRoundedIcon fontSize="small" /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent sx={{ pt: 1 }}>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2, fontSize: 12 }}>{file?.fileName}</Typography>
        <Stack spacing={2}>
          <Autocomplete
            options={vendors} value={vendor} onChange={(_, v) => setVendor(v)}
            getOptionLabel={(v) => v.Vendor_name}
            isOptionEqualToValue={(a, b) => a.Vendor_uuid === b.Vendor_uuid}
            loading={loadingVendors} disabled={submitting}
            renderInput={(params) => (
              <TextField {...params} label="Printer / Vendor *" size="small"
                InputProps={{ ...params.InputProps, endAdornment: <>{loadingVendors ? <CircularProgress size={14} /> : null}{params.InputProps.endAdornment}</> }}
              />
            )}
          />
          <TextField label="Amount (₹)" type="number" value={amount}
            onChange={(e) => setAmount(e.target.value)} size="small" disabled={submitting}
            InputProps={{ startAdornment: <InputAdornment position="start">₹</InputAdornment> }}
            inputProps={{ min: 0 }}
          />
          <TextField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)}
            size="small" disabled={submitting} multiline minRows={2}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={submitting}>Cancel</Button>
        <Button variant="contained" onClick={handleSubmit}
          disabled={!vendor || submitting}
          startIcon={submitting ? <CircularProgress size={14} /> : <ReceiptLongRoundedIcon />}
        >
          Update Print Job
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ─── Print Job Dialog ─────────────────────────────────────────────────────────
export function PrintJobDialog({ open, selectedFiles, onClose, onSuccess, validateFinal = false }) {
  const [order, setOrder] = useState(null);
  const [options, setOptions] = useState([]);
  const [inputValue, setInputValue] = useState('');
  const [searching, setSearching] = useState(false);
  const [vendor, setVendor] = useState(null);
  const [vendors, setVendors] = useState([]);
  const [itemOptions, setItemOptions] = useState([]);
  const [loadingVendors, setLoadingVendors] = useState(false);
  const [rows, setRows] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [validation, setValidation] = useState({});
  const [validating, setValidating] = useState(false);
  const debounceRef = useRef(null);

  useEffect(() => {
    if (!open) { setOrder(null); setOptions([]); setInputValue(''); setVendor(null); setRows([]); setError(''); setValidation({}); setValidating(false); return; }
    setRows(selectedFiles.map((f) => ({
      fileId: f.fileId,
      fileName: f.fileName,
      itemName: (f.fileName || '').replace(/\.[^.]+$/, ''),
      qty: 1, rate: '', amount: '',
    })));
    setLoadingVendors(true);
    Promise.all([
      axios.get('/api/vendors/masters', { params: { activeOnly: 'true' } }),
      axios.get('/api/items/GetItemList'),
    ])
      .then(([vRes, iRes]) => {
        setVendors(vRes.data?.result || []);
        setItemOptions(iRes.data?.result || []);
      })
      .catch(() => {})
      .finally(() => setLoadingVendors(false));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await axios.get('/api/design-files/orders/search', { params: { q: inputValue } });
        setOptions(res.data?.result || []);
      } catch { setOptions([]); } finally { setSearching(false); }
    }, 300);
  }, [inputValue]);

  useEffect(() => {
    if (!open || !validateFinal) return;
    const toCheck = selectedFiles.filter((f) => f.orderUuid);
    if (!toCheck.length) return;
    setValidating(true);
    axios.post('/api/design-files/validate-print-jobs', {
      files: toCheck.map((f) => ({ fileId: f.fileId, orderUuid: f.orderUuid, orderNumber: f.orderNumber })),
    }).then((res) => {
      const map = {};
      (res.data?.results || []).forEach((r) => { map[r.fileId] = r; });
      setValidation(map);
    }).catch(() => {}).finally(() => setValidating(false));
  }, [open, validateFinal, selectedFiles]);

  const updateRow = (fileId, field, value) => {
    setRows((prev) => prev.map((r) => {
      if (r.fileId !== fileId) return r;
      const updated = { ...r, [field]: value };
      if (field === 'qty' || field === 'rate') {
        const qty = parseFloat(field === 'qty' ? value : r.qty) || 0;
        const rate = parseFloat(field === 'rate' ? value : r.rate) || 0;
        updated.amount = qty && rate ? String(qty * rate) : '';
      }
      return updated;
    }));
  };

  const total = rows.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);

  const handleSubmit = async () => {
    if (!vendor) return;
    setSubmitting(true); setError('');
    try {
      const res = await axios.post('/api/design-files/create-print-job', {
        orderUuid: order?.Order_uuid || undefined,
        vendorUuid: vendor.Vendor_uuid,
        items: rows.map((r) => ({
          fileId: r.fileId, fileName: r.fileName, itemName: r.itemName || r.fileName,
          qty: parseFloat(r.qty) || 1,
          rate: parseFloat(r.rate) || 0,
          amount: parseFloat(r.amount) || 0,
        })),
        totalAmount: total,
      });
      const pjNum = res.data?.printJobNumber;
      onSuccess(`Print job ${pjNum != null ? pjLabel(pjNum) : ''} created for ${rows.length} file${rows.length !== 1 ? 's' : ''}`, 'success');
      onClose();
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Failed to create print job');
    } finally { setSubmitting(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography fontWeight={700}>Create Print Bill</Typography>
          <IconButton size="small" onClick={onClose}><CloseRoundedIcon fontSize="small" /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent sx={{ pt: 1 }}>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {validateFinal && Object.keys(validation).length > 0 && (
          (() => {
            const invalid = selectedFiles.filter((f) => validation[f.fileId] && !validation[f.fileId].valid);
            if (!invalid.length) return null;
            return (
              <Alert severity="warning" sx={{ mb: 2, fontSize: 12 }}>
                <strong>Missing confirmed Final design:</strong>
                {invalid.map((f) => (
                  <Typography key={f.fileId} variant="caption" sx={{ display: 'block', mt: 0.3 }}>
                    • {validation[f.fileId]?.reason}
                  </Typography>
                ))}
              </Alert>
            );
          })()
        )}
        <Stack spacing={2}>
          <Stack direction="row" spacing={2}>
            <Autocomplete
              sx={{ flex: 1 }}
              options={options} value={order} onChange={(_, v) => setOrder(v)}
              inputValue={inputValue} onInputChange={(_, v) => setInputValue(v)}
              getOptionLabel={(o) => `#${o.Order_Number}${o.isTemporary ? ' [TEMP]' : ''}${o.customerName ? ` — ${o.customerName}` : ''} — ${o.orderNote || '(no note)'}`}
              isOptionEqualToValue={(a, b) => a.Order_uuid === b.Order_uuid}
              loading={searching} disabled={submitting}
              renderInput={(params) => (
                <TextField {...params} label="Link to Order (optional)" placeholder="Search order…" size="small"
                  InputProps={{ ...params.InputProps, endAdornment: <>{searching ? <CircularProgress size={14} /> : null}{params.InputProps.endAdornment}</> }}
                />
              )}
            />
            <Autocomplete
              sx={{ flex: 1 }}
              options={vendors} value={vendor} onChange={(_, v) => setVendor(v)}
              getOptionLabel={(v) => v.Vendor_name}
              isOptionEqualToValue={(a, b) => a.Vendor_uuid === b.Vendor_uuid}
              loading={loadingVendors} disabled={submitting}
              renderInput={(params) => (
                <TextField {...params} label="Printer / Vendor *" size="small"
                  InputProps={{ ...params.InputProps, endAdornment: <>{loadingVendors ? <CircularProgress size={14} /> : null}{params.InputProps.endAdornment}</> }}
                />
              )}
            />
          </Stack>

          <Box sx={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
          <Table size="small" sx={{ minWidth: 480 }}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontSize: 11, fontWeight: 700, width: 130 }}>File</TableCell>
                <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>Item Name</TableCell>
                <TableCell sx={{ fontSize: 11, fontWeight: 700, width: 65 }}>Qty</TableCell>
                <TableCell sx={{ fontSize: 11, fontWeight: 700, width: 85 }}>Rate (₹)</TableCell>
                <TableCell sx={{ fontSize: 11, fontWeight: 700, width: 85 }}>Amount (₹)</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.fileId}>
                  <TableCell sx={{ fontSize: 10, maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'text.secondary' }} title={r.fileName}>
                    {r.fileName}
                  </TableCell>
                  <TableCell>
                    <Autocomplete
                      freeSolo
                      options={itemOptions}
                      value={r.itemName}
                      onChange={(_, v) => updateRow(r.fileId, 'itemName', typeof v === 'string' ? v : v?.Item_name || '')}
                      onInputChange={(_, v) => updateRow(r.fileId, 'itemName', v)}
                      getOptionLabel={(o) => (typeof o === 'string' ? o : o?.Item_name || '')}
                      disabled={submitting}
                      renderInput={(params) => (
                        <TextField {...params} size="small" placeholder="Item name…"
                          inputProps={{ ...params.inputProps, style: { fontSize: 11, padding: '3px 6px' } }}
                          sx={{ minWidth: 120 }}
                        />
                      )}
                    />
                  </TableCell>
                  <TableCell>
                    <TextField size="small" type="number" value={r.qty}
                      onChange={(e) => updateRow(r.fileId, 'qty', e.target.value)}
                      disabled={submitting} inputProps={{ min: 1, style: { fontSize: 11, padding: '3px 6px' } }}
                      sx={{ width: 55 }}
                    />
                  </TableCell>
                  <TableCell>
                    <TextField size="small" type="number" value={r.rate}
                      onChange={(e) => updateRow(r.fileId, 'rate', e.target.value)}
                      disabled={submitting} inputProps={{ min: 0, style: { fontSize: 11, padding: '3px 6px' } }}
                      sx={{ width: 75 }}
                    />
                  </TableCell>
                  <TableCell>
                    <TextField size="small" type="number" value={r.amount}
                      onChange={(e) => updateRow(r.fileId, 'amount', e.target.value)}
                      disabled={submitting} inputProps={{ min: 0, style: { fontSize: 11, padding: '3px 6px' } }}
                      sx={{ width: 75 }}
                    />
                  </TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell colSpan={4} sx={{ fontSize: 12, fontWeight: 700, textAlign: 'right', borderBottom: 'none' }}>Total</TableCell>
                <TableCell sx={{ fontSize: 12, fontWeight: 700, borderBottom: 'none' }}>₹{total.toFixed(2)}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={submitting}>Cancel</Button>
        <Button variant="contained" color="error" onClick={handleSubmit}
          disabled={!vendor || submitting || validating || (validateFinal && Object.values(validation).some((v) => !v.valid))}
          startIcon={submitting || validating ? <CircularProgress size={14} /> : <ReceiptLongRoundedIcon />}
        >
          Create Print Bill
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ─── Deliver dialog ───────────────────────────────────────────────────────────
export function DeliverDialog({ open, file, onClose, onSuccess }) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (!open) setError(''); }, [open]);

  const handleConfirm = async () => {
    if (!file?.orderUuid) return;
    setSubmitting(true); setError('');
    try {
      await axios.patch(`/api/orders/${file.orderUuid}/stage`, { stage: 'delivered' });
      onSuccess(`Order #${file.orderNumber} marked delivered`, 'success');
      onClose();
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Failed to mark delivered');
    } finally { setSubmitting(false); }
  };

  return (
    <Dialog open={open} onClose={submitting ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Mark as Delivered</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary">
          Mark Order #{file?.orderNumber} ({file?.customerName || 'this order'}) as delivered? The customer will be notified on WhatsApp.
        </Typography>
        {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={submitting}>Cancel</Button>
        <Button variant="contained" color="success" onClick={handleConfirm} disabled={submitting}
          startIcon={submitting ? <CircularProgress size={14} /> : <LocalShippingRoundedIcon />}
        >
          Mark Delivered
        </Button>
      </DialogActions>
    </Dialog>
  );
}
