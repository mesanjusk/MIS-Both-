import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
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
import WebsiteDetailsButton from '../Components/websiteDetails/WebsiteDetailsButton';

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

export default function AddItem() {
  const navigate = useNavigate();
  const [groupOptions, setGroupOptions] = useState([]);
  const [submitting, setSubmitting] = useState(false);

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
    setSubmitting(true);
    try {
      await axios.post('/api/items/addItem', {
        ...form,
        openingStock: Number(form.openingStock || 0),
        reorderLevel: Number(form.reorderLevel || 0),
        defaultPurchaseRate: Number(form.defaultPurchaseRate || 0),
        defaultSaleRate: Number(form.defaultSaleRate || 0),
      });
      toast.success('Item added successfully');
      navigate('/home');
    } catch (err) {
      if (err.response?.status === 409) {
        toast.error('Item already exists');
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
      onClose={() => navigate('/home')}
      onSubmit={submit}
      submitLabel={submitting ? 'Saving...' : 'Save Item'}
      isSubmitting={submitting}
    >
      <Stack spacing={1.5}>
        <Paper variant="outlined" sx={{ ...compactCardSx, p: 1.5 }}>
          <Stack spacing={1.25}>
            <Typography variant="subtitle2">Item Master</Typography>
            <TextField label="Item Name" value={form.Item_name} onChange={(e) => setField('Item_name', e.target.value)} size="small" fullWidth sx={compactFieldSx} />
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
            <WebsiteDetailsButton newItem={form} />
          </Stack>
        </Paper>

      </Stack>
    </FullscreenAddFormLayout>
  );
}
