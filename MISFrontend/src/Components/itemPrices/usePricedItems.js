import { useEffect, useState } from 'react';
import api from '../../apiClient.js';

/** Items that have options & prices, by Item_uuid. Loaded once per screen. */
export default function usePricedItems() {
  const [priced, setPriced] = useState(() => new Map());
  useEffect(() => {
    let alive = true;
    api.get('/api/item-prices', { cache: false })
      .then(({ data }) => {
        if (!alive) return;
        setPriced(new Map((data?.result || []).map((t) => [t.itemUuid, t])));
      })
      .catch(() => { /* billing still works with typed rates */ });
    return () => { alive = false; };
  }, []);
  return priced;
}

