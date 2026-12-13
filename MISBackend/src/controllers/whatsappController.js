const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { normalizePhone, toWhatsApp } = require('../utils/phone');
const axios = require('axios');
const crypto = require('crypto');
const { v4: uuid } = require('uuid');
const Message = require('../repositories/Message');
const Contact = require('../repositories/contact');
const Customers = require('../repositories/customer');
const Enquiry = require('../repositories/enquiry');
const User = require('../repositories/users');
const { emitNewMessage } = require('../socket');
const {
  uploadWhatsAppMediaToCloudinary,
  uploadBufferToCloudinary,
} = require('../services/whatsappMediaService');
const {
  checkWhatsAppHealth,
  classifyWhatsAppApiError,
  validateWhatsAppConfig,
} = require('../services/whatsappHealthService');
const { processWhatsAppAttendanceCommand, processWhatsAppAttendanceButtonTap } = require('../services/whatsappAttendanceService');
const { handleWhatsAppOrderCommand } = require('../services/whatsappOrderCommandService');
const { handleWhatsAppCustomerOrderCommand } = require('../services/whatsappCustomerCommandService');
const { handleIncomingScreenshotReceipt } = require('../services/whatsappReceiptService');
const DesignFileLink = require('../repositories/DesignFileLink');
const DesignProofLog = require('../repositories/DesignProofLog');
const { formatIST } = require('../utils/dateTime');
const logger = require('../utils/logger');
const inboundQueue = require('../services/inboundWebhookQueue');
const sanjusk = require('../services/sanjuskApiService');

// Every outbound WhatsApp message goes through the SanjuSK account
// (meta.sanjusk.in) — both incoming and outgoing traffic is handled there, and
// direct Meta Graph sending has been retired. There is deliberately no Meta
// fallback: a missing SanjuSK key is a hard, visible error rather than a silent
// switch to a second provider/number. The Meta WhatsApp credentials are no
// longer required in the environment.
const ensureSanjuskConfigured = async () => {
  if (!(await sanjusk.isConfigured())) {
    throw new AppError(
      'WhatsApp sending is not configured: save a SanjuSK API key under Admin → API.',
      503
    );
  }
};

const extractSanjuskMessageId = (data) =>
  data?.messages?.[0]?.id ||
  data?.data?.messages?.[0]?.id ||
  data?.messageId ||
  data?.id ||
  '';

/**
 * Send an interactive message (buttons or list) through SanjuSK. Like every
 * other outbound path, this is SanjuSK-only: there is no Meta fallback, so a
 * missing key is a hard, visible error rather than a silent switch to a second
 * provider/number.
 */
const sendInteractiveViaSanjusk = async ({ sanjuskArgs }) => {
  await ensureSanjuskConfigured();
  return sanjusk.sendInteractive({ ...sanjuskArgs, requireEnabled: false });
};

const {
  WHATSAPP_ACCESS_TOKEN,
  WHATSAPP_PHONE_NUMBER_ID,
  WHATSAPP_API_VERSION,
  WHATSAPP_APP_SECRET,
} = process.env;

const SUPPORTED_INCOMING_TYPES = new Set([
  'text',
  'image',
  'video',
  'document',
  'audio',
  'sticker',
  'button',
  'interactive',
]);
const RESOLVED_API_VERSION = WHATSAPP_API_VERSION || 'v19.0';
const MESSAGE_TYPES = new Set(['text', 'image', 'document', 'template', 'flow']);

const normalizeWhatsAppApiError = (error, fallbackMessage = 'WhatsApp API request failed') => {
  const normalized = classifyWhatsAppApiError(error);
  const statusCode =
    normalized.code === 'INVALID_CONFIG'
      ? 400
      : normalized.code === 'TOKEN_EXPIRED'
      ? 401
      : 502;

  if (normalized.code === 'TOKEN_EXPIRED') {
    logger.error('[whatsapp] token issue detected:', error?.response?.status || error?.message);
  } else if (normalized.code === 'NETWORK_ERROR') {
    logger.error('[whatsapp] network/API failure:', error?.response?.status || error?.message);
  }

  const sanitizedMessage =
    normalized.code === 'TOKEN_EXPIRED'
      ? 'WhatsApp authorization failed'
      : normalized.code === 'INVALID_CONFIG'
      ? 'Missing WhatsApp configuration'
      : fallbackMessage;

  return new AppError(sanitizedMessage, statusCode);
};

const parseWebhookTimestamp = (timestampInSeconds) => {
  const parsedTimestamp = Number(timestampInSeconds);
  return Number.isNaN(parsedTimestamp) ? new Date() : new Date(parsedTimestamp * 1000);
};

const safeJsonParse = (value, fallback = null) => {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;

  try {
    return JSON.parse(value);
  } catch (_error) {
    return fallback;
  }
};

const extractIncomingMessageData = (message = {}) => {
  const messageType = String(message?.type || 'text').toLowerCase();
  const normalized = {
    type: messageType,
    from: String(message?.from || ''),
    timestamp: message?.timestamp || '',
    messageId: String(message?.id || ''),
    content: '',
    mediaId: '',
    caption: '',
    filename: '',
    mimeType: '',
    replyId: '',
    replyTitle: '',
    interactiveType: '',
    flowId: '',
    flowToken: '',
    flowResponseData: null,
  };

  if (messageType === 'text') {
    normalized.content = String(message?.text?.body || '');
    return normalized;
  }

  if (
    messageType === 'image' ||
    messageType === 'video' ||
    messageType === 'audio' ||
    messageType === 'sticker'
  ) {
    const mediaNode = message?.[messageType] || {};
    normalized.mediaId = String(mediaNode?.id || '');
    normalized.caption = String(mediaNode?.caption || '');
    normalized.mimeType = String(mediaNode?.mime_type || '');
    return normalized;
  }

  if (messageType === 'document') {
    const mediaNode = message?.document || {};
    normalized.mediaId = String(mediaNode?.id || '');
    normalized.caption = String(mediaNode?.caption || '');
    normalized.filename = String(mediaNode?.filename || '');
    normalized.mimeType = String(mediaNode?.mime_type || '');
    return normalized;
  }

  if (messageType === 'button') {
    normalized.replyId = String(message?.button?.payload || '');
    normalized.replyTitle = String(message?.button?.text || '');
    normalized.content = normalized.replyTitle || normalized.replyId;
    return normalized;
  }

  if (messageType === 'interactive') {
    const interactive = message?.interactive || {};
    const interactiveType = String(interactive?.type || '').toLowerCase();

    normalized.interactiveType = interactiveType;

    if (interactiveType === 'button_reply') {
      normalized.replyId = String(interactive?.button_reply?.id || '');
      normalized.replyTitle = String(interactive?.button_reply?.title || '');
      normalized.content = normalized.replyTitle || normalized.replyId;
      return normalized;
    }

    if (interactiveType === 'list_reply') {
      normalized.replyId = String(interactive?.list_reply?.id || '');
      normalized.replyTitle = String(interactive?.list_reply?.title || '');
      normalized.content = normalized.replyTitle || normalized.replyId;
      return normalized;
    }

    if (interactiveType === 'nfm_reply') {
      const responseJson = safeJsonParse(interactive?.nfm_reply?.response_json, {});
      normalized.flowResponseData = responseJson || {};
      normalized.flowToken = String(responseJson?.flow_token || '');
      normalized.flowId = String(responseJson?.flow_id || '');
      normalized.content =
        String(responseJson?.flow_cta || interactive?.nfm_reply?.name || 'Flow submitted');
      return normalized;
    }

    normalized.content = 'Interactive message received';
    return normalized;
  }

  return null;
};

