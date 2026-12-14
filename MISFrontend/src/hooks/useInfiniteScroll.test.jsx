import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import PropTypes from 'prop-types';
import useInfiniteScroll from './useInfiniteScroll';

let observers = [];
class FakeObserver {
  constructor(cb) { this.cb = cb; this.targets = new Set(); observers.push(this); }
  observe(el) { this.targets.add(el); }
  unobserve(el) { this.targets.delete(el); }
  disconnect() { this.targets.clear(); }
  fire(isIntersecting = true) { this.cb([...this.targets].map((target) => ({ target, isIntersecting }))); }
}

function List({ hasMore, loading, onLoadMore }) {
  const ref = useInfiniteScroll({ hasMore, loading, onLoadMore });
  return hasMore ? <div ref={ref} data-testid="sentinel" /> : null;
}
List.propTypes = { hasMore: PropTypes.bool, loading: PropTypes.bool, onLoadMore: PropTypes.func };

describe('useInfiniteScroll', () => {
  beforeEach(() => { observers = []; vi.stubGlobal('IntersectionObserver', FakeObserver); });
  afterEach(() => vi.unstubAllGlobals());

  it('loads the next page when the end of the list scrolls into view', () => {
    const onLoadMore = vi.fn();
    render(<List hasMore loading={false} onLoadMore={onLoadMore} />);
    act(() => observers.at(-1).fire());
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('does nothing while a page is loading or when nothing is left', () => {
    const onLoadMore = vi.fn();
    const { rerender } = render(<List hasMore loading onLoadMore={onLoadMore} />);
    act(() => observers.at(-1).fire());
    expect(onLoadMore).not.toHaveBeenCalled();
    rerender(<List hasMore={false} loading={false} onLoadMore={onLoadMore} />);
    expect(observers.every((o) => o.targets.size === 0)).toBe(true);
  });

  it('ignores the end of the list leaving the screen', () => {
    const onLoadMore = vi.fn();
    render(<List hasMore loading={false} onLoadMore={onLoadMore} />);
    act(() => observers.at(-1).fire(false));
    expect(onLoadMore).not.toHaveBeenCalled();
  });
});
