import apiClient from '../apiClient';

export const buildTemplatePayload = ({ to, template }) => {
  const parameters = Array.isArray(template?.parameters) ? template.parameters : [];

  return {
    to,
    template_name: template?.name,
    language: template?.language,
    Components: [
      {
        type: 'body',
        parameters: parameters.map((value) => ({
          type: 'text',
          text: String(value ?? ''),
        })),
      },
    ],
  };
};

const getCloudinaryResourceType = ({ type, fileType }) => {
  const normalizedType = String(type || '').toLowerCase();
  const normalizedFileType = String(fileType || '').toLowerCase();

  if (
    normalizedType === 'image' ||
    normalizedType.startsWith('image/') ||
    normalizedFileType.startsWith('image/')
  ) {
    return 'image';
  }

  // Cloudinary serves both video and audio files under the 'video' resource type
  if (
    normalizedType === 'video' ||
    normalizedType === 'audio' ||
    normalizedType.startsWith('video/') ||
    normalizedType.startsWith('audio/') ||
    normalizedFileType.startsWith('video/') ||
    normalizedFileType.startsWith('audio/')
  ) {
    return 'video';
  }

  return 'raw';
};

export const fetchWhatsAppStatus = () => apiClient.get('/api/whatsapp/status');

export const fetchWhatsAppMessages = () => apiClient.get('/api/whatsapp/messages');

export const fetchWhatsAppTemplates = () => apiClient.get('/api/whatsapp/templates');

export const sendWhatsAppTextMessage = (payload) =>
  apiClient.post('/api/whatsapp/send-text', payload);

export const sendWhatsAppTemplateMessage = (payload) =>
  apiClient.post('/api/whatsapp/send-template', payload);

export const sendWhatsAppMediaMessage = (payload) => {
  const isFormData =
    typeof FormData !== 'undefined' && payload instanceof FormData;

  return apiClient.post(
    '/api/whatsapp/send-media',
    payload,
    isFormData
      ? {
          headers: {
            'Content-Type': 'multipart/form-data',
          },
        }
      : undefined
  );
};

export const uploadToCloudinary = async ({ file, type, cloudName, uploadPreset }) => {
  const resolvedCloudName =
    cloudName || import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || 'dadcprflr';
  const resolvedUploadPreset =
    uploadPreset ||
    import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET ||
    'mern-images';

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', resolvedUploadPreset);

  const resourceType = getCloudinaryResourceType({
    type,
    fileType: file?.type,
  });

  const endpoint = `https://api.cloudinary.com/v1_1/${resolvedCloudName}/${resourceType}/upload`;

  const response = await fetch(endpoint, {
    method: 'POST',
    body: formData,
  });

  let data = {};
  try {
    data = await response.json();
  } catch (parseError) {
    data = { error: { message: 'Invalid Cloudinary response payload' } };
    console.error('Cloudinary response parse failed:', parseError);
  }

  if (!response.ok) {
    console.error('Cloudinary upload failed:', {
      status: response.status,
      statusText: response.statusText,
      endpoint,
      resourceType,
      fileType: file?.type,
      uploadPreset: resolvedUploadPreset,
      response: data,
    });
    throw new Error(data?.error?.message || 'Cloudinary upload failed.');
  }

  return data?.secure_url || '';
};

export const whatsappCloudService = {
  sendTextMessage: sendWhatsAppTextMessage,
  sendTemplateMessage: sendWhatsAppTemplateMessage,
  sendMediaMessage: sendWhatsAppMediaMessage,
  getMessages: fetchWhatsAppMessages,
  getTemplates: fetchWhatsAppTemplates,
  getStatus: fetchWhatsAppStatus,
  uploadToCloudinary,
};

export default whatsappCloudService;