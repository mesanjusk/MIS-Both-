import { useContext, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  ListItemIcon,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import DesignServicesRoundedIcon from '@mui/icons-material/DesignServicesRounded';
import LocalPrintshopRoundedIcon from '@mui/icons-material/LocalPrintshopRounded';
import DoneAllRoundedIcon from '@mui/icons-material/DoneAllRounded';
import DriveFileRenameOutlineRoundedIcon from '@mui/icons-material/DriveFileRenameOutlineRounded';
import AssignmentTurnedInRoundedIcon from '@mui/icons-material/AssignmentTurnedInRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import PersonAddAltRoundedIcon from '@mui/icons-material/PersonAddAltRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import TagRoundedIcon from '@mui/icons-material/TagRounded';
import axios from '../../../apiClient';
import toast from 'react-hot-toast';
import { copyPathToClipboard, launchMisFileUrl } from '../../../utils/localFileLauncher';
import { getWorkflowLocalFolderPath } from '../workflowLocalFolder';
import {
  pjLabel,
  formatCreatedDate,
  alreadyPrefixedWithOrder,
  loadAssigneesFor,
  loadDesignAssigneesCached,
  isConfirmedOrder,
  rowColors,
} from './designFileUtils';
import { LocalOpenContext, openLocalFile } from './localFile';

// ─── StageChip ────────────────────────────────────────────────────────────────
export function StageChip({ stageLabel: label, stageColor }) {
  const theme = stageColor || { bg: '#F5F5F5', color: '#424242' };
  return (
    <Chip
      label={label} size="small"
      sx={{ bgcolor: theme.bg, color: theme.color, fontWeight: 600, fontSize: 10, height: 18, borderRadius: 1, '& .MuiChip-label': { px: 0.75 } }}
    />
  );
}

// ─── Status badges ────────────────────────────────────────────────────────────
// Compact icon+text mini-badges rather than full chips — each one caps its
// own width and truncates (a long customer/assignee name used to blow out
// the whole row instead of just its own badge). Wraps onto extra lines
// rather than ever being clipped, since columns have vertical room to
// scroll but not horizontal room to spare.
function MiniBadge({ icon: Icon, label, sx }) {
  return (
    <Tooltip title={label}>
      <Stack direction="row" spacing={0.25} alignItems="center" sx={{ maxWidth: 92, ...sx }}>
        {Icon && <Icon sx={{ fontSize: 11, flexShrink: 0 }} />}
        <Typography sx={{ fontSize: 9.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {label}
        </Typography>
      </Stack>
    </Tooltip>
  );
}

function StatusBadges({ file, sx }) {
  const createdLabel = formatCreatedDate(file.createdTime);
  const hasAny = createdLabel || file.isTemporaryOrder || file.printJobNumber != null
    || (file.matched && !file.isDraft) || file.customerName || file.assignedToName;
  if (!hasAny) return null;
  return (
    <Stack direction="row" spacing={0.75} flexWrap="wrap" alignItems="center" sx={{ rowGap: 0.25, ...sx }}>
      {createdLabel && <MiniBadge icon={EventRoundedIcon} label={createdLabel} sx={{ color: 'grey.700' }} />}
      {file.isTemporaryOrder && <MiniBadge label="TEMP" sx={{ color: 'warning.800' }} />}
      {file.printJobNumber != null && <MiniBadge label={pjLabel(file.printJobNumber)} sx={{ color: 'success.800' }} />}
      {file.matched && !file.isDraft && (
        <MiniBadge icon={TagRoundedIcon} label={String(file.orderNumber)} sx={{ color: 'success.700' }} />
      )}
      {file.customerName && (
        <MiniBadge icon={PersonRoundedIcon} label={file.customerName} sx={{ color: 'info.800' }} />
      )}
      {file.assignedToName && (
        <MiniBadge icon={PersonAddAltRoundedIcon} label={file.assignedToName} sx={{ color: 'secondary.800' }} />
      )}
    </Stack>
  );
}

// ─── Actions menu ─────────────────────────────────────────────────────────────
// A single "more actions" kebab instead of a row of separate icon buttons —
// with 4-6 possible actions per file, spelling them all out inline left no
// room for the filename in a narrow card. Everything that used to be its
// own button is now a labeled menu item instead.
function FileActions({ file, onRename, onConfirm, onCreatePrintJob, onEditPrintJob, onRelink, onAssign, onDeliver, onMoveToPrint, viewOnly }) {
  const [anchor, setAnchor] = useState(null);
  const [view, setView] = useState('actions'); // 'actions' | 'assign'
  const [busy, setBusy] = useState(false);
  const [assignParties, setAssignParties] = useState(null);
  const [printParties, setPrintParties] = useState(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [mappedCustomer, setMappedCustomer] = useState(null);
  const [customerOptions, setCustomerOptions] = useState([]);
  const [mapError, setMapError] = useState('');
  if (viewOnly) return null;

  const needsRename = file.matched && file.orderNumber != null && !alreadyPrefixedWithOrder(file.fileName, file.orderNumber);

  const actions = [];
  if (/\.cdr$/i.test(file.fileName || '') && (file.orderUuid || [1,2,3,4,7].includes(file.stageNumber))) {
    actions.push({ key: 'mapCustomer', label: 'Select actual customer account', icon: PersonRoundedIcon, color: 'primary.main', run: async () => {
      setMapOpen(true); setMapError(''); setMappedCustomer(null);
      try { const { data } = await axios.get('/api/customers/GetCustomerList'); setCustomerOptions((data.result || []).filter(c => c.Customer_group !== 'Temp')); }
      catch { setMapError('Could not load customers. Close and retry.'); }
    } });
  }
  if (file.stageNumber === 5 && onConfirm && (!file.orderUuid || file.isTemporaryOrder)) {
    actions.push({ key: 'confirm', label: 'Confirm as real MIS order', icon: AssignmentTurnedInRoundedIcon, color: 'success.main', run: () => onConfirm(file) });
  }
  if (file.stageNumber === 6 && file.printJobNumber != null && onEditPrintJob) {
    actions.push({ key: 'editPJ', label: 'Update print job vendor & amount', icon: EditNoteRoundedIcon, color: 'text.secondary', run: () => onEditPrintJob(file) });
  }
  if (file.stageNumber === 6 && file.printJobNumber == null && onCreatePrintJob) {
    actions.push({ key: 'createPJ', label: 'Create print job', icon: ReceiptLongRoundedIcon, color: 'warning.main', run: () => onCreatePrintJob(file) });
  }
  if (file.orderUuid && onRelink && !file.autoDesignIntake) {
    actions.push({ key: 'relink', label: `Change order (currently #${file.orderNumber})`, icon: SwapHorizRoundedIcon, color: 'info.main', run: () => onRelink(file) });
  }
  if (needsRename && onRename) {
    actions.push({ key: 'rename', label: `Rename to start with #${file.orderNumber}`, icon: DriveFileRenameOutlineRoundedIcon, color: 'text.secondary', run: () => onRename(file) });
  }
  // Design Board → Print: one step that moves the order on, assigns it, and
  // names its Printing folder after the person picked.
  const canMoveToPrint = Boolean(
    onMoveToPrint && file.orderUuid && !file.isTemporaryOrder && file.orderStage && file.orderStage !== 'print'
    && !['fitting', 'bind_packing', 'ready', 'delivered', 'paid', 'lost', 'cancelled'].includes(file.orderStage)
  );
  if (canMoveToPrint) {
    actions.push({
      key: 'movePrint',
      label: `Move Order #${file.orderNumber} to Print & assign`,
      icon: LocalPrintshopRoundedIcon,
      color: 'primary.main',
      submenu: 'print',
    });
  }
  if (file.orderUuid && !file.isTemporaryOrder && file.orderStage !== 'delivered' && onDeliver) {
    actions.push({ key: 'deliver', label: `Mark Order #${file.orderNumber} as delivered`, icon: LocalShippingRoundedIcon, color: 'success.main', run: () => onDeliver(file) });
  }
  const confirmed = isConfirmedOrder(file);
  const hasAssign = !!onAssign;
  if (!actions.length && !hasAssign && !confirmed) return null;

  const openMenu = (e) => { e.stopPropagation(); setView('actions'); setAnchor(e.currentTarget); };
  const closeMenu = (e) => { e?.stopPropagation(); setAnchor(null); setView('actions'); };

  const runAction = async (e, fn) => {
    e.stopPropagation();
    closeMenu();
    if (busy) return;
    setBusy(true);
    try { await fn(); } finally { setBusy(false); }
  };

  const openAssignView = (e) => {
    e.stopPropagation();
    setView('assign');
    if (assignParties === null) loadDesignAssigneesCached().then(setAssignParties);
  };

  const openPrintView = (e) => {
    e.stopPropagation();
    setView('print');
    if (printParties === null) loadAssigneesFor('print').then(setPrintParties);
  };

  const pickPrintAssignee = async (e, party) => {
    e.stopPropagation();
    closeMenu();
    if (!onMoveToPrint || busy) return;
    setBusy(true);
    try { await onMoveToPrint(file, party); } finally { setBusy(false); }
  };

  const pickAssignee = async (e, party) => {
    e.stopPropagation();
    closeMenu();
    if (!onAssign || busy) return;
    setBusy(true);
    try { await onAssign(file, party); } finally { setBusy(false); }
  };

  return (
    <>
      <IconButton size="small" onClick={openMenu} disabled={busy} sx={{ p: 0.3, flexShrink: 0 }}>
        {busy ? <CircularProgress size={13} /> : <MoreVertRoundedIcon sx={{ fontSize: 16 }} />}
      </IconButton>
      <Menu anchorEl={anchor} open={!!anchor} onClose={closeMenu} onClick={(e) => e.stopPropagation()}>
        {view === 'print' ? (
          [
            <MenuItem key="hdr" disabled sx={{ opacity: '1 !important', fontSize: 11, fontWeight: 700, color: 'text.secondary' }}>
              Move #{file.orderNumber} to Print — assign to
            </MenuItem>,
            <Divider key="div" />,
            ...(printParties === null ? [<MenuItem key="loading" disabled>Loading…</MenuItem>] : []),
            ...(printParties?.length === 0 ? [<MenuItem key="none" disabled>No Account Payable parties yet</MenuItem>] : []),
            ...((printParties || []).map((p) => (
              <MenuItem key={p.id} onClick={(e) => pickPrintAssignee(e, p)} sx={{ fontSize: 13 }}>{p.name}</MenuItem>
            ))),
          ]
        ) : view === 'actions' ? (
          [
            // Confirmed orders say so at the top of the menu, matching the
            // green the card is filled with.
            ...(confirmed ? [
              <MenuItem key="confirmed" disabled sx={{ opacity: '1 !important', fontSize: 12, fontWeight: 700, color: 'success.dark' }}>
                <ListItemIcon><AssignmentTurnedInRoundedIcon fontSize="small" sx={{ color: 'success.main' }} /></ListItemIcon>
                Confirmed as real MIS order{file.orderNumber != null ? ` #${file.orderNumber}` : ''}
              </MenuItem>,
              <Divider key="confirmed-div" />,
            ] : []),
            ...actions.map((a) => (
              <MenuItem
                key={a.key}
                onClick={(e) => (a.submenu === 'print' ? openPrintView(e) : runAction(e, a.run))}
                sx={{ fontSize: 13 }}
              >
                <ListItemIcon><a.icon fontSize="small" sx={{ color: a.color }} /></ListItemIcon>
                {a.label}
              </MenuItem>
            )),
            ...(hasAssign ? [
              <MenuItem key="assign" onClick={openAssignView} sx={{ fontSize: 13 }}>
                <ListItemIcon><PersonAddAltRoundedIcon fontSize="small" sx={{ color: 'secondary.main' }} /></ListItemIcon>
                {file.assignedToName ? `Reassign (currently ${file.assignedToName})` : 'Assign'}
              </MenuItem>,
            ] : []),
          ]
        ) : (
          [
            <MenuItem key="hdr" disabled sx={{ opacity: '1 !important', fontSize: 11, fontWeight: 600, color: 'text.secondary' }}>
              {file.matched && file.orderNumber != null
                ? `Order #${file.orderNumber} — ${file.customerName || 'no customer linked'}`
                : 'Not linked to an order'}
            </MenuItem>,
            <Divider key="div" />,
            ...(assignParties === null ? [<MenuItem key="loading" disabled>Loading…</MenuItem>] : []),
            ...(assignParties?.length === 0 ? [<MenuItem key="none" disabled>No one tagged for design yet</MenuItem>] : []),
            ...((assignParties || []).map((p) => (
              <MenuItem key={p.id} onClick={(e) => pickAssignee(e, p)}>{p.name}</MenuItem>
            ))),
          ]
        )}
      </Menu>
      <Dialog open={mapOpen} onClose={() => { if (!busy) setMapOpen(false); }} fullWidth maxWidth="xs" onClick={e => e.stopPropagation()}>
        <DialogTitle>Select customer{file.orderUuid ? ` · #${file.orderNumber}` : ' · Create linked design order'}</DialogTitle>
        <DialogContent>
          {mapError && <Alert severity="error" sx={{ mb: 1 }}>{mapError}</Alert>}
          <Autocomplete options={customerOptions} value={mappedCustomer} onChange={(_, v) => setMappedCustomer(v)} getOptionLabel={c => c.Customer_name || ''} isOptionEqualToValue={(a,b) => a.Customer_uuid === b.Customer_uuid} renderInput={params => <TextField {...params} label="Actual customer account" margin="normal" />} />
          {mappedCustomer && <Typography variant="body2">{file.orderUuid ? `New filename: ${file.orderNumber} ${mappedCustomer.Customer_name}.cdr` : `An order will be linked or created in this stage and the file renamed for ${mappedCustomer.Customer_name}.`}</Typography>}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setMapOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={busy || !mappedCustomer} onClick={async () => {
            setBusy(true); setMapError('');
            try {
              const { data } = await axios.post(file.orderUuid ? '/api/design-files/customer-account' : '/api/design-files/draft-customer-account', { ...(file.orderUuid ? { orderId: file.orderUuid } : {}), fileId: file.fileId, customerUuid: mappedCustomer.Customer_uuid });
              setMapOpen(false);
              if (data.warning) toast.error(data.warning); else toast.success(data.name ? 'Customer and Drive filename updated' : 'Customer account updated');
              window.dispatchEvent(new Event('mis-design-intake-refresh'));
            } catch (err) { setMapError(err?.response?.data?.message || 'Could not update customer'); }
            finally { setBusy(false); }
          }}>Save & rename</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

// Shares the same Admin → Network Files resolver and Windows misfile://
// opener used by Orders. Opens the selected Drive file's containing folder.
export function FileLocalFolderButton({ file }) {
  const [opening, setOpening] = useState(false);
  if (!file?.fileId) return null;

  const openLocalFolder = async (event) => {
    event.stopPropagation(); // Do not select the file card or expand its row.
    if (opening) return;
    setOpening(true);
    try {
      const { data } = await axios.get('/api/network-files/resolve', {
        params: { fileId: file.fileId }, cache: false,
      });
      if (!data?.success) throw new Error(data?.message || 'Could not resolve the local folder.');
      const target = getWorkflowLocalFolderPath(data.result);
      if (!target) {
        throw new Error(data?.result?.driveLookupFailed
          ? 'Drive folder could not be resolved. Check the Drive connection in Admin → Network Files.'
          : 'A mapped local folder was not found. Check Admin → Network Files share root and Drive anchor.');
      }
      await copyPathToClipboard(target); // Fallback if the Windows protocol handler is not installed.
      if (!launchMisFileUrl(target, { select: false })) throw new Error('Could not open the local folder.');
      toast.success('Opening local folder…');
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || 'Unable to open local folder.');
    } finally {
      setOpening(false);
    }
  };

  return (
    <Tooltip title="Open containing local folder (same as Orders)">
      <span>
        <IconButton size="small" onClick={openLocalFolder} disabled={opening}
          aria-label={`Open local folder for ${file.fileName || 'file'}`}
          sx={{ p: 0.3, flexShrink: 0, color: 'secondary.main' }}>
          {opening ? <CircularProgress size={14} /> : <FolderOpenRoundedIcon sx={{ fontSize: 17 }} />}
        </IconButton>
      </span>
    </Tooltip>
  );
}

export function LocalFileName({ file }) {
  const openable = useContext(LocalOpenContext);
  if (!openable || !file?.fileId) return file?.fileName || '';
  return (
    <Box
      component="span"
      role="link"
      tabIndex={0}
      aria-label={`Open ${file.fileName} on this PC`}
      onClick={(e) => { e.stopPropagation(); openLocalFile(file); }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); openLocalFile(file); } }}
      sx={{ color: 'primary.main', cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
    >
      {file.fileName}
    </Box>
  );
}

// Two-line layout: line 1 is the icon + filename + kebab menu only, so the
// filename always gets the row's full width instead of competing with a
// stage chip and a row of separate action buttons; line 2 (if there's
// anything to show) carries the compact status/customer/assignee badges.
// hideStageChip skips the per-file stage chip entirely — used by the
// Design Board, where every card in a column already shares one stage, so
// repeating it on every card added noise without adding information.
export function FileListRow({ file, checked, onToggle, onRename, onConfirm, onCreatePrintJob, onEditPrintJob, onRelink, onAssign, onDeliver, onMoveToPrint, viewOnly, hideStageChip }) {
  const isUnmatched = !file.matched && !file.isDraft;
  const { bg, bgHover } = rowColors(file, checked);
  const isDesignBoardRow = !!hideStageChip;
  const subText = file.isDraft
    ? (file.assignedToName ? `Assigned: ${file.assignedToName}` : '')
    : isUnmatched
    ? `Order #${file.extractedOrderNumber || '?'} not found`
    : file.matched && file.orderStage
    ? `MIS: ${file.orderStage}`
    : '';

  return (
    <Box
      onClick={() => onToggle && onToggle(file.fileId)}
      sx={{
        py: isDesignBoardRow ? 0.65 : 0.5,
        px: 0.7,
        borderRadius: 1.5,
        border: 'none',
        bgcolor: bg === 'transparent' ? 'background.paper' : bg,
        boxShadow: '0 1px 2px rgba(15,23,42,0.05)',
        '&:hover': { bgcolor: bgHover, boxShadow: '0 2px 6px rgba(15,23,42,0.07)' },
        transition: 'background 0.12s, box-shadow 0.12s',
        cursor: onToggle ? 'pointer' : 'default',
      }}
    >
      <Stack direction="row" alignItems="flex-start" spacing={0.5}>
        {onToggle && (
          <Checkbox
            size="small"
            checked={!!checked}
            onChange={() => onToggle(file.fileId)}
            onClick={(e) => e.stopPropagation()}
            sx={{ p: 0.2, flexShrink: 0, mt: 0.1 }}
          />
        )}

        {!isDesignBoardRow && (
          <Box sx={{ flexShrink: 0, display: 'flex', mt: 0.15 }}>
            {file.stageNumber === 6
              ? <LocalPrintshopRoundedIcon sx={{ fontSize: 13, color: 'error.400' }} />
              : file.stageNumber === 5
              ? <DoneAllRoundedIcon sx={{ fontSize: 13, color: 'success.500' }} />
              : isUnmatched
              ? <ErrorOutlineRoundedIcon sx={{ fontSize: 13, color: 'warning.600' }} />
              : <DesignServicesRoundedIcon sx={{ fontSize: 13, color: 'text.disabled' }} />}
          </Box>
        )}

        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Tooltip title={file.fileName}>
            <Typography
              variant="body2"
              fontWeight={700}
              sx={isDesignBoardRow ? {
                fontSize: 12,
                lineHeight: 1.3,
                whiteSpace: 'normal',
                overflow: 'hidden',
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflowWrap: 'anywhere',
                color: 'text.primary',
              } : {
                fontSize: 12,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              <LocalFileName file={file} />
            </Typography>
          </Tooltip>

          {isDesignBoardRow && (
            <Stack
              direction="row"
              spacing={0.65}
              alignItems="center"
              sx={{ mt: 0.35, minWidth: 0 }}
            >
              {formatCreatedDate(file.createdTime) && (
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: 9.5, flexShrink: 0 }}>
                  {formatCreatedDate(file.createdTime)}
                </Typography>
              )}
              <FileLocalFolderButton file={file} />
              {file.assignedToName && (
                <Tooltip title={file.assignedToName}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{
                      fontSize: 9.5,
                      fontWeight: 600,
                      minWidth: 0,
                      lineHeight: 1.2,
                      whiteSpace: 'normal',
                      overflow: 'hidden',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {file.assignedToName}
                  </Typography>
                </Tooltip>
              )}
            </Stack>
          )}
        </Box>

        {!hideStageChip && file.stageLabel && <StageChip stageLabel={file.stageLabel} stageColor={file.stageColor} />}
        {!isDesignBoardRow && <FileLocalFolderButton file={file} />}
        <FileActions
          file={file}
          onRename={onRename}
          onConfirm={onConfirm}
          onCreatePrintJob={onCreatePrintJob}
          onEditPrintJob={onEditPrintJob}
          onRelink={onRelink}
          onAssign={onAssign}
          onDeliver={onDeliver}
          onMoveToPrint={onMoveToPrint}
          viewOnly={viewOnly}
        />
      </Stack>

      {!isDesignBoardRow && subText && (
        <Typography
          variant="caption"
          sx={{ display: 'block', fontSize: 9.5, pl: onToggle ? 4 : 2.75, color: isUnmatched ? 'warning.700' : 'text.disabled' }}
        >
          {subText}
        </Typography>
      )}
      {!isDesignBoardRow && (
        <StatusBadges file={file} sx={{ pl: onToggle ? 4 : 2.75, mt: 0.25 }} />
      )}
    </Box>
  );
}

// ─── Card view ────────────────────────────────────────────────────────────────
export function FileCard({ file, checked, onToggle, onRename, onConfirm, onCreatePrintJob, onEditPrintJob, onRelink, onAssign, onDeliver, onMoveToPrint, viewOnly, hideStageChip }) {
  const isUnmatched = !file.matched && !file.isDraft;
  const { bg } = rowColors(file, checked);
  const subText = file.isDraft
    ? (file.assignedToName ? `Assigned: ${file.assignedToName}` : '')
    : isUnmatched
    ? `Order #${file.extractedOrderNumber || '?'} not found`
    : file.matched && file.orderStage
    ? `MIS: ${file.orderStage}`
    : '';

  return (
    <Card
      elevation={0}
      onClick={() => onToggle && onToggle(file.fileId)}
      sx={{
        height: '100%', display: 'flex', flexDirection: 'column',
        border: 'none',
        borderRadius: 1.5,
        bgcolor: bg === 'transparent' ? 'background.paper' : bg,
        boxShadow: '0 1px 3px rgba(15,23,42,0.06)',
        '&:hover': { boxShadow: '0 2px 8px rgba(15,23,42,0.08)' },
        transition: 'box-shadow 0.15s, background 0.12s',
        cursor: onToggle ? 'pointer' : 'default',
      }}
    >
      <CardContent sx={{ flex: 1, pb: 0, pt: 0.75, px: 1 }}>
        <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 0.5 }}>
          {onToggle && (
            <Checkbox
              size="small" checked={!!checked}
              onChange={() => onToggle(file.fileId)}
              onClick={(e) => e.stopPropagation()}
              sx={{ p: 0.2, flexShrink: 0, ml: -0.5 }}
            />
          )}
          {!hideStageChip && file.stageLabel && <StageChip stageLabel={file.stageLabel} stageColor={file.stageColor} />}
          <Box sx={{ flex: 1 }} />
          <FileLocalFolderButton file={file} />
          <FileActions file={file} onRename={onRename} onConfirm={onConfirm} onCreatePrintJob={onCreatePrintJob} onEditPrintJob={onEditPrintJob} onRelink={onRelink} onAssign={onAssign} onDeliver={onDeliver} onMoveToPrint={onMoveToPrint} viewOnly={viewOnly} />
        </Stack>

        <Stack direction="row" spacing={0.5} alignItems="flex-start">
          <Box sx={{ flexShrink: 0, mt: 0.1 }}>
            {file.stageNumber === 6
              ? <LocalPrintshopRoundedIcon sx={{ fontSize: 13, color: 'error.400' }} />
              : file.stageNumber === 5
              ? <DoneAllRoundedIcon sx={{ fontSize: 13, color: 'success.500' }} />
              : isUnmatched
              ? <ErrorOutlineRoundedIcon sx={{ fontSize: 13, color: 'warning.600' }} />
              : <DesignServicesRoundedIcon sx={{ fontSize: 13, color: 'text.disabled' }} />}
          </Box>
          <Tooltip title={file.fileName}>
            <Typography
              variant="body2" fontWeight={600}
              sx={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', lineHeight: 1.3 }}
            >
              <LocalFileName file={file} />
            </Typography>
          </Tooltip>
        </Stack>

        {subText && (
          <Typography variant="caption" sx={{ display: 'block', mt: 0.25, fontSize: 9.5, color: isUnmatched ? 'warning.700' : 'text.disabled' }}>
            {subText}
          </Typography>
        )}
        <StatusBadges file={file} sx={{ mt: 0.4, mb: 0.5 }} />
      </CardContent>
    </Card>
  );
}
