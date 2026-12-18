import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DriveAccountChip } from './DesignFilesWidget';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../apiClient', () => ({ default: { get: api.get, post: vi.fn() } }));
const auth = vi.hoisted(() => ({ isAdmin: false }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));
const connect = vi.hoisted(() => vi.fn());
vi.mock('../../utils/googleDriveConnect', () => ({ startGoogleDriveConnect: connect }));

beforeEach(() => { vi.clearAllMocks(); auth.isAdmin = false; });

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

  it('lets an admin switch MIS to another Google account', async () => {
    auth.isAdmin = true;
    api.get.mockResolvedValue({ data: { success: true, connected: true, email: 'skgondia@example.com' } });
    render(<DriveAccountChip />);
    fireEvent.click(await screen.findByText('Drive: skgondia@example.com'));
    expect(screen.getByText('Google account for design files')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change Google account' }));
    expect(connect).toHaveBeenCalledWith(window.location.href);
  });

  it('does not offer the switch to non-admins', async () => {
    api.get.mockResolvedValue({ data: { success: true, connected: true, email: 'skgondia@example.com' } });
    render(<DriveAccountChip />);
    fireEvent.click(await screen.findByText('Drive: skgondia@example.com'));
    expect(screen.queryByText('Google account for design files')).not.toBeInTheDocument();
    expect(connect).not.toHaveBeenCalled();
  });
});
