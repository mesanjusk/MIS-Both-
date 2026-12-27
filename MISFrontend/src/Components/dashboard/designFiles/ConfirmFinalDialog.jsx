import { useEffect, useMemo, useState } from 'react';
import LinePriceChoices from '../../itemPrices/LinePriceChoices';
import useBillingItems from '../../itemPrices/useBillingItems';
import {
  applyChoice, applyQuote, applyRateEdit, billingInfo, cardItems, choicePayload, clearPricing, mayChangeRate, rateLocked, releaseRate, restorePriceListRate, searchItems,
} from '../../itemPrices/linePricing';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Grid,
  IconButton,
  ListSubheader,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import AssignmentTurnedInRoundedIcon from '@mui/icons-material/AssignmentTurnedInRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import DeleteRoundedIcon from '@mui/icons-material/DeleteRounded';
import axios from '../../../apiClient';
import ConfirmFinalMasterAddDialog from '../ConfirmFinalMasterAddDialog';
import { loadConfirmOptions, readConfirmOptions, replaceConfirmOptions } from '../confirmOrderOptionsCache';
import { fetchAssignees } from '../../../services/assigneeService';
import { STAGE_TO_CAPABILITY, CAPABILITY_LABELS, WORKFLOW_SECTIONS, WORKFLOW_GROUPS } from '../../../constants/orderStages';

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
  const billing = useBillingItems();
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

  // Each wedding card number can be picked like an item.
  const allItems = useMemo(() => [...itemOptions, ...cardItems(billing)], [itemOptions, billing]);
  const addItemRow = () => setItems((prev) => [...prev, newConfirmRow()]);
  const removeItemRow = (i) => setItems((prev) => prev.filter((_, idx) => idx !== i));
  const sortItemsAZ = () => setItems((prev) => [...prev].sort((a, b) =>
    String(a.itemName || '').localeCompare(String(b.itemName || ''), undefined, { sensitivity: 'base' })
  ));
  // What a row can choose comes from its item name, as the server works it out.
  const pricedFor = (row) => {
    const name = String(row?.itemName || '').trim().toLowerCase();
    if (!name) return null;
    const itemUuid = itemOptions.find((o) => String(o?.Item_name || '').trim().toLowerCase() === name)?.Item_uuid;
    return billingInfo(billing, { name, itemUuid, choice: row.priceChoice });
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
                      options={allItems}
                      filterOptions={(options) => searchItems(options, row.itemName)}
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
                        rate={parseFloat(row.rate) || 0}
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
                          {mayChangeRate(row, canChangeRate) ? (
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