const saveAndEmitMessage = async (payload) => {
  if (payload.messageId) {
    const existing = await Message.findOne({ messageId: payload.messageId }).lean();
    if (existing) {
      logger.info(`[whatsapp] Skipped duplicate message ${payload.messageId}`);
      return { message: existing, isDuplicate: true };
    }
  }

  const savedMessage = await Message.create(payload);
  logger.info(`[whatsapp] Saved ${savedMessage.direction || 'unknown'} message ${savedMessage._id}`);
  emitNewMessage(savedMessage.toObject());
  return { message: savedMessage, isDuplicate: false };
};

const computeConversationWindow = (lastCustomerMessageAt) => {
  if (!lastCustomerMessageAt) return { lastCustomerMessageAt: null, windowOpen: false };
  const last = new Date(lastCustomerMessageAt);
  const windowOpen = Date.now() - last.getTime() < 24 * 60 * 60 * 1000;
  return { lastCustomerMessageAt: last, windowOpen };
};

const upsertContactFromIncomingMessage = async (payload) => {
  const phone = normalizePhone(payload?.from);
  if (!phone) return;

  const conversation = computeConversationWindow(payload?.timestamp || new Date());

  await Contact.findOneAndUpdate(
    { phone },
    {
      $setOnInsert: {
        phone,
        name: '',
        tags: [],
        customFields: {},
        assignedAgent: '',
      },
      $set: {
        lastMessage: String(payload?.message || payload?.body || payload?.text || ''),
        lastSeen: payload?.timestamp || new Date(),
        conversation,
      },
    },
    { upsert: true, new: false }
  );
};

/**
 * Auto-creates an "unreviewed" Enquiry from a cold inbound WhatsApp message so
 * a new order sent as a WhatsApp text (rather than entered by staff) doesn't
 * sit invisible in the app until the customer chases it up days later. Kept
 * deliberately lightweight (no NLP/keyword classification of intent) — it
 * just flags "first message of a new conversation, needs a human look."
 */
const createUnreviewedEnquiry = async (phone, customerName, messageText) => {
  const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000);
  const recentAuto = await Enquiry.findOne({
    mobileNumber: phone,
    source: 'whatsapp_auto',
    createdAt: { $gte: sixHoursAgo },
  }).lean();
  if (recentAuto) return null; // already flagged recently — don't spam duplicates

  const lastEnquiry = await Enquiry.findOne().sort({ Enquiry_Number: -1 }).lean();
  const newEnquiryNumber = lastEnquiry ? lastEnquiry.Enquiry_Number + 1 : 1;

  const enquiry = await Enquiry.create({
    Enquiry_uuid: `WA-${Date.now()}-${phone}`,
    Enquiry_Number: newEnquiryNumber,
    Customer_name: customerName,
    Priority: 'Normal',
    Item: 'WhatsApp message — needs review',
    Task: 'Enquiry',
    Assigned: 'Unassigned',
    Delivery_Date: new Date(),
    Remark: String(messageText || 'Auto created from WhatsApp').slice(0, 2000),
    source: 'whatsapp_auto',
    status: 'unreviewed',
    mobileNumber: phone,
  });

  sendAdminAlertText(
    `New WhatsApp message from ${customerName} (${phone}) may be a new order — not yet in the dashboard.\n"${String(messageText || '').slice(0, 200)}"`
  ).catch((err) => logger.error('[whatsapp] Failed to send admin alert for unreviewed enquiry:', err));

  return enquiry;
};

const upsertCustomerAndEnquiryFromIncomingMessage = async (payload, { allowCreate = false } = {}) => {
  const phone = normalizePhone(payload?.from);
  if (!phone) return { customer: null, createdEnquiry: false };

  const messageText = payload?.message || payload?.body || payload?.text || '';
  const existingCustomer = await Customers.findOne({ Mobile_number: phone }).lean();
  if (existingCustomer) {
    const wasColdConversation =
      !existingCustomer.LastInteraction ||
      Date.now() - new Date(existingCustomer.LastInteraction).getTime() > 24 * 60 * 60 * 1000;

    await Customers.updateOne(
      { _id: existingCustomer._id },
      { $set: { LastInteraction: payload?.timestamp || new Date() } }
    );

    // A repeat customer messaging cold (first message in 24h+) is exactly the
    // "customer sends a new order over WhatsApp and nobody logs it" case —
    // flag it the same way as a brand-new sender, just without creating a
    // duplicate Customer record.
    if (wasColdConversation) {
      await createUnreviewedEnquiry(phone, existingCustomer.Customer_name, messageText).catch((err) =>
        logger.error('[whatsapp] Failed to auto-create enquiry for existing customer:', err)
      );
    }

    return { customer: existingCustomer, createdEnquiry: wasColdConversation };
  }

  // The shared WhatsApp number carries other projects' traffic too — never
  // auto-register an unknown sender unless they are inside an MIS-owned
  // session (opened by the MIS entry keyword).
  if (!allowCreate) return { customer: null, createdEnquiry: false };

  const customerName = `WhatsApp ${phone.slice(-4)}`;
  const customerDoc = await Customers.create({
    Customer_uuid: uuid(),
    Customer_name: customerName,
    Mobile_number: phone,
    Customer_group: 'Customer',
    Status: 'active',
    Tags: ['whatsapp'],
    LastInteraction: payload?.timestamp || new Date(),
  });

  await createUnreviewedEnquiry(phone, customerDoc.Customer_name, messageText);

  return {
    customer: customerDoc.toObject ? customerDoc.toObject() : customerDoc,
    createdEnquiry: true,
  };
};

