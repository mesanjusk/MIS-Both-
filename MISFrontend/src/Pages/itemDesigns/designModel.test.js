import { describe, expect, it } from 'vitest';
import { designProblems, emptyDesign, emptyTemplate, fromView, move, toPayload } from './designModel';

describe('design model', () => {
  it('needs a name for normal designs but not for wedding cards', () => {
    expect(designProblems(emptyDesign())).toContain('Give the design a name.');
    expect(designProblems(emptyDesign(), { wedding: true })).toEqual([]);
  });

  it('needs a photo to publish unless the wedding card already has one', () => {
    const d = emptyDesign({ name: 'A', status: 'published' });
    expect(designProblems(d).join(' ')).toMatch(/photo/);
    expect(designProblems(d, { wedding: true, cardPhotos: 2 })).toEqual([]);
  });

  it('needs a template background only when publishing', () => {
    const d = emptyDesign({ name: 'A', templates: [emptyTemplate()], photos: [{ url: 'https://x/a.jpg' }] });
    expect(designProblems(d)).toEqual([]);
    expect(designProblems({ ...d, status: 'published' }).join(' ')).toMatch(/background/);
  });

  it('round-trips through the payload', () => {
    const v = { designUuid: 'd', name: ' A ', templates: [{ templateUuid: 't', name: 'Front', size: { unit: 'mm', width: 90, height: null } }] };
    const p = toPayload(fromView(v));
    expect(p.name).toBe('A');
    expect(p.templates[0].size).toEqual({ unit: 'mm', width: 90, height: null });
  });

  it('moves items within bounds', () => {
    expect(move([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(move([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
  });
});
