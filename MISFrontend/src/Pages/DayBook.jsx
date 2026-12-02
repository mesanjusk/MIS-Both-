import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import CancelRoundedIcon from '@mui/icons-material/CancelRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import AutoFixHighRoundedIcon from '@mui/icons-material/AutoFixHighRounded';
import axios from '../apiClient';
import { getVoucherInfo } from '../utils/voucher';
import { ROUTES } from '../constants/routes';
import DeliveryDateSidebar from '../Components/reports/DeliveryDateSidebar';
import AddCustomer from './addCustomer';

const money = (v) => `₹${Number(v || 0).toLocaleString('en-IN')}`;
const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '';


function statusChip(status) {
  if (status === 'confirmed') return <Chip label="Confirmed" color="success" size="small" />;
  if (status === 'rejected')  return <Chip label="Rejected"  color="error"   size="small" />;
  return <Chip label="Draft" color="default" size="small" />;
}

// --- single entry row with inline account assignment ---
function EntryRow({ entry, diaryStatus, onUpdate, ledgerAccounts = [], onCustomerAdded, bankMatchStatus }) {
  const [editing, setEditing] = useState(false);
  const [createCustomerOpen, setCreateCustomerOpen] = useState(false);
  const [acct, setAcct]       = useState(entry.account_assigned || '');
  const [saving, setSaving]   = useState(false);
  const [editingAmount, setEditingAmount] = useState(false);
  const [amount, setAmount] = useState(String(entry.amount ?? ''));
  const [savingAmount, setSavingAmount] = useState(false);

  const isDraft          = diaryStatus !== 'confirmed';
  const isSuggested      = entry.auto_suggested && entry.account_assigned;

  const save = async (overrideAcct) => {
    const finalAcct = overrideAcct ?? acct;
    if (!finalAcct) return;
    setSaving(true);
    await onUpdate(entry.entry_uuid, { account_assigned: finalAcct });
    setSaving(false);
    setEditing(false);
  };

  const acceptSuggestion = () => save(entry.account_assigned);

  useEffect(() => {
    if (!editingAmount) setAmount(String(entry.amount ?? ''));
  }, [entry.amount, editingAmount]);

  const saveAmount = async () => {
    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) return;
    setSavingAmount(true);
    try {
      await onUpdate(entry.entry_uuid, { amount: parsedAmount });
      setEditingAmount(false);
    } finally {
      setSavingAmount(false);
    }
  };

  const cancelAmountEdit = () => {
    setAmount(String(entry.amount ?? ''));
    setEditingAmount(false);
  };

  const reject = async () => {
    await onUpdate(entry.entry_uuid, {
      entry_status: entry.entry_status === 'rejected' ? 'draft' : 'rejected',
    });
  };

  return (
    <TableRow
      hover
      sx={{
        opacity: entry.entry_status === 'rejected' ? 0.45 : 1,
        bgcolor: entry.entry_status === 'confirmed'
          ? 'success.50'
          : entry.entry_status === 'rejected'
          ? 'error.50'
          : isSuggested
          ? 'warning.50'
          : 'inherit',
      }}
    >
      {/* Party */}
      <TableCell>
        <Stack direction="row" alignItems="center" spacing={0.5}>
          <Typography variant="body2" fontWeight={600}>{entry.party}</Typography>
          {entry.checked && (
            <Tooltip title="Marked ✓ in diary">
              <CheckCircleRoundedIcon sx={{ fontSize: 14, color: 'success.main' }} />
            </Tooltip>
          )}
          {entry.mode && entry.mode !== 'cash' && (
            <Chip label={entry.mode.toUpperCase()} size="small" variant="outlined" sx={{ height: 16, fontSize: 9 }} />
          )}
        </Stack>
        {entry.notes && (
          <Typography variant="caption" color="text.secondary">{entry.notes}</Typography>
        )}
      </TableCell>

      {/* Amount */}
      <TableCell align="right" sx={{ minWidth: 145 }}>
        {editingAmount ? (
          <Stack direction="row" spacing={0.25} alignItems="center" justifyContent="flex-end">
            <TextField
              autoFocus
              size="small"
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveAmount();
                if (e.key === 'Escape') cancelAmountEdit();
              }}
              inputProps={{ min: 0.01, step: '0.01', inputMode: 'decimal' }}
              sx={{ width: 100 }}
            />
            <IconButton
              size="small"
              color="success"
              onClick={saveAmount}
              disabled={savingAmount || !Number.isFinite(Number(amount)) || Number(amount) <= 0}
            >
              {savingAmount ? <CircularProgress size={16} /> : <CheckCircleRoundedIcon fontSize="small" />}
            </IconButton>
            <IconButton size="small" onClick={cancelAmountEdit} disabled={savingAmount}>
              <CancelRoundedIcon fontSize="small" />
            </IconButton>
          </Stack>
        ) : (
          <Stack direction="row" spacing={0.25} alignItems="center" justifyContent="flex-end">
            <Typography variant="body2" fontWeight={700}>{money(entry.amount)}</Typography>
            {isDraft && entry.entry_status !== 'rejected' && (
              <Tooltip title="Edit amount">
                <IconButton
                  size="small"
                  onClick={() => { setAmount(String(entry.amount ?? '')); setEditingAmount(true); }}
                  aria-label="Edit amount"
                >
                  <EditRoundedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
          </Stack>
        )}
      </TableCell>

      {/* Account assignment */}
      <TableCell sx={{ minWidth: 220 }}>
        {editing ? (
          <Stack direction="row" spacing={0.5} alignItems="center">
            <Autocomplete
              freeSolo
              size="small"
              options={ledgerAccounts}
              value={acct}
              onInputChange={(_, v) => setAcct(v)}
              onChange={(_, v) => setAcct(v || '')}
              renderInput={(params) => (
                <Stack direction="row" spacing={0.25} alignItems="center">
                  <TextField {...params} placeholder="Select or type account" sx={{ width: 190 }} />
                  <Tooltip title="Add customer / account">
                    <IconButton size="small" aria-label="Add customer account" onClick={() => setCreateCustomerOpen(true)}>
                      <AddRoundedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Stack>
              )}
            />
            <IconButton size="small" color="success" onClick={() => save()} disabled={saving || !acct}>
              <CheckCircleRoundedIcon fontSize="small" />
            </IconButton>
            <IconButton size="small" onClick={() => { setEditing(false); setAcct(entry.account_assigned || ''); }}>
              <CancelRoundedIcon fontSize="small" />
            </IconButton>
          </Stack>
        ) : (
          <Stack direction="row" alignItems="center" spacing={0.5} flexWrap="wrap">
            {isSuggested ? (
              <>
                <Tooltip title={`Auto-suggested: ${entry.suggestion_source || 'from past entries'}`}>
                  <Chip
                    icon={<AutoFixHighRoundedIcon sx={{ fontSize: '14px !important' }} />}
                    label={entry.account_assigned}
                    size="small"
                    color="warning"
                    variant="filled"
                    sx={{ fontWeight: 700 }}
                  />
                </Tooltip>
                {isDraft && entry.entry_status !== 'rejected' && (
                  <>
                    <Button
                      size="small"
                      variant="contained"
                      color="success"
                      onClick={acceptSuggestion}
                      disabled={saving}
                      sx={{ minWidth: 0, px: 1, py: 0.2, fontSize: 11, height: 22 }}
                    >
                      ✓ Accept
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      color="warning"
                      onClick={() => { setAcct(entry.account_assigned || ''); setEditing(true); }}
                      sx={{ minWidth: 0, px: 1, py: 0.2, fontSize: 11, height: 22 }}
                    >
                      Change
                    </Button>
                  </>
                )}
              </>
            ) : entry.account_assigned ? (
              <>
                <Chip label={entry.account_assigned} size="small" color="primary" variant="outlined" />
                {isDraft && entry.entry_status !== 'rejected' && (
                  <IconButton size="small" onClick={() => { setAcct(entry.account_assigned); setEditing(true); }}>
                    <EditRoundedIcon fontSize="small" />
                  </IconButton>
                )}
              </>
            ) : (
              isDraft && entry.entry_status !== 'rejected' && (
                <Button
                  size="small"
                  variant="outlined"
                  color="warning"
                  startIcon={<EditRoundedIcon sx={{ fontSize: 13 }} />}
                  onClick={() => setEditing(true)}
                  sx={{ fontSize: 11, py: 0.25, px: 1 }}
                >
                  Assign Account
                </Button>
              )
            )}
          </Stack>
        )}
      </TableCell>

      <Dialog open={createCustomerOpen} onClose={() => setCreateCustomerOpen(false)} maxWidth="sm" fullWidth scroll="paper">
        <DialogTitle fontWeight={700}>Add Customer / Account</DialogTitle>
        <DialogContent dividers sx={{ p: { xs: 1, sm: 2 } }}>
          <AddCustomer
            embedded
            onClose={() => setCreateCustomerOpen(false)}
            onCreated={({ Customer_name }) => {
              setAcct(Customer_name);
              setEditing(true);
              onCustomerAdded?.(Customer_name);
            }}
          />
        </DialogContent>
      </Dialog>

      {/* Status + reject toggle */}
      <TableCell align="center" sx={{ width: 90 }}>
        <Stack direction="row" spacing={0.5} justifyContent="center" alignItems="center">
          {bankMatchStatus === 'bank_confirmed' ? (
            <Tooltip title="An existing confirmed bank-statement ledger posting matches this account, amount and direction. Confirming the day book will link it without posting a duplicate.">
              <Chip label="✓ Already confirmed from bank statement" size="small" color="success" variant="outlined" />
            </Tooltip>
          ) : bankMatchStatus === 'review_required' ? (
            <Chip label="Bank match needs review" size="small" color="warning" />
          ) : statusChip(entry.entry_status)}
          {isDraft && (
            <Tooltip title={entry.entry_status === 'rejected' ? 'Restore entry' : 'Reject entry'}>
              <IconButton size="small" color="error" onClick={reject}>
                <CancelRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
        </Stack>
      </TableCell>
    </TableRow>
  );
}

// --- section table (cash receipts / cash payments / bank) ---
function EntrySection({ title, entries, color, diaryStatus, onUpdate, ledgerAccounts, onCustomerAdded, bankMatchById = {} }) {
  if (!entries.length) return null;
  const total = entries.reduce((s, e) => s + (e.entry_status !== 'rejected' ? e.amount : 0), 0);
  return (
    <Box sx={{ mb: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
        <Typography variant="caption" fontWeight={700} color={color} sx={{ textTransform: 'uppercase', letterSpacing: 1 }}>
          {title}
        </Typography>
        <Typography variant="caption" fontWeight={700} color={color}>{money(total)}</Typography>
      </Stack>
      <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Party / Purpose</TableCell>
              <TableCell align="right">Amount</TableCell>
              <TableCell>Account</TableCell>
              <TableCell align="center">Status</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {entries.map((e) => (
              <EntryRow key={e.entry_uuid} entry={e} diaryStatus={diaryStatus} onUpdate={onUpdate} ledgerAccounts={ledgerAccounts} onCustomerAdded={onCustomerAdded} bankMatchStatus={bankMatchById[e.entry_uuid]} />
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}

// =================== LEDGER DAY VIEW (historical transactions, read-only) ===================
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function LedgerDayView({ txns, date, cashAccounts = [], cashNames = [], bankAccounts = [], bankNames = [], customerMap = {}, accountsMap = {} }) {
  if (!txns.length) {
    return (
      <Paper variant="outlined" sx={{ p: 3, borderRadius: 3, textAlign: 'center' }}>
        <Typography color="text.secondary">No cash/bank transactions found for {fmtDate(date)}.</Typography>
      </Paper>
    );
  }

  const cashUuidSet = new Set(cashAccounts);
  const bankUuidSet = new Set(bankAccounts);
  const cashNameSet = new Set(cashNames.map((n) => n.toLowerCase()));
  const bankNameSet = new Set(bankNames.map((n) => n.toLowerCase()));
  const isCash = (id) => cashUuidSet.has(id) || cashNameSet.has((id || '').toLowerCase()) || (!cashUuidSet.size && /^cash$/i.test(id || ''));
  const isBank = (id) => bankUuidSet.has(id) || bankNameSet.has((id || '').toLowerCase());

  const classified = txns.map((txn) => {
    const j = txn.Journal_entry || [];
    const ledgerLeg = j.find((e) => isCash(e.Account_id) || isBank(e.Account_id));
    const otherLeg  = j.find((e) => e !== ledgerLeg);

    const book      = ledgerLeg ? (isBank(ledgerLeg.Account_id) ? 'bank' : 'cash') : 'cash';
    const direction = ledgerLeg?.Type === 'Debit' ? 'in' : 'out';
    const rawId      = otherLeg?.Account_id || '—';
    const storedName = otherLeg?.Account_name || '';
    const account    = (storedName && !UUID_RE.test(storedName))
      ? storedName
      : (customerMap[rawId] || accountsMap[rawId] || rawId);

    return { txn, book, direction, account };
  });

  const cashIn  = classified.filter((r) => r.book === 'cash' && r.direction === 'in');
  const cashOut = classified.filter((r) => r.book === 'cash' && r.direction === 'out');
  const bankIn  = classified.filter((r) => r.book === 'bank' && r.direction === 'in');
  const bankOut = classified.filter((r) => r.book === 'bank' && r.direction === 'out');

  const totalCashIn  = cashIn.reduce((s, r)  => s + (r.txn.Total_Debit  || 0), 0);
  const totalCashOut = cashOut.reduce((s, r) => s + (r.txn.Total_Credit || 0), 0);
  const totalBankIn  = bankIn.reduce((s, r)  => s + (r.txn.Total_Debit  || 0), 0);
  const totalBankOut = bankOut.reduce((s, r) => s + (r.txn.Total_Credit || 0), 0);

  // `kind` is the direction of the section: money in is a receipt for the party,
  // money out a payment. Both legs of every row here are cash or bank.
  const TxnTable = ({ rows, color, title, kind = 'receipt' }) => (
    <Box sx={{ mb: 2 }}>
      <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
        <Typography variant="caption" fontWeight={700} color={color} sx={{ textTransform: 'uppercase', letterSpacing: 1 }}>
          {title}
        </Typography>
        <Typography variant="caption" fontWeight={700} color={color}>
          {money(rows.reduce((s, r) => s + (r.txn.Total_Debit || 0), 0))}
        </Typography>
      </Stack>
      <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Txn #</TableCell>
              <TableCell>Voucher #</TableCell>
              <TableCell>Description</TableCell>
              <TableCell>Account</TableCell>
              <TableCell>Mode</TableCell>
              <TableCell align="right">Amount</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map(({ txn, account }) => (
              <TableRow key={txn._id} hover>
                <TableCell sx={{ color: 'text.disabled', fontSize: 11 }}>{txn.Transaction_id}</TableCell>
                <TableCell sx={{ fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap' }}>
                  {getVoucherInfo({
                    transaction: txn,
                    entry: { Type: kind === 'receipt' ? 'Credit' : 'Debit' },
                    counterIsCashOrBank: true,
                  }).display || '—'}
                </TableCell>
                <TableCell>
                  <Typography variant="body2">{txn.Description}</Typography>
                </TableCell>
                <TableCell>
                  <Chip label={account} size="small" color="primary" variant="outlined" />
                </TableCell>
                <TableCell>
                  <Chip label={customerMap[txn.Payment_mode] || txn.Payment_mode || 'Cash'} size="small" variant="outlined" />
                </TableCell>
                <TableCell align="right">
                  <Typography variant="body2" fontWeight={700}>{money(txn.Total_Debit)}</Typography>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );

  return (
    <>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
        Ledger history is read-only. Use Receipt or Payment to make changes.
      </Typography>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 2 }}>
        {[
          { label: 'Cash Receipts', value: totalCashIn,  color: 'success.dark' },
          { label: 'Cash Payments', value: totalCashOut, color: 'error.dark' },
          { label: 'Bank IN',       value: totalBankIn,  color: 'info.dark' },
          { label: 'Bank OUT',      value: totalBankOut, color: 'warning.dark' },
          { label: 'Total Entries', value: txns.length,  color: 'text.primary', isCount: true },
        ].map(({ label, value, color, isCount }) => (
          <Card key={label} variant="outlined" sx={{ flex: 1, borderRadius: 3 }}>
            <CardContent sx={{ p: 1.25, '&:last-child': { pb: 1.25 } }}>
              <Typography variant="caption" color="text.secondary">{label}</Typography>
              <Typography variant="h6" fontWeight={900} color={color}>
                {isCount ? value : money(value)}
              </Typography>
            </CardContent>
          </Card>
        ))}
      </Stack>

      {/* Cash sections side by side */}
      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <Box sx={{ flex: 1 }}>
          <TxnTable rows={cashIn} kind="receipt"  title="Cash Receipts (IN)"  color="success.dark" />
        </Box>
        <Box sx={{ flex: 1 }}>
          <TxnTable rows={cashOut} kind="payment" title="Cash Payments (OUT)" color="error.dark" />
        </Box>
      </Stack>

      {/* Bank sections side by side */}
      {(bankIn.length > 0 || bankOut.length > 0) && (
        <Paper variant="outlined" sx={{ p: 1.25, borderRadius: 2.5, borderColor: 'info.main' }}>
          <Typography variant="subtitle2" fontWeight={700} color="info.dark" sx={{ mb: 1 }}>
            Bank Entries — UPI Sanju SK
          </Typography>
          <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2}>
            {bankIn.length > 0 && (
              <Box sx={{ flex: 1 }}>
                <TxnTable rows={bankIn} kind="receipt" title="Bank Receipts (IN)" color="info.dark" />
              </Box>
            )}
            {bankOut.length > 0 && (
              <Box sx={{ flex: 1 }}>
                <TxnTable rows={bankOut} kind="payment" title="Bank Receipts (OUT)" color="warning.dark" />
              </Box>
            )}
          </Stack>
        </Paper>
      )}
    </>
  );
}

// =================== BANK STATEMENT ENTRIES (unmatched, from uploaded bank statement) ===================
function BankStmtEntryRow({ entry, onAssign, onConfirm, onReject, ledgerAccounts = [], onCustomerAdded }) {
  const [editing, setEditing] = useState(false);
  const [createCustomerOpen, setCreateCustomerOpen] = useState(false);
  const [acct, setAcct]       = useState(entry.account_assigned || '');
  const [saving, setSaving]   = useState(false);

  const save = async (overrideAcct) => {
    const finalAcct = overrideAcct ?? acct;
    if (!finalAcct) return;
    setSaving(true);
    await onAssign(entry.statement_uuid, entry.entry_uuid, finalAcct);
    setSaving(false);
    setEditing(false);
  };

  const amt = entry.credit > 0 ? entry.credit : entry.debit;
  const money = (v) => `₹${Number(v || 0).toLocaleString('en-IN')}`;

  return (
    <TableRow
      hover
      sx={{
        bgcolor: entry.entry_status === 'rejected' ? 'error.50' : '#ede7f6',
        opacity: entry.entry_status === 'rejected' ? 0.5 : 1,
      }}
    >
      <TableCell sx={{ width: 90, fontSize: 11, color: 'text.disabled' }}>
        {entry.txn_date ? new Date(entry.txn_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '—'}
      </TableCell>
      <TableCell>
        <Typography variant="body2" fontWeight={600} sx={{ fontSize: 12 }}>{entry.description || '—'}</Typography>
        {entry.ref_no && <Typography variant="caption" color="text.disabled">{entry.ref_no}</Typography>}
        <Chip
          label={entry.direction === 'in' ? 'CR' : 'DR'}
          size="small"
          color={entry.direction === 'in' ? 'success' : 'error'}
          variant="outlined"
          sx={{ ml: 0.5, height: 16, fontSize: 9 }}
        />
      </TableCell>
      <TableCell align="right">
        <Typography variant="body2" fontWeight={700}>{money(amt)}</Typography>
      </TableCell>
      <TableCell sx={{ minWidth: 220 }}>
        {editing ? (
          <Stack direction="row" spacing={0.5} alignItems="center">
            <Autocomplete
              freeSolo size="small" options={ledgerAccounts}
              value={acct}
              onInputChange={(_, v) => setAcct(v)}
              onChange={(_, v) => setAcct(v || '')}
              renderInput={(params) => (
                <Stack direction="row" spacing={0.25} alignItems="center">
                  <TextField {...params} placeholder="Select account (e.g. UPI Sanju SK)" sx={{ width: 200 }} />
                  <Tooltip title="Add customer / account">
                    <IconButton size="small" aria-label="Add customer account" onClick={() => setCreateCustomerOpen(true)}>
                      <AddRoundedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Stack>
              )}
            />
            <IconButton size="small" color="success" onClick={() => save()} disabled={saving || !acct}>
              <CheckCircleRoundedIcon fontSize="small" />
            </IconButton>
            <IconButton size="small" onClick={() => { setEditing(false); setAcct(entry.account_assigned || ''); }}>
              <CancelRoundedIcon fontSize="small" />
            </IconButton>
          </Stack>
        ) : entry.account_assigned ? (
          <Stack direction="row" alignItems="center" spacing={0.5}>
            <Chip label={entry.account_assigned} size="small" color="secondary" variant="outlined" />
            {entry.entry_status !== 'confirmed' && entry.entry_status !== 'rejected' && (
              <IconButton size="small" onClick={() => { setAcct(entry.account_assigned); setEditing(true); }}>
                <EditRoundedIcon fontSize="small" />
              </IconButton>
            )}
          </Stack>
        ) : (
          entry.entry_status !== 'rejected' && (
            <Button
              size="small" variant="outlined" color="secondary"
              startIcon={<EditRoundedIcon sx={{ fontSize: 13 }} />}
              onClick={() => setEditing(true)}
              sx={{ fontSize: 11, py: 0.25, px: 1 }}
            >
              Assign Account
            </Button>
          )
        )}
      </TableCell>
      <Dialog open={createCustomerOpen} onClose={() => setCreateCustomerOpen(false)} maxWidth="sm" fullWidth scroll="paper">
        <DialogTitle fontWeight={700}>Add Customer / Account</DialogTitle>
        <DialogContent dividers sx={{ p: { xs: 1, sm: 2 } }}>
          <AddCustomer
            embedded
            onClose={() => setCreateCustomerOpen(false)}
            onCreated={({ Customer_name }) => {
              setAcct(Customer_name);
              setEditing(true);
              onCustomerAdded?.(Customer_name);
            }}
          />
        </DialogContent>
      </Dialog>
      <TableCell align="center" sx={{ width: 130 }}>
        {entry.entry_status === 'confirmed' ? (
          <Chip label="✓ Confirmed" color="success" size="small" />
        ) : entry.entry_status === 'rejected' ? (
          <Stack direction="row" spacing={0.5} alignItems="center">
            <Chip label="Skipped" color="error" size="small" />
            <Tooltip title="Restore">
              <IconButton size="small" color="warning" onClick={() => onReject(entry.statement_uuid, entry.entry_uuid, false)}>
                <CancelRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Stack>
        ) : (
          <Stack direction="row" spacing={0.5} justifyContent="center">
            {entry.account_assigned && (
              <Tooltip title="Confirm & post to ledger">
                <Button
                  size="small" variant="contained" color="secondary"
                  onClick={() => onConfirm(entry.statement_uuid, entry.entry_uuid)}
                  sx={{ minWidth: 0, px: 1, py: 0.2, fontSize: 11, height: 22 }}
                >
                  ✓ Post
                </Button>
              </Tooltip>
            )}
            <Tooltip title="Skip this entry">
              <IconButton size="small" color="error" onClick={() => onReject(entry.statement_uuid, entry.entry_uuid, true)}>
                <CancelRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Stack>
        )}
      </TableCell>
    </TableRow>
  );
}

function BankStmtSection({ entries, onAssign, onConfirm, onReject, ledgerAccounts, onCustomerAdded }) {
  if (!entries.length) return null;
  const money = (v) => `₹${Number(v || 0).toLocaleString('en-IN')}`;

  const inEntries  = entries.filter((e) => e.direction === 'in');
  const outEntries = entries.filter((e) => e.direction === 'out');
  const totalIn  = inEntries.filter((e) => e.entry_status !== 'rejected').reduce((s, e) => s + (e.credit || 0), 0);
  const totalOut = outEntries.filter((e) => e.entry_status !== 'rejected').reduce((s, e) => s + (e.debit || 0), 0);

  const SectionTable = ({ rows, title, color }) => {
    if (!rows.length) return null;
    return (
      <Box sx={{ flex: 1 }}>
        <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
          <Typography variant="caption" fontWeight={700} color={color} sx={{ textTransform: 'uppercase', letterSpacing: 1 }}>
            {title}
          </Typography>
        </Stack>
        <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2, borderColor: 'secondary.light' }}>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ bgcolor: '#ede7f6' }}>
                <TableCell sx={{ fontWeight: 700, width: 90 }}>Date</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>Description</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>Amount</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>Account</TableCell>
                <TableCell align="center" sx={{ fontWeight: 700 }}>Action</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((e) => (
                <BankStmtEntryRow
                  key={e.entry_uuid}
                  entry={e}
                  onAssign={onAssign}
                  onConfirm={onConfirm}
                  onReject={onReject}
                  ledgerAccounts={ledgerAccounts}
                  onCustomerAdded={onCustomerAdded}
                />
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Box>
    );
  };

  return (
    <Paper
      variant="outlined"
      sx={{ p: 1.25, borderRadius: 2.5, borderColor: 'secondary.main', bgcolor: '#fdf5ff', mb: 2 }}
    >
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Box>
          <Typography variant="subtitle2" fontWeight={700} color="secondary.dark">
            Bank Statement Entries — UPI Sanju SK
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Entries from your uploaded bank statement. Assign customer account (e.g. UPI Sanju SK) and post to ledger.
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center">
          <Chip label={`IN: ${money(totalIn)}`} size="small" color="success" variant="outlined" />
          <Chip label={`OUT: ${money(totalOut)}`} size="small" color="error" variant="outlined" />
          <Chip
            label={`${entries.filter((e) => e.entry_status !== 'confirmed').length} pending`}
            size="small" color="secondary" variant="outlined"
          />
        </Stack>
      </Stack>

      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2}>
        <SectionTable rows={inEntries} title="Bank Receipts (IN)" color="success.dark" />
        <SectionTable rows={outEntries} title="Bank Receipts (OUT)" color="error.dark" />
      </Stack>
    </Paper>
  );
}

// =================== MAIN PAGE ===================
export default function DayBook() {
  const { uuid: selectedUuid } = useParams();
  const [searchParams] = useSearchParams();
  const ledgerDateParam = searchParams.get('date');
  const navigate = useNavigate();

  const [diaryList, setDiaryList]         = useState([]);
  const [ledgerDates, setLedgerDates]     = useState([]);
  const [diary, setDiary]                 = useState(null);
  const [ledgerTxns, setLedgerTxns]       = useState(null);
  const [ledgerMeta, setLedgerMeta]       = useState({ cashAccounts: [], cashNames: [], bankAccounts: [], bankNames: [] });
  const [bankStmtEntries, setBankStmtEntries] = useState([]);
  const [bankMatchById, setBankMatchById] = useState({});
  const [loading, setLoading]             = useState(false);
  const [listLoading, setListLoading]     = useState(true);
  const [confirming, setConfirming]       = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(false);
  const [error, setError]                 = useState('');
  const [successMsg, setSuccessMsg]       = useState('');
  const [ledgerAccounts, setLedgerAccounts] = useState([]);
  const [customerMap, setCustomerMap]       = useState({});
  const [accountsMap, setAccountsMap]       = useState({});

  // Edit diary dialog state
  const [editDiaryDialog, setEditDiaryDialog]   = useState(false);
  const [editDiaryData, setEditDiaryData]         = useState({ diary_date: '', opening_balance: '', closing_balance: '' });
  const [savingMeta, setSavingMeta]               = useState(false);
  const [reopenDialog, setReopenDialog]           = useState(false);
  const [reopening, setReopening]                 = useState(false);

  // Add entry dialog state
  const [addEntryDialog, setAddEntryDialog] = useState(false);
  const [newEntry, setNewEntry] = useState({ party: '', amount: '', direction: 'in', book: 'cash', mode: 'cash', notes: '' });
  const [addingEntry, setAddingEntry]       = useState(false);

  const loggedInUser = localStorage.getItem('User_name') || 'user';

  const loadList = useCallback(async () => {
    setListLoading(true);
    try {
      const [draftRes, ldRes] = await Promise.all([
        axios.get('/api/diary'),
        axios.get('/api/diary/ledger-dates'),
      ]);
      setDiaryList(Array.isArray(draftRes.data?.result) ? draftRes.data.result : []);
      setLedgerDates(Array.isArray(ldRes.data?.result) ? ldRes.data.result : []);
    } catch {
      setDiaryList([]);
      setLedgerDates([]);
    } finally {
      setListLoading(false);
    }
  }, []);

  const loadDiary = useCallback(async (uid) => {
    if (!uid) return;
    setLoading(true);
    setError('');
    setSuccessMsg('');
    setBankStmtEntries([]);
    setBankMatchById({});
    try {
      const res = await axios.get(`/api/diary/${uid}`);
      const d = res.data?.result || null;
      setDiary(d);
      if (d?.diary_date) {
        const dateStr = new Date(d.diary_date).toISOString().slice(0, 10);
        axios.get(`/api/bank-statement/by-date?date=${dateStr}`)
          .then((r) => setBankStmtEntries(Array.isArray(r.data?.result) ? r.data.result : []))
          .catch(() => {});
      }
    } catch {
      setError('Could not load diary. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  // Refresh this read-only preview whenever assignments or amounts change.
  useEffect(() => {
    if (!diary?.diary_uuid || diary.status === 'confirmed') return;
    let active = true;
    axios.get(`/api/diary/${diary.diary_uuid}/bank-posting-preview`)
      .then((response) => {
        if (!active) return;
        const matches = {};
        for (const item of response.data?.result || []) matches[item.entry_uuid] = item.status;
        setBankMatchById(matches);
      })
      .catch(() => { if (active) setBankMatchById({}); });
    return () => { active = false; };
  }, [diary?.diary_uuid, diary?.entries, diary?.status]);

  useEffect(() => { loadList(); }, [loadList]);

  useEffect(() => {
    if (selectedUuid) {
      setLedgerTxns(null);
      loadDiary(selectedUuid);
    }
  }, [selectedUuid, loadDiary]);

  useEffect(() => {
    if (!selectedUuid && !ledgerDateParam) {
      setDiary(null);
      setLedgerTxns(null);
    }
  }, [selectedUuid, ledgerDateParam]);

  useEffect(() => {
    if (!ledgerDateParam) {
      setLedgerTxns(null);
      setLedgerMeta({ cashAccounts: [], cashNames: [], bankAccounts: [], bankNames: [] });
      return;
    }
    setDiary(null);
    setLoading(true);
    setError('');
    axios.get(`/api/diary/ledger?date=${ledgerDateParam}`)
      .then((res) => {
        setLedgerTxns(Array.isArray(res.data?.result) ? res.data.result : []);
        setLedgerMeta(res.data?.meta || { cashAccounts: [], cashNames: [], bankAccounts: [], bankNames: [] });
      })
      .catch(() => setError('Could not load transactions.'))
      .finally(() => setLoading(false));
  }, [ledgerDateParam]);

  useEffect(() => {
    Promise.all([
      axios.get('/api/customers/GetCustomersList'),
      axios.get('/api/accounts'),
    ])
      .then(([custRes, acctRes]) => {
        const all = Array.isArray(custRes.data?.result) ? custRes.data.result : [];
        const map = {};
        all.forEach((c) => { if (c.Customer_uuid) map[c.Customer_uuid] = c.Customer_name; });
        setCustomerMap(map);
        const accts = Array.isArray(acctRes.data?.accounts) ? acctRes.data.accounts : [];
        const amap = {};
        accts.forEach((a) => { if (a.Account_uuid) amap[a.Account_uuid] = a.Account_name; });
        setAccountsMap(amap);
        const names = all.map((c) => c.Customer_name).filter(Boolean).sort();
        setLedgerAccounts(names);
      })
      .catch(() => {});
  }, []);

  const handleCustomerAdded = useCallback(async (customerName) => {
    try {
      const [custRes, acctRes] = await Promise.all([
        axios.get('/api/customers/GetCustomersList'),
        axios.get('/api/accounts'),
      ]);
      const all = Array.isArray(custRes.data?.result) ? custRes.data.result : [];
      const customerNames = all.map((customer) => customer.Customer_name).filter(Boolean).sort();
      const customerNamesMap = {};
      all.forEach((customer) => {
        if (customer.Customer_uuid) customerNamesMap[customer.Customer_uuid] = customer.Customer_name;
      });
      const accounts = Array.isArray(acctRes.data?.accounts) ? acctRes.data.accounts : [];
      const accountNamesMap = {};
      accounts.forEach((account) => {
        if (account.Account_uuid) accountNamesMap[account.Account_uuid] = account.Account_name;
      });
      setLedgerAccounts(customerNames);
      setCustomerMap(customerNamesMap);
      setAccountsMap(accountNamesMap);
      if (!customerNames.includes(customerName)) {
        setLedgerAccounts((previous) => [...new Set([...previous, customerName])].sort());
      }
    } catch {
      setLedgerAccounts((previous) => [...new Set([...previous, customerName])].sort());
    }
  }, []);

  const handleSelectDiary = (uid) => {
    navigate(`${ROUTES.DAY_BOOK}/${uid}`);
  };

  const handleSelectLedgerDate = (date) => {
    navigate(`${ROUTES.DAY_BOOK}?date=${date}`);
  };

  const handleUpdateEntry = useCallback(async (entryUuid, fields) => {
    if (!diary) return;
    try {
      const res = await axios.put(`/api/diary/${diary.diary_uuid}/entry/${entryUuid}`, fields);
      setDiary(res.data?.result || diary);
    } catch {
      setError('Failed to update entry.');
    }
  }, [diary]);

  const handleAcceptAllSuggestions = useCallback(async () => {
    if (!diary) return;
    const pending = (diary.entries || []).filter(
      (e) => e.auto_suggested && e.account_assigned && e.entry_status !== 'rejected',
    );
    for (const e of pending) {
      await handleUpdateEntry(e.entry_uuid, { account_assigned: e.account_assigned });
    }
  }, [diary, handleUpdateEntry]);

  const handleBsAssign = useCallback(async (stmtUuid, entryUuid, account) => {
    await axios.put(`/api/bank-statement/${stmtUuid}/entry/${entryUuid}`, { account_assigned: account });
    setBankStmtEntries((prev) =>
      prev.map((e) => (e.entry_uuid === entryUuid ? { ...e, account_assigned: account } : e))
    );
  }, []);

  const handleBsConfirm = useCallback(async (stmtUuid, entryUuid) => {
    try {
      await axios.post(`/api/bank-statement/${stmtUuid}/entry/${entryUuid}/confirm`, {
        confirmed_by: loggedInUser,
      });
      setBankStmtEntries((prev) =>
        prev.map((e) => (e.entry_uuid === entryUuid ? { ...e, entry_status: 'confirmed' } : e))
      );
      setSuccessMsg('Bank entry posted to ledger.');
    } catch (err) {
      setError(err?.response?.data?.message || 'Could not confirm entry.');
    }
  }, [loggedInUser]);

  const handleBsReject = useCallback(async (stmtUuid, entryUuid, reject) => {
    const newStatus = reject ? 'rejected' : 'pending';
    await axios.put(`/api/bank-statement/${stmtUuid}/entry/${entryUuid}`, { entry_status: newStatus });
    setBankStmtEntries((prev) =>
      prev.map((e) => (e.entry_uuid === entryUuid ? { ...e, entry_status: newStatus } : e))
    );
  }, []);

  const handleConfirm = async () => {
    if (!diary) return;
    setConfirming(true);
    setConfirmDialog(false);
    setError('');
    try {
      const res = await axios.post(`/api/diary/${diary.diary_uuid}/confirm`, {
        confirmed_by: loggedInUser,
      });
      setDiary(res.data?.result || diary);
      setSuccessMsg(res.data?.message || 'Confirmed successfully');
      loadList();
    } catch (err) {
      setError(err?.response?.data?.message || 'Confirm failed.');
    } finally {
      setConfirming(false);
    }
  };

  // --- edit diary metadata ---
  const handleOpenEditDiary = () => {
    setEditDiaryData({
      diary_date:       diary?.diary_date ? new Date(diary.diary_date).toISOString().slice(0, 10) : '',
      opening_balance:  diary?.opening_balance_known === false ? '' : (diary?.opening_balance ?? 0),
      closing_balance:  diary?.closing_balance_known === false ? '' : (diary?.closing_balance ?? 0),
    });
    setEditDiaryDialog(true);
  };

  const handleSaveDiaryMeta = async () => {
    if (!diary) return;
    setSavingMeta(true);
    setError('');
    try {
      const res = await axios.put(`/api/diary/${diary.diary_uuid}`, editDiaryData);
      setDiary(res.data?.result || diary);
      setEditDiaryDialog(false);
      loadList();
    } catch (err) {
      setError(err?.response?.data?.message || 'Could not save changes.');
    } finally {
      setSavingMeta(false);
    }
  };

  // --- reopen confirmed diary ---
  const handleReopen = async () => {
    if (!diary) return;
    setReopening(true);
    setError('');
    try {
      const res = await axios.post(`/api/diary/${diary.diary_uuid}/reopen`);
      setDiary(res.data?.result || diary);
      setReopenDialog(false);
      setEditDiaryDialog(false);
      loadList();
    } catch (err) {
      setError(err?.response?.data?.message || 'Could not reopen diary.');
    } finally {
      setReopening(false);
    }
  };

  // --- add entry to draft ---
  const handleAddEntry = async () => {
    if (!diary || !newEntry.party || !newEntry.amount) return;
    setAddingEntry(true);
    setError('');
    try {
      const res = await axios.post(`/api/diary/${diary.diary_uuid}/entry`, {
        ...newEntry,
        amount: Number(newEntry.amount),
      });
      setDiary(res.data?.result || diary);
      setAddEntryDialog(false);
      setNewEntry({ party: '', amount: '', direction: 'in', book: 'cash', mode: 'cash', notes: '' });
    } catch (err) {
      setError(err?.response?.data?.message || 'Could not add entry.');
    } finally {
      setAddingEntry(false);
    }
  };

  // derived data
  const entries     = diary?.entries || [];
  const cashIn      = entries.filter((e) => e.book === 'cash' && e.direction === 'in');
  const cashOut     = entries.filter((e) => e.book === 'cash' && e.direction === 'out');
  const bankEntries = entries.filter((e) => e.book === 'bank');
  const bankIn      = bankEntries.filter((e) => e.direction === 'in');
  const bankOut     = bankEntries.filter((e) => e.direction === 'out');

  const totalIn     = cashIn.filter((e)  => e.entry_status !== 'rejected').reduce((s, e) => s + e.amount, 0);
  const totalOut    = cashOut.filter((e) => e.entry_status !== 'rejected').reduce((s, e) => s + e.amount, 0);
  const bankInTotal = bankIn.filter((e)  => e.entry_status !== 'rejected').reduce((s, e) => s + e.amount, 0);
  const bankOutTotal= bankOut.filter((e) => e.entry_status !== 'rejected').reduce((s, e) => s + e.amount, 0);

  const suggestedCount = entries.filter((e) => e.auto_suggested && e.account_assigned && e.entry_status !== 'rejected').length;
  const unassigned     = entries.filter((e) => e.entry_status !== 'rejected' && !e.account_assigned).length;
  const isDraft        = diary?.status !== 'confirmed';

  const toDateKey = (value) => {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
  };

  const dayBookDates = Array.from(new Set([
    ...diaryList.map((d) => toDateKey(d.diary_date || d.updatedAt || d.createdAt)).filter(Boolean),
    ...ledgerDates.filter(Boolean),
  ])).sort((a, b) => b.localeCompare(a));

  const dayBookDateCountMap = dayBookDates.reduce((map, date) => {
    const diaryCount = diaryList.filter((d) => toDateKey(d.diary_date || d.updatedAt || d.createdAt) === date).length;
    map[date] = Math.max(diaryCount, 1);
    return map;
  }, {});

  const selectedSidebarDate = diary?.diary_date
    ? toDateKey(diary.diary_date)
    : (ledgerDateParam || null);

  const handleSidebarDateSelect = (date) => {
    if (!date) {
      navigate(ROUTES.DAY_BOOK);
      return;
    }
    const matchingDiary = diaryList.find((d) => toDateKey(d.diary_date || d.updatedAt || d.createdAt) === date);
    if (matchingDiary?.diary_uuid) handleSelectDiary(matchingDiary.diary_uuid);
    else handleSelectLedgerDate(date);
  };

  const allDayBookRows = dayBookDates.map((date) => {
    const matchingDiary = diaryList.find((d) => toDateKey(d.diary_date || d.updatedAt || d.createdAt) === date);
    return {
      date,
      diary: matchingDiary || null,
      status: matchingDiary?.status || 'Ledger',
      entries: Array.isArray(matchingDiary?.entries) ? matchingDiary.entries.length : null,
      opening: matchingDiary?.opening_balance,
      closing: matchingDiary?.closing_balance,
    };
  });

  const summaryCards = [
    { label: 'Opening Balance',  value: diary?.opening_balance_known === false ? null : diary?.opening_balance, color: 'text.primary' },
    { label: 'Cash Receipts (+)', value: totalIn,   color: 'success.dark' },
    { label: 'Cash Payments (−)', value: totalOut,  color: 'error.dark' },
    { label: 'Closing Balance',   value: diary?.closing_balance_known === false ? null : diary?.closing_balance, color: 'primary.main' },
  ];

  return (
    <Box sx={{ display: 'flex', minHeight: '80vh', gap: 2, p: { xs: 1, md: 2 } }}>

      <DeliveryDateSidebar
        title="Day Books"
        selectedDate={selectedSidebarDate}
        onSelectDate={handleSidebarDateSelect}
        availableDates={dayBookDates}
        dateCountMap={dayBookDateCountMap}
        allCount={dayBookDates.length}
        loading={listLoading}
        countLabel="records"
        formatDate={fmtDate}
      />

      {/* ---- RIGHT: diary detail ---- */}
      <Box sx={{ flex: 1, minWidth: 0 }}>

        {/* Header */}
        <Stack
          direction={{ xs: 'column', lg: 'row' }}
          spacing={0.75}
          justifyContent="space-between"
          alignItems={{ xs: 'stretch', lg: 'center' }}
          sx={{ mb: 1 }}
        >
          <Box>
            <Typography variant="h5" fontWeight={900}>
              Day Book
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {selectedSidebarDate ? fmtDate(selectedSidebarDate) : 'All Dates'} · {
                ledgerDateParam ? 'Historical cash/bank transactions' :
                diary ? 'Review and post diary entries' :
                `${dayBookDates.length} records`
              }
            </Typography>
          </Box>
          <Stack direction="row" spacing={0.5} flexWrap="wrap" alignItems="center">
            <Button
              variant="outlined"
              startIcon={<AddRoundedIcon />}
              onClick={() => navigate(ROUTES.DIARY_UPLOAD)}
              size="small"
            >
              Upload New
            </Button>
            {diary && (
              <Tooltip title="Edit diary details (date, balances)">
                <IconButton size="small" color="primary" onClick={handleOpenEditDiary} sx={{ border: '1px solid', borderColor: 'primary.main', borderRadius: 1 }}>
                  <EditRoundedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
            {diary && isDraft && (() => {
              const sc = (diary.entries || []).filter(
                (e) => e.auto_suggested && e.account_assigned && e.entry_status !== 'rejected',
              ).length;
              return sc > 0 ? (
                <Tooltip title={`Accept all ${sc} auto-suggested accounts at once`}>
                  <Button
                    variant="outlined"
                    color="warning"
                    size="small"
                    startIcon={<AutoFixHighRoundedIcon />}
                    onClick={handleAcceptAllSuggestions}
                  >
                    Accept {sc} Suggestions
                  </Button>
                </Tooltip>
              ) : null;
            })()}
            {diary && isDraft && (
              <>
                <Button
                  variant="outlined"
                  color="info"
                  size="small"
                  startIcon={<AddRoundedIcon />}
                  onClick={() => setAddEntryDialog(true)}
                >
                  Add Entry
                </Button>
                <Button
                  variant="contained"
                  color="success"
                  size="small"
                  onClick={() => setConfirmDialog(true)}
                  disabled={confirming}
                >
                  {confirming ? 'Confirming…' : 'Confirm All'}
                </Button>
              </>
            )}
          </Stack>
        </Stack>

        {/* All Dates overview */}
        {!selectedUuid && !ledgerDateParam && !loading && (
          <Paper variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden' }}>
            <TableContainer sx={{ maxHeight: '68vh' }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700 }}>Date</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>Entries</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>Opening</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>Closing</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {allDayBookRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                        No day book records yet.
                      </TableCell>
                    </TableRow>
                  ) : allDayBookRows.map((row) => (
                    <TableRow key={row.date} hover onClick={() => handleSidebarDateSelect(row.date)} sx={{ cursor: 'pointer' }}>
                      <TableCell sx={{ fontWeight: 700 }}>{fmtDate(row.date)}</TableCell>
                      <TableCell>
                        {row.status === 'Ledger'
                          ? <Chip label="Ledger" color="info" size="small" variant="outlined" />
                          : statusChip(row.status)}
                      </TableCell>
                      <TableCell align="right">{row.entries ?? '—'}</TableCell>
                      <TableCell align="right">{row.opening == null ? '—' : money(row.opening)}</TableCell>
                      <TableCell align="right">{row.closing == null ? '—' : money(row.closing)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        )}

        {/* Historical ledger view (read-only) */}
        {ledgerDateParam && !loading && ledgerTxns && (
          <LedgerDayView
            txns={ledgerTxns}
            date={ledgerDateParam}
            cashAccounts={ledgerMeta.cashAccounts}
            cashNames={ledgerMeta.cashNames || []}
            bankAccounts={ledgerMeta.bankAccounts}
            bankNames={ledgerMeta.bankNames || []}
            customerMap={customerMap}
            accountsMap={accountsMap}
          />
        )}

        {loading && (
          <Box sx={{ textAlign: 'center', py: 6 }}>
            <CircularProgress />
          </Box>
        )}

        {error && <Alert severity="error" sx={{ mb: 1, borderRadius: 2.5 }}>{error}</Alert>}
        {successMsg && <Alert severity="success" sx={{ mb: 1, borderRadius: 2.5 }}>{successMsg}</Alert>}

        {diary && !loading && (
          <>
            {/* Status banner */}
            {diary.source === 'chatgpt' && isDraft && (
              <Alert severity="info" sx={{ mb: 1, borderRadius: 2.5 }}>
                Uploaded by ChatGPT. Review the original diary and account assignments before confirming.
                {(diary.opening_balance_known === false || diary.closing_balance_known === false) && ' One or more balances were not recorded; use Edit to enter them if available.'}
              </Alert>
            )}
            {diary.status === 'confirmed' && (
              <Alert severity="success" sx={{ mb: 1, borderRadius: 2.5 }}>
                This day book is confirmed. All transactions have been posted to the ledger.
                Use the <strong>Edit</strong> icon to reopen for corrections.
              </Alert>
            )}
            {isDraft && suggestedCount > 0 && (
              <Alert severity="warning" icon={<AutoFixHighRoundedIcon />} sx={{ mb: 1, borderRadius: 2.5 }}>
                <strong>{suggestedCount} {suggestedCount === 1 ? 'entry has' : 'entries have'} auto-suggested accounts</strong> (shown in amber).
                Review and click <strong>Accept</strong> on each, or use <strong>Accept {suggestedCount} Suggestions</strong> to approve all at once.
              </Alert>
            )}
            {isDraft && unassigned > 0 && (
              <Alert severity="warning" sx={{ mb: 1, borderRadius: 2.5 }}>
                {unassigned} {unassigned === 1 ? 'entry needs' : 'entries need'} an account assigned before confirming.
              </Alert>
            )}

            {/* Summary cards */}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 2 }}>
              {summaryCards.map(({ label, value, color }) => (
                <Card key={label} variant="outlined" sx={{ flex: 1, borderRadius: 3 }}>
                  <CardContent sx={{ p: 1.25, '&:last-child': { pb: 1.25 } }}>
                    <Typography variant="caption" color="text.secondary">{label}</Typography>
                    <Typography variant="h6" fontWeight={900} color={color}>{value == null ? 'Not recorded' : money(value)}</Typography>
                  </CardContent>
                </Card>
              ))}
            </Stack>

            {/* Cash entries side by side */}
            <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} sx={{ mb: 2 }}>
              <Box sx={{ flex: 1 }}>
                <EntrySection
                  title="Cash Receipts (IN)"
                  entries={cashIn}
                  color="success.dark"
                  diaryStatus={diary.status}
                  onUpdate={handleUpdateEntry}
                  ledgerAccounts={ledgerAccounts}
                  onCustomerAdded={handleCustomerAdded}
                />
              </Box>
              <Box sx={{ flex: 1 }}>
                <EntrySection
                  title="Cash Payments (OUT)"
                  entries={cashOut}
                  color="error.dark"
                  diaryStatus={diary.status}
                  onUpdate={handleUpdateEntry}
                  ledgerAccounts={ledgerAccounts}
                  onCustomerAdded={handleCustomerAdded}
                />
              </Box>
            </Stack>

            {/* Bank entries split into IN/OUT */}
            {bankEntries.length > 0 && (
              <Paper variant="outlined" sx={{ p: 1.25, borderRadius: 2.5, borderColor: 'info.main', mb: 2 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                  <Box>
                    <Typography variant="subtitle2" fontWeight={700} color="info.dark">
                      Bank Entries — UPI Sanju SK
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Assign account as UPI Sanju SK or relevant customer account. These will post to Bank ledger.
                    </Typography>
                  </Box>
                  <Stack direction="row" alignItems="center" spacing={1}>
                    {isDraft && (
                      <Chip label="PENDING bank confirmation" size="small" color="warning" variant="outlined" />
                    )}
                    <Typography variant="caption" fontWeight={700} color="info.dark">
                      IN: {money(bankInTotal)} | OUT: {money(bankOutTotal)}
                    </Typography>
                  </Stack>
                </Stack>
                <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2}>
                  <Box sx={{ flex: 1 }}>
                    <EntrySection
                      title="Bank Receipts (IN)"
                      bankMatchById={bankMatchById}
                      entries={bankIn}
                      color="info.dark"
                      diaryStatus={diary.status}
                      onUpdate={handleUpdateEntry}
                      ledgerAccounts={ledgerAccounts}
                      onCustomerAdded={handleCustomerAdded}
                    />
                  </Box>
                  <Box sx={{ flex: 1 }}>
                    <EntrySection
                      title="Bank Receipts (OUT)"
                      bankMatchById={bankMatchById}
                      entries={bankOut}
                      color="warning.dark"
                      diaryStatus={diary.status}
                      onUpdate={handleUpdateEntry}
                      ledgerAccounts={ledgerAccounts}
                      onCustomerAdded={handleCustomerAdded}
                    />
                  </Box>
                </Stack>
              </Paper>
            )}

            {/* Bank statement entries not in diary */}
            <BankStmtSection
              entries={bankStmtEntries}
              onAssign={handleBsAssign}
              onConfirm={handleBsConfirm}
              onReject={handleBsReject}
              ledgerAccounts={ledgerAccounts}
              onCustomerAdded={handleCustomerAdded}
            />
          </>
        )}
      </Box>

      {/* ============ DIALOGS ============ */}

      {/* Confirm all dialog */}
      <Dialog open={confirmDialog} onClose={() => setConfirmDialog(false)} maxWidth="xs" fullWidth>
        <DialogTitle fontWeight={700}>Confirm Day Book?</DialogTitle>
        <DialogContent>
          <Typography>
            This will create <strong>{entries.filter((e) => e.account_assigned && e.entry_status !== 'rejected').length}</strong> transactions
            in the ledger{diary?.diary_date ? ` for ${fmtDate(diary.diary_date)}` : ''}.
          </Typography>
          {unassigned > 0 && (
            <Alert severity="warning" sx={{ mt: 1 }}>
              {unassigned} {unassigned === 1 ? 'entry has' : 'entries have'} no account assigned and will be skipped.
            </Alert>
          )}
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            This cannot be undone. Make sure all accounts are correctly assigned.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDialog(false)}>Cancel</Button>
          <Button variant="contained" color="success" onClick={handleConfirm}>
            Confirm &amp; Post
          </Button>
        </DialogActions>
      </Dialog>

      {/* Edit diary metadata dialog */}
      <Dialog open={editDiaryDialog} onClose={() => setEditDiaryDialog(false)} maxWidth="xs" fullWidth>
        <DialogTitle fontWeight={700}>Edit Diary Details</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Date"
              type="date"
              size="small"
              value={editDiaryData.diary_date}
              onChange={(e) => setEditDiaryData((p) => ({ ...p, diary_date: e.target.value }))}
              InputLabelProps={{ shrink: true }}
              fullWidth
              helperText="Leave empty for no date"
            />
            <TextField
              label="Opening Balance"
              type="number"
              size="small"
              value={editDiaryData.opening_balance}
              onChange={(e) => setEditDiaryData((p) => ({ ...p, opening_balance: e.target.value }))}
              fullWidth
            />
            <TextField
              label="Closing Balance"
              type="number"
              size="small"
              value={editDiaryData.closing_balance}
              onChange={(e) => setEditDiaryData((p) => ({ ...p, closing_balance: e.target.value }))}
              fullWidth
            />
            {diary?.status === 'confirmed' && (
              <Typography variant="caption" color="text.secondary">
                Confirmed diary: reopen it to change entries.
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ justifyContent: 'space-between', px: 2, pb: 2 }}>
          {diary?.status === 'confirmed' ? (
            <Button color="warning" variant="outlined" onClick={() => setReopenDialog(true)}>
              Reopen Diary
            </Button>
          ) : <span />}
          <Stack direction="row" spacing={1}>
            <Button onClick={() => setEditDiaryDialog(false)}>Cancel</Button>
            <Button variant="contained" onClick={handleSaveDiaryMeta} disabled={savingMeta}>
              {savingMeta ? 'Saving…' : 'Save'}
            </Button>
          </Stack>
        </DialogActions>
      </Dialog>

      {/* Reopen confirmed diary dialog */}
      <Dialog open={reopenDialog} onClose={() => setReopenDialog(false)} maxWidth="xs" fullWidth>
        <DialogTitle fontWeight={700} color="warning.dark">Reopen Confirmed Diary?</DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            <strong>Warning:</strong> Reopening resets all confirmed entries to draft status.
            Transactions already posted to the ledger will NOT be reversed automatically.
          </Alert>
          <Typography variant="body2" color="text.secondary">
            Use this to correct entries, then confirm again to re-post. Manage any duplicate ledger entries manually.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReopenDialog(false)}>Cancel</Button>
          <Button variant="contained" color="warning" onClick={handleReopen} disabled={reopening}>
            {reopening ? 'Reopening…' : 'Yes, Reopen'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Add entry to draft dialog */}
      <Dialog open={addEntryDialog} onClose={() => setAddEntryDialog(false)} maxWidth="xs" fullWidth>
        <DialogTitle fontWeight={700}>Add Entry to Diary</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Party / Purpose"
              size="small"
              value={newEntry.party}
              onChange={(e) => setNewEntry((p) => ({ ...p, party: e.target.value }))}
              fullWidth
              required
              autoFocus
            />
            <TextField
              label="Amount (₹)"
              type="number"
              size="small"
              value={newEntry.amount}
              onChange={(e) => setNewEntry((p) => ({ ...p, amount: e.target.value }))}
              fullWidth
              required
            />
            <Stack direction="row" spacing={1}>
              <FormControl size="small" fullWidth>
                <InputLabel>Direction</InputLabel>
                <Select
                  label="Direction"
                  value={newEntry.direction}
                  onChange={(e) => setNewEntry((p) => ({ ...p, direction: e.target.value }))}
                >
                  <MenuItem value="in">IN (Receipt)</MenuItem>
                  <MenuItem value="out">OUT (Payment)</MenuItem>
                </Select>
              </FormControl>
              <FormControl size="small" fullWidth>
                <InputLabel>Book</InputLabel>
                <Select
                  label="Book"
                  value={newEntry.book}
                  onChange={(e) => setNewEntry((p) => ({ ...p, book: e.target.value }))}
                >
                  <MenuItem value="cash">Cash</MenuItem>
                  <MenuItem value="bank">Bank</MenuItem>
                </Select>
              </FormControl>
            </Stack>
            <FormControl size="small" fullWidth>
              <InputLabel>Payment Mode</InputLabel>
              <Select
                label="Payment Mode"
                value={newEntry.mode}
                onChange={(e) => setNewEntry((p) => ({ ...p, mode: e.target.value }))}
              >
                <MenuItem value="cash">Cash</MenuItem>
                <MenuItem value="upi">UPI</MenuItem>
                <MenuItem value="cheque">Cheque</MenuItem>
                <MenuItem value="neft">NEFT / RTGS</MenuItem>
                <MenuItem value="bank">Bank Transfer</MenuItem>
              </Select>
            </FormControl>
            <TextField
              label="Notes (optional)"
              size="small"
              value={newEntry.notes}
              onChange={(e) => setNewEntry((p) => ({ ...p, notes: e.target.value }))}
              fullWidth
              multiline
              rows={2}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAddEntryDialog(false)}>Cancel</Button>
          <Button
            variant="contained"
            onClick={handleAddEntry}
            disabled={addingEntry || !newEntry.party || !newEntry.amount}
          >
            {addingEntry ? 'Adding…' : 'Add Entry'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
