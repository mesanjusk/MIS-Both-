import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { startGoogleDriveConnect } from '../../utils/googleDriveConnect';
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  Grid,
  IconButton,
  LinearProgress,
  ListItemIcon,
  Menu,
  MenuItem,
  Snackbar,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ArchiveRoundedIcon from '@mui/icons-material/ArchiveRounded';
import AutoFixHighRoundedIcon from '@mui/icons-material/AutoFixHighRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import DeleteRoundedIcon from '@mui/icons-material/DeleteRounded';
import CleaningServicesRoundedIcon from '@mui/icons-material/CleaningServicesRounded';
import BuildRoundedIcon from '@mui/icons-material/BuildRounded';
import ViewKanbanRoundedIcon from '@mui/icons-material/ViewKanbanRounded';
import TagRoundedIcon from '@mui/icons-material/TagRounded';
import StorefrontRoundedIcon from '@mui/icons-material/StorefrontRounded';
import FolderSharedRoundedIcon from '@mui/icons-material/FolderSharedRounded';
import CollectionsRoundedIcon from '@mui/icons-material/CollectionsRounded';
import axios from '../../apiClient';
import ClientFoldersDialog from './ClientFoldersDialog';
import { FEATURE_TOGGLE_KEYS } from '../../constants/featureToggles';
import { useAuth } from '../../context/AuthContext';
import { usePageToggles } from '../../hooks/usePageToggles';
import { assignDesignFile, moveDesignFileOrderToPrint, scanDesignFiles } from '../../services/designFileService';
import { BOARD_STAGE_NUMBERS, DesignBoardPanel } from './designFiles/DesignBoardPanel';
import { buildCSV, triggerDownload, openPrintWindow } from './designFiles/designFileUtils';
import { FileListRow, FileCard } from './designFiles/DesignFileItems';
import { DriveAccountChip } from './designFiles/DriveAccountChip';
import { ConfirmFinalDialog } from './designFiles/ConfirmFinalDialog';
import { EditPrintJobDialog, PrintJobDialog, DeliverDialog } from './designFiles/PrintJobDialogs';
import { LinkOrderDialog, AutoTempDialog } from './designFiles/LinkOrderDialogs';
import { MyComputerPanel, ArchivePanel, ClientFoldersPanel } from './designFiles/ArchivePanel';
import { CreateFileDialog, CleanupFoldersDialog, TempOrdersDialog, RenumberDialog } from './designFiles/FileMaintenanceDialogs';
export { FileLocalFolderButton } from './designFiles/DesignFileItems';
export { openLocalFile } from './designFiles/localFile';
export { DriveAccountChip } from './designFiles/DriveAccountChip';
export { ConfirmFinalDialog } from './designFiles/ConfirmFinalDialog';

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
    key: 'clients', label: '3 Clients', icon: FolderSharedRoundedIcon,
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
  const [clientsRefreshKey, setClientsRefreshKey] = useState(0); // re-list 3 Clients after its setup dialog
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

  const visibleTabs = TABS.filter((t) => (!['archive', 'clients'].includes(t.key) || archiveConfigured) && (!t.adminOnly || isAdmin));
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
                onSetupClients={isAdmin ? () => setClientFoldersOpen(true) : null}
                clientsRefreshKey={clientsRefreshKey}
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
        ) : activeTab === 'clients' ? (
          <Box sx={{ flex: 1, overflowY: 'auto', py: 1 }}>
            <ClientFoldersPanel
              onSetup={isAdmin ? () => setClientFoldersOpen(true) : null}
              refreshKey={clientsRefreshKey}
            />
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
          onClose={() => { setClientFoldersOpen(false); setClientsRefreshKey((key) => key + 1); }}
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
