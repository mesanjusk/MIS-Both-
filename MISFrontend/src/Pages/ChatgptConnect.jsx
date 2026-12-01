import { useState } from 'react';
import { Alert, Box, Button, Paper, Stack, Typography } from '@mui/material';
import { useSearchParams } from 'react-router-dom';
import axios from '../apiClient';

const CALLBACK = 'https://chatgpt.com/connector_platform_oauth_redirect';
const ISSUER = 'https://mis-both-p4e5.onrender.com';

export default function ChatgptConnect() {
  const [params] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function connect() {
    setBusy(true);
    setError('');
    try {
      const result = await axios.post('/api/chatgpt/consent', Object.fromEntries(params));
      const target = new URL(result.data.redirect_url);
      if (target.origin + target.pathname !== CALLBACK || target.searchParams.get('iss') !== ISSUER) {
        throw new Error('Invalid authorization callback');
      }
      window.location.replace(target.href);
    } catch (err) {
      setError(err?.response?.data?.message || 'Connection failed. Please restart from ChatGPT.');
      setBusy(false);
    }
  }
  function deny() {
    const target = new URL(CALLBACK);
    target.searchParams.set('error', 'access_denied');
    target.searchParams.set('state', params.get('state') || '');
    target.searchParams.set('iss', ISSUER);
    window.location.replace(target.href);
  }
  return (
    <Box sx={{ p: 3, maxWidth: 560, mx: 'auto', mt: 6 }}>
      <Paper sx={{ p: 3 }}>
        <Stack spacing={2}>
          <Typography variant="h5" fontWeight={800}>Connect ChatGPT to SK MIS</Typography>
          <Typography>Allow your ChatGPT plugin to create unconfirmed diary drafts in MIS.</Typography>
          <Alert severity="info">This connection cannot confirm diaries, post accounting transactions, or read your ledgers. Review and confirm entries inside MIS.</Alert>
          {error && <Alert severity="error">{error}</Alert>}
          <Button variant="contained" disabled={busy} onClick={connect}>{busy ? 'Connecting…' : 'Allow diary draft uploads'}</Button>
          <Button disabled={busy} onClick={deny}>Cancel connection</Button>
        </Stack>
      </Paper>
    </Box>
  );
}
