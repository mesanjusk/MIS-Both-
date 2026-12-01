import { useEffect, useState } from 'react';
import { Alert, Button, LinearProgress, Paper, Stack, TextField, Typography } from '@mui/material';
import api from '../apiClient';

const endpoint = '/api/gmail/print-sent/whatsapp-vendors';
const emptyVendor = { name: '', phone: '' };

export default function PrintWhatsAppSettings({ refresh }) {
  const [vendors, setVendors] = useState(null);
  const [form, setForm] = useState(emptyVendor);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    api.get(endpoint, { cache: false, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setVendors(data.result || []); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [refresh]);

  const reset = () => { setForm(emptyVendor); setEditing(false); };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const { data: vendor } = await api.patch(endpoint, { name: form.name.trim(), phone: editing ? `+${form.phone}` : form.phone.trim() });
      setVendors((current) => [...(current || []).filter(({ phone }) => phone !== vendor.phone), vendor]
        .sort((left, right) => left.name.localeCompare(right.name)));
      reset();
    } catch (err) {
      setError(err.response?.status === 400 ? 'Enter a vendor name and a valid WhatsApp number.' : 'Could not save this vendor. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const stopSync = async (phone) => {
    setSaving(true);
    setError('');
    try {
      await api.delete(`${endpoint}/${encodeURIComponent(phone)}`);
      setVendors((current) => current.filter((vendor) => vendor.phone !== phone));
      if (editing && form.phone === phone) reset();
    } catch {
      setError('Could not stop sync for this vendor. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return <Stack spacing={1}>
    <Typography component="h3" variant="subtitle1" fontWeight={800}>WhatsApp vendors</Typography>
    <Typography variant="body2" color="text.secondary">Outgoing documents from the connected WhatsApp Business chat appear in Print Sent. A new number starts with the last seven days of available chat history.</Typography>
    <Paper component="form" variant="outlined" sx={{ p: 1.25 }} onSubmit={save}>
      <Stack spacing={1}>
        <TextField label="Vendor name" size="small" required value={form.name} disabled={saving}
          inputProps={{ maxLength: 120 }} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        <TextField label="WhatsApp mobile number" size="small" type="tel" required value={form.phone} disabled={saving || editing}
          inputProps={{ maxLength: 40 }} helperText="Use +91 or a 10-digit Indian mobile number. Include the country code for other numbers."
          onChange={(event) => setForm({ ...form, phone: event.target.value })} />
        <Stack direction="row" spacing={1}>
          <Button type="submit" size="small" variant="outlined" disabled={saving}>{editing ? 'Save name' : 'Add vendor'}</Button>
          {editing && <Button size="small" disabled={saving} onClick={reset}>Cancel</Button>}
        </Stack>
      </Stack>
    </Paper>
    {error && <Alert severity="error">{error}</Alert>}
    {failed && <Alert severity="error">Could not load WhatsApp vendors. Refresh to retry.</Alert>}
    {!vendors && !failed && <LinearProgress aria-label="Loading WhatsApp vendors" />}
    {vendors?.map((vendor) => <Paper key={vendor.phone} variant="outlined" sx={{ p: 1.25 }}>
      <Typography variant="body2" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{vendor.name} · +{vendor.phone}</Typography>
      {vendor.syncError ? <Alert severity="warning" sx={{ mt: 0.5 }}>{vendor.syncError}</Alert>
        : <Typography variant="caption" color="text.secondary">{vendor.lastSyncAt
          ? `Last checked ${new Date(vendor.lastSyncAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}` : 'Waiting for first sync'}</Typography>}
      <Stack direction="row" spacing={1}>
        <Button size="small" disabled={saving} onClick={() => { setError(''); setForm({ name: vendor.name, phone: vendor.phone }); setEditing(true); }}>Edit name</Button>
        <Button size="small" disabled={saving} onClick={() => stopSync(vendor.phone)}>Stop sync</Button>
      </Stack>
    </Paper>)}
  </Stack>;
}
