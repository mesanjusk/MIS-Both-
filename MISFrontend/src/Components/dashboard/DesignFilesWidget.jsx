import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { startGoogleDriveConnect } from '../../utils/googleDriveConnect';
import LinePriceChoices from '../itemPrices/LinePriceChoices';
import usePricedItems from '../itemPrices/usePricedItems';
import {
  applyChoice, applyQuote, applyRateEdit, choicePayload, clearPricing, rateLocked,
  releaseRate, restorePriceListRate,
} from '../itemPrices/linePricing';
import {
  Alert,
  AlertTitle,
  Autocomplete,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Grid,
  IconButton,
  InputAdornment,
  LinearProgress,
  ListItemIcon,
  ListSubheader,
  Menu,
  MenuItem,
  Paper,
  Snackbar,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import AccountCircleRoundedIcon from '@mui/icons-material/AccountCircleRounded';
import ComputerRoundedIcon from '@mui/icons-material/ComputerRounded';
import InsertDriveFileRoundedIcon from '@mui/icons-material/InsertDriveFileRounded';
import NavigateNextRoundedIcon from '@mui/icons-material/NavigateNextRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import DesignServicesRoundedIcon from '@mui/icons-material/DesignServicesRounded';
import LocalPrintshopRoundedIcon from '@mui/icons-material/LocalPrintshopRounded';
import DoneAllRoundedIcon from '@mui/icons-material/DoneAllRounded';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ArchiveRoundedIcon from '@mui/icons-material/ArchiveRounded';
import AutoFixHighRoundedIcon from '@mui/icons-material/AutoFixHighRounded';
import DriveFileRenameOutlineRoundedIcon from '@mui/icons-material/DriveFileRenameOutlineRounded';
import AssignmentTurnedInRoundedIcon from '@mui/icons-material/AssignmentTurnedInRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import DeleteRoundedIcon from '@mui/icons-material/DeleteRounded';
import CleaningServicesRoundedIcon from '@mui/icons-material/CleaningServicesRounded';
import BuildRoundedIcon from '@mui/icons-material/BuildRounded';
import PersonAddAltRoundedIcon from '@mui/icons-material/PersonAddAltRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import ViewKanbanRoundedIcon from '@mui/icons-material/ViewKanbanRounded';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import TagRoundedIcon from '@mui/icons-material/TagRounded';
import StorefrontRoundedIcon from '@mui/icons-material/StorefrontRounded';
import FolderSharedRoundedIcon from '@mui/icons-material/FolderSharedRounded';
import CollectionsRoundedIcon from '@mui/icons-material/CollectionsRounded';
import axios from '../../apiClient';
import ClientFoldersDialog from './ClientFoldersDialog';
import toast from 'react-hot-toast';
import { copyPathToClipboard, launchMisFileUrl } from '../../utils/localFileLauncher';
import { getWorkflowLocalFilePath, getWorkflowLocalFolderPath } from './workflowLocalFolder';
import ConfirmFinalMasterAddDialog from './ConfirmFinalMasterAddDialog';
import { applyArchiveConfirmation, normalizeArchiveScan, readArchiveCache, writeArchiveCache } from './archiveBrowserCache';
import { loadConfirmOptions, readConfirmOptions, replaceConfirmOptions } from './confirmOrderOptionsCache';
import { archiveFolderSummary, archiveFolderStatusSx, isConfirmedArchiveOrder } from './archiveFolderStatus';
import { FEATURE_TOGGLE_KEYS } from '../../constants/featureToggles';
import { useAuth } from '../../context/AuthContext';
import { usePageToggles } from '../../hooks/usePageToggles';
import { fetchAssignees } from '../../services/assigneeService';
import { assignDesignFile, moveDesignFileOrderToPrint, scanDesignFiles } from '../../services/designFileService';
import {
  STAGE_TO_CAPABILITY,
  CAPABILITY_LABELS,
  WORKFLOW_SECTIONS,
  WORKFLOW_GROUPS,
  DESIGN_BOARD_COLUMNS as BOARD_COLUMNS,
} from '../../constants/orderStages';

// The website (sanjusk.in) is only a catalogue of our products, so its order
// inbox and product designs live here as admin tabs of the Design area
// rather than as separate pages.
const WebsiteOrdersPanel = lazy(() => import('../websiteDesigns/WebsiteOrdersPanel'));
const WebsiteDesignsPanel = lazy(() => import('../websiteDesigns/WebsiteDesignsPanel'));
const WEBSITE_TAB_KEYS = new Set(['webOrders', 'webDesigns']);

// /home?designTab=webDesigns&item=<uuid> opens a tab directly (used by links
// from the item screens and by the old /website-* URLs).
function readDesignTabFromUrl() {
  if (typeof window === 'undefined') return { tab: '', item: '' };
  const params = new URLSearchParams(window.location.search);
  return { tab: params.get('designTab') || '', item: params.get('item') || '' };
}

// ─── Tab config ───────────────────────────────────────────────────────────────
// "Design Board" is the default landing tab — it's the authoritative,
// always-accurate view of design-stage work (grouped straight off each
// file's real Drive folder), replacing the old Workflow widget's Design
// parent column, which relied on a separate assigned-tasks query and could
// sit empty even when design work genuinely existed.
//
// "Needs Attention" tab removed by request — Drafts (below) replaces the
// old dismiss-and-forget stale-draft alert with a persistent tab instead.
const TABS = [
  {
    key: 'board', label: 'Design Board', icon: ViewKanbanRoundedIcon,
    stageFilter: null, viewOnly: false, color: 'primary',
  },
  {
    // "Draft" here just means "not yet linked to a real MIS order" — the
    // normal state for most in-progress design work — so All Files (and the
    // Design Board below) show every file regardless of draft status, same
    // as before. Drafts is an additional filtered view, not a replacement.
    key: 'all', label: 'All Files', icon: FolderOpenRoundedIcon,
    stageFilter: () => true, viewOnly: false, color: 'default',
  },
  {
    key: 'draft', label: 'Drafts', icon: DescriptionRoundedIcon,
    stageFilter: (file) => !!file?.isDraft, viewOnly: false, color: 'default',
  },
  {
    key: 'archive', label: 'Archive', icon: ArchiveRoundedIcon,
    stageFilter: null, viewOnly: true, color: 'default',
  },
  {
    key: 'webOrders', label: 'Website Orders', icon: StorefrontRoundedIcon,
    stageFilter: null, viewOnly: true, color: 'default', adminOnly: true,
  },
  {
    key: 'webDesigns', label: 'Website Designs', icon: CollectionsRoundedIcon,
    stageFilter: null, viewOnly: true, color: 'default', adminOnly: true,
  },
];

// Design Board columns — folder stage number -> column, in the same order
// the (now-removed) Workflow Design parent column used. Stage 7 (Approval)
// and stages 1-4 are fully folder-auto-synced (see the backend's
// FOLDER_STAGE_TO_ORDER_STAGE); Final(5)/Printing(6) files are deliberately
// excluded here — those are handled by the explicit Confirm Final / Create
// Print Job actions in the other tabs, not by this board.
const BOARD_STAGE_NUMBERS = new Set(BOARD_COLUMNS.map((c) => c.stageNumber));

// Printing (stage 6) — its files are hidden in the Archive tab, which lists
// design files only.
const PRINTING_STAGE_NUMBER = 6;

// ─── Helpers ──────────────────────────────────────────────────────────────────
function alreadyPrefixedWithOrder(fileName, orderNumber) {
  if (!fileName || orderNumber == null) return false;
  return new RegExp(`^${orderNumber}[\\s\\-_]`).test(String(fileName));
}

function pjLabel(num) {
  return `PJ-${String(num).padStart(3, '0')}`;
}

// Creation date only — deliberately not modifiedTime, which changes every
// time the file is edited or moved between stage folders and would make a
// card's date jump around instead of anchoring to when the file first
// showed up.
function formatCreatedDate(createdTime) {
  if (!createdTime) return null;
  const d = new Date(createdTime);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

function buildCSV(files) {
  const header = ['File Name', 'Stage', 'Order #', 'Status', 'Print Job'];
  const rows = files.map((f) => [
    f.fileName || '',
    f.stageLabel || '',
    f.orderNumber || '',
    f.matched ? 'Matched' : f.isDraft ? 'Draft' : 'Unmatched',
    f.printJobNumber != null ? pjLabel(f.printJobNumber) : '',
  ]);
  return [header, ...rows]
    .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
    .join('\n');
}

// ─── Design assignees cache (for the Assign menu — shared across every file
// row) ─── Sourced from Account Payable parties tagged with the 'design'
// capability, same as the order task-assign menu (see
// MISBackend/src/routes/Assignees.js) — not employees.
let _designAssigneesPromise = null;
function loadPayablesCached() {
  if (!_designAssigneesPromise) {
    _designAssigneesPromise = fetchAssignees()
      .then((res) => res.data?.result || [])
      .catch(() => { _designAssigneesPromise = null; return []; });
  }
  return _designAssigneesPromise;
}

/**
 * Account Payable parties tagged with a capability. Nobody tagged for that
 * stage yet → the full payable list, so the picker is never a dead end.
 */
function loadAssigneesFor(capability) {
  return loadPayablesCached().then((list) => {
    const tagged = list.filter((a) => a.capabilities?.includes(capability));
    return tagged.length ? tagged : list;
  });
}

function loadDesignAssigneesCached() {
  return loadPayablesCached().then((list) => list.filter((a) => a.capabilities?.includes('design')));
}

function triggerDownload(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function openPrintWindow(files, tabLabel) {
  const rows = files.map((f) => `
    <tr>
      <td>${(f.fileName || '').replace(/</g, '&lt;')}</td>
      <td>${f.stageLabel || ''}</td>
      <td>${f.orderNumber || ''}</td>
      <td style="color:${f.matched ? '#2e7d32' : '#e65100'}">${f.matched ? 'Matched' : f.isDraft ? 'Draft' : 'Unmatched'}</td>
      <td>${f.printJobNumber != null ? pjLabel(f.printJobNumber) : ''}</td>
    </tr>`).join('');
  const html = `<!DOCTYPE html><html><head><title>Design Files — ${tabLabel}</title>
    <style>
      body{font-family:Arial,sans-serif;font-size:12px;margin:20px}
      h2{font-size:14px;margin-bottom:8px}
      table{border-collapse:collapse;width:100%}
      th,td{border:1px solid #ddd;padding:5px 8px;text-align:left}
      th{background:#f5f5f5;font-weight:bold}
      tr:nth-child(even){background:#fafafa}
    </style></head><body>
    <h2>Design Files — ${tabLabel} &nbsp;&nbsp; <small style="font-weight:normal;color:#888">${new Date().toLocaleString()}</small></h2>
    <table><thead><tr><th>File Name</th><th>Stage</th><th>Order #</th><th>Status</th><th>Print Job</th></tr></thead>
    <tbody>${rows}</tbody></table></body></html>`;
  const w = window.open('', '_blank');
  if (w) { w.document.write(html); w.document.close(); w.print(); }
}

// ─── StageChip ────────────────────────────────────────────────────────────────
function StageChip({ stageLabel: label, stageColor }) {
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

// In My Computer, a file's name opens the file itself from this PC's synced
// Drive folder (Admin → Network Files share root + the Windows misfile://
// opener). Elsewhere names stay plain text.
const LocalOpenContext = createContext(false);

export async function openLocalFile(file) {
  try {
    const { data } = await axios.get('/api/network-files/resolve', {
      params: { fileId: file.fileId }, cache: false,
    });
    if (!data?.success) throw new Error(data?.message || 'Could not find the file on this PC.');
    const target = getWorkflowLocalFilePath(data.result);
    if (!target) {
      throw new Error(data?.result?.driveLookupFailed
        ? 'Drive folder could not be resolved. Check the Drive connection in Admin → Network Files.'
        : 'The file was not found on this PC. Check Admin → Network Files share root and Drive anchor.');
    }
    await copyPathToClipboard(target); // Fallback if the Windows protocol handler is not installed.
    if (!launchMisFileUrl(target, { select: false })) throw new Error('Could not open the file.');
    toast.success('Opening file…');
    return true;
  } catch (error) {
    toast.error(error?.response?.data?.message || error.message || 'Unable to open the file.');
    return false;
  }
}

function LocalFileName({ file }) {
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

// ─── List row ─────────────────────────────────────────────────────────────────
/** A file confirmed as a real MIS order — not a draft, not a temp order. */
function isConfirmedOrder(file) {
  return isConfirmedArchiveOrder(file);
}

function rowColors(file, checked) {
  const hasPrintJob = file.printJobNumber != null;
  const hasRealOrder = isConfirmedOrder(file);
  const isTempOrder = file.isTemporaryOrder;
  const isUnmatched = !file.matched && !file.isDraft;
  if (checked)      return { bg: 'primary.50',   bgHover: 'primary.100',   border: 'primary.main'  };
  // Confirmed orders read green first — that is the state people scan for.
  if (hasRealOrder) return { bg: '#e8f5e9',       bgHover: '#c8e6c9',       border: 'success.300'   };
  if (hasPrintJob)  return { bg: '#f3e5f5',       bgHover: '#e1bee7',       border: '#ce93d8'       };
  if (isTempOrder)  return { bg: 'warning.50',    bgHover: 'warning.100',   border: 'warning.200'   };
  if (isUnmatched)  return { bg: 'warning.50',    bgHover: 'warning.100',   border: 'warning.200'   };
  return              { bg: 'transparent',        bgHover: 'action.hover',  border: 'divider'       };
}

// Two-line layout: line 1 is the icon + filename + kebab menu only, so the
// filename always gets the row's full width instead of competing with a
// stage chip and a row of separate action buttons; line 2 (if there's
// anything to show) carries the compact status/customer/assignee badges.
// hideStageChip skips the per-file stage chip entirely — used by the
// Design Board, where every card in a column already shares one stage, so
// repeating it on every card added noise without adding information.
function FileListRow({ file, checked, onToggle, onRename, onConfirm, onCreatePrintJob, onEditPrintJob, onRelink, onAssign, onDeliver, onMoveToPrint, viewOnly, hideStageChip }) {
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
function FileCard({ file, checked, onToggle, onRename, onConfirm, onCreatePrintJob, onEditPrintJob, onRelink, onAssign, onDeliver, onMoveToPrint, viewOnly, hideStageChip }) {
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

function MasterFieldAdd({ label, onClick, disabled }) {
  return (
    <Tooltip title={label}>
      <span>
        <IconButton size="small" disabled={disabled} onClick={onClick}
          aria-label={label} sx={{ border: '1px solid', borderColor: 'primary.light', borderRadius: 1, color: 'primary.main', p: 0.65 }}>
          <AddRoundedIcon sx={{ fontSize: 17 }} />
        </IconButton>
      </span>
    </Tooltip>
  );
}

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

// Confirm-final rows keep their own field names (itemName, qty, rate, amount,
// remark); the shared price-list helpers work on order lines (Quantity, Rate,
// Amount, Remark), so each change goes through these two adapters.
let confirmRowSeq = 0;
const newConfirmRow = () => ({ _key: `confirm-line-${++confirmRowSeq}`, itemName: '', qty: 1, rate: '', amount: '', remark: '' });
const confirmRowAsLine = (row) => ({
  ...row,
  Quantity: parseFloat(row.qty) || 0,
  Rate: parseFloat(row.rate) || 0,
  Amount: parseFloat(row.amount) || 0,
  Remark: row.remark || '',
});
const confirmRowFromLine = (line) => {
  const { Rate, Amount, Remark, ...rest } = line;
  delete rest.Quantity;
  return { ...rest, rate: Rate ? String(Rate) : '', amount: Amount ? String(Amount) : '', remark: Remark || '' };
};
const viaLine = (row, fn) => confirmRowFromLine(fn(confirmRowAsLine(row)));

export function ConfirmFinalDialog({ open, file, onClose, onSuccess, fromArchive = false, cacheScope = 'current-user' }) {
  const [customer, setCustomer] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [customerInput, setCustomerInput] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [orderMode, setOrderMode] = useState('note');
  const [noteText, setNoteText] = useState('');
  const [items, setItems] = useState(() => [newConfirmRow()]);
  const pricedItems = usePricedItems();
  const [canChangeRate, setCanChangeRate] = useState(false);
  const [extraCharges, setExtraCharges] = useState([]);
  const [itemOptions, setItemOptions] = useState([]);
  const [stage, setStage] = useState(fromArchive ? 'print' : 'new_design');
  const [assigneeId, setAssigneeId] = useState('');
  const [assignees, setAssignees] = useState([]);
  const [stageShortcuts, setStageShortcuts] = useState([]);
  const [stageShortcutId, setStageShortcutId] = useState('');
  const [addKind, setAddKind] = useState('');
  const [addItemIndex, setAddItemIndex] = useState(0);
  const [loadingData, setLoadingData] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) {
      setCustomer(null); setCustomerInput(''); setMobileNumber('');
      setOrderMode('note'); setError(''); setExtraCharges([]); setAssigneeId('');
      setAddKind(''); setStageShortcutId('');
      setItems([newConfirmRow()]);
      return undefined;
    }
    let active = true;
    setStage(fromArchive ? 'print' : 'new_design');
    setStageShortcutId('');
    setNoteText((file?.fileName || '').replace(/\.[^.]+$/, ''));
    const resources = ['customers', 'items', 'assignees', 'shortcuts'];
    const cached = resources.map((resource) => readConfirmOptions(cacheScope, resource));
    if (cached[0]) setCustomers(cached[0]);
    if (cached[1]) setItemOptions(cached[1]);
    if (cached[2]) setAssignees(cached[2]);
    if (cached[3]) setStageShortcuts(cached[3]);
    setLoadingData(cached.some((value) => value === null));
    Promise.all([
      loadConfirmOptions(cacheScope, 'customers', () =>
        axios.get('/api/customers/GetCustomerList').then((res) => res.data?.result || [])),
      loadConfirmOptions(cacheScope, 'items', () =>
        axios.get('/api/items/GetItemList').then((res) => res.data?.result || [])),
      loadConfirmOptions(cacheScope, 'assignees', () =>
        fetchAssignees().then((res) => (res.data?.result || []).filter((a) => a.type === 'payable'))
          .catch(() => [])),
      loadConfirmOptions(cacheScope, 'shortcuts', () =>
        axios.get('/api/design-files/confirm-stage-shortcuts', { cache: false })
          .then((res) => res.data?.result || []).catch(() => [])),
    ])
      .then(([customerRows, itemRows, assigneeRows, shortcutRows]) => {
        if (!active) return;
        setCustomers(customerRows);
        setItemOptions(itemRows);
        setAssignees(assigneeRows);
        setStageShortcuts(shortcutRows);
      })
      .catch(() => {})
      .finally(() => { if (active) setLoadingData(false); });
    return () => { active = false; };
  }, [open, cacheScope]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleMasterCreated = async ({ kind, name, saved, canonicalStage }) => {
    const exact = (rowName) => String(rowName || '').trim().toLowerCase() === name.toLowerCase();
    if (kind === 'customer') {
      const { data } = await axios.get('/api/customers/GetCustomerList', { cache: false });
      const updated = data?.result || [];
      const added = updated.find((row) => exact(row.Customer_name));
      if (!added) throw new Error('Customer saved but was not returned by the refreshed list. Reopen to refresh.');
      replaceConfirmOptions(cacheScope, 'customers', updated);
      setCustomers(updated);
      setCustomer(added);
      setCustomerInput(`${added.Customer_name}${added.Mobile ? ` — ${added.Mobile}` : ''}`);
      setMobileNumber(added.Mobile || '');
    } else if (kind === 'assignee') {
      const { data } = await axios.get('/api/assignees', { cache: false });
      const updated = (data?.result || []).filter((row) => row.type === 'payable');
      const added = updated.find((row) => exact(row.name));
      if (!added) throw new Error('Assignable party saved but not found in the refreshed list.');
      replaceConfirmOptions(cacheScope, 'assignees', updated);
      setAssignees(updated);
      setAssigneeId(added.id);
    } else if (kind === 'item') {
      const { data } = await axios.get('/api/items/GetItemList', { cache: false });
      const updated = data?.result || [];
      const added = updated.find((row) => saved?.Item_uuid
        ? row.Item_uuid === saved.Item_uuid
        : exact(row.Item_name));
      if (!added) throw new Error('Item saved but not found in the refreshed master list.');
      replaceConfirmOptions(cacheScope, 'items', updated);
      setItemOptions(updated);
      setOrderMode('items');
      setItems((previous) => previous.map((row, i) =>
        i === addItemIndex ? viaLine({ ...row, itemName: added.Item_name }, clearPricing) : row
      ));
    } else if (kind === 'stage') {
      const { data } = await axios.get('/api/design-files/confirm-stage-shortcuts', { cache: false });
      const updated = data?.result || [];
      const added = updated.find((row) => saved?.id ? row.id === saved.id : exact(row.label));
      if (!added) throw new Error('Stage shortcut saved but not returned by the refreshed list.');
      replaceConfirmOptions(cacheScope, 'shortcuts', updated);
      setStageShortcuts(updated);
      setStage(added.canonicalStage || canonicalStage);
      setStageShortcutId(added.id);
    }
    setAddKind('');
  };

  const stageChoices = [...new Map(STAGE_GROUPS.flatMap((group) =>
    group.sections.map((section) => [sectionStage(section), {
      value: sectionStage(section), label: section.label,
    }])
  )).values()];

  const addItemRow = () => setItems((prev) => [...prev, newConfirmRow()]);
  const removeItemRow = (i) => setItems((prev) => prev.filter((_, idx) => idx !== i));
  const sortItemsAZ = () => setItems((prev) => [...prev].sort((a, b) =>
    String(a.itemName || '').localeCompare(String(b.itemName || ''), undefined, { sensitivity: 'base' })
  ));
  // The price list for a row comes from its item name, as the server works it out.
  const pricedFor = (row) => {
    const name = String(row?.itemName || '').trim().toLowerCase();
    if (!name) return null;
    const uuid = itemOptions.find((o) => String(o?.Item_name || '').trim().toLowerCase() === name)?.Item_uuid;
    return uuid ? pricedItems.get(uuid) || null : null;
  };
  const patchRow = (rowKey, fn) =>
    setItems((prev) => prev.map((row) => (row._key === rowKey ? viaLine(row, fn) : row)));

  const updateItem = (i, field, value) => {
    setItems((prev) => prev.map((row, idx) => {
      if (idx !== i) return row;
      if (field === 'itemName' && value !== row.itemName) {
        return viaLine({ ...row, itemName: value }, clearPricing);
      }
      if (field === 'rate' && row.quoted) {
        return viaLine(row, (line) => applyRateEdit(line, value));
      }
      const updated = field === 'qty' ? viaLine({ ...row, qty: value }, releaseRate) : { ...row, [field]: value };
      if (field === 'qty' || field === 'rate') {
        const qty = parseFloat(field === 'qty' ? value : row.qty) || 0;
        const rate = parseFloat(field === 'rate' ? value : row.rate) || 0;
        updated.amount = qty && rate ? String(qty * rate) : '';
      }
      return updated;
    }));
  };

  const updateCharge = (i, field, value) =>
    setExtraCharges((prev) => prev.map((c, idx) => (idx === i ? { ...c, [field]: value } : c)));

  // Only the people tagged for the stage that was picked — the same rule the
  // Workflow board's assign menu uses. Nobody tagged yet → everyone, so the
  // picker is never a dead end.
  const stageCapability = STAGE_TO_CAPABILITY[stage] || 'design';
  const stageAssignees = assignees.filter((a) => a.capabilities?.includes(stageCapability));
  const assigneeOptions = stageAssignees.length ? stageAssignees : assignees;

  useEffect(() => {
    if (assigneeId && !assigneeOptions.some((a) => a.id === assigneeId)) setAssigneeId('');
  }, [stage, assigneeOptions, assigneeId]);

  const itemsTotal = items.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);
  const chargesTotal = extraCharges.reduce((s, c) => s + (parseFloat(c.amount) || 0), 0);
  const grandTotal = itemsTotal + chargesTotal;

  const handleSubmit = async () => {
    if (!customer) return;
    const isDetailed = orderMode === 'items';
    if (!isDetailed && !noteText.trim()) return;
    if (isDetailed && !items.some((r) => r.itemName.trim())) return;
    setSubmitting(true); setError('');
    try {
      const res = await axios.post('/api/design-files/confirm-final', {
        fileId: file.fileId, fileName: file.fileName,
        orderUuid: file.orderUuid || undefined,
        customerUuid: customer.Customer_uuid,
        itemDetails: isDetailed ? '' : noteText.trim(),
        mobileNumber: mobileNumber.trim(),
        orderMode: isDetailed ? 'items' : 'note',
        items: isDetailed
          ? items
              .filter((r) => r.itemName.trim())
              .map((r) => {
                const priceChoice = choicePayload(r, pricedFor(r));
                return {
                  itemName: r.itemName,
                  qty: parseFloat(r.qty) || 1,
                  rate: parseFloat(r.rate) || 0,
                  amount: parseFloat(r.amount) || 0,
                  remark: r.remark || '',
                  ...(priceChoice ? { priceChoice } : {}),
                };
              })
          : [],
        extraCharges: isDetailed
          ? extraCharges
              .filter((c) => String(c.label || '').trim() && parseFloat(c.amount) > 0)
              .map((c) => ({ label: c.label.trim(), amount: parseFloat(c.amount) }))
          : [],
        stage,
        assigneeId: assigneeId || null,
        fromArchive,
      });
      const folderNote = res.data?.printFolderName ? ` · Printing/${res.data.printFolderName}` : '';
      const billNote = res.data?.invoicePosted
        ? ` · invoice ₹${Number(res.data.itemsTotal || 0).toLocaleString('en-IN')} posted`
        : '';
      onSuccess(
        `Order #${res.data.orderNumber} ${res.data.reusedExistingOrder ? 'confirmed (existing number retained)' : 'created'} — "${file.fileName}" confirmed${billNote}${folderNote}`,
        'success',
        {
          fileId: file.fileId,
          orderNumber: res.data.orderNumber,
          orderUuid: res.data.orderUuid,
          newName: res.data.renamed ? res.data.newName : file.fileName,
          stage: res.data.stage || stage,
          customerName: customer.Customer_name,
        }
      );
      onClose();
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Failed to confirm');
    } finally { setSubmitting(false); }
  };

  const filteredCustomers = customers.filter((c) => {
    if (!customerInput) return true;
    const q = customerInput.toLowerCase();
    return c.Customer_name?.toLowerCase().includes(q) || c.Mobile?.toLowerCase().includes(q);
  });

  const canSubmit = customer && !submitting && (
    orderMode === 'note' ? noteText.trim() : items.some((r) => r.itemName.trim())
  );

  return (
    <Dialog open={open} onClose={addKind ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography fontWeight={700}>{file?.orderUuid ? `Confirm existing MIS order #${file.orderNumber}` : 'Confirm Final File → Create Order'}</Typography>
          <IconButton size="small" onClick={onClose}><CloseRoundedIcon fontSize="small" /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent sx={{ pt: 1 }}>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2, fontSize: 12 }}>
          File: <strong>{file?.fileName}</strong>
        </Typography>
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <Stack direction="row" alignItems="center" spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
            <Autocomplete
              sx={{ flex: 1, minWidth: 0 }}
              options={filteredCustomers} value={customer}
              onChange={(_, v) => { setCustomer(v); if (v?.Mobile) setMobileNumber(v.Mobile); }}
              inputValue={customerInput} onInputChange={(_, v) => setCustomerInput(v)}
              getOptionLabel={(c) => `${c.Customer_name}${c.Mobile ? ` — ${c.Mobile}` : ''}`}
              isOptionEqualToValue={(a, b) => a.Customer_uuid === b.Customer_uuid}
              loading={loadingData} disabled={submitting}
              renderInput={(params) => (
                <TextField {...params} label="Customer *" placeholder="Search by name or mobile…" size="small"
                  InputProps={{ ...params.InputProps, endAdornment: <>{loadingData ? <CircularProgress size={14} /> : null}{params.InputProps.endAdornment}</> }}
                />
              )}
            />
            <MasterFieldAdd label="Add new customer" onClick={() => setAddKind('customer')} disabled={submitting} />
            </Stack>
            <TextField label="Mobile Number" value={mobileNumber}
              onChange={(e) => setMobileNumber(e.target.value)}
              size="small" disabled={submitting} sx={{ width: { xs: '100%', sm: 160 } }}
            />
          </Stack>

          {/* Stage + assignee — the assignee also names the Printing folder
              this order gets ("793 Anand"). */}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>

            <Stack direction="row" alignItems="center" spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
              <TextField select label="Stage" size="small"
                value={stageShortcutId ? 'shortcut:' + stageShortcutId : stage}
                onChange={(event) => {
                  const chosen = String(event.target.value);
                  if (chosen.startsWith('shortcut:')) {
                    const shortcut = stageShortcuts.find((row) => 'shortcut:' + row.id === chosen);
                    if (shortcut) {
                      setStage(shortcut.canonicalStage);
                      setStageShortcutId(shortcut.id);
                    }
                  } else {
                    setStage(chosen);
                    setStageShortcutId('');
                  }
                }}
                disabled={submitting} sx={{ flex: 1, minWidth: 0 }}>
                {STAGE_GROUPS.flatMap((group) => [
                  <ListSubheader key={group.label} sx={{ fontSize: 11, fontWeight: 800, lineHeight: 2, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                    {group.label}
                  </ListSubheader>,
                  ...group.sections.map((section) => (
                    <MenuItem key={section.key} value={sectionStage(section)} sx={{ fontSize: 13 }}>
                      {section.label}
                    </MenuItem>
                  )),
                ])}
                {stageShortcuts.length > 0 && <ListSubheader>Stage shortcuts</ListSubheader>}
                {stageShortcuts.map((row) => (
                  <MenuItem key={row.id} value={'shortcut:' + row.id} sx={{ fontSize: 13 }}>
                    {row.label} (follows {stageChoices.find((opt) => opt.value === row.canonicalStage)?.label || row.canonicalStage})
                  </MenuItem>
                ))}
              </TextField>
              <MasterFieldAdd label="Add stage shortcut" onClick={() => setAddKind('stage')} disabled={submitting} />
            </Stack>
            <Stack direction="row" alignItems="center" spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
            <TextField
              select label="Assign to" size="small" value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              disabled={submitting || loadingData}
              helperText={
                stageAssignees.length
                  ? `${CAPABILITY_LABELS[stageCapability] || 'Stage'} parties · goes on the Printing folder`
                  : `Nobody tagged for ${CAPABILITY_LABELS[stageCapability] || 'this stage'} yet — showing everyone`
              }
              sx={{ flex: 1, minWidth: 0 }}
            >
              <MenuItem value="" sx={{ fontSize: 13, fontStyle: 'italic' }}>Unassigned</MenuItem>
              {assigneeOptions.map((a) => (
                <MenuItem key={a.id} value={a.id} sx={{ fontSize: 13 }}>{a.name}</MenuItem>
              ))}
            </TextField>

              <MasterFieldAdd label="Add new assignable party" onClick={() => setAddKind('assignee')} disabled={submitting} />
            </Stack>
          </Stack>

          {/* Order type toggle */}
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11 }}>Order type:</Typography>
            <Button size="small" variant={orderMode === 'note' ? 'contained' : 'outlined'}
              onClick={() => setOrderMode('note')} disabled={submitting}
              sx={{ fontSize: 11, py: 0.3, px: 1, minHeight: 26 }}
            >Simple Note</Button>
            <Button size="small" variant={orderMode === 'items' ? 'contained' : 'outlined'}
              onClick={() => setOrderMode('items')} disabled={submitting}
              sx={{ fontSize: 11, py: 0.3, px: 1, minHeight: 26 }}
            >Detailed Items</Button>
            <MasterFieldAdd label="Add new item to master"
              onClick={() => { setAddItemIndex(0); setAddKind('item'); }} disabled={submitting} />
          </Stack>

          {orderMode === 'note' ? (
            <TextField label="Description / Item Details *"
              value={noteText} onChange={(e) => setNoteText(e.target.value)}
              size="small" disabled={submitting} multiline minRows={2}
              placeholder="e.g. Flex Banner 4x3, Visiting Card 100pcs"
            />
          ) : (
            /* Same shape as the delivery report's Create Invoice form: one
               row per line (item · qty · rate · amount · delete) with the
               line remark under it, then additional charges and a grand
               total. */
            <Box>
              {items.map((row, i) => {
                const priced = pricedFor(row);
                const locked = rateLocked(row, canChangeRate);
                return (
                <Grid container spacing={1} key={row._key || i} alignItems="center" sx={{ mb: 1 }}>
                  <Grid item xs={12} md={5}>
                    <Stack direction="row" spacing={0.5} alignItems="center">
                    <Autocomplete
                      sx={{ flex: 1, minWidth: 0 }}
                      freeSolo
                      options={itemOptions}
                      value={row.itemName}
                      onChange={(_, v) => updateItem(i, 'itemName', typeof v === 'string' ? v : v?.Item_name || '')}
                      onInputChange={(_, v) => updateItem(i, 'itemName', v)}
                      getOptionLabel={(o) => (typeof o === 'string' ? o : o?.Item_name || '')}
                      disabled={submitting}
                      renderInput={(params) => (
                        <TextField {...params} size="small" placeholder="Select item" />
                      )}
                    />
                    <MasterFieldAdd label={'Add new item beside row ' + (i + 1)}
                      onClick={() => { setAddItemIndex(i); setAddKind('item'); }} disabled={submitting} />
                    </Stack>
                  </Grid>
                  <Grid item xs={4} md={2}>
                    <TextField size="small" type="number" placeholder="Qty" fullWidth value={row.qty}
                      onChange={(e) => updateItem(i, 'qty', e.target.value)}
                      disabled={submitting} inputProps={{ min: 1 }}
                    />
                  </Grid>
                  <Grid item xs={4} md={2}>
                    <TextField size="small" type="number" placeholder="Rate" fullWidth value={row.rate}
                      onChange={(e) => updateItem(i, 'rate', e.target.value)}
                      disabled={submitting}
                      inputProps={{ min: 0, readOnly: locked, 'aria-label': `Rate, row ${i + 1}` }}
                      helperText={locked ? 'From price list' : undefined}
                    />
                  </Grid>
                  <Grid item xs={3} md={2}>
                    <Box sx={{ px: 1, py: 0.9, bgcolor: 'action.hover', borderRadius: 1, fontWeight: 700, fontSize: 13, textAlign: 'right' }}>
                      ₹{Number(row.amount || 0).toLocaleString('en-IN')}
                    </Box>
                  </Grid>
                  <Grid item xs={1} md={1}>
                    <IconButton size="small" onClick={() => removeItemRow(i)}
                      disabled={submitting || items.length === 1}
                      sx={{ color: 'error.main' }}
                    >
                      <DeleteRoundedIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </Grid>
                  <Grid item xs={12}>
                    <TextField size="small" fullWidth placeholder="Remark (this line)"
                      value={row.remark || ''} onChange={(e) => updateItem(i, 'remark', e.target.value)}
                      disabled={submitting}
                      inputProps={{ style: { fontSize: 12 } }}
                    />
                  </Grid>
                  {priced ? (
                    <Grid item xs={12}>
                      <LinePriceChoices
                        itemUuid={priced.itemUuid}
                        info={priced}
                        qty={parseFloat(row.qty) || 0}
                        choice={row.priceChoice}
                        onChoice={(choice) => patchRow(row._key, (line) => applyChoice(line, choice))}
                        onQuote={(q, extra) => {
                          if (typeof extra?.canChangeRate === 'boolean' && (q || extra.message)) setCanChangeRate(extra.canChangeRate);
                          patchRow(row._key, (line) => applyQuote(line, q, extra));
                        }}
                      />
                      {row.rateEdited && row.quoted ? (
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Typography variant="caption" color="warning.main">
                            {`Rate changed by hand · price list gives ₹${Number(row.quoted.amount).toLocaleString('en-IN')}`}
                          </Typography>
                          {canChangeRate ? (
                            <Button size="small" onClick={() => patchRow(row._key, restorePriceListRate)}>
                              Use price list
                            </Button>
                          ) : null}
                        </Stack>
                      ) : null}
                      {row.noPrice ? (
                        <Typography variant="caption" color="text.secondary">Not in the price list: type the rate.</Typography>
                      ) : null}
                    </Grid>
                  ) : null}
                </Grid>
                );
              })}

              <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
                <Button size="small" variant="contained" startIcon={<AddRoundedIcon />}
                  onClick={addItemRow} disabled={submitting}
                >
                  Add Item
                </Button>
                <Button size="small" variant="outlined" onClick={sortItemsAZ}
                  disabled={submitting || items.length < 2}
                >
                  Sort A→Z
                </Button>
              </Stack>

              <Divider />

              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 1.5, mb: 0.5 }}>
                <Typography variant="body2" fontWeight={700}>Additional Charges</Typography>
                <Button size="small" onClick={() => setExtraCharges((prev) => [...prev, { label: '', amount: '' }])}
                  disabled={submitting}
                >
                  + Add
                </Button>
              </Stack>
              {extraCharges.length === 0 ? (
                <Typography variant="caption" color="text.disabled" sx={{ fontStyle: 'italic' }}>
                  No extra charges (e.g. freight, packing)
                </Typography>
              ) : extraCharges.map((c, i) => (
                <Stack direction="row" spacing={1} alignItems="center" key={i} sx={{ mb: 0.75 }}>
                  <TextField size="small" placeholder="Label (e.g. Freight)" value={c.label}
                    onChange={(e) => updateCharge(i, 'label', e.target.value)}
                    disabled={submitting} sx={{ flex: 1 }}
                  />
                  <TextField size="small" type="number" placeholder="Amount" value={c.amount}
                    onChange={(e) => updateCharge(i, 'amount', e.target.value)}
                    disabled={submitting} inputProps={{ min: 0 }} sx={{ width: 120 }}
                  />
                  <IconButton size="small" sx={{ color: 'error.main' }} disabled={submitting}
                    onClick={() => setExtraCharges((prev) => prev.filter((_, idx) => idx !== i))}
                  >
                    <DeleteRoundedIcon sx={{ fontSize: 16 }} />
                  </IconButton>
                </Stack>
              ))}

              <Divider sx={{ mt: 1.5 }} />
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ pt: 1.5 }}>
                <Typography variant="body2" color="text.secondary">Grand Total</Typography>
                <Typography variant="h6" fontWeight={800} color="primary.main">
                  ₹{grandTotal.toLocaleString('en-IN')}
                </Typography>
              </Stack>
            </Box>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={submitting}>Cancel</Button>
        <Button variant="contained" color="success" onClick={handleSubmit}
          disabled={!canSubmit}
          startIcon={submitting ? <CircularProgress size={14} /> : <AssignmentTurnedInRoundedIcon />}
        >
          {file?.orderUuid ? `Confirm Order #${file.orderNumber}` : 'Confirm & Create Order'}
        </Button>
      </DialogActions>
      <ConfirmFinalMasterAddDialog
        kind={addKind} onClose={() => setAddKind('')}
        cacheScope={cacheScope} onCreated={handleMasterCreated}
        stage={stage} stageCapability={stageCapability} stageOptions={stageChoices}
      />
    </Dialog>
  );
}

// ─── Edit Print Job Dialog ────────────────────────────────────────────────────
function EditPrintJobDialog({ open, file, onClose, onSuccess }) {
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

// ─── Link Order Dialog ────────────────────────────────────────────────────────
function LinkOrderDialog({ open, selectedFiles, onClose, onSuccess, fromArchive = false }) {
  const [order, setOrder] = useState(null);
  const [options, setOptions] = useState([]);
  const [inputValue, setInputValue] = useState('');
  const [searching, setSearching] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const debounceRef = useRef(null);

  useEffect(() => { if (!open) { setOrder(null); setOptions([]); setInputValue(''); setError(''); } }, [open]);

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

  const handleQuickCreate = async () => {
    setSubmitting(true); setError('');
    try {
      const res = await axios.post('/api/design-files/auto-temp-orders', {
        files: selectedFiles.map((f) => ({ fileId: f.fileId, fileName: f.fileName, stageNumber: f.stageNumber, stageLabel: f.stageLabel })),
        fromArchive,
      });
      const { created = 0, renamed = 0, failed = 0 } = res.data || {};
      if (failed > 0) {
        onSuccess(`${created} TEMP order${created !== 1 ? 's' : ''} created, ${renamed} renamed, ${failed} failed`, 'warning');
      } else {
        onSuccess(`${created} TEMP order${created !== 1 ? 's' : ''} created and renamed in Drive`, 'success');
      }
      onClose();
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Failed to create temp orders');
    } finally { setSubmitting(false); }
  };

  const handleSubmit = async () => {
    if (!order) return;
    setSubmitting(true); setError('');
    try {
      const res = await axios.post('/api/design-files/link-order', {
        fileIds: selectedFiles.map((f) => f.fileId),
        orderUuid: order.Order_uuid,
        files: selectedFiles.map((f) => ({ fileId: f.fileId, fileName: f.fileName, stageNumber: f.stageNumber, stageLabel: f.stageLabel })),
      });
      const renameResults = res.data?.renameResults || {};
      const renamed = Object.values(renameResults).filter((r) => r.status === 'renamed').length;
      const failed = Object.values(renameResults).filter((r) => r.status === 'failed');
      const n = selectedFiles.length;
      if (failed.length > 0) {
        onSuccess(`${n} file${n !== 1 ? 's' : ''} linked to Order #${order.Order_Number} — ${failed.length} rename failed.`, 'warning');
      } else if (renamed > 0) {
        onSuccess(`${n} file${n !== 1 ? 's' : ''} linked and renamed to Order #${order.Order_Number}`, 'success');
      } else {
        onSuccess(`${n} file${n !== 1 ? 's' : ''} linked to Order #${order.Order_Number}`, 'success');
      }
      onClose();
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Failed to link');
    } finally { setSubmitting(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography fontWeight={700}>Link to Order</Typography>
          <IconButton size="small" onClick={onClose}><CloseRoundedIcon fontSize="small" /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent sx={{ pt: 1 }}>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {selectedFiles.length} file{selectedFiles.length !== 1 ? 's' : ''} selected
        </Typography>
        <Autocomplete
          options={options} value={order} onChange={(_, v) => setOrder(v)}
          inputValue={inputValue} onInputChange={(_, v) => setInputValue(v)}
          getOptionLabel={(o) => `#${o.Order_Number}${o.isTemporary ? ' [TEMP]' : ''}${o.customerName ? ` — ${o.customerName}` : ''} — ${o.orderNote || '(no note)'}`}
          isOptionEqualToValue={(a, b) => a.Order_uuid === b.Order_uuid}
          loading={searching} disabled={submitting}
          renderInput={(params) => (
            <TextField {...params} label="Search Order" placeholder="Type order number or description…" size="small"
              InputProps={{ ...params.InputProps, endAdornment: <>{searching ? <CircularProgress size={14} /> : null}{params.InputProps.endAdornment}</> }}
            />
          )}
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={submitting}>Cancel</Button>
        <Button variant="outlined" color="warning" onClick={handleQuickCreate}
          disabled={selectedFiles.length === 0 || submitting}
          startIcon={submitting ? <CircularProgress size={14} /> : <AutoFixHighRoundedIcon />}
          sx={{ mr: 'auto', order: -1 }}
        >
          Quick Create {selectedFiles.length > 0 ? selectedFiles.length : ''} & Rename
        </Button>
        <Button variant="contained" onClick={handleSubmit}
          disabled={!order || submitting}
          startIcon={submitting ? <CircularProgress size={14} /> : <LinkRoundedIcon />}
        >
          Link to Order
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ─── Auto Temp Dialog ─────────────────────────────────────────────────────────
function AutoTempDialog({ open, files, onClose, onSuccess, fromArchive = false }) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => { if (!open) { setResult(null); setError(''); } }, [open]);

  const handleRun = async () => {
    setRunning(true); setError('');
    try {
      const res = await axios.post('/api/design-files/auto-temp-orders', {
        files: files.map((f) => ({ fileId: f.fileId, fileName: f.fileName, stageNumber: f.stageNumber, stageLabel: f.stageLabel })),
        fromArchive,
      });
      setResult(res.data);
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Failed');
    } finally { setRunning(false); }
  };

  const handleDone = () => {
    if (result?.created > 0) onSuccess(`Created ${result.created} TEMP order${result.created !== 1 ? 's' : ''} and renamed Drive files`, 'success');
    onClose();
  };

  return (
    <Dialog open={open} onClose={result ? handleDone : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography fontWeight={700}>Create Temp Orders</Typography>
          <IconButton size="small" onClick={result ? handleDone : onClose}><CloseRoundedIcon fontSize="small" /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent sx={{ pt: 1 }}>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {!result ? (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              This will create a TEMP placeholder order for each of the <strong>{files.length}</strong> unmatched file{files.length !== 1 ? 's' : ''} and rename them in Drive.
            </Typography>
            <Stack spacing={0.4}>
              {files.map((f) => (
                <Typography key={f.fileId} variant="caption" sx={{ display: 'block', color: 'text.secondary' }}>• {f.fileName}</Typography>
              ))}
            </Stack>
          </>
        ) : (
          <>
            <Alert severity={result.failed > 0 ? 'warning' : 'success'} sx={{ mb: 1.5 }}>
              {result.created} order{result.created !== 1 ? 's' : ''} created
              {result.renamed != null ? `, ${result.renamed} file${result.renamed !== 1 ? 's' : ''} renamed` : ''}
              {result.failed > 0 ? `, ${result.failed} failed` : ''}.
            </Alert>
            {result.results?.map((r, i) => (
              <Typography key={i} variant="caption" sx={{ display: 'block', color: r.status === 'created' ? 'success.main' : 'error.main' }}>
                {r.status === 'created' ? '✓' : '✗'} {r.fileName}{r.status === 'created' ? ` → Order #${r.orderNumber}` : ` — ${r.error || 'failed'}`}
              </Typography>
            ))}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {!result ? (
          <>
            <Button onClick={onClose} disabled={running}>Cancel</Button>
            <Button variant="contained" color="warning" onClick={handleRun} disabled={running || files.length === 0}
              startIcon={running ? <CircularProgress size={14} /> : <AutoFixHighRoundedIcon />}
            >
              Create {files.length} Temp Order{files.length !== 1 ? 's' : ''}
            </Button>
          </>
        ) : (
          <Button variant="contained" onClick={handleDone}>Done</Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

// ─── Print Job Dialog ─────────────────────────────────────────────────────────
function PrintJobDialog({ open, selectedFiles, onClose, onSuccess, validateFinal = false }) {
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
function DeliverDialog({ open, file, onClose, onSuccess }) {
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

// ─── Archive panel ────────────────────────────────────────────────────────────
function ArchiveDateSection({ section, onConfirm, onCreatePrintJob, onEditPrintJob, selectedIds, onToggle, onRelink, onAssign, onDeliver, viewMode }) {
  const [expanded, setExpanded] = useState(true);
  if (!section.files?.length) return null;
  const isActionable = section.stageNumber === 5 || section.stageNumber === 6;

  return (
    <Box>
      <Stack
        direction="row" alignItems="center" spacing={0.75}
        onClick={() => setExpanded((v) => !v)}
        sx={{ py: 0.4, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' }, borderRadius: 1, px: 0.5 }}
      >
        {section.stageLabel && <StageChip stageLabel={section.stageLabel} stageColor={section.stageColor} />}
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1, fontSize: 11 }}>
          {section.sectionName} — {section.files.length} file{section.files.length !== 1 ? 's' : ''}
        </Typography>
        {expanded ? <ExpandLessRoundedIcon sx={{ fontSize: 13 }} /> : <ExpandMoreRoundedIcon sx={{ fontSize: 13 }} />}
      </Stack>
      <Collapse in={expanded}>
        {viewMode === 'grid' ? (
          <Grid container spacing={0.75} sx={{ pl: 1, mt: 0.25 }}>
            {section.files.map((file) => (
              <Grid item xs={6} sm={4} md={3} key={file.fileId}>
                <FileCard
                  file={file}
                  viewOnly={!isActionable}
                  hideStageChip
                  checked={isActionable && selectedIds?.has(file.fileId)}
                  onToggle={isActionable && onToggle ? () => onToggle(file) : undefined}
                  onConfirm={section.stageNumber === 5 ? onConfirm : undefined}
                  onCreatePrintJob={section.stageNumber === 6 && file.printJobNumber == null ? onCreatePrintJob : undefined}
                  onEditPrintJob={section.stageNumber === 6 && file.printJobId ? onEditPrintJob : undefined}
                  onRelink={isActionable ? onRelink : undefined}
                  onAssign={isActionable ? onAssign : undefined}
                  onDeliver={onDeliver}
                />
              </Grid>
            ))}
          </Grid>
        ) : (
          <Stack spacing={0.35} sx={{ pl: 1, mt: 0.35 }}>
            {section.files.map((file) => (
              <FileListRow
                key={file.fileId}
                file={file}
                viewOnly={!isActionable}
                hideStageChip
                checked={isActionable && selectedIds?.has(file.fileId)}
                onToggle={isActionable && onToggle ? () => onToggle(file) : undefined}
                onConfirm={section.stageNumber === 5 ? onConfirm : undefined}
                onCreatePrintJob={section.stageNumber === 6 && file.printJobNumber == null ? onCreatePrintJob : undefined}
                onEditPrintJob={section.stageNumber === 6 && file.printJobId ? onEditPrintJob : undefined}
                onRelink={isActionable ? onRelink : undefined}
                onAssign={isActionable ? onAssign : undefined}
                onDeliver={onDeliver}
              />
            ))}
          </Stack>
        )}
      </Collapse>
    </Box>
  );
}

function ArchiveDateGroup({ dateGroup, onConfirm, onCreatePrintJob, onEditPrintJob, selectedIds, onToggle, onRelink, onAssign, onDeliver, viewMode }) {
  const [expanded, setExpanded] = useState(true);
  const folderSummary = archiveFolderSummary([dateGroup]);
  const folderColor = archiveFolderStatusSx[folderSummary.status];
  return (
    <Box sx={{ mb: 0.75 }}>
      <Stack
        direction="row" alignItems="center" spacing={1}
        onClick={() => setExpanded((v) => !v)}
         sx={{ py: 0.6, px: 1.5, cursor: 'pointer', bgcolor: folderColor.bgcolor, color: folderColor.color,
          border: '1px solid', borderColor: folderColor.borderColor, borderRadius: 1.5,
          '&:hover': { bgcolor: folderColor.hoverBg } }}
      >
        {expanded ? <ExpandLessRoundedIcon sx={{ fontSize: 14, color: 'text.secondary' }} /> : <ExpandMoreRoundedIcon sx={{ fontSize: 14, color: 'text.secondary' }} />}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" fontWeight={600} sx={{ fontSize: 12 }}>{dateGroup.dateName}</Typography>
          {dateGroup.monthName && (
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10, lineHeight: 1 }}>{dateGroup.monthName}</Typography>
          )}
        </Box>
        <Chip label={folderSummary.pending ? `${folderSummary.pending} pending` : 'All confirmed'}
          size="small" color={folderSummary.pending ? 'warning' : 'success'}
          sx={{ fontWeight: 700, fontSize: 10, height: 20, '& .MuiChip-label': { px: 0.75 } }} />
        <Chip label={`${dateGroup.fileCount} file${dateGroup.fileCount !== 1 ? 's' : ''}`} size="small"
          sx={{ fontSize: 10, height: 18, bgcolor: 'background.paper', '& .MuiChip-label': { px: 0.75 } }} />
      </Stack>
      <Collapse in={expanded}>
        <Stack spacing={0.6} sx={{ px: 1, pt: 0.6 }}>
          {dateGroup.sections.map((section, i) => (
            <ArchiveDateSection key={i} section={section}
              onConfirm={onConfirm} onCreatePrintJob={onCreatePrintJob} onEditPrintJob={onEditPrintJob}
              selectedIds={selectedIds} onToggle={onToggle} onRelink={onRelink} onAssign={onAssign} onDeliver={onDeliver} viewMode={viewMode}
            />
          ))}
        </Stack>
      </Collapse>
    </Box>
  );
}

// "By Type" view — flat rows per type, grouped by date
/** One folder in the archive browser — month or date. */
function FolderTile({ name, caption, onOpen, summary }) {
  const folderColor = archiveFolderStatusSx[summary?.status || 'empty'];
  const hasFiles = (summary?.total || 0) > 0;
  return (
    <Paper
      variant="outlined"
      onClick={onOpen}
      sx={{
        p: 1, borderRadius: 2, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 1,
        minWidth: 0, transition: 'background-color .12s, box-shadow .12s',
        bgcolor: folderColor.bgcolor, borderColor: folderColor.borderColor,
        '&:hover': { bgcolor: folderColor.hoverBg, boxShadow: 1 },
      }}
    >
      <FolderRoundedIcon sx={{ color: folderColor.iconColor, fontSize: 26, flexShrink: 0 }} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="body2" fontWeight={700} noWrap sx={{ fontSize: 12.5 }}>{name}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>{caption}</Typography>
        {hasFiles && <Typography variant="caption" sx={{ display: 'block', mt: 0.25, fontSize: 10,
          fontWeight: 800, color: folderColor.color }}>
          {summary.pending ? `⚠ ${summary.pending} pending confirmation` : '✓ All confirmed'}
        </Typography>}
      </Box>
    </Paper>
  );
}

/** Breadcrumb row for My Computer › 3 Clients › … */
function MyComputerCrumbs({ trail }) {
  return (
    <Stack direction="row" alignItems="center" spacing={0.25} sx={{ mb: 1, flexWrap: 'wrap' }}>
      {trail.map((crumb, idx) => (
        <Stack key={`${crumb.label}-${idx}`} direction="row" alignItems="center" spacing={0.25}>
          {idx > 0 && <NavigateNextRoundedIcon sx={{ fontSize: 14, color: 'text.disabled' }} />}
          <Button
            size="small" onClick={crumb.onClick}
            startIcon={idx === 0 ? <ComputerRoundedIcon sx={{ fontSize: '14px !important' }} /> : null}
            sx={{ textTransform: 'none', fontWeight: idx === trail.length - 1 ? 700 : 500, minWidth: 0, px: 0.75, fontSize: 12 }}
          >
            {crumb.label}
          </Button>
        </Stack>
      ))}
    </Stack>
  );
}

/** The "3 Clients" Drive folder: customer folders, then their files. */
function ClientFoldersBrowser({ onExit }) {
  const [stack, setStack] = useState([]); // [{ id, name }] below 3 Clients
  const [state, setState] = useState({ loading: true, error: '', data: null });
  const current = stack[stack.length - 1] || null;

  useEffect(() => {
    let alive = true;
    setState((prev) => ({ ...prev, loading: true, error: '' }));
    axios.get('/api/design-files/client-folders', { params: current ? { folderId: current.id } : {}, cache: false })
      .then((res) => { if (alive) setState({ loading: false, error: '', data: res.data }); })
      .catch((err) => { if (alive) setState({ loading: false, error: err?.response?.data?.message || err.message || 'Could not open 3 Clients.', data: null }); });
    return () => { alive = false; };
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const trail = [
    { label: 'My Computer', onClick: onExit },
    { label: '3 Clients', onClick: () => setStack([]) },
    ...stack.map((f, i) => ({ label: f.name, onClick: () => setStack(stack.slice(0, i + 1)) })),
  ];
  const { data } = state;

  return (
    <Box sx={{ px: 1, pb: 1 }}>
      <MyComputerCrumbs trail={trail} />
      {state.loading && <LinearProgress sx={{ height: 2, mb: 1 }} aria-label="Loading 3 Clients" />}
      {state.error && <Alert severity="error" sx={{ mb: 1 }}>{state.error}</Alert>}
      {!state.loading && data && data.configured === false && (
        <Alert severity="info">The 3 Clients folder has not been set up yet (Design Files → Customer folders).</Alert>
      )}
      {data?.folders?.length > 0 && (
        <Grid container spacing={0.75} sx={{ mb: 1 }}>
          {data.folders.map((f) => (
            <Grid item xs={6} sm={4} md={3} key={f.id}>
              <FolderTile name={f.name} caption="Folder" onOpen={() => setStack([...stack, { id: f.id, name: f.name }])} />
            </Grid>
          ))}
        </Grid>
      )}
      {data?.files?.length > 0 && (
        <Stack spacing={0.5}>
          {data.files.map((file) => (
            <Paper key={`${file.fileId}-${file.fileName}`} variant="outlined"
              sx={{ px: 1, py: 0.6, borderRadius: 1.5, display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <InsertDriveFileRoundedIcon sx={{ fontSize: 16, color: 'text.secondary', flexShrink: 0 }} />
              <Typography variant="body2" sx={{ flex: 1, minWidth: 0, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <LocalFileName file={file} />
              </Typography>
              <FileLocalFolderButton file={file} />
            </Paper>
          ))}
        </Stack>
      )}
      {!state.loading && data?.configured && !data.folders?.length && !data.files?.length && (
        <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>This folder is empty.</Typography>
      )}
    </Box>
  );
}

/**
 * Workflow home → My Computer: the Drive folders as they are on this PC,
 * 1 Month (the month archive) and 3 Clients. A file name opens the file.
 */
function MyComputerPanel({ monthConfigured, ...archiveProps }) {
  const [place, setPlace] = useState(''); // '' | 'month' | 'clients'
  const exit = () => setPlace('');
  return (
    <LocalOpenContext.Provider value>
      {place === '' && (
        <Box sx={{ px: 1, pb: 1 }}>
          <MyComputerCrumbs trail={[{ label: 'My Computer', onClick: exit }]} />
          <Grid container spacing={0.75}>
            {monthConfigured && (
              <Grid item xs={6} sm={4} md={3}>
                <FolderTile name="1 Month" caption="Month folders" onOpen={() => setPlace('month')} />
              </Grid>
            )}
            <Grid item xs={6} sm={4} md={3}>
              <FolderTile name="3 Clients" caption="Customer folders" onOpen={() => setPlace('clients')} />
            </Grid>
          </Grid>
        </Box>
      )}
      {/* Kept mounted so 1 Month is already loaded when it is opened. */}
      {monthConfigured && (
        <Box sx={{ display: place === 'month' ? 'block' : 'none', height: '100%' }}>
          <ArchivePanel {...archiveProps} autoLoad onExit={exit} />
        </Box>
      )}
      {place === 'clients' && <ClientFoldersBrowser onExit={exit} />}
    </LocalOpenContext.Provider>
  );
}

function ArchivePanel({ onConfirm, confirmation, onEditPrintJob, viewMode, autoLoad = false, onExit = null }) {
  const { userName } = useAuth();
  const [archiveData, setArchiveData] = useState(() => readArchiveCache(userName));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(() => Boolean(readArchiveCache(userName)));
  const [archiveViewMode, setArchiveViewMode] = useState('folders'); // 'folders' | 'list'
  const [browsePath, setBrowsePath] = useState([]); // [] | [month] | [month, date]

  const [selectedMap, setSelectedMap] = useState({});
  const [relinkFile, setRelinkFile] = useState(null);
  const [deliverFile, setDeliverFile] = useState(null);
  const [archiveLinkOpen, setArchiveLinkOpen] = useState(false);
  const [archivePrintJobOpen, setArchivePrintJobOpen] = useState(false);
  const [archivePrintJobFiles, setArchivePrintJobFiles] = useState([]);
  const [archiveTempOpen, setArchiveTempOpen] = useState(false);
  const [archiveToast, setArchiveToast] = useState(null);
  const confirmationsRef = useRef(new Map());

  // Keep archive navigation and folder data local across tab changes.
  useEffect(() => {
    const cached = readArchiveCache(userName);
    setArchiveData(cached);
    setLoaded(Boolean(cached));
    setBrowsePath([]);
  }, [userName]);

  const loadArchive = useCallback(async (preservePath = false) => {
    setLoading(true); setError('');
    try {
      const res = await axios.get('/api/design-files/scan-archive', { cache: false });
      let snapshot = normalizeArchiveScan(res.data || {}, PRINTING_STAGE_NUMBER);
      for (const confirmed of confirmationsRef.current.values()) {
        snapshot = applyArchiveConfirmation(snapshot, confirmed);
      }
      writeArchiveCache(userName, snapshot);
      setArchiveData(snapshot);
      setLoaded(true);
      if (preservePath !== true) setBrowsePath([]);
      setSelectedMap({});
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Could not load archive.');
    } finally { setLoading(false); }
  }, [userName]);

  useEffect(() => {
    // Opened from the Workflow home: show the folders straight away, no Load button.
    if (autoLoad && !readArchiveCache(userName)) void loadArchive();
  }, [autoLoad, loadArchive, userName]);

  // The successful POST is authoritative: patch the card and folder counters
  // in memory, with no second Google Drive scan or server request.
  useEffect(() => {
    if (!confirmation?.fileId) return;
    confirmationsRef.current.set(confirmation.fileId, confirmation);
    setArchiveData((current) => {
      const updated = applyArchiveConfirmation(current, confirmation);
      if (updated !== current) writeArchiveCache(userName, updated);
      return updated;
    });
  }, [confirmation, userName]);

  const toggleSelect = useCallback((file) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[file.fileId]) delete next[file.fileId];
      else next[file.fileId] = file;
      return next;
    });
  }, []);

  const openPrintJobDialog = useCallback((files) => {
    setArchivePrintJobFiles(files);
    setArchivePrintJobOpen(true);
  }, []);

  const handleSinglePrintJob = useCallback((file) => {
    openPrintJobDialog([file]);
  }, [openPrintJobDialog]);

  const handleAssign = useCallback(async (file, party) => {
    try {
      const res = await axios.post('/api/design-files/assign', {
        fileId: file.fileId, fileName: file.fileName,
        orderUuid: file.orderUuid || null, orderNumber: file.orderNumber || null,
        assigneeId: party.id, assignedBy: userName,
      });
      setArchiveToast({ message: `Assigned to ${res.data?.assignedToName || party.name}`, severity: 'success' });
      loadArchive();
    } catch (err) {
      setArchiveToast({ message: err?.response?.data?.message || err.message || 'Failed to assign', severity: 'error' });
    }
  }, [loadArchive, userName]);

  const selectedFiles = Object.values(selectedMap);
  const selectedIds = new Set(Object.keys(selectedMap));

  const allFiles = archiveData?.dates?.flatMap((d) => d.sections.flatMap((s) => s.files)) || [];
  const unmatchedFiles = allFiles.filter((f) => !f.matched && !f.isDraft);

  const exportArchiveCSV = (selectedOnly = false) => {
    const rows = selectedOnly ? selectedFiles : allFiles;
    const dateStr = new Date().toISOString().slice(0, 10);
    triggerDownload(buildCSV(rows), `archive-${dateStr}.csv`, 'text/csv');
  };

  // Folder view: month folders → date folders → the files in that date.
  const monthFolders = (() => {
    const order = archiveData?.months || [];
    const map = new Map();
    (archiveData?.dates || []).forEach((d) => {
      const key = d.monthName || 'Other';
      const cur = map.get(key) || { name: key, dates: 0, files: 0, dateGroups: [] };
      cur.dates += 1;
      cur.files += d.fileCount || 0;
      cur.dateGroups.push(d);
      map.set(key, cur);
    });
    // Newest month first, matching how the date list is already sorted.
    return [...map.values()]
      .map(({ dateGroups, ...month }) => ({ ...month, summary: archiveFolderSummary(dateGroups) }))
      .sort((a, b) => order.indexOf(b.name) - order.indexOf(a.name));
  })();

  const openMonth = browsePath[0] || null;
  const dateFolders = openMonth
    ? (archiveData?.dates || []).filter((d) => (d.monthName || 'Other') === openMonth)
    : [];
  const openDateGroup = browsePath[1]
    ? dateFolders.find((d) => d.dateName === browsePath[1]) || null
    : null;

  if (!loaded && !loading && !error) {
    return (
      <Box sx={{ py: 4, textAlign: 'center' }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>Scan the month archive to find historical files.</Typography>
        <Button size="small" variant="outlined" startIcon={<ArchiveRoundedIcon />} onClick={loadArchive}>Load Archive</Button>
      </Box>
    );
  }

  if (loading && !loaded) return <Box sx={{ py: 2 }}><LinearProgress sx={{ height: 2 }} /></Box>;

  if (error && !loaded) {
    return (
      <Alert severity="error" sx={{ m: 1.5 }} action={<Button size="small" onClick={loadArchive}>Retry</Button>}>{error}</Alert>
    );
  }

  const { months = [], dates = [], summary } = archiveData || {};

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {loading && <LinearProgress sx={{ height: 2, mb: 0.5, flexShrink: 0 }} />}
      {error && <Alert severity="warning" sx={{ mx: 1.5, mb: 0.5 }} action={
        <Button size="small" onClick={() => loadArchive(true)}>Retry</Button>
      }>{error} — showing saved archive.</Alert>}
      {/* Archive header */}
      <Stack direction="row" alignItems="center" sx={{ px: 1.5, pb: 0.75, flexShrink: 0 }} spacing={1} flexWrap="wrap">
        {onExit && archiveViewMode === 'list' && (
          <Button size="small" onClick={onExit} startIcon={<ComputerRoundedIcon sx={{ fontSize: '14px !important' }} />}
            sx={{ textTransform: 'none', minWidth: 0, px: 0.75, fontSize: 12 }}>
            My Computer
          </Button>
        )}
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
          <strong>
            {months.length === 0 ? '—'
              : months.length === 1 ? months[0]
              : `${months.length} months`}
          </strong>
          {summary && ` · ${summary.total} files · ${summary.unmatched} unmatched`}
        </Typography>
        {/* View mode toggle */}
        <ToggleButtonGroup
          value={archiveViewMode} exclusive
          onChange={(_, v) => { if (v) setArchiveViewMode(v); }}
          size="small"
          sx={{ height: 24, '& .MuiToggleButton-root': { px: 0.75, py: 0, fontSize: 10, textTransform: 'none' } }}
        >
          <ToggleButton value="folders">Folders</ToggleButton>
          <ToggleButton value="list">List</ToggleButton>
        </ToggleButtonGroup>
        {unmatchedFiles.length > 0 && (
          <Button size="small" variant="outlined" color="warning"
            startIcon={<AutoFixHighRoundedIcon sx={{ fontSize: '13px !important' }} />}
            onClick={() => setArchiveTempOpen(true)}
            sx={{ fontSize: '0.72rem', py: 0.3, px: 0.9, minHeight: 24 }}
          >
            Create Temp ({unmatchedFiles.length})
          </Button>
        )}
        {allFiles.length > 0 && (
          <>
            <Tooltip title="Export all to CSV">
              <IconButton size="small" onClick={() => exportArchiveCSV(false)} sx={{ p: 0.4, color: 'text.secondary' }}>
                <FileDownloadRoundedIcon sx={{ fontSize: 14 }} />
              </IconButton>
            </Tooltip>
            <Tooltip title="Print archive list">
              <IconButton size="small" onClick={() => openPrintWindow(allFiles, 'Archive')} sx={{ p: 0.4, color: 'text.secondary' }}>
                <PrintRoundedIcon sx={{ fontSize: 14 }} />
              </IconButton>
            </Tooltip>
          </>
        )}
        <Tooltip title="Refresh archive">
          <IconButton size="small" onClick={() => loadArchive(true)} disabled={loading} sx={{ p: 0.4 }}>
            <RefreshRoundedIcon sx={{ fontSize: 14 }} />
          </IconButton>
        </Tooltip>
      </Stack>

      {/* File list */}
      <Box sx={{ flex: 1, overflowY: 'auto' }}>
        {dates.length === 0 ? (
          <Box sx={{ py: 3, textAlign: 'center' }}>
            <Typography variant="body2" color="text.secondary">No files found in archive folder.</Typography>
          </Box>
        ) : archiveViewMode === 'folders' ? (
          /* Folder view — the archive as it looks on the drive: month
             folders, then date folders, then the files themselves. */
          <Box sx={{ px: 1, pb: 1 }}>
            <Stack direction="row" alignItems="center" spacing={0.25} sx={{ mb: 1, flexWrap: 'wrap' }}>
              {onExit && (
                <>
                  <Button
                    size="small" onClick={onExit}
                    startIcon={<ComputerRoundedIcon sx={{ fontSize: '14px !important' }} />}
                    sx={{ textTransform: 'none', fontWeight: 500, minWidth: 0, px: 0.75, fontSize: 12 }}
                  >
                    My Computer
                  </Button>
                  <NavigateNextRoundedIcon sx={{ fontSize: 14, color: 'text.disabled' }} />
                </>
              )}
              <Button
                size="small" onClick={() => setBrowsePath([])}
                startIcon={onExit ? <FolderRoundedIcon sx={{ fontSize: '14px !important' }} /> : <ArchiveRoundedIcon sx={{ fontSize: '14px !important' }} />}
                sx={{ textTransform: 'none', fontWeight: browsePath.length === 0 ? 700 : 500, minWidth: 0, px: 0.75, fontSize: 12 }}
              >
                {onExit ? '1 Month' : 'Archive'}
              </Button>
              {browsePath.map((crumb, idx) => (
                <Stack key={crumb} direction="row" alignItems="center" spacing={0.25}>
                  <NavigateNextRoundedIcon sx={{ fontSize: 14, color: 'text.disabled' }} />
                  <Button
                    size="small" onClick={() => setBrowsePath(browsePath.slice(0, idx + 1))}
                    sx={{ textTransform: 'none', fontWeight: idx === browsePath.length - 1 ? 700 : 500, minWidth: 0, px: 0.75, fontSize: 12 }}
                  >
                    {crumb}
                  </Button>
                </Stack>
              ))}
            </Stack>

            {browsePath.length === 0 && (
              <Grid container spacing={0.75}>
                {monthFolders.map((m) => (
                  <Grid item xs={6} sm={4} md={3} key={m.name}>
                    <FolderTile
                      name={m.name}
                      caption={`${m.dates} date${m.dates === 1 ? '' : 's'} · ${m.files} file${m.files === 1 ? '' : 's'}`}
                      summary={m.summary}
                      onOpen={() => setBrowsePath([m.name])}
                    />
                  </Grid>
                ))}
              </Grid>
            )}

            {browsePath.length === 1 && (
              <Grid container spacing={0.75}>
                {dateFolders.map((d) => (
                  <Grid item xs={6} sm={4} md={3} key={d.dateFolderId}>
                    <FolderTile
                      name={d.dateName}
                      caption={`${d.fileCount} file${d.fileCount === 1 ? '' : 's'}`}
                      summary={archiveFolderSummary([d])}
                      onOpen={() => setBrowsePath([openMonth, d.dateName])}
                    />
                  </Grid>
                ))}
              </Grid>
            )}

            {browsePath.length === 2 && (
              openDateGroup ? (
                <Stack spacing={0.75}>
                  {openDateGroup.sections.map((section, i) => (
                    <ArchiveDateSection
                      key={i}
                      section={section}
                      onConfirm={onConfirm}
                      onCreatePrintJob={handleSinglePrintJob}
                      onEditPrintJob={onEditPrintJob}
                      selectedIds={selectedIds}
                      onToggle={toggleSelect}
                      onRelink={(file) => setRelinkFile(file)}
                      onAssign={handleAssign}
                      onDeliver={(file) => setDeliverFile(file)}
                      viewMode={viewMode}
                    />
                  ))}
                </Stack>
              ) : (
                <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>
                  This folder is empty.
                </Typography>
              )
            )}
          </Box>
        ) : (
          <Stack spacing={0.5} sx={{ px: 1, pb: 1 }}>
            {dates.map((dateGroup) => (
              <ArchiveDateGroup
                key={dateGroup.dateFolderId}
                dateGroup={dateGroup}
                onConfirm={onConfirm}
                onCreatePrintJob={handleSinglePrintJob}
                onEditPrintJob={onEditPrintJob}
                selectedIds={selectedIds}
                onToggle={toggleSelect}
                onRelink={(file) => setRelinkFile(file)}
                onAssign={handleAssign}
                onDeliver={(file) => setDeliverFile(file)}
                viewMode={viewMode}
              />
            ))}
          </Stack>
        )}
      </Box>

      {/* Selection action bar */}
      {selectedFiles.length > 0 && (
        <>
          <Divider />
          <Stack
            direction="row" alignItems="center" spacing={0.75}
            sx={{ px: 1.5, py: 0.65, bgcolor: 'primary.50', flexWrap: 'wrap', gap: 0.75, flexShrink: 0 }}
          >
            <Typography variant="body2" fontWeight={600} color="primary.main" sx={{ flex: 1, fontSize: 12 }}>
              {selectedFiles.length} selected
            </Typography>
            <Button size="small" variant="outlined"
              startIcon={<LinkRoundedIcon sx={{ fontSize: '13px !important' }} />}
              onClick={() => setArchiveLinkOpen(true)}
              sx={{ fontSize: '0.72rem', py: 0.3, px: 0.9, minHeight: 24 }}
            >Link to Order</Button>
            {selectedFiles.some((f) => f.stageNumber === 6) && (
              <Button size="small" variant="outlined" color="error"
                startIcon={<ReceiptLongRoundedIcon sx={{ fontSize: '13px !important' }} />}
                onClick={() => openPrintJobDialog(selectedFiles.filter((f) => f.stageNumber === 6))}
                sx={{ fontSize: '0.72rem', py: 0.3, px: 0.9, minHeight: 24 }}
              >Bulk Create Print Bill ({selectedFiles.filter((f) => f.stageNumber === 6).length})</Button>
            )}
            <Tooltip title="Export selected to CSV">
              <IconButton size="small" onClick={() => exportArchiveCSV(true)} sx={{ p: 0.35, color: 'primary.main' }}>
                <FileDownloadRoundedIcon sx={{ fontSize: 14 }} />
              </IconButton>
            </Tooltip>
            <Tooltip title="Print selected">
              <IconButton size="small" onClick={() => openPrintWindow(selectedFiles, 'Archive')} sx={{ p: 0.35, color: 'primary.main' }}>
                <PrintRoundedIcon sx={{ fontSize: 14 }} />
              </IconButton>
            </Tooltip>
            <IconButton size="small" onClick={() => setSelectedMap({})} sx={{ p: 0.35 }}>
              <CloseRoundedIcon sx={{ fontSize: 14 }} />
            </IconButton>
          </Stack>
        </>
      )}

      {/* Archive-internal dialogs */}
      <LinkOrderDialog
        open={archiveLinkOpen || !!relinkFile}
        selectedFiles={relinkFile ? [relinkFile] : selectedFiles}
        fromArchive
        onClose={() => { setArchiveLinkOpen(false); setRelinkFile(null); }}
        onSuccess={(msg, severity = 'success') => {
          setArchiveToast({ message: msg, severity });
          setArchiveLinkOpen(false); setRelinkFile(null); setSelectedMap({});
          loadArchive();
        }}
      />
      <AutoTempDialog
        open={archiveTempOpen} files={unmatchedFiles}
        fromArchive
        onClose={() => setArchiveTempOpen(false)}
        onSuccess={(msg, severity = 'success') => {
          setArchiveToast({ message: msg, severity });
          setArchiveTempOpen(false); loadArchive();
        }}
      />
      <PrintJobDialog
        open={archivePrintJobOpen}
        selectedFiles={archivePrintJobFiles}
        validateFinal={true}
        onClose={() => { setArchivePrintJobOpen(false); setArchivePrintJobFiles([]); }}
        onSuccess={(msg, severity = 'success') => {
          setArchiveToast({ message: msg, severity });
          setArchivePrintJobOpen(false); setArchivePrintJobFiles([]); setSelectedMap({}); loadArchive();
        }}
      />
      <DeliverDialog
        open={!!deliverFile} file={deliverFile}
        onClose={() => setDeliverFile(null)}
        onSuccess={(msg, severity = 'success') => { setArchiveToast({ message: msg, severity }); loadArchive(); }}
      />
      <Snackbar
        open={!!archiveToast} autoHideDuration={archiveToast?.severity === 'error' ? 7000 : 4000}
        onClose={() => setArchiveToast(null)} anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
      >
        <Alert onClose={() => setArchiveToast(null)} severity={archiveToast?.severity || 'success'} variant="filled" sx={{ width: '100%', fontSize: 13 }}>
          {archiveToast?.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}

// ─── Create new design file dialog (the "+" button) ───────────────────────────
function CreateFileDialog({ open, onClose, onSuccess }) {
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
          Copies the design template into the "1 - New Design" Drive folder under the name you type — it'll sync down to the local folder like any other file.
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
function CleanupFoldersDialog({ open, onClose, onSuccess }) {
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
          Looks through every date's <strong>Printing</strong> folder for an order number that has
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
function TempOrdersDialog({ open, onClose, onSuccess }) {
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

// ─── Stage picker ─────────────────────────────────────────────────────────────
// The confirm dialog offers exactly the columns the home Workflow board
// shows, under the same four group headings. The Design group holds no
// sectionKeys on the board (it renders this widget instead), so its stage
// columns are named here.
const DESIGN_SECTION_KEYS = ['todaysNew', 'oldPending', 'designApproval', 'hold', 'readyToPrint'];
const SECTION_BY_KEY = new Map(WORKFLOW_SECTIONS.map((sec) => [sec.key, sec]));

// A column can cover several stages ("Today's New" is enquiry → new_design).
// The stage an order actually lands on is the working one of that column.
const SECTION_PRIMARY_STAGE = { todaysNew: 'new_design' };

function sectionStage(section) {
  return SECTION_PRIMARY_STAGE[section.key] || section.stages[0];
}

const STAGE_GROUPS = WORKFLOW_GROUPS.map((group) => ({
  label: group.label,
  sections: (group.sectionKeys.length ? group.sectionKeys : DESIGN_SECTION_KEYS)
    .map((key) => SECTION_BY_KEY.get(key))
    .filter(Boolean),
}));

// ─── Renumber design files ────────────────────────────────────────────────────
/**
 * Renumbers the archive's Final files to "<orderNumber> - <name>" and creates
 * a folder of the same number in that date's Printing folder. Always previews
 * first (server-side dry run) — nothing in Drive changes until Apply.
 */
function RenumberDialog({ open, onClose, onSuccess }) {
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
          creates that order's folder in the <strong>Printing</strong> folder of the same date, named{' '}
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

function DesignBoardPanel({ files, onRename, onAssign, onRelink, onDeliver, onConfirm, onCreatePrintJob, onEditPrintJob, onMoveToPrint }) {
  return (
    // Fixed 5-column grid, always one row — `auto-fit`+`minmax` used to wrap
    // a 5th column onto its own row on narrower desktop widths (columns
    // shrinking to fit still beats one column stranded alone below).
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 0.75, p: 0.75 }}>
      {BOARD_COLUMNS.map((col) => {
        const colFiles = files.filter((f) => f.stageNumber === col.stageNumber);
        return (
          <Box
            key={col.key}
            sx={{
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              border: 'none',
              borderRadius: 2,
              bgcolor: 'grey.50',
              boxShadow: '0 1px 3px rgba(15,23,42,0.04)',
              maxHeight: 420,
              overflow: 'hidden',
            }}
          >
            <Stack
              direction="row"
              alignItems="center"
              spacing={1}
              sx={{ px: 1, py: 0.65, bgcolor: 'transparent', flexShrink: 0 }}
            >
              <Typography variant="caption" fontWeight={800} sx={{ flex: 1, whiteSpace: 'normal' }}>{col.label}</Typography>
              <Typography
                variant="caption"
                fontWeight={800}
                color="text.secondary"
                sx={{ minWidth: 18, textAlign: 'center' }}
              >
                {colFiles.length}
              </Typography>
            </Stack>
            <Stack spacing={0.4} sx={{ p: 0.75, overflowY: 'auto', flex: 1, minHeight: 0 }}>
              {colFiles.length === 0 ? (
                <Typography variant="caption" color="text.disabled" sx={{ textAlign: 'center', py: 2 }}>Nothing here.</Typography>
              ) : (
                colFiles.map((file) => (
                  <FileListRow
                    key={file.fileId}
                    file={file}
                    viewOnly={false}
                    hideStageChip
                    onRename={onRename}
                    onConfirm={file.stageNumber === 5 ? onConfirm : undefined}
                    onCreatePrintJob={file.stageNumber === 6 && file.printJobNumber == null ? onCreatePrintJob : undefined}
                    onEditPrintJob={file.stageNumber === 6 && file.printJobId ? onEditPrintJob : undefined}
                    onRelink={onRelink}
                    onAssign={onAssign}
                    onDeliver={onDeliver}
                    onMoveToPrint={onMoveToPrint}
                  />
                ))
              )}
            </Stack>
          </Box>
        );
      })}
    </Box>
  );
}

// ─── Main widget ──────────────────────────────────────────────────────────────
export default function DesignFilesWidget({ archiveOnly = false } = {}) {
  const { userName, isAdmin } = useAuth();
  const { isApiDisabled, togglesLoaded } = usePageToggles();
  const [data, setData] = useState(null);
  const [intake, setIntake] = useState(null);
  const [loading, setLoading] = useState(archiveOnly);
  const [error, setError] = useState('');
  const [configMissing, setConfigMissing] = useState(false);
  const [archiveConfigured, setArchiveConfigured] = useState(false);
  const [reconnectRequired, setReconnectRequired] = useState(false);
  const [urlTarget] = useState(readDesignTabFromUrl);
  const [activeTab, setActiveTab] = useState(() => (
    archiveOnly ? 'archive' : (TABS.some((t) => t.key === urlTarget.tab) ? urlTarget.tab : 'board')
  ));
  const isWebTab = isAdmin && WEBSITE_TAB_KEYS.has(activeTab);
  // List/grid toggle removed by request — grid is the only view now.
  const viewMode = 'grid';
  const [confirmFile, setConfirmFile] = useState(null);
  const [archiveConfirmation, setArchiveConfirmation] = useState(null);
  const [editPrintJobFile, setEditPrintJobFile] = useState(null);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [relinkFile, setRelinkFile] = useState(null);
  const [deliverFile, setDeliverFile] = useState(null);
  const [autoTempOpen, setAutoTempOpen] = useState(false);
  const [printDialogOpen, setPrintDialogOpen] = useState(false);
  const [singlePrintFile, setSinglePrintFile] = useState(null);
  const [createFileOpen, setCreateFileOpen] = useState(false);
  const [renumberOpen, setRenumberOpen] = useState(false);
  const [clientFoldersOpen, setClientFoldersOpen] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [tempOrdersOpen, setTempOrdersOpen] = useState(false);
  const [maintenanceAnchor, setMaintenanceAnchor] = useState(null);
  const [maintenanceTools, setMaintenanceTools] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [toast, setToast] = useState(null);
  const maintenanceAvailable = {
    renumber: togglesLoaded && !isApiDisabled(FEATURE_TOGGLE_KEYS.DESIGN_RENUMBER),
    folderCleanup: togglesLoaded && !isApiDisabled(FEATURE_TOGGLE_KEYS.DESIGN_FOLDER_CLEANUP),
    tempOrderCleanup: togglesLoaded && !isApiDisabled(FEATURE_TOGGLE_KEYS.DESIGN_TEMP_ORDER_CLEANUP),
  };
  const showMaintenance = maintenanceTools && Object.values(maintenanceAvailable).some(Boolean);

  const onClientFoldersMessage = useCallback((message, severity = 'success') => setToast({ message, severity }), []);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const cfgRes = await axios.get('/api/design-files/config-check');
      setArchiveConfigured(!!cfgRes.data?.archiveConfigured);
      if (archiveOnly) return;
      if (!cfgRes.data?.configured) { setConfigMissing(true); return; }
      setMaintenanceTools(cfgRes.data?.maintenanceTools !== false);
      const res = await scanDesignFiles(true);
      setData(res.data);
      setSelectedIds(new Set());

      const allFiles = res.data?.files || [];
      // Stages 1-7 so fileStageHistory captures the full path a file takes,
      // including when it enters Approval or Final/Printing — not just the
      // early stages.
      const trackedStages = allFiles.filter((f) => f.stageNumber >= 1 && f.stageNumber <= 7);
      if (trackedStages.length) {
        axios.post('/api/design-files/auto-scan-link', {
          files: trackedStages.map((f) => ({ fileId: f.fileId, fileName: f.fileName, stageNumber: f.stageNumber, stageLabel: f.stageLabel })),
        }).catch(() => {});
      }
    } catch (err) {
      const msg = err?.response?.data?.message || err.message || '';
      if (err?.response?.data?.reconnectRequired) { setReconnectRequired(true); return; }
      if (err?.response?.status === 400) { setConfigMissing(true); return; }
      setError(msg || 'Could not load Drive files.');
    } finally { setLoading(false); }
  }, [archiveOnly]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (archiveOnly) return undefined;
    let active = true;
    const refreshStatus = async () => {
      try {
        const { data: status } = await axios.get('/api/design-files/auto-intake', { cache: false });
        if (active) setIntake(status);
      } catch { /* old backend or unavailable */ }
    };
    const refresh = () => { load(); refreshStatus(); };
    refreshStatus();
    const timer = setInterval(refreshStatus, 30000);
    window.addEventListener('mis-design-intake-refresh', refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener('mis-design-intake-refresh', refresh); };
  }, [archiveOnly, load]);
  useEffect(() => {
    if (!archiveOnly && intake?.number) load();
  }, [archiveOnly, intake?.number, load]);

  // No print job is ever created automatically — the row action opens the
  // print bill dialog so a real vendor and amount are always chosen.
  const handleCreatePrintJob = useCallback((file) => {
    setSinglePrintFile(file);
  }, []);

  // Design Board → Print in one step: stage moves on, the person is assigned,
  // and their name goes on the order's Printing folder.
  const handleMoveToPrint = useCallback(async (file, party) => {
    try {
      const res = await moveDesignFileOrderToPrint(file, party.id);
      const folder = res.data?.printFolderName ? ` · Printing/${res.data.printFolderName}` : '';
      setToast({
        message: `Order #${res.data?.orderNumber ?? file.orderNumber} moved to Print · ${res.data?.assignedToName || party.name}${folder}`,
        severity: 'success',
      });
      load();
    } catch (err) {
      setToast({ message: err?.response?.data?.message || err.message || 'Could not move to Print', severity: 'error' });
    }
  }, [load]);

  const handleRename = useCallback(async (file) => {
    try {
      const res = await axios.post('/api/design-files/rename-file', {
        fileId: file.fileId, fileName: file.fileName, orderNumber: file.orderNumber,
      });
      if (res.data?.status === 'renamed') {
        setToast({ message: `Renamed to "${res.data.newName}"`, severity: 'success' });
        load();
      } else if (res.data?.status === 'skipped') {
        setToast({ message: res.data.message || 'Filename already correct', severity: 'info' });
      } else {
        setToast({ message: res.data?.message || 'Rename failed — close the file in CorelDraw and retry', severity: 'warning' });
      }
    } catch (err) {
      setToast({ message: err?.response?.data?.message || err.message || 'Rename failed', severity: 'error' });
    }
  }, [load]);

  const handleAssign = useCallback(async (file, party) => {
    try {
      const res = await assignDesignFile(file, party.id, userName);
      setToast({ message: `Assigned to ${res.data?.assignedToName || party.name}`, severity: 'success' });
      load();
    } catch (err) {
      setToast({ message: err?.response?.data?.message || err.message || 'Failed to assign', severity: 'error' });
    }
  }, [load, userName]);

  if (configMissing && !isWebTab) {
    return (
      <Box sx={{ borderRadius: 2, border: '1px solid', borderColor: 'divider', p: 2 }}>
        <Stack direction="row" spacing={1.5} alignItems="flex-start">
          <FolderOpenRoundedIcon color="action" sx={{ mt: 0.2 }} />
          <Box>
            <Typography variant="subtitle2" fontWeight={600}>Design Files Tracker</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Add <code>DRIVE_DAILY_FOLDER_ID</code> to your Render environment variables.
            </Typography>
          </Box>
        </Stack>
        {isAdmin && !archiveOnly && (
          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
            <Button size="small" variant="outlined" startIcon={<StorefrontRoundedIcon />} onClick={() => setActiveTab('webOrders')}>Website Orders</Button>
            <Button size="small" variant="outlined" startIcon={<CollectionsRoundedIcon />} onClick={() => setActiveTab('webDesigns')}>Website Designs</Button>
          </Stack>
        )}
      </Box>
    );
  }

  if (reconnectRequired && !isWebTab) {
    return (
      <Box sx={{ borderRadius: 2, border: '1px solid', borderColor: 'warning.300', p: 2 }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <ErrorOutlineRoundedIcon color="warning" />
          <Box sx={{ flex: 1 }}>
            <Typography variant="subtitle2" fontWeight={600}>Google Drive disconnected</Typography>
            <Typography variant="body2" color="text.secondary">Reconnect to track design files.</Typography>
          </Box>
          <Button size="small" variant="outlined" color="warning" onClick={() => startGoogleDriveConnect(window.location.href)}>
            Reconnect
          </Button>
        </Stack>
        {isAdmin && !archiveOnly && (
          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
            <Button size="small" variant="outlined" startIcon={<StorefrontRoundedIcon />} onClick={() => setActiveTab('webOrders')}>Website Orders</Button>
            <Button size="small" variant="outlined" startIcon={<CollectionsRoundedIcon />} onClick={() => setActiveTab('webDesigns')}>Website Designs</Button>
          </Stack>
        )}
      </Box>
    );
  }

  if (archiveOnly && !archiveConfigured && loading) return <LinearProgress aria-label="Loading archive" />;

  const files = data?.files || [];
  const staleLinks = data?.staleLinks || [];

  const visibleTabs = TABS.filter((t) => (t.key !== 'archive' || archiveConfigured) && (!t.adminOnly || isAdmin));
  const activeTabDef = TABS.find((t) => t.key === activeTab) || TABS[0];
  const filteredFiles = activeTabDef.stageFilter ? files.filter((f) => activeTabDef.stageFilter(f)) : [];
  const selectedFiles = filteredFiles.filter((f) => selectedIds.has(f.fileId));
  const canSelect = !activeTabDef.viewOnly && activeTab !== 'archive';
  const unmatchedInView = filteredFiles.filter((f) => !f.matched && !f.isDraft);

  function tabCount(tab) {
    if (tab.key === 'board') return files.filter((f) => BOARD_STAGE_NUMBERS.has(f.stageNumber)).length;
    if (!tab.stageFilter || !files.length) return 0;
    return files.filter((f) => tab.stageFilter(f)).length;
  }

  const exportCSV = (selectedOnly = false) => {
    const rows = selectedOnly ? selectedFiles : filteredFiles;
    const dateStr = new Date().toISOString().slice(0, 10);
    triggerDownload(buildCSV(rows), `design-files-${activeTab}-${dateStr}.csv`, 'text/csv');
  };

  const handlePrint = () => openPrintWindow(filteredFiles, activeTabDef.label);

  return (
    <Box sx={{ borderRadius: 2, border: 'none', overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: { xs: 'auto', md: 480 } }}>

      {/* ── Toolbar: tabs + actions + refresh, single row ── */}
      {!archiveOnly && <Stack
        direction="row" alignItems="center" spacing={0.75}
        sx={{ px: 1.5, py: 0.65, flexShrink: 0, flexWrap: 'wrap', rowGap: 0.5, bgcolor: 'grey.50' }}
      >
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const count = tab.key !== 'archive' && !tab.adminOnly ? tabCount(tab) : null;
          const isActive = activeTab === tab.key;
          const colorKey = tab.color === 'default' ? null : tab.color;
          return (
            <Stack
              key={tab.key}
              direction="row" alignItems="center" spacing={0.75}
              onClick={() => { setActiveTab(tab.key); setSelectedIds(new Set()); }}
              sx={{
                px: 1, py: 0.4, cursor: 'pointer',
                flexShrink: 0,
                whiteSpace: 'nowrap',
                borderRadius: 1.5,
                bgcolor: isActive ? (colorKey ? `${colorKey}.50` : 'action.selected') : 'transparent',
                '&:hover': { bgcolor: isActive ? (colorKey ? `${colorKey}.50` : 'action.selected') : 'action.hover' },
                transition: 'background 0.1s',
              }}
            >
              <Icon sx={{ fontSize: 15, color: isActive ? (colorKey ? `${colorKey}.main` : 'text.primary') : 'text.secondary', flexShrink: 0 }} />
              <Typography variant="body2" sx={{ fontSize: 12, fontWeight: isActive ? 700 : 400, color: isActive ? (colorKey ? `${colorKey}.main` : 'text.primary') : 'text.primary' }}>
                {tab.label}
              </Typography>
              {count != null && count > 0 && (
                <Chip label={count} size="small"
                  sx={{ fontSize: 10, height: 18, minWidth: 22, bgcolor: isActive ? (colorKey ? `${colorKey}.main` : 'grey.600') : 'action.hover', color: isActive ? 'white' : 'text.secondary', fontWeight: 700, '& .MuiChip-label': { px: 0.5 } }}
                />
              )}
            </Stack>
          );
        })}

        <Box sx={{ flex: 1 }} />

        {!isWebTab && <DriveAccountChip />}

        {/* Create Temp Orders */}
        {!isWebTab && activeTab !== 'archive' && unmatchedInView.length > 0 && (
          <Button size="small" variant="outlined" color="warning"
            startIcon={<AutoFixHighRoundedIcon sx={{ fontSize: '13px !important' }} />}
            onClick={() => setAutoTempOpen(true)}
            sx={{ fontSize: '0.72rem', py: 0.3, px: 0.9, minHeight: 24 }}
          >
            Create Temp ({unmatchedInView.length})
          </Button>
        )}

        {/* Export + print buttons */}
        {!isWebTab && activeTab !== 'archive' && filteredFiles.length > 0 && (
          <>
            <Tooltip title="Export CSV / Excel">
              <IconButton size="small" onClick={() => exportCSV(false)} sx={{ p: 0.4, color: 'text.secondary' }}>
                <FileDownloadRoundedIcon sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
            <Tooltip title="Print / Save as PDF">
              <IconButton size="small" onClick={handlePrint} sx={{ p: 0.4, color: 'text.secondary' }}>
                <PrintRoundedIcon sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
          </>
        )}

        {/* One-time maintenance tools (admin). Hidden for good by setting
            DESIGN_MAINTENANCE_TOOLS=false on the server once the cleanup
            has been run. */}
        {!isWebTab && isAdmin && showMaintenance && (
          <>
            <Tooltip title="One-time maintenance">
              <IconButton size="small" onClick={(e) => setMaintenanceAnchor(e.currentTarget)} sx={{ p: 0.4 }}>
                <BuildRoundedIcon sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
            <Menu
              anchorEl={maintenanceAnchor}
              open={!!maintenanceAnchor}
              onClose={() => setMaintenanceAnchor(null)}
            >
              {maintenanceAvailable.renumber ? (
                <MenuItem
                  onClick={() => { setMaintenanceAnchor(null); setRenumberOpen(true); }}
                  sx={{ fontSize: 13 }}
                >
                  <ListItemIcon><TagRoundedIcon fontSize="small" /></ListItemIcon>
                  Renumber Final files
                </MenuItem>
              ) : null}
              {maintenanceAvailable.folderCleanup ? (
                <MenuItem
                  onClick={() => { setMaintenanceAnchor(null); setCleanupOpen(true); }}
                  sx={{ fontSize: 13 }}
                >
                  <ListItemIcon><CleaningServicesRoundedIcon fontSize="small" /></ListItemIcon>
                  Duplicate Printing folders
                </MenuItem>
              ) : null}
              {maintenanceAvailable.tempOrderCleanup ? (
                <MenuItem
                  onClick={() => { setMaintenanceAnchor(null); setTempOrdersOpen(true); }}
                  sx={{ fontSize: 13 }}
                >
                  <ListItemIcon><DeleteRoundedIcon fontSize="small" /></ListItemIcon>
                  Temp orders
                </MenuItem>
              ) : null}
            </Menu>
          </>
        )}

        {!isWebTab && <>
        {/* Customer folders: 3 Clients shortcuts (admin) */}
        {isAdmin && (
          <Tooltip title="Customer folders (3 Clients)">
            <IconButton size="small" onClick={() => setClientFoldersOpen(true)} sx={{ p: 0.4 }}>
              <FolderSharedRoundedIcon sx={{ fontSize: 16 }} />
            </IconButton>
          </Tooltip>
        )}

        {/* New design file */}
        <Tooltip title="New design file">
          <IconButton size="small" onClick={() => setCreateFileOpen(true)} sx={{ p: 0.4 }}>
            <AddRoundedIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>

        {/* Refresh */}
        <Tooltip title="Refresh">
          <IconButton size="small" onClick={load} disabled={loading} sx={{ p: 0.4 }}>
            {loading ? <CircularProgress size={14} /> : <RefreshRoundedIcon sx={{ fontSize: 16 }} />}
          </IconButton>
        </Tooltip>
        </>}
      </Stack>}

      {/* ── Right panel ── */}
      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, width: '100%' }}>

        {loading && !isWebTab && <LinearProgress sx={{ height: 2 }} />}

        {/* Stale drafts (tracked but vanished from Drive) only show here, in
            the Drafts tab itself — not as a global dismiss-and-forget banner
            that reappeared every refresh since "closing" it never persisted
            anything server-side. */}
        {activeTab === 'draft' && staleLinks.length > 0 && (
          <Alert severity="warning" icon={<WarningAmberRoundedIcon fontSize="small" />} sx={{ mx: 1.5, mt: 1, fontSize: 12 }}>
            <AlertTitle sx={{ fontSize: 12, fontWeight: 700 }}>
              {staleLinks.length} draft file{staleLinks.length !== 1 ? 's' : ''} no longer visible in Drive
            </AlertTitle>
            {staleLinks.map((l) => (
              <Typography key={l.driveFileId} variant="caption" sx={{ display: 'block', color: 'warning.900' }}>
                • {l.fileName || l.driveFileId}
              </Typography>
            ))}
          </Alert>
        )}

        {error && !isWebTab && (
          <Alert severity="error" sx={{ mx: 1.5, mt: 1 }} action={<Button size="small" onClick={load}>Retry</Button>}>
            {error}
          </Alert>
        )}

        {/* Website orders / designs (admin) */}
        {isWebTab ? (
          <Box sx={{ flex: 1, overflowY: 'auto' }}>
            <Suspense fallback={<LinearProgress sx={{ height: 2 }} />}>
              {activeTab === 'webOrders' ? <WebsiteOrdersPanel /> : <WebsiteDesignsPanel initialItem={urlTarget.item} />}
            </Suspense>
          </Box>
        ) : activeTab === 'board' ? (
          <Box sx={{ flex: 1, overflowY: 'auto' }}>
            <DesignBoardPanel
              files={files}
              onRename={handleRename}
              onAssign={handleAssign}
              onRelink={setRelinkFile}
              onDeliver={setDeliverFile}
              onConfirm={setConfirmFile}
              onCreatePrintJob={handleCreatePrintJob}
              onEditPrintJob={setEditPrintJobFile}
              onMoveToPrint={handleMoveToPrint}
            />
          </Box>
        ) : activeTab === 'archive' ? (
          <Box sx={{ flex: 1, overflowY: 'auto', py: 1 }}>
            {archiveOnly ? (
              <MyComputerPanel
                monthConfigured={archiveConfigured}
                onConfirm={setConfirmFile}
                confirmation={archiveConfirmation}
                onEditPrintJob={setEditPrintJobFile}
                viewMode={viewMode}
              />
            ) : (
              <ArchivePanel
                onConfirm={setConfirmFile}
                confirmation={archiveConfirmation}
                onEditPrintJob={setEditPrintJobFile}
                viewMode={viewMode}
              />
            )}
          </Box>
        ) : (
          /* File list / grid */
          <Box sx={{ flex: 1, overflowY: 'auto', px: 1.5, py: 1 }}>
            {intake?.configured && <Alert severity={intake.error ? 'warning' : 'info'} sx={{ mb: 1 }} action={isAdmin && <Button size="small" onClick={async () => {
              try { const { data: updated } = await axios.patch('/api/design-files/auto-intake', { enabled: !intake.enabled }); setIntake(updated); }
              catch { toast.error('Could not change automatic design setting'); }
            }}>{intake.enabled ? 'Pause' : 'Enable'}</Button>}>
              Auto Design: {intake.enabled ? (intake.number ? 'Next blank ' + intake.number + '.cdr' : 'Preparing template') : 'Paused'}{intake.error ? ' · ' + intake.error : ''}
            </Alert>}
            {!loading && !error && filteredFiles.length === 0 && (
              <Box sx={{ py: 5, textAlign: 'center' }}>
                <Typography variant="body2" color="text.secondary">No files found.</Typography>
              </Box>
            )}

            {viewMode === 'grid' ? (
              <Grid container spacing={0.75}>
                {filteredFiles.map((file) => (
                  <Grid item xs={6} sm={4} md={3} key={file.fileId}>
                    <FileCard
                      file={file}
                      checked={canSelect && selectedIds.has(file.fileId)}
                      onToggle={canSelect ? (id) => setSelectedIds((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; }) : undefined}
                      viewOnly={activeTabDef.viewOnly}
                      onRename={handleRename}
                      onConfirm={file.stageNumber === 5 ? setConfirmFile : undefined}
                      onCreatePrintJob={file.stageNumber === 6 && file.printJobNumber == null ? handleCreatePrintJob : undefined}
                      onEditPrintJob={file.stageNumber === 6 && file.printJobId ? setEditPrintJobFile : undefined}
                      onRelink={!activeTabDef.viewOnly ? setRelinkFile : undefined}
                      onAssign={!activeTabDef.viewOnly ? handleAssign : undefined}
                      onDeliver={!activeTabDef.viewOnly ? setDeliverFile : undefined}
                      onMoveToPrint={!activeTabDef.viewOnly ? handleMoveToPrint : undefined}
                    />
                  </Grid>
                ))}
              </Grid>
            ) : (
              <Stack spacing={0.4}>
                {filteredFiles.map((file) => (
                  <FileListRow
                    key={file.fileId}
                    file={file}
                    checked={canSelect && selectedIds.has(file.fileId)}
                    onToggle={canSelect ? (id) => setSelectedIds((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; }) : undefined}
                    viewOnly={activeTabDef.viewOnly}
                    onRename={handleRename}
                    onConfirm={file.stageNumber === 5 ? setConfirmFile : undefined}
                    onCreatePrintJob={file.stageNumber === 6 && file.printJobNumber == null ? handleCreatePrintJob : undefined}
                    onEditPrintJob={file.stageNumber === 6 && file.printJobId ? setEditPrintJobFile : undefined}
                    onRelink={!activeTabDef.viewOnly ? setRelinkFile : undefined}
                    onAssign={!activeTabDef.viewOnly ? handleAssign : undefined}
                    onDeliver={!activeTabDef.viewOnly ? setDeliverFile : undefined}
                    onMoveToPrint={!activeTabDef.viewOnly ? handleMoveToPrint : undefined}
                  />
                ))}
              </Stack>
            )}
          </Box>
        )}

        {/* Selection action bar — Final, Printing, All tabs */}
        {canSelect && selectedIds.size > 0 && (
          <>
            <Divider />
            <Stack
              direction="row" alignItems="center" spacing={0.75}
              sx={{ px: 1.5, py: 0.65, bgcolor: 'primary.50', flexWrap: 'wrap', gap: 0.75, flexShrink: 0 }}
            >
              <Typography variant="body2" fontWeight={600} color="primary.main" sx={{ flex: 1, fontSize: 12 }}>
                {selectedIds.size} selected
              </Typography>

              <Button size="small" variant="outlined"
                startIcon={<LinkRoundedIcon sx={{ fontSize: '13px !important' }} />}
                onClick={() => setLinkDialogOpen(true)}
                sx={{ fontSize: '0.72rem', py: 0.3, px: 0.9, minHeight: 24 }}
              >
                Link to Order
              </Button>

              {/* Create Print Bill — shown when any selected file is in the Printing stage */}
              {selectedFiles.some((f) => f.stageNumber === 6) && (
                <Button size="small" variant="outlined" color="error"
                  startIcon={<ReceiptLongRoundedIcon sx={{ fontSize: '13px !important' }} />}
                  onClick={() => setPrintDialogOpen(true)}
                  sx={{ fontSize: '0.72rem', py: 0.3, px: 0.9, minHeight: 24 }}
                >
                  Create Print Bill
                </Button>
              )}

              {/* Export selected */}
              <Tooltip title="Export selected to CSV">
                <IconButton size="small" onClick={() => exportCSV(true)} sx={{ p: 0.35, color: 'primary.main' }}>
                  <FileDownloadRoundedIcon sx={{ fontSize: 14 }} />
                </IconButton>
              </Tooltip>

              {/* Print selected */}
              <Tooltip title="Print selected">
                <IconButton size="small"
                  onClick={() => openPrintWindow(selectedFiles, activeTabDef.label)}
                  sx={{ p: 0.35, color: 'primary.main' }}
                >
                  <PrintRoundedIcon sx={{ fontSize: 14 }} />
                </IconButton>
              </Tooltip>

              <IconButton size="small" onClick={() => setSelectedIds(new Set())} sx={{ p: 0.35 }}>
                <CloseRoundedIcon sx={{ fontSize: 14 }} />
              </IconButton>
            </Stack>
          </>
        )}
      </Box>

      {/* Dialogs */}
      <ConfirmFinalDialog
        open={!!confirmFile} file={confirmFile}
        fromArchive={activeTab === 'archive'}
        cacheScope={userName}
        onClose={() => setConfirmFile(null)}
        onSuccess={(msg, severity = 'success', confirmed) => {
          setToast({ message: msg, severity });
          setConfirmFile(null);
          if (activeTab === 'archive' && confirmed) {
            setArchiveConfirmation({ ...confirmed });
          } else {
            load();
          }
        }}
      />
      <EditPrintJobDialog
        open={!!editPrintJobFile} file={editPrintJobFile}
        onClose={() => setEditPrintJobFile(null)}
        onSuccess={(msg, severity = 'success') => { setToast({ message: msg, severity }); setEditPrintJobFile(null); load(); }}
      />
      <LinkOrderDialog
        open={linkDialogOpen || !!relinkFile}
        selectedFiles={relinkFile ? [relinkFile] : selectedFiles}
        onClose={() => { setLinkDialogOpen(false); setRelinkFile(null); }}
        onSuccess={(msg, severity = 'success') => { setToast({ message: msg, severity }); setLinkDialogOpen(false); setRelinkFile(null); setSelectedIds(new Set()); load(); }}
      />
      <AutoTempDialog
        open={autoTempOpen} files={unmatchedInView}
        onClose={() => setAutoTempOpen(false)}
        onSuccess={(msg, severity = 'success') => { setToast({ message: msg, severity }); setAutoTempOpen(false); load(); }}
      />
      <PrintJobDialog
        open={printDialogOpen || !!singlePrintFile}
        selectedFiles={singlePrintFile ? [singlePrintFile] : selectedFiles}
        onClose={() => { setPrintDialogOpen(false); setSinglePrintFile(null); }}
        onSuccess={(msg, severity = 'success') => { setToast({ message: msg, severity }); setPrintDialogOpen(false); setSinglePrintFile(null); setSelectedIds(new Set()); load(); }}
      />
      <TempOrdersDialog
        open={tempOrdersOpen}
        onClose={() => { setTempOrdersOpen(false); load(); }}
        onSuccess={(msg, severity = 'success') => setToast({ message: msg, severity })}
      />
      <CleanupFoldersDialog
        open={cleanupOpen}
        onClose={() => setCleanupOpen(false)}
        onSuccess={(msg, severity = 'success') => setToast({ message: msg, severity })}
      />
      {isAdmin && (
        <ClientFoldersDialog
          open={clientFoldersOpen}
          onClose={() => setClientFoldersOpen(false)}
          onSuccess={onClientFoldersMessage}
        />
      )}
      <RenumberDialog
        open={renumberOpen}
        onClose={() => { setRenumberOpen(false); load(); }}
        onSuccess={(msg, severity = 'success') => setToast({ message: msg, severity })}
      />
      <CreateFileDialog
        open={createFileOpen}
        onClose={() => setCreateFileOpen(false)}
        onSuccess={(msg, severity = 'success') => { setToast({ message: msg, severity }); setCreateFileOpen(false); load(); }}
      />
      <DeliverDialog
        open={!!deliverFile} file={deliverFile}
        onClose={() => setDeliverFile(null)}
        onSuccess={(msg, severity = 'success') => { setToast({ message: msg, severity }); load(); }}
      />
      <Snackbar
        open={!!toast}
        autoHideDuration={toast?.severity === 'warning' || toast?.severity === 'error' ? 7000 : 4000}
        onClose={() => setToast(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
      >
        <Alert onClose={() => setToast(null)} severity={toast?.severity || 'success'} variant="filled" sx={{ width: '100%', fontSize: 13 }}>
          {toast?.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}
