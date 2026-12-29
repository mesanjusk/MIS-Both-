import { useState } from 'react';
import PropTypes from 'prop-types';
import toast from 'react-hot-toast';
import WebsiteDetailsPanel from './WebsiteDetailsPanel';
import { errorText, loadWebsiteDetails, saveWebsiteDetails } from './websiteDetailsApi';

/**
 * An item's own photos, description and "show on sanjusk.in", inside its
 * photos, designs and add-ons window. Saved straight away.
 */
export default function WebsiteDetailsButton({ itemUuid, itemName, className }) {
  const [state, setState] = useState({ open: false, details: null, loading: false, error: '' });

  const openPanel = async () => {
    setState({ open: true, details: null, loading: true, error: '' });
    try {
      const details = await loadWebsiteDetails(itemUuid);
      setState((s) => ({ ...s, details, loading: false }));
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: errorText(e, 'The item photos could not be loaded.') }));
    }
  };
  const close = () => setState((s) => ({ ...s, open: false }));

  return (
    <>
      <button type="button" className={className} onClick={openPanel}>Item photos and show/hide</button>
      <WebsiteDetailsPanel open={state.open} onClose={close} itemName={itemName} itemUuid={itemUuid} initial={state.details} loading={state.loading} loadError={state.error} saveLabel="Save"
        onSave={async (details) => { await saveWebsiteDetails(itemUuid, details); toast.success('Item photos and details saved'); close(); }} />
    </>
  );
}

WebsiteDetailsButton.propTypes = { itemUuid: PropTypes.string.isRequired, itemName: PropTypes.string, className: PropTypes.string };
