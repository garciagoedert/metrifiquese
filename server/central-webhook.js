/**
 * Outbound real-time webhook helper for Intranet Kihap ("Kobe" AI).
 * Designed to be strictly fire-and-forget so it never blocks, slows down,
 * or crashes WhatsApp Baileys message send/receive in production.
 */

function unwrapMessageContent(rawMessage) {
  let msg = rawMessage;
  for (let i = 0; i < 4; i++) {
    if (!msg || typeof msg !== 'object') return null;
    if (msg.ephemeralMessage?.message) msg = msg.ephemeralMessage.message;
    else if (msg.viewOnceMessage?.message) msg = msg.viewOnceMessage.message;
    else if (msg.viewOnceMessageV2?.message) msg = msg.viewOnceMessageV2.message;
    else if (msg.viewOnceMessageV2Extension?.message) msg = msg.viewOnceMessageV2Extension.message;
    else if (msg.documentWithCaptionMessage?.message) msg = msg.documentWithCaptionMessage.message;
    else break;
  }
  return msg;
}

function extractRawExternalAdReply(msg) {
  if (!msg || typeof msg !== 'object') return null;
  const priorityKeys = [
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'audioMessage',
    'documentMessage',
    'buttonsResponseMessage',
    'templateButtonReplyMessage',
    'interactiveResponseMessage'
  ];
  for (const key of priorityKeys) {
    const candidate = msg[key]?.contextInfo?.externalAdReply;
    if (candidate && typeof candidate === 'object') return candidate;
  }
  for (const val of Object.values(msg)) {
    if (val && typeof val === 'object' && val.contextInfo?.externalAdReply && typeof val.contextInfo.externalAdReply === 'object') {
      return val.contextInfo.externalAdReply;
    }
  }
  return null;
}

function resolveMessageTypeAndText(msg) {
  if (!msg || typeof msg !== 'object') return null;

  if (typeof msg.conversation === 'string') {
    return { messageType: 'text', messageText: msg.conversation };
  }
  if (msg.extendedTextMessage) {
    return { messageType: 'text', messageText: msg.extendedTextMessage.text || '' };
  }
  if (msg.audioMessage) {
    return { messageType: 'audio', messageText: '' };
  }
  if (msg.imageMessage) {
    return { messageType: 'image', messageText: msg.imageMessage.caption || '' };
  }
  if (msg.videoMessage || msg.ptvMessage) {
    const v = msg.videoMessage || msg.ptvMessage;
    return { messageType: 'video', messageText: v.caption || '' };
  }
  if (msg.documentMessage) {
    return { messageType: 'document', messageText: msg.documentMessage.caption || '' };
  }
  if (msg.locationMessage || msg.liveLocationMessage) {
    return { messageType: 'location', messageText: '' };
  }
  if (msg.reactionMessage) {
    return { messageType: 'reaction', messageText: msg.reactionMessage.text || '' };
  }
  if (msg.buttonsResponseMessage) {
    return {
      messageType: 'text',
      messageText: msg.buttonsResponseMessage.selectedDisplayText || msg.buttonsResponseMessage.selectedButtonId || ''
    };
  }
  if (msg.templateButtonReplyMessage) {
    return {
      messageType: 'text',
      messageText: msg.templateButtonReplyMessage.selectedDisplayText || msg.templateButtonReplyMessage.selectedId || ''
    };
  }
  if (msg.listResponseMessage) {
    return {
      messageType: 'text',
      messageText: msg.listResponseMessage.title || msg.listResponseMessage.singleSelectReply?.selectedRowId || ''
    };
  }
  if (msg.interactiveResponseMessage) {
    return {
      messageType: 'text',
      messageText: msg.interactiveResponseMessage.body?.text || ''
    };
  }

  // Ignore protocol/system messages without supported user content
  return null;
}

function resolveContactPhone(remoteJid, pnJid = '') {
  const jid = String(remoteJid || '');
  if (jid.endsWith('@s.whatsapp.net')) {
    return jid.split('@')[0].replace(/\D/g, '');
  }
  const pn = String(pnJid || '');
  if (pn.endsWith('@s.whatsapp.net')) {
    return pn.split('@')[0].replace(/\D/g, '');
  }
  if (pn && !pn.includes('@lid')) {
    return pn.replace(/\D/g, '');
  }
  return '';
}

/**
 * Builds the exact JSON payload expected by Intranet Kihap centralMessageWebhook.
 * Returns null if the message should be skipped.
 */
function buildCentralWebhookPayload({ accountId, accountLabel, msg, pnJid = '' }) {
  const key = msg?.key;
  const messageId = key?.id;
  const remoteJid = key?.remoteJid;

  if (!messageId || !remoteJid) return null;
  if (remoteJid === 'status@broadcast') return null;

  const content = unwrapMessageContent(msg.message);
  if (!content) return null;

  const resolved = resolveMessageTypeAndText(content);
  if (!resolved) return null;

  const externalAdReply = extractRawExternalAdReply(content);
  const ctwaClid = externalAdReply ? (String(externalAdReply.ctwaClid || externalAdReply.ctwa_clid || '').trim() || null) : null;
  const metaAdId = externalAdReply ? (String(externalAdReply.sourceId || externalAdReply.source_id || '').trim() || null) : null;
  const metaHeadline = externalAdReply ? (String(externalAdReply.title || '').trim() || null) : null;

  return {
    channelId: String(accountId || ''),
    channelName: String(accountLabel || accountId || ''),
    chatId: String(remoteJid),
    contactName: String(msg.pushName || ''),
    contactPhone: resolveContactPhone(remoteJid, pnJid),
    messageId: String(messageId),
    messageType: resolved.messageType,
    messageText: resolved.messageText,
    isGroup: String(remoteJid).endsWith('@g.us'),
    fromMe: Boolean(key.fromMe),
    hasMetaAdCard: Boolean(externalAdReply),
    ctwaClid,
    metaAdId,
    metaHeadline,
    referral: externalAdReply || null
  };
}

/**
 * Fire-and-forget POST with 4s timeout and silent short warning on failure.
 * Never throws and never logs secrets.
 */
function dispatchCentralWebhook({ url, secret, payload, fetchImpl = fetch, logger = console }) {
  const targetUrl = String(url || '').trim();
  if (!targetUrl || !payload) return;

  const headers = { 'Content-Type': 'application/json' };
  const cleanSecret = String(secret || '').trim();
  if (cleanSecret) {
    headers['x-ai-webhook-secret'] = cleanSecret;
  }

  try {
    Promise.resolve(
      fetchImpl(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(4000)
      })
    )
      .then((res) => {
        if (res && !res.ok) {
          logger.warn(`[CentralWebhook] HTTP ${res.status} (${payload.channelId})`);
        }
      })
      .catch((err) => {
        logger.warn(`[CentralWebhook] falha envio (${payload.channelId}): ${err?.name || 'Error'}`);
      });
  } catch (err) {
    logger.warn(`[CentralWebhook] falha envio (${payload.channelId}): ${err?.name || 'Error'}`);
  }
}

module.exports = {
  buildCentralWebhookPayload,
  dispatchCentralWebhook,
  resolveContactPhone,
  resolveMessageTypeAndText
};
