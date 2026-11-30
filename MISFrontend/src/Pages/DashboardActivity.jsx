import { useEffect, useState } from 'react';
import { Alert, Box, Button, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import api from '../apiClient';

const localDay = (days = 0) => new Date(Date.now() + days * 86400000 + 19800000).toISOString().slice(0, 10);
const defaults = () => ({ user: '', module: '', method: '', outcome: '', from: localDay(-7), to: localDay() });
const formatTime = (value) => new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

export default function DashboardActivity() {
  const [draft, setDraft] = useState(defaults);
  const [query, setQuery] = useState(defaults);
  const [rows, setRows] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setRows([]); setNextCursor(null);
    const params = { ...query, from: query.from + 'T00:00:00+05:30', to: query.to + 'T23:59:59.999+05:30', ...(cursor ? { cursor } : {}) };
    api.get('/api/activity-log', { params, cache: false }).then(({ data }) => {
      if (active) { setRows(data.result || []); setNextCursor(data.nextCursor || null); }
    }).catch((err) => {
      if (active) setError(err.response?.data?.message || 'Could not load activity log.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [query, cursor, revision]);
  const change = (field) => (e) => setDraft((old) => ({ ...old, [field]: e.target.value }));
  const refresh = () => { setCursor(null); setQuery({ ...draft }); setRevision((n) => n + 1); };
  return (
    <Box sx={{ p: { xs: 1, md: 2 } }}>
      <Typography variant="h5" fontWeight={800}>Dashboard Activity Log</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>User activity, page visits, login attempts and API results · IST · last 90 days. Starts when enabled; HTTP success is not a field-level audit.</Typography>
      <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} sx={{ mb: 2 }}>
        <TextField size="small" label="From" type="date" value={draft.from} onChange={change('from')} InputLabelProps={{ shrink: true }} />
        <TextField size="small" label="To" type="date" value={draft.to} onChange={change('to')} InputLabelProps={{ shrink: true }} />
        <TextField size="small" label="User" value={draft.user} onChange={change('user')} />
        <TextField size="small" label="Module" value={draft.module} onChange={change('module')} />
        <TextField select size="small" label="Action" value={draft.method} onChange={change('method')} sx={{ minWidth: 115 }}>
          {['','LOGIN','LOGOUT','PAGE','GET','POST','PUT','PATCH','DELETE','HEAD'].map((v) => <MenuItem key={v} value={v}>{v || 'All'}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Result" value={draft.outcome} onChange={change('outcome')} sx={{ minWidth: 115 }}>
          {['','success','failed','aborted'].map((v) => <MenuItem key={v} value={v}>{v || 'All'}</MenuItem>)}
        </TextField>
        <Button variant="contained" onClick={refresh} disabled={loading}>Apply / Refresh</Button>
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" sx={{ minWidth: 740 }}>
          <TableHead><TableRow>{['Time (IST)','User','Role','Action','Endpoint / Page','Result','Duration'].map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
          <TableBody>
            {rows.map((r) => <TableRow key={r._id}><TableCell>{formatTime(r.createdAt)}</TableCell><TableCell>{r.actorName || 'Unidentified'}</TableCell><TableCell>{r.actorRole || '—'}</TableCell><TableCell>{r.method}</TableCell><TableCell>{r.route}</TableCell><TableCell>{r.outcome} ({r.status})</TableCell><TableCell>{r.durationMs} ms</TableCell></TableRow>)}
            {!rows.length && <TableRow><TableCell colSpan={7} align="center">{loading ? 'Loading…' : 'No activity in this selection.'}</TableCell></TableRow>}
          </TableBody>
        </Table>
      </TableContainer>
      <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
        <Button disabled={!cursor || loading} onClick={() => setCursor(null)}>First page</Button>
        <Button disabled={!nextCursor || loading} onClick={() => setCursor(nextCursor)}>Older activity</Button>
      </Stack>
    </Box>
  );
}
