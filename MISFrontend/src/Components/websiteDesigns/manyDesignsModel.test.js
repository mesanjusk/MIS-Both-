import { describe, expect, it } from 'vitest';
import { familyOf, fillNames, groupPhotos, joinWithPrevious, nameFromFile, splitGroup } from './manyDesignsModel';

const files = (...names) => names.map((name, i) => ({ key: 'p' + i, name }));

describe('adding many designs', () => {
  it('names a design from its file, but not from a camera name', () => {
    expect(nameFromFile('Doctor_Blue 12.jpg')).toBe('Doctor Blue 12');
    for (const name of ['IMG_20261226_113045.jpg', 'DSC0012.JPG', 'WhatsApp Image 2026-12-26 at 11.30.45 AM (1).jpeg', '12345.png', 'image.webp']) expect(nameFromFile(name)).toBe('');
  });

  it('keeps photos of one design together when their names match', () => {
    expect(['Doctor Blue 1.jpg', 'Doctor Blue (2).jpg', 'doctor blue-3.png', 'VC-012.jpg'].map(familyOf)).toEqual(['Doctor Blue', 'Doctor Blue', 'doctor blue', 'VC-012']);
    const photos = files('Blue 1.jpg', 'Red 1.jpg', 'Blue 2.jpg', 'IMG_1.jpg', 'IMG_2.jpg');
    expect(groupPhotos(photos, 'family').map((g) => [g.name, g.photos.length])).toEqual([['Blue', 2], ['Red', 1], ['', 1], ['', 1]]);
    expect(groupPhotos(photos)).toHaveLength(5);
  });

  it('never repeats a name the product already uses', () => {
    const groups = [{ name: 'Blue' }, { name: '' }, { name: 'blue ' }, { name: '' }];
    expect(fillNames(groups, ['Blue', 'Design 3']).map((g) => g.name)).toEqual(['Blue 2', 'Design 4', 'blue 3', 'Design 5']);
  });

  it('joins and splits designs without losing photos', () => {
    const groups = groupPhotos(files('A.jpg', 'B.jpg', 'C.jpg'));
    const joined = joinWithPrevious(groups, 1);
    expect(joined.map((g) => [g.name, g.photos.map((p) => p.key)])).toEqual([['A', ['p0', 'p1']], ['C', ['p2']]]);
    expect(joinWithPrevious(groups, 0)).toBe(groups);
    expect(splitGroup(joined, 0).map((g) => g.photos.length)).toEqual([1, 1, 1]);
  });
});