const handleWhatsAppAttendanceInteraction = async (payload) => {
  try {
    if (String(payload?.replyId || '').startsWith('attn:')) {
      return await processWhatsAppAttendanceButtonTap({
        payload,
        sendText: dispatchTextMessage,
        sendButtons: dispatchInteractiveButtons,
        sendList: dispatchInteractiveList,
      });
    }
    return await processWhatsAppAttendanceCommand({
      payload,
      sendText: dispatchTextMessage,
      sendButtons: dispatchInteractiveButtons,
      sendList: dispatchInteractiveList,
    });
  } catch (error) {
    logger.error('[whatsapp] Failed to process attendance command:', error);
    return { handled: false };
  }
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const dispatchTextMessage = async ({ to, body }) => {
  const normalizedTo = toWhatsApp(to);
  if (!normalizedTo) throw new AppError('Invalid recipient number', 400);

  await ensureSanjuskConfigured();
  const data = await sanjusk.sendText({ phone: normalizedTo, text: body, requireEnabled: false });

  const metaMessageId = extractSanjuskMessageId(data);

  await saveAndEmitMessage({
    fromMe: true,
    from: WHATSAPP_PHONE_NUMBER_ID || '',
    to: normalizedTo,
    message: body,
    body,
    timestamp: new Date(),
    status: 'sent',
    direction: 'outgoing',
    type: 'text',
    text: body,
    time: new Date(),
    messageId: metaMessageId,
  });

  return data;
};

const dispatchMediaMessage = async ({ to, type, link, caption = '', filename = '' }) => {
  const normalizedTo = toWhatsApp(to);
  if (!normalizedTo) throw new AppError('Invalid recipient number', 400);

  const allowedTypes = new Set(['image', 'video', 'audio', 'document']);
  if (!allowedTypes.has(type)) {
    throw new AppError('Unsupported media type for sending', 400);
  }

  await ensureSanjuskConfigured();
  const data = await sanjusk.sendMedia({ phone: normalizedTo, type, link, caption, filename, requireEnabled: false });

  const metaMessageId = extractSanjuskMessageId(data);

  await saveAndEmitMessage({
    fromMe: true,
    from: WHATSAPP_PHONE_NUMBER_ID || '',
    to: normalizedTo,
    message: caption || link,
    body: caption || link,
    timestamp: new Date(),
    status: 'sent',
    direction: 'outgoing',
    type,
    text: caption || '',
    mediaUrl: link,
    caption,
    filename,
    time: new Date(),
    messageId: metaMessageId,
  });

  return data;
};

const dispatchTemplateMessage = async ({ to, templateName, language = 'en_US', Components = [] }) => {
  const normalizedTo = toWhatsApp(to);
  if (!normalizedTo) throw new AppError('Invalid recipient number', 400);

  await ensureSanjuskConfigured();
  const data = await sanjusk.sendTemplate({
    phone: normalizedTo,
    template: templateName,
    language,
    components: Components,
    requireEnabled: false,
  });

  const metaMessageId = extractSanjuskMessageId(data);

  await saveAndEmitMessage({
    fromMe: true,
    from: WHATSAPP_PHONE_NUMBER_ID || '',
    to: normalizedTo,
    message: templateName,
    body: templateName,
    timestamp: new Date(),
    status: 'sent',
    direction: 'outgoing',
    type: 'template',
    text: templateName,
    time: new Date(),
    messageId: metaMessageId,
  });

  return data;
};

// Native WhatsApp reply-button message (up to 3 tappable buttons). Nothing
// in this codebase sent one of these before — every prior "menu" was a
// numbered plain-text list the user had to type back.
const dispatchInteractiveButtons = async ({ to, bodyText, buttons = [] }) => {
  const normalizedTo = toWhatsApp(to);
  if (!normalizedTo) throw new AppError('Invalid recipient number', 400);

  const limitedButtons = buttons.slice(0, 3).map((btn) => ({
    type: 'reply',
    reply: { id: String(btn.id).slice(0, 256), title: String(btn.title).slice(0, 20) },
  }));
  if (!limitedButtons.length) throw new AppError('At least one button is required', 400);

  const response = await sendInteractiveViaSanjusk({
    sanjuskArgs: {
      phone: normalizedTo,
      type: 'button',
      body: String(bodyText || '').slice(0, 1024),
      buttons: buttons.slice(0, 3).map((btn) => ({
        id: String(btn.id).slice(0, 256),
        title: String(btn.title).slice(0, 20),
      })),
    },
  });

  const metaMessageId = extractSanjuskMessageId(response);
  await saveAndEmitMessage({
    fromMe: true,
    from: WHATSAPP_PHONE_NUMBER_ID || '',
    to: normalizedTo,
    message: bodyText,
    body: bodyText,
    timestamp: new Date(),
    status: 'sent',
    direction: 'outgoing',
    type: 'button',
    text: bodyText,
    time: new Date(),
    messageId: metaMessageId,
    interactiveType: 'button',
  });

  return response;
};

// Native WhatsApp list message (up to 10 rows) — used for "MIS orders" so
// staff tap an order instead of typing back a number from a text menu.
const dispatchInteractiveList = async ({ to, bodyText, buttonLabel = 'View', sections = [] }) => {
  const normalizedTo = toWhatsApp(to);
  if (!normalizedTo) throw new AppError('Invalid recipient number', 400);
  if (!sections.length) throw new AppError('At least one section is required', 400);

  const response = await sendInteractiveViaSanjusk({
    sanjuskArgs: {
      phone: normalizedTo,
      type: 'list',
      body: String(bodyText || '').slice(0, 1024),
      buttonLabel: String(buttonLabel).slice(0, 20),
      sections: sections.map((section) => ({
        title: String(section.title || '').slice(0, 24),
        rows: (section.rows || []).slice(0, 10).map((row) => ({
          id: String(row.id).slice(0, 200),
          title: String(row.title).slice(0, 24),
          ...(row.description ? { description: String(row.description).slice(0, 72) } : {}),
        })),
      })),
    },
  });

  const metaMessageId = extractSanjuskMessageId(response);
  await saveAndEmitMessage({
    fromMe: true,
    from: WHATSAPP_PHONE_NUMBER_ID || '',
    to: normalizedTo,
    message: bodyText,
    body: bodyText,
    timestamp: new Date(),
    status: 'sent',
    direction: 'outgoing',
    type: 'list',
    text: bodyText,
    time: new Date(),
    messageId: metaMessageId,
    interactiveType: 'list',
  });

  return response;
};

const normalizeStatus = (rawStatus) => {
  const normalized = String(rawStatus || '').toLowerCase();
  if (['sent', 'delivered', 'read', 'failed'].includes(normalized)) {
    return normalized;
  }
  return '';
};

const parseStatusTimestamp = (timestampInSeconds) => {
  const parsedTimestamp = Number(timestampInSeconds);
  return Number.isNaN(parsedTimestamp) ? new Date() : new Date(parsedTimestamp * 1000);
};

// Delivery/read receipts update the stored message. The per-campaign copy in
// CampaignMessageStatus only fed the removed WhatsApp analytics screen, so it
// is no longer written (existing rows are kept).
const persistStatusEvents = async (statusEvents = []) => {
  const messageOps = [];

  for (const statusEvent of statusEvents) {
    const messageId = String(statusEvent?.id || '').trim();
    const status = normalizeStatus(statusEvent?.status);

    if (!messageId || !status) {
      continue;
    }

    const timestamp = parseStatusTimestamp(statusEvent?.timestamp);

    messageOps.push({
      updateOne: {
        filter: { messageId },
        update: {
          $set: {
            status,
            timestamp,
            time: timestamp,
          },
        },
      },
    });
  }

  if (messageOps.length > 0) {
    await Message.bulkWrite(messageOps, { ordered: false });
  }
};

const processIncomingMediaMessage = async ({ messageRecordId, mediaId }) => {
  if (!messageRecordId || !mediaId) return;

  try {
    const uploaded = await uploadWhatsAppMediaToCloudinary({
      mediaId,
      accessToken: WHATSAPP_ACCESS_TOKEN,
      graphVersion: RESOLVED_API_VERSION,
    });

    const updated = await Message.findByIdAndUpdate(
      messageRecordId,
      {
        $set: {
          mediaUrl: uploaded.mediaUrl,
          mimeType: uploaded.mimeType,
          message: uploaded.mediaUrl,
          body: uploaded.mediaUrl,
        },
      },
      { new: true }
    ).lean();

    if (updated) {
      emitNewMessage(updated);
      logger.info(`[whatsapp] Media processed for message=${messageRecordId} mediaId=${mediaId}`);
    }

    return uploaded;
  } catch (error) {
    logger.error(`[whatsapp] Media processing failed for mediaId=${mediaId}:`, error.message);
    return null;
  }
};

const normalizeTemplateLanguage = (language) => {
  const value = String(language || '').trim();
  if (!value) return 'en_US';
  return value.includes('_') ? value : value.toLowerCase() === 'en' ? 'en_US' : value;
};

const sendTemplate = asyncHandler(async (req, res) => {
  const {
    to,
    template_name,
    language = 'en_US',
    Components = [],
  } = req.body;

  if (!to || !template_name) {
    throw new AppError('to and template_name are required', 400);
  }

  if (!Components.length) {
    throw new AppError('Template parameters missing', 400);
  }

  const finalComponents = Components.map((comp) => {
    if (comp.type === 'body') {
      return {
        ...comp,
        parameters: (comp.parameters || []).filter((p) => p.text && p.text.trim() !== ''),
      };
    }
    return comp;
  });

  const data = await dispatchTemplateMessage({
    to,
    templateName: template_name,
    language,
    Components: finalComponents,
  });

  return res.status(200).json({ success: true, data });
});

const sendMedia = asyncHandler(async (req, res) => {
  const { to, type, caption } = req.body;

  if (!to || !type) {
    throw new AppError('to and type are required', 400);
  }

  // FILE UPLOAD FLOW
  if (req.file) {
    const uploaded = await uploadBufferToCloudinary({
      buffer: req.file.buffer,
      mimeType: req.file.mimetype || '',
      folder: 'whatsapp_media',
    });

    const data = await dispatchMediaMessage({
      to,
      type,
      link: uploaded.secure_url,
      caption,
      filename: req.file.originalname,
    });

    return res.status(200).json({ success: true, data });
  }

  // LINK FLOW (BACKWARD COMPATIBLE)
  const link =
    req.body?.link ||
    req.body?.mediaUrl ||
    req.body?.imageUrl ||
    req.body?.documentUrl ||
    req.body?.image?.link ||
    req.body?.document?.link ||
    req.body?.video?.link ||
    req.body?.audio?.link ||
    '';

  if (!link) {
    throw new AppError('file, link, mediaUrl or image/document URL is required', 400);
  }

  const data = await dispatchMediaMessage({
    to,
    type,
    link,
    caption,
    filename: req.body?.filename || '',
  });

  return res.status(200).json({ success: true, data });
});

const sendMessage = asyncHandler(async (req, res) => {
  const { to, type } = req.body;
  if (!to || !type) throw new AppError('to and type are required', 400);

  let data;

  if (!MESSAGE_TYPES.has(String(type))) {
    throw new AppError('Unsupported type. Use text, image, document, template or flow', 400);
  }

  if (type === 'text') {
    if (!req.body.text) throw new AppError('text is required for text type', 400);
    data = await dispatchTextMessage({ to, body: req.body.text });
  } else if (type === 'image') {
    if (!req.body.imageUrl) throw new AppError('imageUrl is required for image type', 400);
    data = await dispatchMediaMessage({
      to,
      type: 'image',
      link: req.body.imageUrl,
      caption: req.body.caption || '',
    });
  } else if (type === 'document') {
    if (!req.body.documentUrl) throw new AppError('documentUrl is required for document type', 400);
    data = await dispatchMediaMessage({
      to,
      type: 'document',
      link: req.body.documentUrl,
      filename: req.body.filename || 'document',
      caption: req.body.caption || '',
    });
  } else if (type === 'template') {
    const templateName = String(req.body.template_name || req.body.templateName || '').trim();
    if (!templateName) throw new AppError('template_name is required for template type', 400);

    data = await dispatchTemplateMessage({
      to,
      templateName,
      language: req.body.language || 'en_US',
      Components: Array.isArray(req.body.Components) ? req.body.Components : [],
    });
  } else if (type === 'flow') {
    const flowId = String(req.body.flowId || '').trim();
    if (!flowId) throw new AppError('flowId is required for flow type', 400);

    data = await dispatchFlowMessage({
      to,
      flowId,
      flowToken: req.body.flowToken || '',
      flowCta: req.body.flowCta || 'Open Form',
      screen: req.body.screen || '',
      data:
        req.body.data && typeof req.body.data === 'object'
          ? req.body.data
          : {},
      mode: req.body.mode || 'published',
    });
  } else {
    throw new AppError('Unsupported type. Use text, image, document, template or flow', 400);
  }

  return res.status(200).json({ success: true, data });
});

const sendText = asyncHandler(async (req, res) => {
  const to = String(req.body?.to || '').trim();
  const text = String(req.body?.text || req.body?.body || '').trim();

  if (!to || !text) {
    throw new AppError('to and text are required', 400);
  }

  const data = await dispatchTextMessage({ to, body: text });

  return res.status(200).json({
    success: true,
    data,
  });
});

/** Callable version of the admin alert, usable from background flows (not just the HTTP route). */
const sendAdminAlertText = async (text) => {
  const adminPhone = String(
    process.env.ADMIN_ALERT_PHONE ||
      process.env.WHATSAPP_ADMIN_PHONE ||
      '919372333633'
  ).trim();
  const body = String(text || '').trim();
  if (!adminPhone || !body) return null;
  return dispatchTextMessage({ to: adminPhone, body });
};

const sendAdminAlert = asyncHandler(async (req, res) => {
  const text = String(req.body?.text || req.body?.body || req.body?.message || '').trim();
  if (!text) {
    throw new AppError('Message is required', 400);
  }

  const data = await sendAdminAlertText(text);
  if (!data) {
    throw new AppError('Admin phone and message are required', 400);
  }

  return res.status(200).json({
    success: true,
    data,
  });
});

const getTemplates = asyncHandler(async (_req, res) => {
  const wabaId = String(process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '').trim();
  const accessToken = String(WHATSAPP_ACCESS_TOKEN || '').trim();

  if (!accessToken) {
    throw new AppError('Missing WhatsApp access token', 400);
  }
  if (!wabaId) {
    throw new AppError('Missing WhatsApp Business Account ID', 400);
  }

  const fetchTemplatesFromApi = async () =>
    axios.get(
      `https://graph.facebook.com/${RESOLVED_API_VERSION}/${wabaId}/message_templates`,
      { headers: { Authorization: `Bearer ${accessToken}` }, timeout: 15000 }
    );

  try {
    let response;

    try {
      response = await fetchTemplatesFromApi();
    } catch (firstError) {
      logger.error(
        '[whatsapp] Template API first attempt failed:',
        firstError?.response?.status || firstError?.message
      );
      response = await fetchTemplatesFromApi();
    }

    return res.status(200).json({
      success: true,
      templates: Array.isArray(response?.data?.data) ? response.data.data : [],
    });
  } catch (error) {
    logger.error('[whatsapp] Template API failed:', error?.response?.status || error?.message);
    throw normalizeWhatsAppApiError(error, 'Failed to load WhatsApp templates');
  }
});

const getMessages = asyncHandler(async (req, res) => {
  const sortOrder = String(req.query.sort || '').toLowerCase();
  const includeUiFields = String(req.query.includeUiFields || '').toLowerCase() === 'true';
  const includeUnreadCount = String(req.query.includeUnreadCount || '').toLowerCase() === 'true';
  const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = hasPaging ? Math.min(200, Math.max(1, Number(req.query.limit) || 50)) : null;
  const skip = hasPaging && limit ? (page - 1) * limit : 0;

  const isLatestFirst = sortOrder === 'latest' || sortOrder === 'desc';
  const sort = isLatestFirst
    ? { timestamp: -1, time: -1, createdAt: -1 }
    : { timestamp: 1, time: 1, createdAt: 1 };

  // Leads stores Instagram/call activity in Message to avoid a new MongoDB
  // collection. Keep those events out of WhatsApp-only inbox and unread counts.
  const whatsappOnly = { source: { $nin: ['INSTAGRAM_DM', 'LEADS_CALL_IMPORT'] } };
  const messageQuery = Message.find(whatsappOnly).sort(sort);
  if (hasPaging && limit) {
    messageQuery.skip(skip).limit(limit);
  }

  const [rawMessages, total, unreadCount] = await Promise.all([
    messageQuery.lean(),
    Message.countDocuments(whatsappOnly),
    includeUnreadCount
      ? Message.countDocuments({
          $and: [
            whatsappOnly,
            { $or: [{ direction: 'incoming' }, { fromMe: false }] },
            { status: { $ne: 'read' } },
          ],
        })
      : Promise.resolve(null),
  ]);

  const messages = includeUiFields
    ? rawMessages.map((message) => {
        const baseTime = message.timestamp || message.time || message.createdAt;
        const messageDate = baseTime ? new Date(baseTime) : null;
        const isValidDate = messageDate && !Number.isNaN(messageDate.getTime());
        const ist = isValidDate ? formatIST(messageDate) : { date: '', time: '' };

        return {
          ...message,
          formattedTime: ist.time,
          groupedDate: ist.date,
        };
      })
    : rawMessages;

  const payload = {
    data: messages,
    pagination: {
      page,
      limit: limit || rawMessages.length,
      total,
      hasMore: hasPaging ? skip + rawMessages.length < total : false,
    },
  };

  if (includeUnreadCount) {
    payload.unreadCount = unreadCount || 0;
  }

  return res.json(payload);
});

const verifyWebhook = (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN || process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;

  if (mode === 'subscribe' && token === verifyToken) return res.status(200).send(challenge);
  return res.sendStatus(403);
};

// The signing secret is resolved by the caller (DB-managed value from
// Admin → API, falling back to the METABSP_WEBHOOK_SECRET env var) and passed
// in, so this stays a pure function of (request, secret).
const verifyMetabspSignature = (req, secret) => {
  if (!secret) return false;

  const signature = String(req.headers['x-metabsp-signature-256'] || '');

  if (!req.rawBody || !signature.startsWith('sha256=')) {
    return false;
  }

  const expectedSignature =
    'sha256=' +
    crypto
      .createHmac('sha256', secret)
      .update(req.rawBody)
      .digest('hex');

  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature));
  } catch (_error) {
    return false;
  }
};

