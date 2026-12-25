import { createContext } from 'react';
import axios from '../../../apiClient';
import toast from 'react-hot-toast';
import { copyPathToClipboard, launchMisFileUrl } from '../../../utils/localFileLauncher';
import { getWorkflowLocalFilePath } from '../workflowLocalFolder';

// In My Computer, a file's name opens the file itself from this PC's synced
// Drive folder (Admin → Network Files share root + the Windows misfile://
// opener). Elsewhere names stay plain text.
export const LocalOpenContext = createContext(false);

export async function openLocalFile(file) {
  try {
    const { data } = await axios.get('/api/network-files/resolve', {
      params: { fileId: file.fileId }, cache: false,
    });
    if (!data?.success) throw new Error(data?.message || 'Could not find the file on this PC.');
    const target = getWorkflowLocalFilePath(data.result);
    if (!target) {
      throw new Error(data?.result?.driveLookupFailed
        ? 'Drive folder could not be resolved. Check the Drive connection in Admin → Network Files.'
        : 'The file was not found on this PC. Check Admin → Network Files share root and Drive anchor.');
    }
    await copyPathToClipboard(target); // Fallback if the Windows protocol handler is not installed.
    if (!launchMisFileUrl(target, { select: false })) throw new Error('Could not open the file.');
    toast.success('Opening file…');
    return true;
  } catch (error) {
    toast.error(error?.response?.data?.message || error.message || 'Unable to open the file.');
    return false;
  }
}
