import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../apiClient.js', () => ({ default: { get, post } }));
import ManyDesigns from './ManyDesigns';

const file = (name, type = 'image/jpeg') => new File(['x'], name, { type });
const designs = () => post.mock.calls.filter(([url]) => url === '/api/item-designs').map(([, body]) => body);
const choose = (...files) => fireEvent.change(screen.getByLabelText('Photos'), { target: { files } });

beforeEach(() => {
  vi.resetAllMocks();
  let n = 0;
  URL.createObjectURL = () => 'blob:' + (n += 1);
  URL.revokeObjectURL = () => {};
  get.mockResolvedValue({ data: { result: { displayMedia: { items: [{ url: 'https://res.cloudinary.com/m/image/upload/own.jpg', publicId: 'own', alt: 'Gold' }] } } } });
  let u = 0;
  post.mockImplementation(async (url) => (url.includes('/uploads') ? { data: { result: { url: `https://res.cloudinary.com/m/image/upload/u${u += 1}.jpg`, publicId: 'u' + u } } } : { data: { result: {} } }));
});

const open = (onDone = vi.fn()) => { render(<ManyDesigns itemUuid="vc1" itemTitle="Visiting Card" existing={[{ name: 'Blue', sortOrder: 4 }]} onDone={onDone} />); return onDone; };

describe('Add many designs', () => {
  it('saves each photo as its own published design, after the ones already there', async () => {
    const done = open();
    choose(file('Blue.jpg'), file('Red.png', 'image/png'), file('notes.pdf', 'application/pdf'));
    expect(screen.getByRole('alert').textContent).toMatch(/left out/);
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 designs' }));
    await waitFor(() => expect(done).toHaveBeenCalledWith(2));
    expect(designs()).toEqual([
      { itemUuid: 'vc1', name: 'Blue 2', status: 'published', sortOrder: 5, photos: [{ url: 'https://res.cloudinary.com/m/image/upload/u1.jpg', publicId: 'u1', alt: '', kind: 'original' }] },
      { itemUuid: 'vc1', name: 'Red', status: 'published', sortOrder: 6, photos: [expect.objectContaining({ publicId: 'u2' })] },
    ]);
  });

  it('puts several photos in one design, by file name or by hand', async () => {
    const done = open();
    choose(file('Gold 1.jpg'), file('Gold 2.jpg'), file('Green.jpg'));
    fireEvent.click(screen.getByLabelText(/same file name/));
    expect(screen.getByRole('button', { name: 'Save 2 designs' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add to the design before' }));
    fireEvent.change(screen.getByLabelText('Name of design 1'), { target: { value: 'Royal' } });
    fireEvent.click(screen.getByLabelText('Show on sanjusk.in now'));
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 design' }));
    await waitFor(() => expect(done).toHaveBeenCalledWith(1));
    expect(designs()[0]).toMatchObject({ name: 'Royal', status: 'draft' });
    expect(designs()[0].photos.map((p) => p.kind)).toEqual(['original', 'mockup', 'mockup']);
  });

  it('uses photos already on the product without uploading them again', async () => {
    const done = open();
    fireEvent.click(await screen.findByRole('button', { name: /1 photo already on this product/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 design' }));
    await waitFor(() => expect(done).toHaveBeenCalledWith(1));
    expect(post).toHaveBeenCalledTimes(1);
    expect(designs()[0]).toMatchObject({ name: 'Gold', photos: [{ url: 'https://res.cloudinary.com/m/image/upload/own.jpg', publicId: 'own' }] });
  });

  it('keeps what is not saved yet after an error, and does not upload twice', async () => {
    const done = open();
    choose(file('A.jpg'), file('B.jpg'));
    const works = post.getMockImplementation();
    let creates = 0;
    post.mockImplementation(async (url, body) => { if (url === '/api/item-designs' && (creates += 1) === 2) throw Object.assign(new Error(), { response: { data: { message: 'Server is busy.' } } }); return works(url, body); });
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 designs' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Server is busy. 1 design is saved; the rest are still here.');
    expect(done).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 design' }));
    await waitFor(() => expect(done).toHaveBeenCalledWith(2));
    expect(post.mock.calls.filter(([url]) => url.includes('/uploads'))).toHaveLength(2);
    expect(designs().map((d) => [d.name, d.sortOrder])).toEqual([['A', 5], ['B', 6], ['B', 6]]);
  });
});
