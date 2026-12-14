import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton,
  Link, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import StarBorderRoundedIcon from '@mui/icons-material/StarBorderRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import AddPhotoAlternateRoundedIcon from '@mui/icons-material/AddPhotoAlternateRounded';
import { errorText, uploadWebsiteImage } from './websiteDetailsApi';

// All website fields (SEO, print size, delivery…) for the same item, opened
// over this window so website work stays inside the item screens.
const WebsiteItemForm = lazy(() => import('./WebsiteItemForm'));
import {
  BADGE_OPTIONS, MAX_PHOTOS, MAX_TEMPLATES, SHOW_OPTIONS, SIMPLE_TEMPLATE_ROLES,
  addPhotos, addTemplates, makeMainPhoto, removeAt,
} from './websiteDetailsModel';

const small = url => (url && url.includes('/image/upload/') ? url.replace('/image/upload/', '/image/upload/c_fill,w_160,h_160,f_auto,q_auto/') : url);

function UploadImages({ purpose, label, disabled, max, onUploaded, onError }) {
  const input = useRef(null);
  const [progress, setProgress] = useState('');
  const accept = purpose === 'template' ? 'image/jpeg,image/png,image/webp,image/svg+xml' : 'image/jpeg,image/png,image/webp';

  async function upload(files) {
    const list = [...files].slice(0, max);
    if (!list.length) return;
    const done = [];
    try {
      for (let i = 0; i < list.length; i += 1) {
        setProgress(`Uploading ${i + 1} of ${list.length}…`);
        done.push(await uploadWebsiteImage(list[i], purpose));
      }
    } catch (e) {
      onError(errorText(e, 'A file could not be uploaded. Please try again.'));
    } finally {
      setProgress('');
      if (input.current) input.current.value = '';
      if (done.length) onUploaded(done);
    }
  }

  return (
    <>
      <input ref={input} type="file" accept={accept} multiple hidden onChange={(e) => upload(e.target.files)} />
      <Button type="button" variant="outlined" size="small" startIcon={<AddPhotoAlternateRoundedIcon />} disabled={disabled || !!progress || max <= 0} onClick={() => input.current?.click()}>
        {progress || label}
      </Button>
    </>
  );
}

UploadImages.propTypes = {
  purpose: PropTypes.oneOf(['display', 'template']).isRequired, label: PropTypes.string.isRequired, disabled: PropTypes.bool,
  max: PropTypes.number.isRequired, onUploaded: PropTypes.func.isRequired, onError: PropTypes.func.isRequired,
};

function Thumb({ url, children }) {
  return (
    <Box sx={{ position: 'relative', width: 104, borderRadius: 2, overflow: 'hidden', border: '1px solid', borderColor: 'divider', bgcolor: 'grey.50' }}>
      <Box component="img" src={small(url)} alt="" sx={{ display: 'block', width: 104, height: 104, objectFit: 'cover' }} />
      {children}
    </Box>
  );
}

Thumb.propTypes = { url: PropTypes.string.isRequired, children: PropTypes.node };

/**
 * The "Website details" window. Simple on purpose: photos, design templates,
 * description, a few labels and whether the item shows on sanjusk.in.
 */
