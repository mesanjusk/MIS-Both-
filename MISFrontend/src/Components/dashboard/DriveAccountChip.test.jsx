import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { DriveAccountChip } from './DesignFilesWidget';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../apiClient', () => ({ default: { get: api.get, post: vi.fn() } }));

beforeEach(() => vi.clearAllMocks());

describe('DriveAccountChip', () => {
  it('shows the Google account MIS saves design files to', async () => {
    api.get.mockResolvedValue({ data: { success: true, connected: true, email: 'studio@example.com' } });
    render(<DriveAccountChip />);
    expect(await screen.findByText('Drive: studio@example.com')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/api/google-drive/status', { cache: false });
  });

  it('says so when the account email was not recorded', async () => {
    api.get.mockResolvedValue({ data: { success: true, connected: true, email: null } });
    render(<DriveAccountChip />);
    expect(await screen.findByText('Drive: account not recorded')).toBeInTheDocument();
  });

  it('shows nothing when Drive is not connected', async () => {
    api.get.mockResolvedValue({ data: { success: true, connected: false, email: null } });
    render(<DriveAccountChip />);
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(screen.queryByTestId('drive-account')).not.toBeInTheDocument();
  });
});
