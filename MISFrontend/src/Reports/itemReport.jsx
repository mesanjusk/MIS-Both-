import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Button,
  Card,
  CardContent,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import axios from '../apiClient.js';
import EditItem from './editItem';
import AddItem from '../Pages/addItem';
import { ReportCardGrid, ReportFilterBar, ReportPageShell, ReportTableCard } from '../Components/reports/ReportShell';
import { EmptyState, LoadingState } from '../Components/ui';
import useInfiniteScroll from '../hooks/useInfiniteScroll';

const PAGE_SIZE = 40;

export default function ItemReport() {
  const [items, setItems] = useState([]);
  // ?q= pre-fills the search (Add Item's "Open it" link for a duplicate name).
  const [searchTerm, setSearchTerm] = useState(() => new URLSearchParams(window.location.search).get('q') || '');
  const [showEditModal, setShowEditModal] = useState(false);
  const [selectedItemId, setSelectedItemId] = useState(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [userGroup, setUserGroup] = useState('');
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState('table');

  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [query, setQuery] = useState(() => searchTerm.trim());
  const request = useRef(0);

  useEffect(() => { setUserGroup(localStorage.getItem('User_group') || ''); }, []);

  // Search is done on the server, a moment after typing stops.
  useEffect(() => {
    const t = setTimeout(() => setQuery(searchTerm.trim()), 300);
    return () => clearTimeout(t);
  }, [searchTerm]);

  // Items arrive a page at a time; the next page loads as the user scrolls.
  const loadPage = useCallback(async (nextPage) => {
    const id = ++request.current;
    if (nextPage === 1) setLoading(true); else setLoadingMore(true);
    try {
      const res = await axios.get('/api/items/GetItemList', { params: { page: nextPage, limit: PAGE_SIZE, q: query || undefined } });
      if (id !== request.current) return;
      const rows = res?.data?.success ? res.data.result || [] : [];
      setItems((prev) => {
        if (nextPage === 1) return rows;
        const seen = new Set(prev.map((r) => r._id));
        return [...prev, ...rows.filter((r) => !seen.has(r._id))];
      });
      setPage(nextPage);
      setTotal(Number(res?.data?.total) || 0);
      setHasMore(Boolean(res?.data?.hasMore));
    } catch (error) {
      if (id !== request.current) return;
      console.error('Error fetching items list:', error);
      if (nextPage === 1) setItems([]);
      setHasMore(false);
    } finally {
      if (id === request.current) { setLoading(false); setLoadingMore(false); }
    }
  }, [query]);

  const loadItems = useCallback(() => loadPage(1), [loadPage]);
  useEffect(() => { loadItems(); }, [loadItems]);

  const sentinelRef = useInfiniteScroll({ hasMore, loading: loading || loadingMore, onLoadMore: () => loadPage(page + 1) });
  const filtered = items;

  const handleDeleteConfirm = async () => {
    if (!selectedItem?._id) return;
    try {
      const res = await axios.delete(`/api/items/Delete/${selectedItem._id}`);
      if (res?.data?.success) {
        setItems((prev) => prev.filter((item) => item._id !== selectedItem._id));
        setTotal((n) => Math.max(0, n - 1));
      }
    } catch (error) {
      console.error('Error deleting item:', error);
    } finally {
      setShowDeleteModal(false);
    }
  };

  return (
    <ReportPageShell
      title="Items Report"
      subtitle="Track item masters in a clean table or card layout."
      count={total}
      viewMode={viewMode}
      onViewModeChange={setViewMode}
      actions={<Stack direction="row" spacing={1}><Button variant="outlined" startIcon={<PrintRoundedIcon />} onClick={() => window.print()}>Print</Button><Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setShowAddModal(true)}>Add Item</Button></Stack>}
    >
      <ReportFilterBar>
        <Grid item xs={12}><TextField fullWidth size="small" label="Search item or group" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} /></Grid>
      </ReportFilterBar>
      {loading ? <LoadingState label="Loading items" /> : null}
      {!loading && filtered.length === 0 ? <EmptyState title="No items found" /> : null}
      {!loading && filtered.length > 0 && viewMode === 'table' ? (
        <ReportTableCard>
          <Table size="small"><TableHead><TableRow><TableCell sx={{ fontWeight: 800 }}>Item Name</TableCell><TableCell sx={{ fontWeight: 800 }}>Group</TableCell>{userGroup === 'Admin User' ? <TableCell sx={{ fontWeight: 800 }}>Actions</TableCell> : null}</TableRow></TableHead><TableBody>{filtered.map((item) => (<TableRow hover key={item._id}><TableCell><Button size="small" onClick={() => { setSelectedItemId(item._id); setShowEditModal(true); }}>{item.Item_name}</Button></TableCell><TableCell>{item.Item_group || '-'}</TableCell>{userGroup === 'Admin User' ? <TableCell><IconButton size="small" color="error" onClick={() => { setSelectedItem(item); setShowDeleteModal(true); }}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton></TableCell> : null}</TableRow>))}</TableBody></Table>
        </ReportTableCard>
      ) : null}
      {!loading && filtered.length > 0 && viewMode === 'grid' ? (
        <ReportCardGrid>{filtered.map((item) => (<Grid item xs={12} sm={6} md={4} key={item._id}><Card elevation={0} sx={{ borderRadius: 3, height: '100%' }}><CardContent><Stack spacing={1.2}><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography variant="subtitle1" fontWeight={800}>{item.Item_name}</Typography><IconButton size="small" onClick={() => { setSelectedItemId(item._id); setShowEditModal(true); }}><EditRoundedIcon fontSize="small" /></IconButton></Stack><Typography variant="body2" color="text.secondary">Item Group: {item.Item_group || '-'}</Typography>{userGroup === 'Admin User' ? <Button variant="outlined" color="error" startIcon={<DeleteOutlineRoundedIcon />} onClick={() => { setSelectedItem(item); setShowDeleteModal(true); }}>Delete</Button> : null}</Stack></CardContent></Card></Grid>))}</ReportCardGrid>
      ) : null}
      {!loading && hasMore ? <Stack ref={sentinelRef} alignItems="center" sx={{ py: 2 }} aria-label="Loading more items">{loadingMore ? <CircularProgress size={22} /> : null}</Stack> : null}
      {!loading && !hasMore && items.length > 0 ? <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'center', py: 2 }}>All {total} items shown</Typography> : null}
      <Dialog open={showEditModal} onClose={() => setShowEditModal(false)} fullWidth maxWidth="sm"><DialogContent sx={{ p: 1 }}><EditItem itemId={selectedItemId} closeModal={() => { setShowEditModal(false); loadItems(); }} /></DialogContent></Dialog>
      <Dialog open={showAddModal} onClose={() => setShowAddModal(false)} fullWidth maxWidth="sm"><DialogContent sx={{ p: 1 }}><AddItem closeModal={() => { setShowAddModal(false); loadItems(); }} /></DialogContent></Dialog>
      <Dialog open={showDeleteModal} onClose={() => setShowDeleteModal(false)}><DialogTitle>Delete item</DialogTitle><DialogContent><Typography variant="body2">Delete {selectedItem?.Item_name || 'this item'}?</Typography></DialogContent><DialogActions><Button onClick={() => setShowDeleteModal(false)}>Cancel</Button><Button variant="contained" color="error" onClick={handleDeleteConfirm}>Delete</Button></DialogActions></Dialog>
    </ReportPageShell>
  );
}
