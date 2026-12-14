import { useCallback, useEffect, useRef } from 'react';

/**
 * Load-more-on-scroll, like Pinterest or Google image results: put the
 * returned ref on an empty element after the last row. When it scrolls into
 * view (with some margin, so the next page is usually ready before the user
 * reaches the end) `onLoadMore` runs, as long as `hasMore` is true and a load
 * is not already running.
 */
export default function useInfiniteScroll({ hasMore, loading, onLoadMore, rootMargin = '400px' }) {
  const observer = useRef(null);
  const node = useRef(null);
  const latest = useRef({ hasMore, loading, onLoadMore });
  latest.current = { hasMore, loading, onLoadMore };

  const sentinelRef = useCallback((el) => {
    if (observer.current) observer.current.disconnect();
    observer.current = null;
    node.current = el;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    observer.current = new IntersectionObserver((entries) => {
      const { hasMore: more, loading: busy, onLoadMore: load } = latest.current;
      if (entries.some((e) => e.isIntersecting) && more && !busy) load();
    }, { rootMargin });
    observer.current.observe(el);
  }, [rootMargin]);

  useEffect(() => () => observer.current?.disconnect(), []);

  // After a page arrives the sentinel may still be on screen (short pages,
  // tall windows): observing it again reports that, so the list keeps
  // filling the screen without the user having to scroll.
  useEffect(() => {
    if (loading || !hasMore || !observer.current || !node.current) return;
    observer.current.unobserve(node.current);
    observer.current.observe(node.current);
  }, [loading, hasMore]);

  return sentinelRef;
}
