import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import DesignFilesWidget from './DesignFilesWidget';
import { launchMisFileUrl } from '../../utils/localFileLauncher';
import { getWorkflowLocalFilePath } from './workflowLocalFolder';
import { clearArchiveCache } from './archiveBrowserCache';

const auth = vi.hoisted(() => ({ userName: '', isAdmin: false }));
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../../apiClient', () => ({ default: api }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../../hooks/usePageToggles', () => ({ usePageToggles: () => ({ isApiDisabled: () => false, togglesLoaded: true }) }));
vi.mock('../../utils/localFileLauncher', async (importOriginal) => ({
  ...await importOriginal(),
  copyPathToClipboard: vi.fn().mockResolvedValue(true),
  launchMisFileUrl: vi.fn().mockReturnValue(true),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const share = '\\\\OFFICE-PC\\GoogleDrive';

beforeEach(() => {
  vi.clearAllMocks();
  auth.isAdmin = false;
  clearArchiveCache('');
  window.sessionStorage.clear();
  api.get.mockImplementation((url, config = {}) => {
    if (url === '/api/design-files/config-check') return Promise.resolve({ data: { configured: true, archiveConfigured: true } });
    if (url === '/api/design-files/scan-archive') return Promise.resolve({ data: { months: [], dates: [] } });
    if (url === '/api/design-files/client-folders') {
      return Promise.resolve({ data: config.params?.folderId
        ? { success: true, configured: true, path: [{ id: 'acme', name: 'Acme Cards' }], folders: [], files: [{ fileId: 'real2810', fileName: '2810 Acme Cards.cdr' }] }
        : { success: true, configured: true, path: [], folders: [{ id: 'acme', name: 'Acme Cards' }], files: [] } });
    }
    if (url === '/api/network-files/resolve') {
      return Promise.resolve({ data: { success: true, result: { networkShareRoot: share, relativePath: '1 Month\\Dec 2026\\17\\Final\\2810 Acme Cards.cdr', anchorFound: true } } });
    }
    return Promise.resolve({ data: {} });
  });
});

describe('Workflow home → My Computer', () => {
  it('shows 1 Month and 3 Clients straight away and loads 1 Month without a Load button', async () => {
    render(<DesignFilesWidget archiveOnly />);
    expect(await screen.findByText('1 Month')).toBeInTheDocument();
    expect(screen.getByText('3 Clients')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load Archive' })).not.toBeInTheDocument();
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/design-files/scan-archive', { cache: false }));
  });

  it('opens a 3 Clients file directly on this PC', async () => {
    render(<DesignFilesWidget archiveOnly />);
    fireEvent.click(await screen.findByText('3 Clients'));
    fireEvent.click(await screen.findByText('Acme Cards'));
    fireEvent.click(await screen.findByRole('link', { name: 'Open 2810 Acme Cards.cdr on this PC' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/network-files/resolve', { params: { fileId: 'real2810' }, cache: false }));
    await waitFor(() => expect(launchMisFileUrl).toHaveBeenCalledWith(
      `${share}\\1 Month\\Dec 2026\\17\\Final\\2810 Acme Cards.cdr`, { select: false },
    ));
    fireEvent.click(screen.getByRole('button', { name: 'My Computer' }));
    expect(await screen.findByText('1 Month')).toBeInTheDocument();
  });
});

describe('Design Files → 3 Clients tab', () => {
  it('lists customer folders and opens a file on this PC', async () => {
    render(<DesignFilesWidget />);
    fireEvent.click(await screen.findByText('3 Clients'));
    fireEvent.click(await screen.findByText('Acme Cards'));
    fireEvent.click(await screen.findByRole('link', { name: 'Open 2810 Acme Cards.cdr on this PC' }));
    await waitFor(() => expect(launchMisFileUrl).toHaveBeenCalledWith(
      `${share}\\1 Month\\Dec 2026\\17\\Final\\2810 Acme Cards.cdr`, { select: false },
    ));
    expect(screen.queryByRole('button', { name: 'My Computer' })).not.toBeInTheDocument();
  });

  it.each([[true, 'Set up'], [false, 'Ask an admin']])('when not set up, admin=%s sees "%s"', async (isAdmin, text) => {
    auth.isAdmin = isAdmin;
    const get = api.get.getMockImplementation();
    api.get.mockImplementation((url, config) => {
      if (url === '/api/design-files/client-folders') return Promise.resolve({ data: { success: true, configured: false, folders: [], files: [] } });
      if (url === '/api/drive-client-folders/status') {
        return Promise.resolve({ data: { result: { configured: true, clientsFolderId: null, driveAccount: 'drive@example.com' } } });
      }
      return get(url, config);
    });
    render(<DesignFilesWidget />);
    fireEvent.click(await screen.findByText('3 Clients'));
    expect(await screen.findByText(new RegExp(text))).toBeInTheDocument();
    if (isAdmin) {
      fireEvent.click(screen.getByRole('button', { name: 'Set up' }));
      expect(await screen.findByText('drive@example.com')).toBeInTheDocument();
    }
  });
});

describe('getWorkflowLocalFilePath', () => {
  it('builds the file path and refuses unsafe ones', () => {
    expect(getWorkflowLocalFilePath({ networkShareRoot: 'G:\\My Drive', relativePath: '1 Month/a.cdr' })).toBe('G:\\My Drive\\1 Month\\a.cdr');
    expect(getWorkflowLocalFilePath({ networkShareRoot: 'G:\\My Drive', relativePath: '..\\secret.txt' })).toBe('');
    expect(getWorkflowLocalFilePath({ networkShareRoot: 'G:\\My Drive', relativePath: 'C:\\x.cdr' })).toBe('');
    expect(getWorkflowLocalFilePath({ networkShareRoot: 'G:\\My Drive', relativePath: 'a.cdr', driveLookupFailed: true })).toBe('');
  });
});
