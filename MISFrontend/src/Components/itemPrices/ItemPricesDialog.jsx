import { useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem,
  Pagination, Paper, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField,
  ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import { checkItemPrices, errorText, parsePasted, saveItemPrices, tryChoices, tryQuote } from './itemPricesApi';
import {
  MAX_OPTIONS, MODES, UNITS, addOption, addRow, emptyTable, filterRows, moveOption, payload, qtyLabel, rateLabel,
  removeOption, removeRow, updateOption, updateRow,
} from './itemPricesModel';

const PAGE = 50;
const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

function Section({ title, help, children }) {
  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
      <Typography variant="subtitle1" fontWeight={800}>{title}</Typography>
      {help && <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{help}</Typography>}
      {children}
    </Paper>
  );
}
Section.propTypes = { title: PropTypes.string.isRequired, help: PropTypes.node, children: PropTypes.node };

/** Try the table on screen the way billing will use it. */
function TryIt({ table }) {
  const [values, setValues] = useState({});
  const [qty, setQty] = useState('');
  const [size, setSize] = useState({ width: '', height: '' });
  const [choices, setChoices] = useState(null);
  const [result, setResult] = useState({ quote: null, error: '' });
  const body = useMemo(() => ({ table: payload(table) }), [table]);

  useEffect(() => {
    let live = true;
    if (!table.rows.length) { setChoices(null); return undefined; }
    const t = setTimeout(() => {
      tryChoices({ ...body, values })
        .then((c) => { if (live) setChoices(c); })
        .catch(() => { if (live) setChoices(null); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [body, values, table.rows.length]);

  useEffect(() => {
    let live = true;
    if (!choices?.complete || !qty) { setResult({ quote: null, error: '' }); return undefined; }
    const picked = Object.fromEntries(choices.options.map((o) => [o.key, o.value]));
    const t = setTimeout(() => {
      tryQuote({ ...body, values: picked, qty: Number(qty), ...size })
        .then((quote) => { if (live) setResult({ quote, error: '' }); })
        .catch((e) => { if (live) setResult({ quote: null, error: errorText(e, 'No price.') }); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [body, choices, qty, size]);

  if (!table.rows.length) return <Typography variant="body2" color="text.secondary">Add price rows first.</Typography>;
  const unit = table.sizeUnit === 'in' ? 'in' : 'ft';
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1.5}>
        {(choices?.options || []).map((o, i) => (
          <TextField key={o.key} select size="small" label={`${i + 1}. ${o.name}${o.unit ? ` (${o.unit})` : ''}`} value={o.value} disabled={!o.values.length}
            onChange={(e) => {
              // Changing an answer clears the answers after it.
              const keys = choices.options.map((c) => c.key);
              const next = {};
              for (const k of keys.slice(0, keys.indexOf(o.key))) next[k] = values[k] || choices.options.find((c) => c.key === k)?.value;
              next[o.key] = e.target.value;
              setValues(next);
            }}
            sx={{ minWidth: 150 }}>
            {o.values.map((v) => <MenuItem key={v} value={v}>{v}</MenuItem>)}
          </TextField>
        ))}
        {table.mode === 'sqft' && (
          <>
            <TextField size="small" label={`Width (${unit})`} type="number" value={size.width} onChange={(e) => setSize((s) => ({ ...s, width: e.target.value }))} sx={{ width: 120 }} />
            <TextField size="small" label={`Height (${unit})`} type="number" value={size.height} onChange={(e) => setSize((s) => ({ ...s, height: e.target.value }))} sx={{ width: 120 }} />
          </>
        )}
        <TextField size="small" label="Quantity" type="number" value={qty} onChange={(e) => setQty(e.target.value)} sx={{ width: 130 }}
          helperText={choices?.quantities?.length ? `Packs: ${choices.quantities.join(', ')}` : ''} />
      </Stack>
      {result.quote && (
        <Alert severity="success" icon={false}>
          <Typography fontWeight={800}>{money(result.quote.amount)} for {result.quote.qty} · {money(result.quote.rate)} per piece{result.quote.days ? ` · dispatch ${result.quote.days} days` : ''}</Typography>
          <Typography variant="body2">{result.quote.summary}{result.quote.exactPack === false ? ' · priced at the pack rate per piece' : ''}</Typography>
        </Alert>
      )}
      {result.error && <Alert severity="warning">{result.error}</Alert>}
    </Stack>
  );
}
TryIt.propTypes = { table: PropTypes.object.isRequired };

// Without itemUuid (Add Item) the table is only checked here; the button saves
// it once the item itself has been saved.
export default function ItemPricesDialog({ open, onClose, itemUuid, itemName, initial, onSaved }) {
  const [table, setTable] = useState(() => initial || emptyTable());
  const [errors, setErrors] = useState([]);
  const [saving, setSaving] = useState(false);
  const [paste, setPaste] = useState({ text: '', busy: false, report: null, error: '' });
  const [newOption, setNewOption] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (open) { setTable(initial || emptyTable()); setErrors([]); setPaste({ text: '', busy: false, report: null, error: '' }); setSearch(''); setPage(1); }
  }, [open, initial]);

  const shown = useMemo(() => filterRows(table.rows, search), [table.rows, search]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const pageRows = shown.slice((Math.min(page, pages) - 1) * PAGE, Math.min(page, pages) * PAGE);
  const optionCols = table.options;

  const readPaste = async () => {
    if (table.rows.length && !window.confirm(`Replace the ${table.rows.length} rows on screen with the pasted rows? Nothing is saved until you press Save.`)) return;
    setPaste((p) => ({ ...p, busy: true, error: '' }));
    try {
      const out = await parsePasted(paste.text, table.mode);
      setTable((t) => ({ ...out.table, mode: t.mode, sizeUnit: t.sizeUnit, status: t.status, revision: t.revision }));
      setErrors(out.errors || []);
      setPaste({ text: '', busy: false, report: out.report, error: '' });
      setPage(1);
    } catch (e) {
      setPaste((p) => ({ ...p, busy: false, error: errorText(e, 'The pasted rows could not be read.') }));
    }
  };

  const save = async () => {
    setSaving(true);
    setErrors([]);
    try {
      if (!itemUuid) {
        const checked = await checkItemPrices(table);
        if (checked.errors?.length) { setErrors(checked.errors); return; }
        onSaved(table);
        return;
      }
      const saved = await saveItemPrices(itemUuid, table);
      onSaved(saved);
    } catch (e) {
      setErrors(e?.response?.data?.errors || [errorText(e, 'Options and prices could not be saved.')]);
    } finally {
      setSaving(false);
    }
  };

  const numField = (index, field, width = 90) => (
    <TextField size="small" variant="standard" inputProps={{ inputMode: 'decimal', 'aria-label': field }} value={table.rows[index][field] ?? ''}
      onChange={(e) => setTable((t) => updateRow(t, index, { [field]: e.target.value }))} sx={{ width }} />
  );

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="lg" scroll="paper">
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h6" fontWeight={900}>Options &amp; prices</Typography>
          <Typography variant="body2" color="text.secondary" noWrap>{itemName} · one item, every size and paper priced here</Typography>
        </Box>
        <IconButton onClick={onClose} disabled={saving} aria-label="Close"><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Section title="How this item is priced">
            <ToggleButtonGroup exclusive color="primary" value={table.mode} onChange={(_e, v) => v && setTable((t) => ({ ...t, mode: v, sizeUnit: v === 'sqft' && !t.sizeUnit ? 'ft' : t.sizeUnit }))}
              sx={{ flexWrap: 'wrap', mb: 1 }}>
              {MODES.map((m) => <ToggleButton key={m.value} value={m.value} sx={{ textTransform: 'none', fontWeight: 700 }}>{m.label}</ToggleButton>)}
            </ToggleButtonGroup>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{MODES.find((m) => m.value === table.mode)?.help}</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
              <TextField select size="small" label="Size unit" value={table.sizeUnit} onChange={(e) => setTable((t) => ({ ...t, sizeUnit: e.target.value }))} sx={{ minWidth: 200 }}>
                {UNITS.filter((u) => table.mode !== 'sqft' || u.value).map((u) => <MenuItem key={u.value || 'none'} value={u.value}>{u.label}</MenuItem>)}
              </TextField>
              <FormControlLabel control={<Switch checked={table.status !== 'off'} onChange={(e) => setTable((t) => ({ ...t, status: e.target.checked ? 'active' : 'off' }))} />}
                label={table.status !== 'off' ? 'Used in billing and on the website' : 'Switched off (kept, not used)'} />
            </Stack>
          </Section>

          <Section title="Paste from Excel" help="Copy the price list in Excel with its heading row and paste it here. Columns named Quantity, Rate, Dispatch days, Cost and Min sq ft are read as such; every other column becomes an option. Size is asked first.">
            <TextField multiline minRows={3} maxRows={8} fullWidth placeholder={'Size\tGSM\tPaper\tPrint Side\tLamination\tQuantity\tRate\tDispatch Days\n8 X 10\t250\tArtcard\tFront Back\tGloss\t1000\t3300\t3'}
              value={paste.text} onChange={(e) => setPaste((p) => ({ ...p, text: e.target.value }))} inputProps={{ 'aria-label': 'Pasted rows', style: { fontFamily: 'monospace', fontSize: 13 } }} />
            <Stack direction="row" spacing={1} sx={{ mt: 1 }} alignItems="center">
              <Button variant="contained" onClick={readPaste} disabled={!paste.text.trim() || paste.busy}>{paste.busy ? 'Reading…' : 'Read pasted rows'}</Button>
              {paste.error && <Typography color="error" variant="body2">{paste.error}</Typography>}
            </Stack>
            {paste.report && (
              <Alert severity="info" sx={{ mt: 1.5 }}>
                {paste.report.rows} rows read. {paste.report.options.filter((o) => !o.ask).map((o) => `${o.name} follows ${o.follows}, so it is not asked.`).join(' ')}
                {paste.report.skipped.length ? ` Ignored columns: ${paste.report.skipped.join(', ')}.` : ''} Check below, then Save.
              </Alert>
            )}
          </Section>

          <Section title="Options, asked in this order" help="Billing and the website ask these one after another; each list shows only values that still have a price row. Switch Ask off for a column that just follows another (printing colour follows print side).">
            <Stack spacing={1}>
              {table.options.map((o, i) => (
                <Stack key={o.key} direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Chip label={o.ask ? i + 1 - table.options.slice(0, i).filter((x) => !x.ask).length : '–'} size="small" color={o.ask ? 'primary' : 'default'} />
                  <TextField size="small" value={o.name} onChange={(e) => setTable((t) => updateOption(t, o.key, { name: e.target.value }))} inputProps={{ 'aria-label': 'Option name' }} sx={{ width: 200 }} />
                  <FormControlLabel control={<Switch size="small" checked={o.ask} onChange={(e) => setTable((t) => updateOption(t, o.key, { ask: e.target.checked }))} />}
                    label={o.ask ? 'Ask' : 'Shown from the row'} sx={{ minWidth: 170 }} />
                  <IconButton size="small" onClick={() => setTable((t) => moveOption(t, o.key, -1))} disabled={i === 0} aria-label="Move up"><ArrowUpwardRoundedIcon fontSize="small" /></IconButton>
                  <IconButton size="small" onClick={() => setTable((t) => moveOption(t, o.key, 1))} disabled={i === table.options.length - 1} aria-label="Move down"><ArrowDownwardRoundedIcon fontSize="small" /></IconButton>
                  <IconButton size="small" onClick={() => setTable((t) => removeOption(t, o.key))} aria-label={`Remove ${o.name}`}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton>
                </Stack>
              ))}
              <Stack direction="row" spacing={1} alignItems="center">
                <TextField size="small" placeholder="New option, e.g. GSM" value={newOption} onChange={(e) => setNewOption(e.target.value)} inputProps={{ 'aria-label': 'New option' }} sx={{ width: 220 }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setTable((t) => addOption(t, newOption)); setNewOption(''); } }} />
                <Button startIcon={<AddRoundedIcon />} disabled={!newOption.trim() || table.options.length >= MAX_OPTIONS} onClick={() => { setTable((t) => addOption(t, newOption)); setNewOption(''); }}>Add option</Button>
              </Stack>
            </Stack>
          </Section>

          <Section title={`Price rows (${table.rows.length})`} help="One row per mix you sell. Cost is for staff only; the website never sees it.">
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <TextField size="small" placeholder="Search rows" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} inputProps={{ 'aria-label': 'Search rows' }} />
              <Button startIcon={<AddRoundedIcon />} onClick={() => { setTable((t) => addRow(t)); setSearch(''); setPage(Math.ceil((table.rows.length + 1) / PAGE)); }}>Add row</Button>
            </Stack>
            <TableContainer sx={{ maxHeight: 460 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell>#</TableCell>
                    {optionCols.map((o) => <TableCell key={o.key}>{o.name}{o.key === 'size' && table.sizeUnit ? ` (${table.sizeUnit})` : ''}</TableCell>)}
                    {table.mode !== 'sqft' && <TableCell>{qtyLabel(table.mode)}</TableCell>}
                    <TableCell>{rateLabel(table.mode)}</TableCell>
                    {table.mode === 'sqft' && <TableCell>Min sq ft</TableCell>}
                    <TableCell>Days</TableCell>
                    <TableCell>Cost</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pageRows.map(({ row, index }) => (
                    <TableRow key={row.rowUuid || `new-${index}`} hover>
                      <TableCell>{index + 1}</TableCell>
                      {optionCols.map((o) => (
                        <TableCell key={o.key}>
                          <TextField size="small" variant="standard" value={row.values?.[o.key] || ''} inputProps={{ 'aria-label': o.name }}
                            onChange={(e) => setTable((t) => updateRow(t, index, { values: { [o.key]: e.target.value } }))} sx={{ minWidth: 80 }} />
                        </TableCell>
                      ))}
                      {table.mode !== 'sqft' && <TableCell>{numField(index, 'qty', 70)}</TableCell>}
                      <TableCell>{numField(index, 'rate')}</TableCell>
                      {table.mode === 'sqft' && <TableCell>{numField(index, 'minSqft', 60)}</TableCell>}
                      <TableCell>{numField(index, 'days', 44)}</TableCell>
                      <TableCell>{numField(index, 'cost', 70)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <IconButton size="small" onClick={() => setTable((t) => addRow(t, row))} aria-label="Copy row"><ContentCopyRoundedIcon fontSize="small" /></IconButton>
                        <IconButton size="small" onClick={() => setTable((t) => removeRow(t, index))} aria-label="Delete row"><DeleteOutlineRoundedIcon fontSize="small" /></IconButton>
                      </TableCell>
                    </TableRow>
                  ))}
                  {!pageRows.length && (
                    <TableRow><TableCell colSpan={optionCols.length + 6}><Typography variant="body2" color="text.secondary">{table.rows.length ? 'No rows match the search.' : 'No rows yet. Paste from Excel above or add a row.'}</Typography></TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
            {pages > 1 && <Pagination sx={{ mt: 1 }} count={pages} page={Math.min(page, pages)} onChange={(_e, p) => setPage(p)} />}
          </Section>

          <Section title="Try it as billing will" help="Uses the rows on screen, before you save.">
            <TryIt table={table} />
          </Section>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexDirection: 'column', alignItems: 'stretch', gap: 1, p: 2 }}>
        {errors.length > 0 && (
          <Alert severity="error">
            {errors.slice(0, 8).map((e) => <div key={e}>{e}</div>)}
            {errors.length > 8 && <div>…and {errors.length - 8} more.</div>}
          </Alert>
        )}
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : itemUuid ? 'Save options & prices' : 'Done'}</Button>
        </Stack>
      </DialogActions>
    </Dialog>
  );
}

ItemPricesDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  itemUuid: PropTypes.string,
  itemName: PropTypes.string,
  initial: PropTypes.object,
  onSaved: PropTypes.func.isRequired,
};
