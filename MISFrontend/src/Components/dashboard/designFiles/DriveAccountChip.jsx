import { useEffect, useState } from 'react';
import { startGoogleDriveConnect } from '../../../utils/googleDriveConnect';
import {
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Tooltip,
  Typography,
} from '@mui/material';
import AccountCircleRoundedIcon from '@mui/icons-material/AccountCircleRounded';
import axios from '../../../apiClient';
import { useAuth } from '../../../context/AuthContext';

// ─── Confirm Final Dialog ─────────────────────────────────────────────────────
/**
 * The Google account MIS saves design files to. Shown so staff can sign the
 * Google Drive app on their computer in with the same account.
 */
export function DriveAccountChip() {
  const { isAdmin } = useAuth();
  const [status, setStatus] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    axios.get('/api/google-drive/status', { cache: false })
      .then((res) => { if (alive) setStatus(res.data || null); })
      .catch(() => { if (alive) setStatus(null); });
    return () => { alive = false; };
  }, []);
  if (!status?.connected) return null;
  const email = status.email || '';
  const label = email ? `Drive: ${email}` : 'Drive: account not recorded';
  const tip = email
    ? `MIS saves design files to the Google account ${email}. To see them on your computer, sign in to the Google Drive app with this same account.`
    : 'MIS is connected to Google Drive, but the account email was not recorded. Reconnect Google Drive once to record it.';
  const copy = () => { if (email && navigator.clipboard) navigator.clipboard.writeText(email).catch(() => {}); };
  return (
    <>
      <Tooltip title={isAdmin ? `${tip} Click to change the account.` : tip}>
        <Chip
          icon={<AccountCircleRoundedIcon sx={{ fontSize: '15px !important' }} />}
          label={label}
          size="small"
          variant="outlined"
          data-testid="drive-account"
          onClick={isAdmin ? () => setOpen(true) : (email ? copy : undefined)}
          sx={{ fontSize: 11, height: 22, maxWidth: 260, '& .MuiChip-label': { overflow: 'hidden', textOverflow: 'ellipsis' } }}
        />
      </Tooltip>
      {isAdmin && (
        <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
          <DialogTitle sx={{ fontSize: 15, fontWeight: 700 }}>Google account for design files</DialogTitle>
          <DialogContent>
            <Typography variant="body2" sx={{ mb: 1 }}>
              MIS is connected as <strong>{email || 'an unknown account'}</strong>. Files MIS creates (new design
              files, 3 Clients folders and shortcuts) belong to this account.
            </Typography>
            <Typography variant="body2" sx={{ mb: 1 }}>
              To see everything on your computer, use <strong>one account</strong>: the one that owns the
              1 Month and design folders, and that the Google Drive app on your PC is signed in with.
            </Typography>
            <Typography variant="body2" color="text.secondary">
              The new account must be able to open the same folders. Files and links stay as they are; only
              the account MIS works as changes.
            </Typography>
          </DialogContent>
          <DialogActions>
            {email && <Button onClick={copy}>Copy email</Button>}
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="contained" onClick={() => startGoogleDriveConnect(window.location.href)}>
              Change Google account
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
