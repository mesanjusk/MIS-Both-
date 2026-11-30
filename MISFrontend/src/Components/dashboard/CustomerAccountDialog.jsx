import { useEffect, useState } from 'react';
import { Alert, Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import axios from '../../apiClient';
import toast from 'react-hot-toast';

export default function CustomerAccountDialog({ order, onClose, onSaved }) {
  const [options, setOptions] = useState([]);
  const [customer, setCustomer] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!order) return;
    let active = true;
    setOptions([]); setCustomer(null); setError(''); setLoading(true);
    axios.get('/api/customers/GetCustomerList').then(({data}) => {
      if (active) setOptions((data.result || []).filter(c => String(c.Customer_group || '').toLowerCase() !== 'temp' && String(c.Status || '').toLowerCase() !== 'inactive'));
    }).catch(() => { if (active) setError('Could not load customer accounts. Close and retry.'); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [order]);
  const save = async () => {
    setBusy(true); setError('');
    try {
      const { data } = await axios.post('/api/design-files/customer-account', { orderId: order.orderId, customerUuid: customer.Customer_uuid });
      if (data.warning) toast.error(data.warning);
      else toast.success(data.name ? 'Customer and Drive filename updated' : 'Customer account updated');
      onSaved?.(data, order);
      onClose();
    } catch (err) { setError(err?.response?.data?.message || 'Could not update customer account.'); }
    finally { setBusy(false); }
  };
  return <Dialog open={Boolean(order)} onClose={() => { if (!busy) onClose(); }} fullWidth maxWidth="xs">
    <DialogTitle>Select customer · #{order?.orderNumber}</DialogTitle>
    <DialogContent>
      {error && <Alert severity="error">{error}</Alert>}
      <Typography variant="body2" color="text.secondary">Current account: {order?.customerName || 'Temporary / unassigned'}</Typography>
      <Autocomplete options={options} value={customer} loading={loading} onChange={(_, value) => setCustomer(value)}
        getOptionLabel={c => c.Customer_name || ''} isOptionEqualToValue={(a,b) => a.Customer_uuid === b.Customer_uuid}
        renderInput={params => <TextField {...params} label="Actual customer account" margin="normal" />} />
      <Typography variant="caption" color="text.secondary">The order number and stage stay unchanged. A linked CDR is renamed when it can be identified safely. Posted invoices or payments require an Accounts correction.</Typography>
    </DialogContent>
    <DialogActions><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="contained" disabled={!customer || busy || loading} onClick={save}>Save &amp; rename</Button></DialogActions>
  </Dialog>;
}