const receiveWebhook = (req, res) => {
  try {
    logger.debug('Webhook event', { type: req.body?.type });

    const enforceSignature =
      String(process.env.WHATSAPP_ENFORCE_WEBHOOK_SIGNATURE).toLowerCase() !== 'false';

    if (enforceSignature && !WHATSAPP_APP_SECRET) {
      // Fail closed, not open: an unset secret must never be treated the same
      // as "verification disabled" — that would silently accept any payload
      // as if it came from Meta. Set WHATSAPP_ENFORCE_WEBHOOK_SIGNATURE=false
      // to explicitly disable verification (e.g. local dev) instead.
      logger.error('[whatsapp] WHATSAPP_APP_SECRET is not set — rejecting webhook');
      return res.status(403).send('Webhook signature verification not configured');
    }

    if (enforceSignature) {
      const signature = String(req.headers['x-hub-signature-256'] || '');

      if (!req.rawBody || !signature.startsWith('sha256=')) {
        logger.error('[whatsapp] Missing rawBody or signature header');
        return res.status(403).send('Invalid signature');
      }

      const expectedSignature =
        'sha256=' +
        crypto
          .createHmac('sha256', WHATSAPP_APP_SECRET)
          .update(req.rawBody)
          .digest('hex');

      const isValidSignature = (() => {
        try {
          return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature));
        } catch (_error) {
          return false;
        }
      })();

      if (!isValidSignature) {
        logger.error('[whatsapp] Signature mismatch');
        return res.status(403).send('Invalid signature');
      }
    }

    const entries = Array.isArray(req.body?.entry) ? req.body.entry : [];
    const incomingPayloads = [];
    const statusPayloads = [];

    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];

      for (const change of changes) {
        const value = change?.value || {};
        const messageEvents = value?.messages;
        const statusEvents = Array.isArray(value?.statuses) ? value.statuses : [];

        if (statusEvents.length > 0) {
          statusPayloads.push(...statusEvents);
        }

        if (!Array.isArray(messageEvents)) continue;

        const destinationNumber =
          value?.metadata?.display_phone_number ||
          value?.metadata?.phone_number_id ||
          WHATSAPP_PHONE_NUMBER_ID ||
          '';

        for (const msg of messageEvents) {
          if (!SUPPORTED_INCOMING_TYPES.has(String(msg?.type || 'text').toLowerCase())) {
            console.warn(
              `[whatsapp] Unsupported message payload type=${msg?.type || 'unknown'} id=${msg?.id || 'n/a'}`
            );
            continue;
          }

          const normalized = extractIncomingMessageData(msg);
          if (!normalized) {
            console.warn(`[whatsapp] Failed to normalize payload id=${msg?.id || 'n/a'}`);
            continue;
          }

          const parsedTimestamp = parseWebhookTimestamp(normalized.timestamp);
          const normalizedMessageText =
            normalized.type === 'text' ||
            normalized.type === 'button' ||
            normalized.type === 'interactive'
              ? normalized.content
              : normalized.caption || normalized.mediaId;

          const payload = {
            fromMe: false,
            from: normalized.from || msg?.from || '',
            to: destinationNumber,
            message: normalizedMessageText,
            body: normalizedMessageText,
            timestamp: parsedTimestamp,
            status: 'received',
            direction: 'incoming',
            text:
              normalized.type === 'text' ||
              normalized.type === 'button' ||
              normalized.type === 'interactive'
                ? normalized.content
                : '',
            time: parsedTimestamp,
            messageId: normalized.messageId,
            type: normalized.type,
            mediaId: normalized.mediaId,
            caption: normalized.caption,
            filename: normalized.filename,
            mimeType: normalized.mimeType,
            mediaUrl: '',
            interactiveType: normalized.interactiveType,
            replyId: normalized.replyId,
            replyTitle: normalized.replyTitle,
            flowId: normalized.flowId,
            flowToken: normalized.flowToken,
            flowResponseData: normalized.flowResponseData,
          };

          incomingPayloads.push(payload);
        }
      }
    }

    res.status(200).json({ received: true });

    setImmediate(async () => {
      try {
        await persistStatusEvents(statusPayloads);
      } catch (statusError) {
        logger.error('[whatsapp] Failed to persist status events:', statusError);
      }

      for (const payload of incomingPayloads) {
        await processIncomingWhatsAppPayload(payload);
      }
    });
  } catch (error) {
    logger.error('[whatsapp] Webhook error:', error);
    return res.status(200).json({ received: true });
  }
};

