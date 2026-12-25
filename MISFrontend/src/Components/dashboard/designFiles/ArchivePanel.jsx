import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Collapse,
  Divider,
  Grid,
  IconButton,
  LinearProgress,
  Paper,
  Snackbar,
  Stack,
  Tooltip,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import ComputerRoundedIcon from '@mui/icons-material/ComputerRounded';
import InsertDriveFileRoundedIcon from '@mui/icons-material/InsertDriveFileRounded';
import NavigateNextRoundedIcon from '@mui/icons-material/NavigateNextRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ArchiveRoundedIcon from '@mui/icons-material/ArchiveRounded';
import AutoFixHighRoundedIcon from '@mui/icons-material/AutoFixHighRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import axios from '../../../apiClient';
import {
  applyArchiveConfirmation,
  normalizeArchiveScan,
  readArchiveCache,
  writeArchiveCache,
} from '../archiveBrowserCache';
import { archiveFolderSummary, archiveFolderStatusSx } from '../archiveFolderStatus';
import { useAuth } from '../../../context/AuthContext';
import { StageChip, FileListRow, FileCard, FileLocalFolderButton, LocalFileName } from './DesignFileItems';
import { LocalOpenContext } from './localFile';
import { PRINTING_STAGE_NUMBER, buildCSV, triggerDownload, openPrintWindow } from './designFileUtils';
import { LinkOrderDialog, AutoTempDialog } from './LinkOrderDialogs';
import { PrintJobDialog, DeliverDialog } from './PrintJobDialogs';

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
            startIcon={crumb.label === 'My Computer' ? <ComputerRoundedIcon sx={{ fontSize: '14px !important' }} /> : null}
            sx={{ textTransform: 'none', fontWeight: idx === trail.length - 1 ? 700 : 500, minWidth: 0, px: 0.75, fontSize: 12 }}
          >
            {crumb.label}
          </Button>
        </Stack>
      ))}
    </Stack>
  );
}

/**
 * The "3 Clients" Drive folder: customer folders, then their files.
 * onExit goes back to My Computer; onSetup (admins) opens the folder setup.
 */
function ClientFoldersBrowser({ onExit = null, onSetup = null, refreshKey = 0 }) {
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
  }, [current?.id, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const trail = [
    ...(onExit ? [{ label: 'My Computer', onClick: onExit }] : []),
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
        <Alert severity="info" action={onSetup && <Button size="small" onClick={onSetup}>Set up</Button>}>
          The 3 Clients folder has not been set up yet.{onSetup ? '' : ' Ask an admin to set it up.'}
        </Alert>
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

/** Design Files → 3 Clients tab. A file name opens the file on this PC. */
export function ClientFoldersPanel({ onSetup, refreshKey }) {
  return (
    <LocalOpenContext.Provider value>
      <ClientFoldersBrowser onSetup={onSetup} refreshKey={refreshKey} />
    </LocalOpenContext.Provider>
  );
}

/**
 * Workflow home → My Computer: the Drive folders as they are on this PC,
 * 1 Month (the month archive) and 3 Clients. A file name opens the file.
 */
export function MyComputerPanel({ monthConfigured, onSetupClients, clientsRefreshKey, ...archiveProps }) {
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
      {place === 'clients' && <ClientFoldersBrowser onExit={exit} onSetup={onSetupClients} refreshKey={clientsRefreshKey} />}
    </LocalOpenContext.Provider>
  );
}

export function ArchivePanel({ onConfirm, confirmation, onEditPrintJob, viewMode, autoLoad = false, onExit = null }) {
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