export default function WebsiteDetailsPanel({ open, onClose, itemName, itemUuid, initial, loading, loadError, onSave, saveLabel, note }) {
  const [d, setD] = useState(initial);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [fullForm, setFullForm] = useState(false);

  useEffect(() => { if (open) { setD(initial); setError(''); } }, [open, initial]);

  const set = (patch) => setD((prev) => ({ ...prev, ...patch }));

  async function save() {
    setSaving(true);
    setError('');
    try {
      await onSave(d);
    } catch (e) {
      setError(errorText(e, 'Website details could not be saved.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="md" scroll="paper">
      <DialogTitle sx={{ pr: 6 }}>
        Website details{itemName ? ` · ${itemName}` : ''}
        <Typography variant="body2" color="text.secondary">What customers see for this item on sanjusk.in. It is the same MIS item, not a copy.</Typography>
        <IconButton aria-label="Close" onClick={onClose} disabled={saving} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {loading && <Typography role="status" color="text.secondary">Loading website details…</Typography>}
        {loadError && <Alert severity="error">{loadError}</Alert>}
        {!loading && !loadError && d && (
          <Stack spacing={2.5}>
            {note && <Alert severity="info" sx={{ borderRadius: 2 }}>{note}</Alert>}
            {error && <Alert severity="error" sx={{ borderRadius: 2 }}>{error}</Alert>}

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>1. Show on website</Typography>
              <ToggleButtonGroup exclusive size="small" color="primary" value={d.status} onChange={(_, v) => v && set({ status: v })}>
                {SHOW_OPTIONS.map(([v, t]) => <ToggleButton key={v} value={v} sx={{ textTransform: 'none' }}>{t}</ToggleButton>)}
              </ToggleButtonGroup>
            </Box>

            <Box>
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                <Box>
                  <Typography variant="subtitle2">2. Product photos</Typography>
                  <Typography variant="caption" color="text.secondary">Real photos or mockups. The starred photo is the main picture in the catalogue.</Typography>
                </Box>
                <UploadImages purpose="display" label="Add photos" disabled={saving} max={MAX_PHOTOS - d.photos.length}
                  onUploaded={(up) => setD((prev) => ({ ...prev, photos: addPhotos(prev.photos, up) }))} onError={setError} />
              </Stack>
              {!d.photos.length && <Typography variant="body2" color="text.secondary">No photos yet. The website shows a placeholder until you add one.</Typography>}
              <Stack direction="row" flexWrap="wrap" gap={1}>
                {d.photos.map((p, i) => (
                  <Thumb key={p.url + i} url={p.url}>
                    <Stack direction="row" justifyContent="space-between" sx={{ position: 'absolute', inset: 'auto 0 0 0', bgcolor: 'rgba(255,255,255,.9)' }}>
                      <IconButton size="small" aria-label={p.kind === 'thumbnail' ? 'Main photo' : 'Make main photo'} onClick={() => set({ photos: makeMainPhoto(d.photos, i) })}>
                        {p.kind === 'thumbnail' ? <StarRoundedIcon fontSize="small" color="warning" /> : <StarBorderRoundedIcon fontSize="small" />}
                      </IconButton>
                      <IconButton size="small" color="error" aria-label="Remove photo" onClick={() => set({ photos: makeMainPhoto(removeAt(d.photos, i), -1) })}>
                        <DeleteOutlineRoundedIcon fontSize="small" />
                      </IconButton>
                    </Stack>
                  </Thumb>
                ))}
              </Stack>
            </Box>

            <Box>
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                <Box>
                  <Typography variant="subtitle2">3. Design templates</Typography>
                  <Typography variant="caption" color="text.secondary">Artwork customers start from in the design studio (JPEG, PNG, WebP or SVG). Never used as the catalogue picture.</Typography>
                </Box>
                <UploadImages purpose="template" label="Add templates" disabled={saving} max={MAX_TEMPLATES - d.templates.length}
                  onUploaded={(up) => setD((prev) => ({ ...prev, templates: addTemplates(prev.templates, up) }))} onError={setError} />
              </Stack>
              <Stack direction="row" flexWrap="wrap" gap={1}>
                {d.templates.map((t, i) => (
                  <Box key={t.url + i} sx={{ width: 104 }}>
                    <Thumb url={t.url}>
                      <IconButton size="small" color="error" aria-label="Remove template" onClick={() => set({ templates: removeAt(d.templates, i) })}
                        sx={{ position: 'absolute', right: 2, top: 2, bgcolor: 'rgba(255,255,255,.9)' }}>
                        <DeleteOutlineRoundedIcon fontSize="small" />
                      </IconButton>
                    </Thumb>
                    <TextField select size="small" variant="standard" fullWidth value={t.role} inputProps={{ 'aria-label': 'Template type' }}
                      onChange={(e) => set({ templates: d.templates.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)) })}>
                      {SIMPLE_TEMPLATE_ROLES.some(([v]) => v === t.role) ? null : <MenuItem value={t.role}>{t.role}</MenuItem>}
                      {SIMPLE_TEMPLATE_ROLES.map(([v, label]) => <MenuItem key={v} value={v}>{label}</MenuItem>)}
                    </TextField>
                  </Box>
                ))}
              </Stack>
            </Box>

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>4. About the product</Typography>
              <Stack spacing={1.25}>
                <TextField label="Description for customers" value={d.description} onChange={(e) => set({ description: e.target.value })} multiline minRows={3} size="small" fullWidth
                  helperText="Leave blank to use a standard description with the item name." inputProps={{ maxLength: 5000 }} />
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                  <TextField label="Size" value={d.size} onChange={(e) => set({ size: e.target.value })} size="small" fullWidth placeholder="e.g. A4 (210 × 297 mm)" inputProps={{ maxLength: 120 }} />
                  <TextField label="Material" value={d.material} onChange={(e) => set({ material: e.target.value })} size="small" fullWidth placeholder="e.g. 300 GSM art card" inputProps={{ maxLength: 120 }} />
                  <TextField select label="Label" value={d.badge} onChange={(e) => set({ badge: e.target.value })} size="small" sx={{ minWidth: 140 }}>
                    {BADGE_OPTIONS.map((b) => <MenuItem key={b || 'none'} value={b}>{b || 'None'}</MenuItem>)}
                  </TextField>
                </Stack>
              </Stack>
            </Box>

            <Typography variant="caption" color="text.secondary">
              The price on the website comes from Rate Card Master.
              {itemUuid ? (
                <> More options (SEO, print size, delivery): <Link component="button" type="button" sx={{ verticalAlign: 'baseline' }} onClick={() => setFullForm(true)}>all website fields</Link>
                  {' · '}<Link component={RouterLink} to={`/home?designTab=webDesigns&item=${encodeURIComponent(itemUuid)}`}>customer designs for this item</Link> (Workflow › Design › Website Designs).</>
              ) : null}
            </Typography>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {d?.photos?.length ? <Chip size="small" label={`${d.photos.length} photo${d.photos.length === 1 ? '' : 's'}`} sx={{ mr: 'auto' }} /> : null}
        <Button type="button" onClick={onClose} disabled={saving}>Cancel</Button>
        <Button type="button" variant="contained" onClick={save} disabled={saving || loading || !!loadError || !d}>{saving ? 'Saving…' : saveLabel}</Button>
      </DialogActions>
      {itemUuid && (
        <Dialog open={fullForm} onClose={() => setFullForm(false)} fullScreen aria-label="All website fields">
          <DialogContent sx={{ bgcolor: 'grey.50' }}>
            <Suspense fallback={<Typography role="status" color="text.secondary">Opening the website form…</Typography>}>
              {/* Closing the full form also closes this window, so its older
                  copy of the details cannot overwrite what was just saved. */}
              {fullForm && <WebsiteItemForm itemUuid={itemUuid} onDone={() => { setFullForm(false); onClose(); }} />}
            </Suspense>
          </DialogContent>
        </Dialog>
      )}
    </Dialog>
  );
}

WebsiteDetailsPanel.propTypes = {
  open: PropTypes.bool.isRequired, onClose: PropTypes.func.isRequired, itemName: PropTypes.string, itemUuid: PropTypes.string,
  initial: PropTypes.object, loading: PropTypes.bool, loadError: PropTypes.string, onSave: PropTypes.func.isRequired,
  saveLabel: PropTypes.string.isRequired, note: PropTypes.string,
};