const PROOF_APPROVE_RE = /\b(ok|okay|okie|good|nice|fine|approved?|proceed|perfect|correct|great|looks good)\b/i;
const PROOF_CHANGE_RE = /\b(change|edit|revise|revision|wrong|mistake|fix|update|different|not\s*ok|issue|problem)\b/i;

/**
 * Best-effort: if the customer replying is the one a design proof is
 * currently awaiting a response from, record the reply against that proof
 * (and, when the wording is unambiguous, auto-classify it as approved vs.
 * changes-requested) and let the assigned designer know — so "designer
 * forgot to follow up, customer never got acknowledged" doesn't happen
 * silently. Deliberately conservative: on ambiguous wording it only records
 * that *a* reply arrived (stopping follow-up nudges) without guessing the
 * outcome, leaving that for manual confirmation via /proof-response.
 */
const detectProofResponse = async (payload) => {
  const phone = normalizePhone(payload?.from);
  const text = String(payload?.text || payload?.message || payload?.body || '').trim();
  if (!phone || !text) return;

  const latestProof = await DesignProofLog.findOne({ mobileNumber: phone, status: 'awaiting_response' }).sort({ sentAt: -1 });
  if (!latestProof) return;

  const now = new Date();
  let outcome = null;
  if (PROOF_CHANGE_RE.test(text)) outcome = 'changes_requested';
  else if (PROOF_APPROVE_RE.test(text)) outcome = 'approved';

  await DesignFileLink.updateOne(
    { driveFileId: latestProof.driveFileId },
    { $set: { lastCustomerResponseAt: now, ...(outcome ? { proofStatus: outcome } : {}) } }
  );

  if (!outcome) return;

  latestProof.status = outcome;
  latestProof.respondedAt = now;
  latestProof.responseNote = text.slice(0, 500);
  latestProof.respondedVia = 'whatsapp_reply';
  await latestProof.save();

  try {
    const link = await DesignFileLink.findOne({ driveFileId: latestProof.driveFileId }).lean();
    const assigneeName = link?.assignedToName;
    if (assigneeName) {
      const assigneeUser = await User.findOne({ User_name: assigneeName }).lean();
      const assigneeMobile = normalizePhone(assigneeUser?.Mobile_number);
      if (assigneeMobile) {
        const label = outcome === 'approved' ? 'approved the proof' : 'requested changes';
        await dispatchTextMessage({
          to: assigneeMobile,
          body: `Customer ${latestProof.customerName || phone} ${label} for ${latestProof.fileName || 'design file'}${latestProof.orderNumber ? ` (Order #${latestProof.orderNumber})` : ''}.\n"${text.slice(0, 200)}"`,
        });
      }
    }
  } catch (notifyErr) {
    logger.error('[whatsapp] Failed to notify designer of proof response:', notifyErr);
  }
};

const processIncomingWhatsAppPayload = async (payload, { propagateErrors = false } = {}) => {
  try {
    upsertContactFromIncomingMessage(payload).catch((contactError) => {
      logger.error('[whatsapp] Failed to upsert contact:', contactError);
    });

    const customerSync = await upsertCustomerAndEnquiryFromIncomingMessage(payload, { allowCreate: true }).catch(
      (customerError) => {
        logger.error('[whatsapp] Failed to sync customer/enquiry:', customerError);
        return null;
      }
    );

    if (customerSync?.customer) {
      payload.customerUuid = String(customerSync.customer.Customer_uuid || '');
      payload.customerId = String(customerSync.customer._id || '');
    }

    const { message: savedMessage, isDuplicate } = await saveAndEmitMessage(payload);

    if (!isDuplicate && (payload.mediaId || payload.mediaUrl)) {
      setImmediate(() => {
        (async () => {
          // Resolve a usable image URL from either delivery shape:
          //   - Meta (mediaId): download via the Graph API and mirror to Cloudinary.
          //   - SanjuSK (mediaUrl): the provider already hosts the file, so the
          //     URL is usable as-is; just persist it on the saved message so the
          //     inbox renders it — no re-upload.
          let mediaUrl = payload.mediaUrl || '';
          let mimeType = payload.mimeType || '';

          if (payload.mediaId) {
            const uploaded = await processIncomingMediaMessage({
              messageRecordId: savedMessage._id,
              mediaId: payload.mediaId,
            });
            if (uploaded?.mediaUrl) {
              mediaUrl = uploaded.mediaUrl;
              mimeType = uploaded.mimeType || mimeType;
            }
          } else if (payload.mediaUrl) {
            const updated = await Message.findByIdAndUpdate(
              savedMessage._id,
              {
                $set: {
                  mediaUrl: payload.mediaUrl,
                  mimeType: payload.mimeType || '',
                  message: payload.mediaUrl,
                  body: payload.mediaUrl,
                },
              },
              { new: true }
            ).lean();
            if (updated) emitNewMessage(updated);
          }

          // A payment screenshot (an image) earns the customer an automatic
          // provisional receipt. The receipt service re-checks that it is a
          // real payment screenshot and that the sender matches a customer,
          // so non-payment images and unknown numbers fall through silently.
          if (mediaUrl) {
            await handleIncomingScreenshotReceipt({
              payload,
              mediaUrl,
              mimeType: mimeType || payload.mimeType || '',
              sendText: dispatchTextMessage,
            });
          }
        })().catch((receiptError) => {
          logger.error('[whatsapp] Screenshot receipt generation failed:', receiptError?.message || receiptError);
        });
      });
    }

    if (!isDuplicate && ['text', 'button', 'interactive'].includes(payload.type)) {
      setImmediate(() => {
        detectProofResponse(payload).catch((err) => {
          logger.error('[whatsapp] Proof-response detection failed:', err);
        });
      });
    }

    if (!isDuplicate && ['text', 'button', 'interactive'].includes(payload.type)) {
      try {
        const userMessage = String(payload?.text || payload?.message || '').trim();
        logger.debug('Incoming message', { from: payload?.from });

        const attendanceTriggerResult = await handleWhatsAppAttendanceInteraction({ ...payload, message: userMessage, text: userMessage });
        if (attendanceTriggerResult.handled) {
          return;
        }

        const orderCommandResult = await handleWhatsAppOrderCommand({
          payload: { ...payload, message: userMessage, text: userMessage },
          sendText: dispatchTextMessage,
          sendButtons: dispatchInteractiveButtons,
          sendList: dispatchInteractiveList,
        }).catch((orderCommandError) => {
          logger.error('[whatsapp] Order command handling failed:', orderCommandError);
          return { handled: false };
        });
        if (orderCommandResult?.handled) {
          return;
        }

        const customerOrderCommandResult = await handleWhatsAppCustomerOrderCommand({
          payload: { ...payload, message: userMessage, text: userMessage },
          sendText: dispatchTextMessage,
          sendList: dispatchInteractiveList,
        }).catch((customerOrderCommandError) => {
          logger.error('[whatsapp] Customer order command handling failed:', customerOrderCommandError);
          return { handled: false };
        });
        if (customerOrderCommandResult?.handled) {
          return;
        }

        // Keyword flows, chatbot sessions and auto-replies (including the
        // generic "Thanks for your message" fallback) moved to MetaBSP in the
        // Dec 2026 core cleanup. Messages not handled above are stored for the
        // inbox without an automatic reply.
        return;
      } catch (replyError) {
        logger.error('[whatsapp] Failed to handle incoming command:', replyError);
      }
    }
  } catch (saveError) {
    logger.error('[whatsapp] Failed to save incoming message:', saveError);
    // Durable SanjuSK deliveries must remain retryable when message storage
    // fails. Legacy direct-Meta callers retain their existing best-effort
    // behavior so asynchronous webhook handling is not disrupted.
    if (propagateErrors) throw saveError;
  }
};

/**
 * Process one recorded inbound delivery.
 *
 * Extracted from the webhook handler so the live path and the retry sweep run
 * exactly the same code over the same stored payload.
 */
const handleRecordedMetabspEvent = async (body) => {
    // SanjuSK does not send a `direction` field — its inbound webhook carries
    // `event`/`source` instead. So treat a delivery as incoming UNLESS it is
    // explicitly an outbound echo or a status/ack event. (Meta-style payloads
    // that do set direction:'outgoing'/fromMe still get skipped here.)
    // "message.echo" events (WhatsApp Coexistence) are copies of messages the
    // business itself sent from the WhatsApp app on the phone — not customer
    // inbounds — so they must never be saved as incoming or trigger a receipt.
    const eventName = String(body.event || '').toLowerCase();
    const isOutbound =
      body.fromMe === true ||
      body.direction === 'outgoing' ||
      /sent|deliver|read|status|ack|receipt|echo/.test(eventName);
    if (isOutbound) {
      logger.info({ event: body.event || '', source: body.source || '' }, '[whatsapp] metabsp skipped non-inbound event');
      return;
    }

    const from = String(body.from || '').replace(/\D/g, '');
    // For media messages some providers (SanjuSK) put the hosted media URL in
    // `message` rather than a dedicated media field, so keep the raw value to
    // reuse as the media URL below.
    const rawMessage = String(body.message || body.text || body.caption || '');
    const messageIsUrl = /^https?:\/\/\S+$/i.test(rawMessage.trim());
    const text = rawMessage;

    logger.info(
      {
        event: body.event || '',
        source: body.source || '',
        type: body.type || '',
        messageIsUrl,
      },
      '[whatsapp] metabsp inbound accepted'
    );

    // SanjuSK hosts media itself and delivers a URL; Meta-style deliveries
    // carry a mediaId instead. Accept whichever shape arrives, checking the
    // field names providers commonly use.
    const isMediaType = ['image', 'video', 'audio', 'document', 'sticker'].includes(
      String(body.type || '').toLowerCase()
    );
    const mediaUrl = String(
      body.mediaUrl || body.media_url || body.url || body.link ||
      body.media?.url || body.media?.link ||
      body.image?.url || body.image?.link ||
      body.document?.url || body.document?.link ||
      body.file?.url || body.file?.link ||
      // SanjuSK: the hosted media URL arrives as the `message` value itself.
      ((isMediaType && messageIsUrl) ? rawMessage.trim() : '') || ''
    );
    const mediaId = String(body.mediaId || body.media_id || body.media?.id || '');
    const mimeType = String(
      body.mimeType || body.mime_type || body.media?.mime_type ||
      body.image?.mime_type || body.document?.mime_type || ''
    );
    const caption = String(body.caption || body.media?.caption || body.image?.caption || '');
    const filename = String(body.filename || body.document?.filename || body.file?.filename || '');

    // If the provider sent media but didn't label the message type, infer it
    // so the receipt path still recognises an image.
    const looksLikeImage = /(^image\/)|\.(jpe?g|png|webp|gif|heic)(\?|$)/i.test(mimeType || mediaUrl);
    const inferredType =
      body.type || ((mediaUrl || mediaId) ? (looksLikeImage ? 'image' : 'document') : 'text');

    const payload = {
      fromMe: false,
      from,
      to: body.to || body.phoneNumberId || '',
      message: text,
      body: text,
      text,
      timestamp: body.timestamp || body.time || new Date().toISOString(),
      time: body.time || body.timestamp || new Date().toISOString(),
      status: 'received',
      direction: 'incoming',
      messageId: body.messageId || '',
      type: inferredType,
      mediaId,
      caption,
      filename,
      mimeType,
      mediaUrl,
      interactiveType: body.type === 'interactive' ? 'button_reply' : '',
      replyId: body.interactiveId || '',
      replyTitle: '',
      flowId: '',
      flowToken: '',
      flowResponseData: '',
    };

    await processIncomingWhatsAppPayload(payload, { propagateErrors: true });
    // The caller owns the queue acknowledgement. Referencing an `event`
    // here used to throw after a successful save, causing endless retries of
    // otherwise valid incoming WhatsApp messages.
};

const metabspWebhookReceive = async (req, res) => {
  const body = req.body || {};

  // Secret is managed from Admin → API (stored encrypted in the DB); fall back
  // to the METABSP_WEBHOOK_SECRET env var so env-based deployments still work.
  let webhookSecret = '';
  try {
    webhookSecret = (await sanjusk.getWebhookSecret()) || process.env.METABSP_WEBHOOK_SECRET || '';
  } catch (_err) {
    webhookSecret = process.env.METABSP_WEBHOOK_SECRET || '';
  }

  // Observe every inbound hit *before* the signature gate, so a delivery that
  // is rejected or shaped unexpectedly is still diagnosable from the logs.
  // Only key *names* and non-sensitive scalars are logged here — never message
  // contents, phone numbers, or the signing secret.
  logger.info(
    {
      secretConfigured: Boolean(webhookSecret),
      hasSignatureHeader: Boolean(req.headers['x-metabsp-signature-256']),
      direction: body.direction || '',
      type: body.type || '',
      bodyKeys: Object.keys(body).slice(0, 40),
      mediaLikeKeys: Object.keys(body).filter((key) =>
        /media|image|file|url|link|attach|document|photo/i.test(key)
      ),
    },
    '[whatsapp] metabsp webhook received'
  );

  if (!verifyMetabspSignature(req, webhookSecret)) {
    // The 403 path used to be silent, which made "inbound never arrives" and
    // "inbound arrives but is rejected" impossible to tell apart. Say which.
    logger.warn(
      {
        reason: webhookSecret ? 'signature_mismatch' : 'secret_not_configured',
        hasSignatureHeader: Boolean(req.headers['x-metabsp-signature-256']),
      },
      '[whatsapp] metabsp webhook rejected (signature)'
    );
    return res.status(403).json({ message: 'Invalid signature' });
  }

  // Record the delivery BEFORE acknowledging it. Answering 200 first meant any
  // failure afterwards — a crash, a database blip, a bug in processing — lost
  // the message for good, because the sender had already been told it worked.
  const { event, duplicate, recorded } = await inboundQueue.record({
    provider: 'metabsp',
    payload: body,
    providerMessageId: extractSanjuskMessageId(body),
  });

  if (!recorded) {
    // Nothing was stored, so do not claim success: a 500 has the sender retry.
    logger.error('[whatsapp] Refusing to acknowledge a delivery that could not be recorded');
    return res.status(500).json({ message: 'Could not record delivery' });
  }

  res.status(200).json({ received: true });

  if (duplicate) {
    logger.info({ dedupe: true }, '[whatsapp] metabsp delivery already recorded; not reprocessing');
    return;
  }

  setImmediate(async () => {
    try {
      await handleRecordedMetabspEvent(body);
      await inboundQueue.markDone(event?._id);
    } catch (error) {
      logger.error('[whatsapp] metabspWebhookReceive error:', error);
      // The row goes back to pending so the sweep can retry it, rather than the
      // delivery being lost behind a 200 that was already sent.
      await inboundQueue.markFailed(event?._id, error);
    }
  });
};

/**
 * Re-run inbound deliveries that were recorded but never processed — because
 * the process died mid-handling, or the handler threw.
 *
 * Exported so the scheduler can sweep periodically; the payload takes the same
 * path as a live delivery.
 */
const drainPendingMetabspEvents = () =>
  inboundQueue.drain('metabsp', (payload) => handleRecordedMetabspEvent(payload));

const metabspWebhookVerify = (_req, res) => res.status(200).json({ status: 'ok' });

module.exports = {
  dispatchTextMessage,
  dispatchInteractiveButtons,
  getStatus: asyncHandler(async (_req, res) => {
    const config = validateWhatsAppConfig();
    if (!config.ok) {
      return res.status(200).json({ success: true, status: 'disconnected', data: [] });
    }

    const health = await checkWhatsAppHealth();
    return res.status(200).json({
      success: true,
      status: health.isConnected ? 'connected' : 'disconnected',
      data: [
        {
          id: process.env.WHATSAPP_PHONE_NUMBER_ID,
          status: health.isConnected ? 'connected' : 'disconnected',
        },
      ],
    });
  }),
  sendText,
  sendTemplate,
  sendAdminAlert,
  sendMedia,
  sendMessage,
  getTemplates,
  getMessages,
  verifyWebhook,
  receiveWebhook,
  metabspWebhookReceive,
  drainPendingMetabspEvents,
  metabspWebhookVerify,
};
