import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import axios from '../apiClient.js';
import { FullscreenAddFormLayout } from '../Components/ui';
import { compactCardSx, compactFieldSx } from '../Components/ui/addFormStyles';
import ItemDesignsDialog from '../Components/itemDesigns/ItemDesignsDialog';
import ItemPricesButton from '../Components/itemPrices/ItemPricesButton';

const ITEM_TYPES = [
  { value: 'finished_item', label: 'Finished Item' },
  { value: 'raw_material', label: 'Raw Material' },
  { value: 'service', label: 'Service' },
  { value: 'consumable', label: 'Consumable' },
];

const EXECUTION_MODES = [
  { value: 'stock', label: 'Stock' },
  { value: 'purchase', label: 'Purchase' },
  { value: 'in_house', label: 'In House' },
  { value: 'vendor', label: 'Vendor' },
  { value: 'hybrid', label: 'Hybrid' },
];

export default function AddItem({ closeModal }) {
  const navigate = useNavigate();
  const [groupOptions, setGroupOptions] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  // The item just saved, while its photos, designs and add-ons are being added.
  const [saved, setSaved] = useState(null);
  const done = () => (closeModal ? closeModal() : navigate('/home'));

  const [form, setForm] = useState({
    Item_name: '',
    Item_group: '',
    itemType: 'finished_item',
    unit: 'Nos',
    stockTracked: false,
    openingStock: 0,
    reorderLevel: 0,
    defaultPurchaseRate: 0,
    defaultSaleRate: 0,
    executionMode: 'stock',
    description: '',
  });

  useEffect(() => {
    const load = async () => {
      try {
        const groupRes = await axios.get('/api/itemgroup/GetItemgroupList');
        if (groupRes.data?.success) setGroupOptions(groupRes.data.result || []);
      } catch (err) {
        console.error('Error loading item setup data', err);
      }
    };
    load();
  }, []);

  // Warn about an existing item with the same name (ignoring case and
  // spaces) while it is typed, instead of failing on Save.
  const [duplicate, setDuplicate] = useState(null);
  useEffect(() => {
    const name = form.Item_name.trim();
    setDuplicate(null);
    if (!name) return undefined;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const { data } = await axios.get('/api/items/name-check', { params: { name }, cache: false });
        if (live && data?.exists) setDuplicate(data.item || { Item_name: name });
      } catch {
        // The server still refuses duplicates on Save.
      }
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [form.Item_name]);

  const openExisting = () => navigate(`/reports/items?q=${encodeURIComponent(duplicate?.Item_name || form.Item_name.trim())}`);

  const setField = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const onSelectGroup = (value) => {
    const group = groupOptions.find((g) => g.Item_group === value);
    setForm((prev) => ({
      ...prev,
      Item_group: value,
      itemType: group?.defaultItemType || prev.itemType,
      stockTracked: typeof group?.stockTrackedDefault === 'boolean' ? group.stockTrackedDefault : prev.stockTracked,
    }));
  };

  async function submit(e) {
    e.preventDefault();
    if (duplicate) {
      toast.error(`An item named "${duplicate.Item_name}" already exists. Change the name or open the existing item.`);
      return;
    }
    setSubmitting(true);
    try {
      const { data } = await axios.post('/api/items/addItem', {
        ...form,
        openingStock: Number(form.openingStock || 0),
        reorderLevel: Number(form.reorderLevel || 0),
        defaultPurchaseRate: Number(form.defaultPurchaseRate || 0),
        defaultSaleRate: Number(form.defaultSaleRate || 0),
      });
      toast.success('Item added successfully');
      if (form.itemType === 'finished_item' && data?.result?.Item_uuid) setSaved(data.result);
      else done();
    } catch (err) {
      if (err.response?.status === 409) {
        if (err.response?.data?.item) setDuplicate(err.response.data.item);
        toast.error(err.response?.data?.message || 'An item with this name already exists');
      } else {
        toast.error(err.response?.data?.message || 'Unable to save item');
        console.error(err);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <FullscreenAddFormLayout
      title="Add Item"
      subtitle="Create finished items, raw materials and services."
      onClose={done}
      onSubmit={submit}
      submitLabel={submitting ? 'Saving...' : 'Save Item'}
      isSubmitting={submitting}
    >
      <Stack spacing={1.5}>
        <Paper variant="outlined" sx={{ ...compactCardSx, p: 1.5 }}>
          <Stack spacing={1.25}>
            <Typography variant="subtitle2">Item Master</Typography>
            <TextField label="Item Name" value={form.Item_name} onChange={(e) => setField('Item_name', e.target.value)} size="small" fullWidth sx={compactFieldSx}
              error={Boolean(duplicate)}
              helperText={duplicate ? <>An item named &quot;{duplicate.Item_name}&quot;{duplicate.Item_group ? ` (${duplicate.Item_group})` : ''} already exists. <Button size="small" onClick={openExisting} sx={{ p: 0, minWidth: 0, verticalAlign: 'baseline', textTransform: 'none' }}>Open it</Button></> : undefined} />
            <TextField select label="Item Group" value={form.Item_group} onChange={(e) => onSelectGroup(e.target.value)} size="small" fullWidth sx={compactFieldSx}>
              <MenuItem value="">Select Group</MenuItem>
              {groupOptions.map((group) => (
                <MenuItem key={group.Item_group_uuid || group.Item_group} value={group.Item_group} sx={group.parentGroup_uuid ? { pl: 3 } : undefined}>
                  {group.parentGroup_uuid ? `↳ ${group.Item_group}` : group.Item_group}
                </MenuItem>
              ))}
            </TextField>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1}>
              <TextField select label="Item Type" value={form.itemType} onChange={(e) => setField('itemType', e.target.value)} size="small" fullWidth sx={compactFieldSx}>
                {ITEM_TYPES.map((option) => <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>)}
              </TextField>
              <TextField label="Unit" value={form.unit} onChange={(e) => setField('unit', e.target.value)} size="small" fullWidth sx={compactFieldSx} />
            </Stack>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1}>
              <TextField label="Purchase Rate" type="number" value={form.defaultPurchaseRate} onChange={(e) => setField('defaultPurchaseRate', e.target.value)} size="small" fullWidth sx={compactFieldSx} />
              <TextField label="Sale Rate" type="number" value={form.defaultSaleRate} onChange={(e) => setField('defaultSaleRate', e.target.value)} size="small" fullWidth sx={compactFieldSx} />
            </Stack>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1}>
              <TextField label="Opening Stock" type="number" value={form.openingStock} onChange={(e) => setField('openingStock', e.target.value)} size="small" fullWidth sx={compactFieldSx} disabled={!form.stockTracked} />
              <TextField label="Reorder Level" type="number" value={form.reorderLevel} onChange={(e) => setField('reorderLevel', e.target.value)} size="small" fullWidth sx={compactFieldSx} disabled={!form.stockTracked} />
            </Stack>
            <TextField select label="Execution Mode" value={form.executionMode} onChange={(e) => setField('executionMode', e.target.value)} size="small" fullWidth sx={compactFieldSx}>
              {EXECUTION_MODES.map((option) => <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>)}
            </TextField>
            <FormControlLabel control={<Checkbox checked={form.stockTracked} onChange={(e) => setField('stockTracked', e.target.checked)} />} label="Track stock / inventory for this item" />
            <TextField label="Description" value={form.description} onChange={(e) => setField('description', e.target.value)} size="small" fullWidth multiline minRows={2} sx={compactFieldSx} />
            <ItemPricesButton newItem={form} />
            {form.itemType === 'finished_item' && <Typography variant="caption" color="text.secondary">Photos, designs and add-ons open right after you save the item.</Typography>}
          </Stack>
        </Paper>

      </Stack>
      {saved && <ItemDesignsDialog open onClose={done} itemUuid={saved.Item_uuid} itemName={saved.Item_name} />}
    </FullscreenAddFormLayout>
  );
}

AddItem.propTypes = { closeModal: PropTypes.func };
