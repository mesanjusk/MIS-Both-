import { useState } from 'react';
import PropTypes from 'prop-types';
import { Box, Button, Chip, Dialog, DialogContent, DialogTitle, IconButton, Link, Paper, Stack, Typography } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';

// What the customer sent with an order placed on sanjusk.in. The order itself is
// a normal MIS order: stage, bill and payment are changed here in MIS, and the
// customer's order page on the website follows.

const SITE = 'https://www.sanjusk.in';
const rupees = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) : '');
const day = (d) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const thumb = (url) => (url?.includes('/image/upload/') ? url.replace('/image/upload/', '/image/upload/c_fill,w_112,h_112,f_auto,q_auto/') : url);

export default function WebsiteOrderInfo({ website: w }) {
  const facts = [
    ['Needed by', day(w.neededBy)], ['Wedding date', day(w.weddingDate)], ['Deliver to', w.delivery || 'Customer will collect'], ['Customer note', w.notes],
    ['Price shown', w.needsQuote ? `${w.estimate ? rupees(w.estimate) + ', ' : ''}some items need a price from you` : w.estimate ? rupees(w.estimate) : 'Free'],
  ].filter(([, v]) => v);
  const hello = `Hello ${w.name || ''}, this is SK Digital about your order ${w.orderNumber}.`.replace(' ,', ',');
  return (
    <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, bgcolor: 'grey.50' }}>
      <Typography fontWeight={800}>From sanjusk.in, {w.orderNumber}</Typography>
      <Typography variant="body2" color="text.secondary">{when(w.placedAt)}</Typography>
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        {w.name || 'No name'}{w.mobile ? <>, <Link href={`tel:+91${w.mobile}`}>{w.mobile}</Link></> : '. No mobile number: match the order number with your WhatsApp messages.'}
      </Typography>
      <Stack spacing={1} sx={{ my: 1.25 }}>
        {(w.lines || []).map((l, i) => (
          <Stack key={i} direction="row" spacing={1.25} alignItems="center">
            {l.image && <Box component="img" src={thumb(l.image)} alt="" loading="lazy" sx={{ width: 56, height: 56, borderRadius: 1, objectFit: 'cover', flex: 'none' }} />}
            <Box>
              <Typography variant="body2" fontWeight={700}>{l.title}{l.design ? `, ${l.design}` : ''}</Typography>
              <Typography variant="caption" color="text.secondary">
                {[l.website ? 'Wedding website' : `${l.qty} pcs`, l.artwork && 'wording and design filled in', l.photos > 0 && `${l.photos} photo${l.photos > 1 ? 's' : ''}`].filter(Boolean).join(', ')}
              </Typography>
            </Box>
          </Stack>
        ))}
      </Stack>
      {facts.map(([k, v]) => <Typography key={k} variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><b>{k}:</b> {v}</Typography>)}
      {(w.news || []).map((n, i) => <Typography key={i} variant="body2" color="warning.dark" sx={{ mt: 0.5 }}>{when(n.at)}: {n.text}</Typography>)}
      <Stack direction="row" gap={1} flexWrap="wrap" sx={{ mt: 1.25 }}>
        <Button size="small" variant="contained" href={`${SITE}/admin?tab=price-approval&order=${encodeURIComponent(w.orderUuid)}`} target="_blank" rel="noopener noreferrer">Artwork and print file</Button>
        {w.mobile && <Button size="small" variant="outlined" color="success" href={`https://wa.me/91${w.mobile}?text=${encodeURIComponent(hello)}`} target="_blank" rel="noopener noreferrer">WhatsApp customer</Button>}
      </Stack>
    </Paper>
  );
}
const websiteShape = PropTypes.shape({ orderUuid: PropTypes.string, orderNumber: PropTypes.string, lines: PropTypes.array, news: PropTypes.array });
WebsiteOrderInfo.propTypes = { website: websiteShape.isRequired };

/** Marks a website order in a list; tapping it shows what the customer sent. */
export function WebsiteOrderChip({ website, orderNumber }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Chip size="small" color="info" variant="outlined" icon={<LanguageRoundedIcon />} label="Website" onClick={() => setOpen(true)} sx={{ height: 20, fontSize: 10.5, mt: 0.5 }} />
      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ pr: 6 }}>Order #{orderNumber}<IconButton aria-label="Close" onClick={() => setOpen(false)} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton></DialogTitle>
        <DialogContent><WebsiteOrderInfo website={website} /></DialogContent>
      </Dialog>
    </>
  );
}
WebsiteOrderChip.propTypes = { website: websiteShape.isRequired, orderNumber: PropTypes.number };
