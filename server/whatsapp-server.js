/**
 * Metrifique-se CRM - Multi-Instance WhatsApp Baileys Engine
 * Runs multiple concurrent WhatsApp Multi-Device WebSocket sessions isolated by tenant,
 * resolves @lid <-> phone numbers, syncs conversation history & contacts,
 * persists chat snapshots, and optionally forwards live events to the CRM webhook.
 */

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, downloadMediaMessage } = require('@whiskeysockets/baileys');
const pino = require('pino');
const QRCode = require('qrcode');
const { buildCentralWebhookPayload, dispatchCentralWebhook } = require('./central-webhook');

const PORT = Number(process.env.WHATSAPP_PORT) || 8006;
const DATA_DIR = process.env.WHATSAPP_DATA_DIR
  ? path.resolve(process.env.WHATSAPP_DATA_DIR)
  : path.join(__dirname, '..');
const DEFAULT_AUTH_DIR = path.join(DATA_DIR, '.whatsapp_auth');
const SESSIONS_ROOT = path.join(DATA_DIR, '.whatsapp_auth_sessions');
const CHATS_CACHE_DIR = path.join(DATA_DIR, '.whatsapp_chats');
const MEDIA_CACHE_DIR = path.join(DATA_DIR, '.whatsapp_media');
const API_KEY = (process.env.WHATSAPP_API_KEY || '').trim();
const WEBHOOK_URL = (process.env.WEBHOOK_URL || '').trim();
const CENTRAL_WEBHOOK_URL = (process.env.CENTRAL_WEBHOOK_URL || '').trim();
const AI_WEBHOOK_SECRET = (process.env.AI_WEBHOOK_SECRET || '').trim();
const ALLOWED_ORIGINS = (process.env.WHATSAPP_ALLOWED_ORIGINS || '*')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
const AUTO_START_DEFAULT = process.env.AUTO_START_DEFAULT !== 'false';

const MAX_CHATS_PER_INSTANCE = 250;
const MAX_GROUP_CHATS_PER_INSTANCE = 150;
const MAX_MESSAGES_PER_CHAT = 60;
const AVATAR_TTL_FOUND_MS = 6 * 60 * 60 * 1000;
const AVATAR_TTL_EMPTY_MS = 2 * 60 * 60 * 1000;
const AVATAR_MAX_CONCURRENCY = 4;
const AVATAR_PREFETCH_LIMIT = 30;
const GROUP_META_TTL_MS = 6 * 60 * 60 * 1000;
const GROUP_DETAIL_TTL_MS = 5 * 60 * 1000;
const MAX_MEDIA_BYTES = 15 * 1024 * 1024;
const MEDIA_RETENTION_MS = 10 * 24 * 60 * 60 * 1000;
const MAX_MEDIA_REFS_IN_MEM = 400;
const GROUPS_ALLOWED_TENANTS = new Set(
  (process.env.WHATSAPP_GROUPS_TENANTS || 'kihap-intranet')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
);

// Multi-instance registry keyed by sessionKey (`tenantId__accountId` or `accountId` for default tenant)
const instances = new Map();
const chatSaveTimers = new Map();
const avatarCache = new Map();
const avatarInFlight = new Map();
const avatarQueue = [];
let avatarActive = 0;
const groupMetaCache = new Map();
const groupMetaInFlight = new Map();
const groupDetailCache = new Map();
const groupDetailInFlight = new Map();

function getAvatarCacheKey(instKey, jid) {
  return `${instKey}::${jid}`;
}

function getCachedAvatar(instKey, jid) {
  if (!instKey || !jid) return { hit: false, url: null };
  const entry = avatarCache.get(getAvatarCacheKey(instKey, jid));
  if (!entry) return { hit: false, url: null };
  if (Date.now() > entry.expiresAt) {
    avatarCache.delete(getAvatarCacheKey(instKey, jid));
    return { hit: false, url: null };
  }
  return { hit: true, url: entry.url || null };
}

function setCachedAvatar(instKey, jid, url) {
  if (!instKey || !jid) return;
  const ttl = url ? AVATAR_TTL_FOUND_MS : AVATAR_TTL_EMPTY_MS;
  avatarCache.set(getAvatarCacheKey(instKey, jid), {
    url: url || null,
    expiresAt: Date.now() + ttl
  });
}

function clearInstanceAvatarCache(instKey) {
  const prefix = `${instKey}::`;
  for (const key of avatarCache.keys()) {
    if (key.startsWith(prefix)) {
      avatarCache.delete(key);
    }
  }
}

function runWithAvatarConcurrency(taskFn) {
  return new Promise((resolve, reject) => {
    const execute = async () => {
      avatarActive++;
      try {
        resolve(await taskFn());
      } catch (err) {
        reject(err);
      } finally {
        avatarActive--;
        const next = avatarQueue.shift();
        if (next) next();
      }
    };

    if (avatarActive < AVATAR_MAX_CONCURRENCY) {
      execute();
    } else {
      avatarQueue.push(execute);
    }
  });
}

async function fetchContactAvatar(inst, jid, pnJid = '') {
  if (!inst || !jid || isIgnoredJid(jid, inst.tenantId)) return null;

  const cached = getCachedAvatar(inst.key, jid);
  if (cached.hit) return cached.url;

  if (!inst.sock || inst.state.status !== 'connected') {
    return null;
  }

  const cacheKey = getAvatarCacheKey(inst.key, jid);
  if (avatarInFlight.has(cacheKey)) {
    return avatarInFlight.get(cacheKey);
  }

  const promise = runWithAvatarConcurrency(async () => {
    if (!inst.sock || inst.state.status !== 'connected') return null;

    const candidates = Array.from(new Set([pnJid, jid].filter(Boolean)));
    let resolvedUrl = null;

    for (const candidate of candidates) {
      for (const size of ['image', 'preview']) {
        try {
          const url = await inst.sock.profilePictureUrl(candidate, size);
          if (url && typeof url === 'string' && url.startsWith('http')) {
            resolvedUrl = url;
            break;
          }
        } catch (_) {
          // 401/404/item-not-found: contato sem foto ou com foto privada
        }
      }
      if (resolvedUrl) break;
    }

    setCachedAvatar(inst.key, jid, resolvedUrl);
    const chat = inst.chatsMap.get(jid);
    if (chat) {
      chat.avatar = resolvedUrl || null;
    }
    return resolvedUrl;
  }).finally(() => {
    avatarInFlight.delete(cacheKey);
  });

  avatarInFlight.set(cacheKey, promise);
  return promise;
}

function queueAvatarPrefetch(inst, chat) {
  if (!inst || !chat || !chat.jid || !inst.sock || inst.state.status !== 'connected') return;
  if (getCachedAvatar(inst.key, chat.jid).hit) return;
  fetchContactAvatar(inst, chat.jid, chat.pnJid || '').catch(() => {});
}

function sanitizeSegment(raw, fallback = 'default') {
  const cleaned = String(raw || fallback).replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned || fallback;
}

function normalizeTenantId(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed === 'default') return 'default';
  return sanitizeSegment(trimmed, 'default');
}

function makeSessionKey(tenantId = 'default', accountId = 'default') {
  const cleanTenant = normalizeTenantId(tenantId);
  const cleanAccount = sanitizeSegment(accountId, 'default');
  return cleanTenant === 'default' ? cleanAccount : `${cleanTenant}__${cleanAccount}`;
}

function parseSessionDirName(dirName) {
  const sepIndex = dirName.indexOf('__');
  if (sepIndex > 0) {
    return {
      tenantId: normalizeTenantId(dirName.slice(0, sepIndex)),
      accountId: sanitizeSegment(dirName.slice(sepIndex + 2), 'default')
    };
  }
  return {
    tenantId: 'default',
    accountId: sanitizeSegment(dirName, 'default')
  };
}

function getAuthDirForKey(sessionKey) {
  return sessionKey === 'default'
    ? DEFAULT_AUTH_DIR
    : path.join(SESSIONS_ROOT, sessionKey);
}

function getChatsCachePath(sessionKey) {
  return path.join(CHATS_CACHE_DIR, `${sessionKey}.json`);
}

function isGroupJid(jid) {
  return typeof jid === 'string' && jid.endsWith('@g.us');
}

function isGroupsEnabledForTenant(tenantId = 'default') {
  return GROUPS_ALLOWED_TENANTS.has('*') || GROUPS_ALLOWED_TENANTS.has(normalizeTenantId(tenantId));
}

function isIgnoredJid(jid, tenantId = 'default') {
  if (!jid || typeof jid !== 'string') return true;
  if (jid === 'status@broadcast') return true;
  if (jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) return true;
  if (jid.endsWith('@g.us')) return !isGroupsEnabledForTenant(tenantId);
  return false;
}

function getCachedGroupMeta(instKey, groupJid) {
  if (!instKey || !groupJid) return null;
  const entry = groupMetaCache.get(`${instKey}::${groupJid}`);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    groupMetaCache.delete(`${instKey}::${groupJid}`);
    return null;
  }
  return entry;
}

function setCachedGroupMeta(inst, groupJid, meta) {
  if (!inst || !groupJid || !meta) return null;
  const record = {
    subject: String(meta.subject || '').trim(),
    participantsCount: typeof meta.participantsCount === 'number'
      ? meta.participantsCount
      : (Array.isArray(meta.participants) ? meta.participants.length : null),
    expiresAt: Date.now() + GROUP_META_TTL_MS
  };
  groupMetaCache.set(`${inst.key}::${groupJid}`, record);
  const chat = inst.chatsMap.get(groupJid);
  if (chat) {
    applyGroupMetadataToChat(chat, record);
  }
  return record;
}

function clearInstanceGroupMetaCache(instKey) {
  const prefix = `${instKey}::`;
  for (const key of groupMetaCache.keys()) {
    if (key.startsWith(prefix)) {
      groupMetaCache.delete(key);
    }
  }
  for (const key of groupDetailCache.keys()) {
    if (key.startsWith(prefix)) {
      groupDetailCache.delete(key);
    }
  }
}

async function fetchGroupDetailWithParticipants(inst, groupJid) {
  if (!inst || !isGroupJid(groupJid) || !isGroupsEnabledForTenant(inst.tenantId)) return null;

  const cacheKey = `${inst.key}::${groupJid}`;
  const cached = groupDetailCache.get(cacheKey);
  if (cached && Date.now() <= cached.expiresAt) {
    return cached.data;
  }
  groupDetailCache.delete(cacheKey);

  if (!inst.sock || inst.state.status !== 'connected') return null;

  if (groupDetailInFlight.has(cacheKey)) {
    return groupDetailInFlight.get(cacheKey);
  }

  const promise = (async () => {
    const meta = await inst.sock.groupMetadata(groupJid);
    if (!meta) return null;

    setCachedGroupMeta(inst, groupJid, meta);
    const rawParticipants = Array.isArray(meta.participants) ? meta.participants : [];
    const participants = [];

    for (const p of rawParticipants) {
      const pJid = p?.id || '';
      if (!pJid) continue;

      const pnHint = p.phoneNumber || (pJid.endsWith('@s.whatsapp.net') ? pJid : '');
      const resolvedDigits = pnHint
        ? extractJidDigits(pnHint)
        : await resolvePhoneForJid(inst, pJid, p.lid || '');
      const formattedPhone = resolvedDigits ? `+${resolvedDigits}` : null;

      let resolvedName = getContactDisplayName(inst, pJid, resolvedDigits)
        || (p.notify ? String(p.notify).trim() : '')
        || (p.name ? String(p.name).trim() : '');
      if (!resolvedName && resolvedDigits) {
        const directChat = inst.chatsMap.get(`${resolvedDigits}@s.whatsapp.net`)
          || (p.lid ? inst.chatsMap.get(p.lid) : null);
        if (directChat?.name && !directChat.name.startsWith('+') && directChat.name !== 'Eu') {
          resolvedName = directChat.name;
        }
      }

      participants.push({
        jid: pJid,
        phone: formattedPhone,
        name: resolvedName || formattedPhone || extractJidDigits(pJid) || 'Participante',
        admin: p.admin || null
      });
    }

    const detail = {
      jid: groupJid,
      subject: String(meta.subject || '').trim(),
      description: String(meta.desc || ''),
      participantsCount: participants.length,
      participants
    };

    groupDetailCache.set(cacheKey, {
      data: detail,
      expiresAt: Date.now() + GROUP_DETAIL_TTL_MS
    });
    scheduleSaveChats(inst);
    return detail;
  })().finally(() => {
    groupDetailInFlight.delete(cacheKey);
  });

  groupDetailInFlight.set(cacheKey, promise);
  return promise;
}

function applyGroupMetadataToChat(chat, meta) {
  if (!chat || !meta) return;
  chat.is_group = true;
  chat.phone = '';
  if (meta.subject) {
    chat.name = meta.subject;
  } else if (!chat.name) {
    chat.name = 'Grupo WhatsApp';
  }
  if (typeof meta.participantsCount === 'number') {
    chat.participants_count = meta.participantsCount;
  }
}

async function fetchGroupMetadata(inst, groupJid) {
  if (!inst || !isGroupJid(groupJid) || !isGroupsEnabledForTenant(inst.tenantId)) return null;
  const cached = getCachedGroupMeta(inst.key, groupJid);
  if (cached) return cached;

  if (!inst.sock || inst.state.status !== 'connected') return null;

  const flightKey = `${inst.key}::${groupJid}`;
  if (groupMetaInFlight.has(flightKey)) {
    return groupMetaInFlight.get(flightKey);
  }

  const promise = (async () => {
    try {
      const meta = await inst.sock.groupMetadata(groupJid);
      if (meta) {
        const saved = setCachedGroupMeta(inst, groupJid, meta);
        scheduleSaveChats(inst);
        return saved;
      }
    } catch (_) {
      // Sem permissão ou grupo encerrado
    }
    return null;
  })().finally(() => {
    groupMetaInFlight.delete(flightKey);
  });

  groupMetaInFlight.set(flightKey, promise);
  return promise;
}

async function syncParticipatingGroups(inst) {
  if (!inst?.sock || inst.state.status !== 'connected' || !isGroupsEnabledForTenant(inst.tenantId)) return;
  try {
    const groupsObj = await inst.sock.groupFetchAllParticipating();
    const groups = Object.values(groupsObj || {});
    for (const g of groups) {
      if (!g?.id || !isGroupJid(g.id)) continue;
      const meta = setCachedGroupMeta(inst, g.id, g);
      const existing = inst.chatsMap.get(g.id);
      const tsMs = existing?.last_timestamp || toTimestampMs(g.creation);
      const bucket = findOrCreateChatBucket(inst, g.id, '', meta?.subject || g.subject || 'Grupo WhatsApp', tsMs);
      applyGroupMetadataToChat(bucket, meta);
    }
    saveCachedChatsNow(inst);
    console.log(`[Baileys:${inst.key}] Grupos sincronizados: ${groups.length}`);
  } catch (err) {
    console.warn(`[Baileys:${inst.key}] Falha ao sincronizar grupos:`, err.message);
  }
}

function extractJidDigits(jid) {
  if (!jid || typeof jid !== 'string') return '';
  return jid.split('@')[0].split(':')[0].replace(/\D/g, '');
}

function toTimestampMs(rawTs) {
  if (!rawTs) return Date.now();
  let num = rawTs;
  if (typeof rawTs === 'object' && typeof rawTs.toNumber === 'function') {
    num = rawTs.toNumber();
  } else if (typeof rawTs === 'object' && rawTs.low !== undefined) {
    num = Number(rawTs.low);
  } else {
    num = Number(rawTs);
  }
  if (!Number.isFinite(num) || num <= 0) return Date.now();
  return num < 1e12 ? num * 1000 : num;
}

function formatTimePTBR(tsMs) {
  const d = new Date(tsMs || Date.now());
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate();
  const timePart = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return timePart;
  const datePart = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  return `${datePart} ${timePart}`;
}

function unwrapMessageContent(raw) {
  let msg = raw;
  for (let i = 0; i < 4 && msg && typeof msg === 'object'; i++) {
    if (msg.ephemeralMessage?.message) msg = msg.ephemeralMessage.message;
    else if (msg.viewOnceMessage?.message) msg = msg.viewOnceMessage.message;
    else if (msg.viewOnceMessageV2?.message) msg = msg.viewOnceMessageV2.message;
    else if (msg.viewOnceMessageV2Extension?.message) msg = msg.viewOnceMessageV2Extension.message;
    else if (msg.documentWithCaptionMessage?.message) msg = msg.documentWithCaptionMessage.message;
    else if (msg.editedMessage?.message) msg = msg.editedMessage.message;
    else break;
  }
  return msg;
}

function extractMessageText(rawMessage) {
  const msg = unwrapMessageContent(rawMessage);
  if (!msg || typeof msg !== 'object') return '';

  if (typeof msg.conversation === 'string' && msg.conversation) return msg.conversation;
  if (msg.extendedTextMessage?.text) return msg.extendedTextMessage.text;
  if (msg.imageMessage) return msg.imageMessage.caption || '[Imagem]';
  if (msg.videoMessage) return msg.videoMessage.caption || '[Vídeo]';
  if (msg.audioMessage) return msg.audioMessage.ptt ? '[Áudio de voz]' : '[Áudio]';
  if (msg.ptvMessage) return '[Vídeo curto]';
  if (msg.documentMessage) {
    const fileName = msg.documentMessage.fileName || msg.documentMessage.title || '';
    return fileName ? `[Documento: ${fileName}]` : '[Documento]';
  }
  if (msg.stickerMessage) return '[Figurinha]';
  if (msg.contactMessage) return `[Contato: ${msg.contactMessage.displayName || 'WhatsApp'}]`;
  if (msg.contactsArrayMessage) return '[Contatos]';
  if (msg.locationMessage || msg.liveLocationMessage) return '[Localização]';
  if (msg.reactionMessage?.text) return `Reagiu com ${msg.reactionMessage.text}`;
  if (msg.pollCreationMessage?.name) return `[Enquete: ${msg.pollCreationMessage.name}]`;
  return '';
}

function defaultFileNameForMedia(mediaType, mimetype = '') {
  const mime = String(mimetype || '').toLowerCase();
  let ext = 'bin';
  if (mime.includes('jpeg') || mime.includes('jpg')) ext = 'jpg';
  else if (mime.includes('png')) ext = 'png';
  else if (mime.includes('webp')) ext = 'webp';
  else if (mime.includes('ogg')) ext = 'ogg';
  else if (mime.includes('mpeg') || mime.includes('mp3')) ext = 'mp3';
  else if (mime.includes('mp4')) ext = 'mp4';
  else if (mime.includes('pdf')) ext = 'pdf';
  return `${mediaType || 'media'}.${ext}`;
}

function extractMediaInfo(rawMessage) {
  const msg = unwrapMessageContent(rawMessage);
  if (!msg || typeof msg !== 'object') return null;

  if (msg.imageMessage) {
    const mimetype = msg.imageMessage.mimetype || 'image/jpeg';
    return {
      hasMedia: true,
      mediaType: 'image',
      mimetype,
      fileName: defaultFileNameForMedia('image', mimetype),
      caption: msg.imageMessage.caption || '',
      fileLength: Number(msg.imageMessage.fileLength || 0)
    };
  }
  if (msg.audioMessage) {
    const mimetype = msg.audioMessage.mimetype || 'audio/ogg; codecs=opus';
    return {
      hasMedia: true,
      mediaType: 'audio',
      mimetype,
      fileName: defaultFileNameForMedia('audio', mimetype),
      caption: '',
      fileLength: Number(msg.audioMessage.fileLength || 0)
    };
  }
  if (msg.videoMessage || msg.ptvMessage) {
    const v = msg.videoMessage || msg.ptvMessage;
    const mimetype = v.mimetype || 'video/mp4';
    return {
      hasMedia: true,
      mediaType: 'video',
      mimetype,
      fileName: defaultFileNameForMedia('video', mimetype),
      caption: v.caption || '',
      fileLength: Number(v.fileLength || 0)
    };
  }
  if (msg.documentMessage) {
    const doc = msg.documentMessage;
    const mimetype = doc.mimetype || 'application/octet-stream';
    return {
      hasMedia: true,
      mediaType: 'document',
      mimetype,
      fileName: doc.fileName || doc.title || defaultFileNameForMedia('document', mimetype),
      caption: doc.caption || '',
      fileLength: Number(doc.fileLength || 0)
    };
  }
  if (msg.stickerMessage) {
    const mimetype = msg.stickerMessage.mimetype || 'image/webp';
    return {
      hasMedia: true,
      mediaType: 'sticker',
      mimetype,
      fileName: defaultFileNameForMedia('sticker', mimetype),
      caption: '',
      fileLength: Number(msg.stickerMessage.fileLength || 0)
    };
  }
  return null;
}

function extractAdReferral(rawMessage) {
  const msg = unwrapMessageContent(rawMessage);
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

  let ad = null;
  for (const key of priorityKeys) {
    const candidate = msg[key]?.contextInfo?.externalAdReply;
    if (candidate && typeof candidate === 'object') {
      ad = candidate;
      break;
    }
  }

  if (!ad) {
    for (const val of Object.values(msg)) {
      if (val && typeof val === 'object' && val.contextInfo?.externalAdReply && typeof val.contextInfo.externalAdReply === 'object') {
        ad = val.contextInfo.externalAdReply;
        break;
      }
    }
  }

  if (!ad) return null;

  const ctwaClid = String(ad.ctwaClid || ad.ctwa_clid || '').trim() || null;
  const metaAdId = String(ad.sourceId || ad.source_id || '').trim() || null;
  const metaHeadline = String(ad.title || ad.body || '').trim() || null;
  const sourceUrl = String(ad.sourceUrl || ad.source_url || '').trim() || null;

  if (!ctwaClid && !metaAdId && !metaHeadline && !sourceUrl) {
    return null;
  }

  return {
    ctwaClid,
    metaAdId,
    metaHeadline,
    sourceUrl
  };
}

function sanitizeMediaFileKey(msgId) {
  return String(msgId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

function reviveBuffers(value) {
  if (!value || typeof value !== 'object') return value;
  if (value.type === 'Buffer' && Array.isArray(value.data)) {
    return Buffer.from(value.data);
  }
  if (Array.isArray(value)) {
    return value.map(reviveBuffers);
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = reviveBuffers(v);
  }
  return out;
}

function getInstanceMediaDir(instKey) {
  return path.join(MEDIA_CACHE_DIR, instKey);
}

function storeMediaEnvelope(inst, jid, msgId, rawMsg, mediaInfo) {
  if (!inst || !jid || !msgId || !rawMsg?.message || !mediaInfo) return;
  if (mediaInfo.fileLength && mediaInfo.fileLength > MAX_MEDIA_BYTES) return;

  const entry = {
    jid,
    meta: mediaInfo,
    msg: {
      key: rawMsg.key,
      message: rawMsg.message
    }
  };

  if (inst.mediaMessagesMap.size >= MAX_MEDIA_REFS_IN_MEM) {
    const oldestKey = inst.mediaMessagesMap.keys().next().value;
    if (oldestKey) inst.mediaMessagesMap.delete(oldestKey);
  }
  inst.mediaMessagesMap.set(msgId, entry);

  try {
    const dir = getInstanceMediaDir(inst.key);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const safeId = sanitizeMediaFileKey(msgId);
    const metaPath = path.join(dir, `${safeId}.meta.json`);
    if (!fs.existsSync(metaPath)) {
      fs.writeFileSync(metaPath, JSON.stringify(entry), 'utf8');
    }
  } catch (e) {
    console.warn(`[Media:${inst.key}] Erro ao salvar envelope de midia:`, e.message);
  }
}

async function getMediaBinary(inst, jid, msgId) {
  if (!inst || !jid || !msgId) return null;

  const dir = getInstanceMediaDir(inst.key);
  const safeId = sanitizeMediaFileKey(msgId);
  const binPath = path.join(dir, `${safeId}.bin`);
  const infoPath = path.join(dir, `${safeId}.info.json`);

  // 1. Verifica cache binário já descriptografado no disco
  try {
    if (fs.existsSync(binPath) && fs.existsSync(infoPath)) {
      const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
      if (info && info.jid === jid) {
        const buffer = fs.readFileSync(binPath);
        return {
          buffer,
          mimetype: info.mimetype || 'application/octet-stream',
          fileName: info.fileName || 'arquivo',
          mediaType: info.mediaType || 'document'
        };
      }
    }
  } catch (_) {}

  // 2. Recupera envelope WAMessage da memória ou do disco
  let entry = inst.mediaMessagesMap.get(msgId);
  if (!entry) {
    try {
      const metaPath = path.join(dir, `${safeId}.meta.json`);
      if (fs.existsSync(metaPath)) {
        entry = reviveBuffers(JSON.parse(fs.readFileSync(metaPath, 'utf8')));
        if (entry) {
          inst.mediaMessagesMap.set(msgId, entry);
        }
      }
    } catch (_) {}
  }

  if (!entry || entry.jid !== jid || !entry.msg?.message) {
    return null;
  }

  if (entry.meta?.fileLength && entry.meta.fileLength > MAX_MEDIA_BYTES) {
    return { tooLarge: true };
  }

  try {
    const buffer = await downloadMediaMessage(
      entry.msg,
      'buffer',
      {},
      {
        logger: pino({ level: 'silent' }),
        reuploadRequest: inst.sock?.updateMediaMessage
      }
    );

    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      return null;
    }
    if (buffer.length > MAX_MEDIA_BYTES) {
      return { tooLarge: true };
    }

    const info = {
      jid,
      mimetype: entry.meta?.mimetype || 'application/octet-stream',
      fileName: entry.meta?.fileName || 'arquivo',
      mediaType: entry.meta?.mediaType || 'document'
    };

    try {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(binPath, buffer);
      fs.writeFileSync(infoPath, JSON.stringify(info), 'utf8');
    } catch (_) {}

    return { buffer, ...info };
  } catch (err) {
    console.warn(`[Media:${inst.key}] Falha ao descriptografar midia ${msgId}:`, err.message);
    return null;
  }
}

function cleanupOldMediaFiles() {
  try {
    if (!fs.existsSync(MEDIA_CACHE_DIR)) return;
    const cutoff = Date.now() - MEDIA_RETENTION_MS;
    const dirs = fs.readdirSync(MEDIA_CACHE_DIR, { withFileTypes: true }).filter(d => d.isDirectory());
    for (const d of dirs) {
      const subDir = path.join(MEDIA_CACHE_DIR, d.name);
      const files = fs.readdirSync(subDir);
      for (const f of files) {
        const full = path.join(subDir, f);
        try {
          const st = fs.statSync(full);
          if (st.mtimeMs < cutoff) {
            fs.rmSync(full, { force: true });
          }
        } catch (_) {}
      }
    }
  } catch (_) {}
}

function loadLidMappingsFromAuthDir(inst) {
  inst.lidToPnMap.clear();
  inst.pnToLidMap.clear();

  try {
    if (!fs.existsSync(inst.authDir)) return;
    const files = fs.readdirSync(inst.authDir);
    for (const file of files) {
      if (!file.startsWith('lid-mapping-') || !file.endsWith('.json')) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(inst.authDir, file), 'utf8'));
        const val = String(raw || '').replace(/\D/g, '');
        if (!val) continue;

        if (file.endsWith('_reverse.json')) {
          const lidDigits = file.slice('lid-mapping-'.length, -'_reverse.json'.length).replace(/\D/g, '');
          if (lidDigits) {
            inst.lidToPnMap.set(lidDigits, val);
            inst.pnToLidMap.set(val, lidDigits);
          }
        } else {
          const pnDigits = file.slice('lid-mapping-'.length, -'.json'.length).replace(/\D/g, '');
          if (pnDigits) {
            inst.pnToLidMap.set(pnDigits, val);
            inst.lidToPnMap.set(val, pnDigits);
          }
        }
      } catch (_) {}
    }
  } catch (e) {
    console.warn(`[WhatsApp:${inst.key}] Erro ao carregar mapeamentos LID:`, e.message);
  }
}

function recordLidPnPair(inst, lidDigits, pnDigits) {
  const cleanLid = String(lidDigits || '').replace(/\D/g, '');
  const cleanPn = String(pnDigits || '').replace(/\D/g, '');
  if (!cleanLid || !cleanPn) return;
  inst.lidToPnMap.set(cleanLid, cleanPn);
  inst.pnToLidMap.set(cleanPn, cleanLid);
}

async function resolvePhoneForJid(inst, jid, remoteJidAlt = '') {
  if (!jid || typeof jid !== 'string') return '';

  if (remoteJidAlt && remoteJidAlt.endsWith('@s.whatsapp.net')) {
    const pn = extractJidDigits(remoteJidAlt);
    if (pn && jid.endsWith('@lid')) {
      recordLidPnPair(inst, extractJidDigits(jid), pn);
    }
    return pn;
  }

  if (jid.endsWith('@s.whatsapp.net')) {
    return extractJidDigits(jid);
  }

  if (jid.endsWith('@lid')) {
    const lidDigits = extractJidDigits(jid);
    if (!lidDigits) return '';

    const memPn = inst.lidToPnMap.get(lidDigits);
    if (memPn) return memPn;

    try {
      const reverseFile = path.join(inst.authDir, `lid-mapping-${lidDigits}_reverse.json`);
      if (fs.existsSync(reverseFile)) {
        const pnFromFile = String(JSON.parse(fs.readFileSync(reverseFile, 'utf8')) || '').replace(/\D/g, '');
        if (pnFromFile) {
          recordLidPnPair(inst, lidDigits, pnFromFile);
          return pnFromFile;
        }
      }
    } catch (_) {}

    if (inst.sock?.signalRepository?.lidMapping?.getPNForLID) {
      try {
        const mapped = await inst.sock.signalRepository.lidMapping.getPNForLID(jid);
        const pn = extractJidDigits(String(mapped || ''));
        if (pn) {
          recordLidPnPair(inst, lidDigits, pn);
          return pn;
        }
      } catch (_) {}
    }
  }

  return '';
}

function getContactDisplayName(inst, jid, phone = '') {
  const keys = [jid];
  if (phone) keys.push(`${phone}@s.whatsapp.net`);
  const lid = phone ? inst.pnToLidMap.get(phone) : '';
  if (lid) keys.push(`${lid}@lid`);

  for (const k of keys) {
    if (k && inst.contactsMap.has(k)) {
      const name = inst.contactsMap.get(k);
      if (name) return name;
    }
  }
  return '';
}

function healChatWithMappings(inst, chat) {
  if (!chat) return;
  if (chat.jid && chat.jid.endsWith('@lid')) {
    const lidDigits = extractJidDigits(chat.jid);
    chat.lidJid = chat.jid;
    const pn = inst.lidToPnMap.get(lidDigits);
    if (pn) {
      chat.phone = `+${pn}`;
      chat.pnJid = `${pn}@s.whatsapp.net`;
    } else if (chat.phone && extractJidDigits(chat.phone) === lidDigits) {
      // Remove falso telefone composto pelos dígitos internos do @lid
      chat.phone = '';
    }
  } else if (chat.jid && chat.jid.endsWith('@s.whatsapp.net')) {
    const pn = extractJidDigits(chat.jid);
    chat.pnJid = chat.jid;
    chat.phone = pn ? `+${pn}` : chat.phone;
    const lid = pn ? inst.pnToLidMap.get(pn) : '';
    if (lid) chat.lidJid = `${lid}@lid`;
  }

  const pnDigits = chat.phone ? chat.phone.replace(/\D/g, '') : '';
  const contactName = getContactDisplayName(inst, chat.jid, pnDigits);
  if (contactName && (!chat.name || chat.name === 'Eu' || chat.name.startsWith('+') || chat.name.startsWith('Contato'))) {
    chat.name = contactName;
  }
}

function loadCachedChats(inst) {
  const chatsMap = new Map();
  try {
    const cacheFile = getChatsCachePath(inst.key);
    if (!fs.existsSync(cacheFile)) return chatsMap;
    const raw = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    if (!Array.isArray(raw)) return chatsMap;

    const lidDigitsSet = new Set();
    raw.forEach(c => {
      if (c?.jid && c.jid.endsWith('@lid')) {
        lidDigitsSet.add(extractJidDigits(c.jid));
      }
    });

    raw.forEach(chat => {
      if (!chat || !chat.jid || isIgnoredJid(chat.jid, inst.tenantId)) return;
      // Remove duplicata falsa antiga `<lid>@s.whatsapp.net`
      if (chat.jid.endsWith('@s.whatsapp.net') && lidDigitsSet.has(extractJidDigits(chat.jid))) {
        return;
      }
      if (isGroupJid(chat.jid)) {
        chat.is_group = true;
        chat.phone = '';
      } else {
        chat.is_group = false;
        healChatWithMappings(inst, chat);
      }
      chat.avatar = null;
      if (!Array.isArray(chat.messages)) chat.messages = [];
      chatsMap.set(chat.jid, chat);
    });
  } catch (e) {
    console.warn(`[WhatsApp:${inst.key}] Nao foi possivel carregar cache de conversas:`, e.message);
  }
  return chatsMap;
}

function trimInstanceChats(inst) {
  if (inst.chatsMap.size <= MAX_CHATS_PER_INSTANCE + MAX_GROUP_CHATS_PER_INSTANCE) return;
  const direct = [];
  const groups = [];
  for (const chat of inst.chatsMap.values()) {
    if (isGroupJid(chat.jid)) groups.push(chat);
    else direct.push(chat);
  }
  direct.sort((a, b) => (b.last_timestamp || 0) - (a.last_timestamp || 0));
  groups.sort((a, b) => (b.last_timestamp || 0) - (a.last_timestamp || 0));

  const kept = [
    ...direct.slice(0, MAX_CHATS_PER_INSTANCE),
    ...groups.slice(0, MAX_GROUP_CHATS_PER_INSTANCE)
  ];
  inst.chatsMap.clear();
  for (const chat of kept) {
    inst.chatsMap.set(chat.jid, chat);
  }
}

function saveCachedChatsNow(inst) {
  try {
    trimInstanceChats(inst);
    if (!fs.existsSync(CHATS_CACHE_DIR)) {
      fs.mkdirSync(CHATS_CACHE_DIR, { recursive: true });
    }
    const serialized = Array.from(inst.chatsMap.values())
      .sort((a, b) => (b.last_timestamp || 0) - (a.last_timestamp || 0));
    fs.writeFileSync(getChatsCachePath(inst.key), JSON.stringify(serialized), 'utf8');
  } catch (e) {
    console.warn(`[WhatsApp:${inst.key}] Erro ao salvar cache de conversas:`, e.message);
  }
}

function scheduleSaveChats(inst) {
  if (chatSaveTimers.has(inst.key)) {
    clearTimeout(chatSaveTimers.get(inst.key));
  }
  const timer = setTimeout(() => {
    chatSaveTimers.delete(inst.key);
    saveCachedChatsNow(inst);
  }, 600);
  chatSaveTimers.set(inst.key, timer);
}

function removeCachedChats(sessionKey) {
  if (chatSaveTimers.has(sessionKey)) {
    clearTimeout(chatSaveTimers.get(sessionKey));
    chatSaveTimers.delete(sessionKey);
  }
  try {
    fs.rmSync(getChatsCachePath(sessionKey), { force: true });
  } catch (e) {}
}

function createInitialState(accountId, label, tenantId = 'default') {
  return {
    accountId,
    tenantId,
    label: label || (accountId === 'default' ? 'WhatsApp Principal' : accountId),
    status: 'disconnected',
    qr: null,
    qrRaw: null,
    pairingCode: null,
    user: null,
    lastError: null,
    updatedAt: new Date().toISOString()
  };
}

function getOrCreateInstance(rawAccountId = 'default', label = '', rawTenantId = 'default') {
  const tenantId = normalizeTenantId(rawTenantId);
  const accountId = sanitizeSegment(rawAccountId, 'default');
  const sessionKey = makeSessionKey(tenantId, accountId);

  let inst = instances.get(sessionKey);
  if (!inst) {
    inst = {
      key: sessionKey,
      id: accountId,
      accountId,
      tenantId,
      label: label || (accountId === 'default' ? 'WhatsApp Principal' : accountId),
      authDir: getAuthDirForKey(sessionKey),
      sock: null,
      starting: false,
      reconnectTimer: null,
      reconnectAttempts: 0,
      pendingPairing: null,
      pairingWaiters: [],
      state: createInitialState(accountId, label, tenantId),
      lidToPnMap: new Map(),
      pnToLidMap: new Map(),
      contactsMap: new Map(),
      chatsMap: new Map(),
      mediaMessagesMap: new Map()
    };
    loadLidMappingsFromAuthDir(inst);
    inst.chatsMap = loadCachedChats(inst);
    instances.set(sessionKey, inst);
  } else if (label && label.trim()) {
    inst.label = label.trim();
    inst.state.label = inst.label;
  }
  return inst;
}

function serializeAccountSummary(inst) {
  return {
    id: inst.accountId,
    tenantId: inst.tenantId,
    sessionKey: inst.key,
    label: inst.label,
    status: inst.state.status,
    qr: inst.state.qr,
    pairingCode: inst.state.pairingCode || null,
    user: inst.state.user,
    lastError: inst.state.lastError,
    updatedAt: inst.state.updatedAt,
    chatsCount: inst.chatsMap.size
  };
}

function formatPairingCode(rawCode) {
  if (!rawCode) return null;
  const clean = String(rawCode).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length === 8) return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  return String(rawCode).trim() || null;
}

function resolvePairingWaiters(inst, err, code) {
  if (!inst || !Array.isArray(inst.pairingWaiters) || inst.pairingWaiters.length === 0) return;
  const waiters = inst.pairingWaiters.splice(0, inst.pairingWaiters.length);
  waiters.forEach(w => {
    clearTimeout(w.timer);
    if (err) w.reject(err);
    else w.resolve(code);
  });
}

async function requestPairingCodeForInstance(inst, phoneDigits) {
  if (!inst?.sock || typeof inst.sock.requestPairingCode !== 'function') {
    throw new Error('Socket WhatsApp indisponivel para gerar codigo de pareamento.');
  }
  if (inst.state.status === 'connected' || inst.sock.user) {
    return null;
  }
  const rawCode = await inst.sock.requestPairingCode(phoneDigits);
  const formatted = formatPairingCode(rawCode);
  inst.state.pairingCode = formatted;
  inst.state.lastError = null;
  inst.state.updatedAt = new Date().toISOString();
  console.log(`[Baileys:${inst.key}] Pairing code gerado para +${phoneDigits}: ${formatted}`);
  return formatted;
}

function waitForPairingCode(inst, phoneDigits, timeoutMs = 8500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      inst.pairingWaiters = (inst.pairingWaiters || []).filter(w => w.timer !== timer);
      reject(new Error('Tempo esgotado ao gerar o codigo de pareamento. Tente novamente.'));
    }, timeoutMs);
    inst.pairingWaiters = inst.pairingWaiters || [];
    inst.pairingWaiters.push({ resolve, reject, timer });
  });
}

function extractToken(req) {
  const apiKeyHeader = req.headers['apikey'] || req.headers['x-api-key'];
  if (apiKeyHeader) return String(apiKeyHeader).trim();

  const authHeader = req.headers['authorization'];
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, '').trim();
  }
  return '';
}

function isAuthorized(req) {
  if (!API_KEY) return true;
  const provided = extractToken(req);
  if (!provided) return false;

  const expectedBuf = Buffer.from(API_KEY, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function applyCorsHeaders(req, res) {
  const requestOrigin = req.headers.origin;
  if (ALLOWED_ORIGINS.includes('*')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (requestOrigin && ALLOWED_ORIGINS.includes(requestOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    res.setHeader('Vary', 'Origin');
  } else if (ALLOWED_ORIGINS.length > 0) {
    res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGINS[0]);
    res.setHeader('Vary', 'Origin');
  }

  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, apikey, x-api-key, x-tenant-id');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

async function forwardWebhookEvent(inst, msgData) {
  if (!WEBHOOK_URL) return;
  try {
    await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'messages.upsert',
        instance: inst.accountId,
        tenant_id: inst.tenantId,
        data: msgData
      }),
      signal: AbortSignal.timeout(5000)
    });
  } catch (err) {
    console.warn(`[Webhook:${inst.key}] Falha ao notificar CRM:`, err.message);
  }
}

function ingestContact(inst, contact) {
  if (!contact) return;
  const displayName = (contact.name || contact.notify || contact.verifiedName || '').trim();
  const id = contact.id || '';
  const lid = contact.lid || (id.endsWith('@lid') ? id : '');
  const pnRaw = contact.phoneNumber || (id.endsWith('@s.whatsapp.net') ? id : '');
  const pnDigits = pnRaw ? extractJidDigits(pnRaw) : '';
  const lidDigits = lid ? extractJidDigits(lid) : '';

  if (lidDigits && pnDigits) {
    recordLidPnPair(inst, lidDigits, pnDigits);
  }

  if (displayName) {
    if (id) inst.contactsMap.set(id, displayName);
    if (lid) inst.contactsMap.set(lid, displayName);
    if (pnDigits) inst.contactsMap.set(`${pnDigits}@s.whatsapp.net`, displayName);
  }

  for (const chat of inst.chatsMap.values()) {
    const chatDigits = extractJidDigits(chat.jid);
    if (chat.jid === id || chat.jid === lid || (pnDigits && (chat.pnJid === `${pnDigits}@s.whatsapp.net` || chatDigits === lidDigits))) {
      healChatWithMappings(inst, chat);
    }
  }
}

function findOrCreateChatBucket(inst, jid, resolvedPhone = '', fallbackName = '', tsMs = Date.now()) {
  if (isGroupJid(jid)) {
    const digits = extractJidDigits(jid);
    const meta = getCachedGroupMeta(inst.key, jid);
    let chat = inst.chatsMap.get(jid);
    if (!chat) {
      chat = {
        id: inst.accountId === 'default' ? `chat-group-${digits}` : `chat-${inst.accountId}-group-${digits}`,
        account_id: inst.accountId,
        tenant_id: inst.tenantId,
        jid,
        is_group: true,
        phone: '',
        name: meta?.subject || fallbackName || 'Grupo WhatsApp',
        ...(typeof meta?.participantsCount === 'number' ? { participants_count: meta.participantsCount } : {}),
        avatar: getCachedAvatar(inst.key, jid).url,
        last_message: '',
        last_message_time: formatTimePTBR(tsMs),
        last_timestamp: tsMs,
        unread_count: 0,
        messages: []
      };
      inst.chatsMap.set(jid, chat);
    } else {
      chat.is_group = true;
      chat.phone = '';
      if (meta?.subject) {
        chat.name = meta.subject;
      } else if (fallbackName && (!chat.name || chat.name === 'Grupo WhatsApp')) {
        chat.name = fallbackName;
      }
      if (typeof meta?.participantsCount === 'number') {
        chat.participants_count = meta.participantsCount;
      }
    }
    return chat;
  }

  const digits = extractJidDigits(jid);
  const lidJid = jid.endsWith('@lid')
    ? jid
    : (resolvedPhone && inst.pnToLidMap.get(resolvedPhone) ? `${inst.pnToLidMap.get(resolvedPhone)}@lid` : '');
  const pnJid = resolvedPhone
    ? `${resolvedPhone}@s.whatsapp.net`
    : (jid.endsWith('@s.whatsapp.net') ? jid : '');

  let chat = inst.chatsMap.get(jid)
    || (lidJid && inst.chatsMap.get(lidJid))
    || (pnJid && inst.chatsMap.get(pnJid));

  // Evita duplicata caso já exista conversa pelo mesmo número
  if (!chat && resolvedPhone) {
    for (const candidate of inst.chatsMap.values()) {
      const candidatePhone = (candidate.phone || '').replace(/\D/g, '');
      if (candidatePhone && candidatePhone.slice(-10) === resolvedPhone.slice(-10)) {
        chat = candidate;
        break;
      }
    }
  }

  if (!chat) {
    const slug = resolvedPhone || digits || Date.now();
    chat = {
      id: inst.accountId === 'default' ? `chat-${slug}` : `chat-${inst.accountId}-${slug}`,
      account_id: inst.accountId,
      tenant_id: inst.tenantId,
      jid,
      is_group: false,
      lidJid: lidJid || undefined,
      pnJid: pnJid || undefined,
      phone: resolvedPhone ? `+${resolvedPhone}` : '',
      name: fallbackName || (resolvedPhone ? `+${resolvedPhone}` : 'Contato WhatsApp'),
      avatar: getCachedAvatar(inst.key, jid).url,
      last_message: '',
      last_message_time: formatTimePTBR(tsMs),
      last_timestamp: tsMs,
      unread_count: 0,
      messages: []
    };
    inst.chatsMap.set(jid, chat);
  } else {
    if (resolvedPhone) {
      chat.phone = `+${resolvedPhone}`;
      chat.pnJid = `${resolvedPhone}@s.whatsapp.net`;
    }
    if (lidJid) chat.lidJid = lidJid;
    if (fallbackName && (!chat.name || chat.name === 'Eu' || chat.name.startsWith('+') || chat.name === 'Contato WhatsApp')) {
      chat.name = fallbackName;
    }
  }

  healChatWithMappings(inst, chat);
  return chat;
}

async function upsertMessageIntoChat(inst, m, { fromHistory = false } = {}) {
  const key = m?.key;
  if (!key || !key.remoteJid) return false;
  const jid = key.remoteJid;
  if (isIgnoredJid(jid, inst.tenantId)) return false;

  const rawText = extractMessageText(m.message);
  const mediaInfo = extractMediaInfo(m.message);
  const adReferral = extractAdReferral(m.message);
  const text = rawText || (mediaInfo ? '[Mídia]' : '');
  if (!text) return false;

  const tsMs = toTimestampMs(m.messageTimestamp);
  const isMe = key.fromMe === true;
  const groupMsg = isGroupJid(jid);

  let chat = null;
  let senderName = 'Atendente';
  let resolvedPhone = '';

  if (groupMsg) {
    const meta = getCachedGroupMeta(inst.key, jid);
    chat = findOrCreateChatBucket(inst, jid, '', meta?.subject || '', tsMs);
    if (!meta) {
      fetchGroupMetadata(inst, jid).catch(() => {});
    }

    if (!isMe) {
      const participantJid = key.participant || '';
      const participantAlt = key.participantAlt || '';
      const contactName = getContactDisplayName(inst, participantJid) || getContactDisplayName(inst, participantAlt);
      let participantPhone = '';
      if (!m.pushName && !contactName && participantJid) {
        participantPhone = await resolvePhoneForJid(inst, participantJid, participantAlt);
      }
      senderName = m.pushName || contactName || (participantPhone ? `+${participantPhone}` : '') || 'Participante';
    }
  } else {
    resolvedPhone = await resolvePhoneForJid(inst, jid, key.remoteJidAlt || '');
    const contactName = getContactDisplayName(inst, jid, resolvedPhone);
    const pushName = contactName || (!isMe && m.pushName ? m.pushName : '') || (resolvedPhone ? `+${resolvedPhone}` : 'Contato WhatsApp');
    chat = findOrCreateChatBucket(inst, jid, resolvedPhone, pushName, tsMs);
    senderName = isMe ? 'Atendente' : chat.name;
  }

  const msgId = key.id || `msg-${tsMs}-${Math.random().toString(36).slice(2, 6)}`;

  if (!Array.isArray(chat.messages)) chat.messages = [];
  if (chat.messages.some(existing => existing.id === msgId)) {
    return false;
  }

  if (adReferral && !isMe) {
    if (!chat.referral) {
      chat.referral = { ...adReferral };
    } else {
      if (!chat.referral.ctwaClid && adReferral.ctwaClid) chat.referral.ctwaClid = adReferral.ctwaClid;
      if (!chat.referral.metaAdId && adReferral.metaAdId) chat.referral.metaAdId = adReferral.metaAdId;
      if (!chat.referral.metaHeadline && adReferral.metaHeadline) chat.referral.metaHeadline = adReferral.metaHeadline;
      if (!chat.referral.sourceUrl && adReferral.sourceUrl) chat.referral.sourceUrl = adReferral.sourceUrl;
    }
  }

  chat.messages.push({
    id: msgId,
    from_me: isMe,
    text,
    time: formatTimePTBR(tsMs),
    timestamp: tsMs,
    status: isMe ? 'delivered' : 'read',
    sender_name: senderName,
    ...(groupMsg && key.participant ? { sender_jid: key.participant } : {}),
    ...(mediaInfo ? {
      hasMedia: true,
      mediaType: mediaInfo.mediaType,
      mimetype: mediaInfo.mimetype,
      fileName: mediaInfo.fileName,
      caption: mediaInfo.caption
    } : {}),
    ...(adReferral ? { referral: adReferral } : {})
  });

  if (mediaInfo && (!fromHistory || (Date.now() - tsMs) <= MEDIA_RETENTION_MS)) {
    storeMediaEnvelope(inst, jid, msgId, m, mediaInfo);
  }

  chat.messages.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  if (chat.messages.length > MAX_MESSAGES_PER_CHAT) {
    chat.messages = chat.messages.slice(-MAX_MESSAGES_PER_CHAT);
  }

  const latestMsg = chat.messages[chat.messages.length - 1];
  if (latestMsg && (latestMsg.timestamp || tsMs) >= (chat.last_timestamp || 0)) {
    chat.last_message = latestMsg.text;
    chat.last_message_time = latestMsg.time;
    chat.last_timestamp = latestMsg.timestamp || tsMs;
  }

  if (!fromHistory && !isMe) {
    chat.unread_count = (chat.unread_count || 0) + 1;
  }

  if (!isMe && key.id && tsMs >= (chat.last_incoming_timestamp || 0)) {
    chat.last_incoming_timestamp = tsMs;
    chat.last_incoming_key = {
      remoteJid: key.remoteJid,
      id: key.id,
      fromMe: false,
      ...(key.participant ? { participant: key.participant } : {})
    };
  }

  if (!fromHistory) {
    queueAvatarPrefetch(inst, chat);
    if (!groupMsg) {
      forwardWebhookEvent(inst, {
        ...m,
        resolvedPhone: resolvedPhone || undefined,
        ...(adReferral ? { referral: adReferral } : {})
      });
    }
  }

  return true;
}

async function startWhatsApp(rawAccountId = 'default', label = '', rawTenantId = 'default') {
  const inst = getOrCreateInstance(rawAccountId, label, rawTenantId);
  if ((inst.sock && inst.state.status === 'connected') || inst.starting) {
    return inst;
  }

  if (inst.reconnectTimer) {
    clearTimeout(inst.reconnectTimer);
    inst.reconnectTimer = null;
  }

  inst.starting = true;
  inst.state.status = 'connecting';
  inst.state.lastError = null;
  inst.state.updatedAt = new Date().toISOString();

  if (!fs.existsSync(inst.authDir)) {
    fs.mkdirSync(inst.authDir, { recursive: true });
  }
  loadLidMappingsFromAuthDir(inst);

  try {
    const { state, saveCreds } = await useMultiFileAuthState(inst.authDir);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: [2, 3000, 1015901307] }));

      if (state.creds && state.creds.me) {
      const me = state.creds.me;
      const phone = (me.id || '').split(':')[0] || (me.id || '').split('@')[0];
      inst.state.status = 'connected';
      inst.state.qr = null;
      inst.state.qrRaw = null;
      inst.state.pairingCode = null;
      inst.pendingPairing = null;
      inst.state.user = {
        id: me.id,
        phone: `+${phone}`,
        name: me.name || inst.label || 'WhatsApp Conectado'
      };
      console.log(`[Baileys:${inst.key}] Sessao autenticada carregada: +${phone} (${inst.state.user.name})`);
    }

    const sock = makeWASocket({
      version,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      auth: state,
      browser: ['Metrifique-se CRM', 'Chrome', '120.0.0.0'],
      syncFullHistory: true
    });

    inst.sock = sock;
    inst.starting = false;

    sock.ev.on('creds.update', async () => {
      await saveCreds();
      loadLidMappingsFromAuthDir(inst);
    });

    sock.ev.on('contacts.upsert', (contacts) => {
      if (!Array.isArray(contacts)) return;
      contacts.forEach(c => ingestContact(inst, c));
      scheduleSaveChats(inst);
    });

    sock.ev.on('contacts.update', (contacts) => {
      if (!Array.isArray(contacts)) return;
      contacts.forEach(c => ingestContact(inst, c));
      scheduleSaveChats(inst);
    });

    sock.ev.on('chats.upsert', async (chats) => {
      if (!Array.isArray(chats)) return;
      let touched = false;
      for (const ch of chats) {
        if (!ch?.id || isIgnoredJid(ch.id, inst.tenantId)) continue;
        const tsMs = toTimestampMs(ch.conversationTimestamp);
        if (isGroupJid(ch.id)) {
          const meta = getCachedGroupMeta(inst.key, ch.id);
          const bucket = findOrCreateChatBucket(inst, ch.id, '', meta?.subject || ch.name || 'Grupo WhatsApp', tsMs);
          if (!meta) fetchGroupMetadata(inst, ch.id).catch(() => {});
          if (typeof ch.unreadCount === 'number' && ch.unreadCount > (bucket.unread_count || 0)) {
            bucket.unread_count = ch.unreadCount;
          }
        } else {
          const resolvedPhone = await resolvePhoneForJid(inst, ch.id);
          const name = ch.name || getContactDisplayName(inst, ch.id, resolvedPhone);
          const bucket = findOrCreateChatBucket(inst, ch.id, resolvedPhone, name, tsMs);
          if (typeof ch.unreadCount === 'number' && ch.unreadCount > (bucket.unread_count || 0)) {
            bucket.unread_count = ch.unreadCount;
          }
        }
        touched = true;
      }
      if (touched) scheduleSaveChats(inst);
    });

    sock.ev.on('groups.upsert', (groups) => {
      if (!isGroupsEnabledForTenant(inst.tenantId) || !Array.isArray(groups)) return;
      groups.forEach(g => {
        if (!g?.id || !isGroupJid(g.id)) return;
        const meta = setCachedGroupMeta(inst, g.id, g);
        const bucket = findOrCreateChatBucket(inst, g.id, '', meta?.subject || g.subject || 'Grupo WhatsApp', toTimestampMs(g.creation));
        applyGroupMetadataToChat(bucket, meta);
      });
      scheduleSaveChats(inst);
    });

    sock.ev.on('groups.update', (updates) => {
      if (!isGroupsEnabledForTenant(inst.tenantId) || !Array.isArray(updates)) return;
      updates.forEach(u => {
        if (!u?.id || !isGroupJid(u.id)) return;
        const existingMeta = getCachedGroupMeta(inst.key, u.id);
        const merged = {
          subject: u.subject || existingMeta?.subject || '',
          participantsCount: typeof u.size === 'number' ? u.size : existingMeta?.participantsCount ?? null
        };
        const saved = setCachedGroupMeta(inst, u.id, merged);
        const chat = inst.chatsMap.get(u.id);
        if (chat && saved) applyGroupMetadataToChat(chat, saved);
      });
      scheduleSaveChats(inst);
    });

    sock.ev.on('messaging-history.set', async ({ chats, contacts, messages }) => {
      console.log(`[Baileys:${inst.key}] Historico recebido: ${contacts?.length || 0} contatos, ${chats?.length || 0} chats, ${messages?.length || 0} mensagens`);

      if (Array.isArray(contacts)) {
        contacts.forEach(c => ingestContact(inst, c));
      }

      if (Array.isArray(chats)) {
        for (const ch of chats) {
          if (!ch?.id || isIgnoredJid(ch.id, inst.tenantId)) continue;
          const tsMs = toTimestampMs(ch.conversationTimestamp);
          if (isGroupJid(ch.id)) {
            const meta = getCachedGroupMeta(inst.key, ch.id);
            const bucket = findOrCreateChatBucket(inst, ch.id, '', meta?.subject || ch.name || 'Grupo WhatsApp', tsMs);
            if (!meta) fetchGroupMetadata(inst, ch.id).catch(() => {});
            if (typeof ch.unreadCount === 'number') {
              bucket.unread_count = Math.max(bucket.unread_count || 0, ch.unreadCount);
            }
          } else {
            const resolvedPhone = await resolvePhoneForJid(inst, ch.id);
            const name = ch.name || getContactDisplayName(inst, ch.id, resolvedPhone);
            const bucket = findOrCreateChatBucket(inst, ch.id, resolvedPhone, name, tsMs);
            if (typeof ch.unreadCount === 'number') {
              bucket.unread_count = Math.max(bucket.unread_count || 0, ch.unreadCount);
            }
          }
        }
      }

      if (Array.isArray(messages) && messages.length > 0) {
        const sortedMsgs = [...messages].sort((a, b) => toTimestampMs(a.messageTimestamp) - toTimestampMs(b.messageTimestamp));
        for (const m of sortedMsgs) {
          await upsertMessageIntoChat(inst, m, { fromHistory: true });
        }
      }

      loadLidMappingsFromAuthDir(inst);
      for (const chat of inst.chatsMap.values()) {
        healChatWithMappings(inst, chat);
      }
      saveCachedChatsNow(inst);
    });

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (sock.user || state.creds?.me) {
        const me = sock.user || state.creds?.me;
        const phone = (me.id || '').split(':')[0] || (me.id || '').split('@')[0];
        inst.state.status = 'connected';
        inst.state.qr = null;
        inst.state.qrRaw = null;
        inst.state.pairingCode = null;
        inst.pendingPairing = null;
        inst.state.user = {
          id: me.id,
          phone: `+${phone}`,
          name: me.name || inst.label || 'WhatsApp Conectado'
        };
        inst.state.updatedAt = new Date().toISOString();
      }

      if (qr && !state.creds?.me && !sock.user) {
        inst.state.status = 'qrcode';
        inst.state.qrRaw = qr;
        try {
          inst.state.qr = await QRCode.toDataURL(qr, {
            width: 280,
            margin: 2,
            color: {
              dark: '#09090B',
              light: '#FFFFFF'
            }
          });
        } catch (err) {
          console.error(`[Baileys:${inst.key}] Erro ao renderizar QR code:`, err);
        }
        inst.state.updatedAt = new Date().toISOString();
        console.log(`[Baileys:${inst.key}] Novo QR Code real gerado pronto para leitura!`);

        if (inst.pendingPairing && inst.pendingPairing.phoneDigits && !inst.pendingPairing.requested) {
          inst.pendingPairing.requested = true;
          const targetDigits = inst.pendingPairing.phoneDigits;
          try {
            const code = await requestPairingCodeForInstance(inst, targetDigits);
            resolvePairingWaiters(inst, null, code);
          } catch (pairErr) {
            console.error(`[Baileys:${inst.key}] Erro ao solicitar pairing code:`, pairErr);
            inst.pendingPairing = null;
            inst.state.lastError = pairErr?.message || 'Falha ao gerar codigo de pareamento.';
            resolvePairingWaiters(inst, pairErr);
          }
        }
      }

      if (connection === 'open') {
        const userId = sock.user?.id || state.creds?.me?.id || '';
        const phone = userId.split(':')[0] || userId.split('@')[0];
        const name = sock.user?.name || state.creds?.me?.name || inst.label || 'WhatsApp Metrifique-se';

        inst.reconnectAttempts = 0;
        inst.state.status = 'connected';
        inst.state.qr = null;
        inst.state.qrRaw = null;
        inst.state.pairingCode = null;
        inst.pendingPairing = null;
        resolvePairingWaiters(inst, null, null);
        inst.state.lastError = null;
        inst.state.user = {
          id: userId,
          phone: `+${phone}`,
          name
        };
        inst.state.updatedAt = new Date().toISOString();
        console.log(`[Baileys:${inst.key}] CONECTADO! Telefone: +${phone} (${name})`);
        syncParticipatingGroups(inst).catch(() => {});
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;
        const isUnpairedQrTimeout = !state.creds?.me && (statusCode === DisconnectReason.timedOut || statusCode === 408);
        const shouldReconnect = !isLoggedOut && !isUnpairedQrTimeout;

        console.log(`[Baileys:${inst.key}] Conexao encerrada. Motivo: ${statusCode}. Reconectar? ${shouldReconnect}`);

        if (isLoggedOut) {
          inst.sock = null;
          inst.reconnectAttempts = 0;
          inst.state.status = 'disconnected';
          inst.state.user = null;
          inst.state.qr = null;
          inst.state.qrRaw = null;
          inst.state.pairingCode = null;
          inst.pendingPairing = null;
          resolvePairingWaiters(inst, new Error('Sessao desconectada no aparelho (401).'));
          inst.state.lastError = 'Sessao desconectada no aparelho (401).';
          try {
            fs.rmSync(inst.authDir, { recursive: true, force: true });
          } catch (e) {}
        } else if (isUnpairedQrTimeout) {
          inst.sock = null;
          inst.reconnectAttempts = 0;
          inst.state.status = 'disconnected';
          inst.state.qr = null;
          inst.state.qrRaw = null;
          inst.state.pairingCode = null;
          inst.pendingPairing = null;
          resolvePairingWaiters(inst, new Error('Pareamento expirou sem confirmacao.'));
          inst.state.lastError = 'QR Code expirou sem leitura. Clique em Atualizar QR Code quando for parear.';
        } else if (instances.has(inst.key)) {
          inst.sock = null;
          inst.state.status = 'connecting';
          const delayMs = statusCode === DisconnectReason.restartRequired
            ? 1000
            : Math.min(30000, 3000 * Math.pow(2, inst.reconnectAttempts));
          inst.reconnectAttempts = Math.min(inst.reconnectAttempts + 1, 6);
          inst.reconnectTimer = setTimeout(() => {
            startWhatsApp(inst.accountId, inst.label, inst.tenantId);
          }, delayMs);
        }
        inst.state.updatedAt = new Date().toISOString();
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (!messages || messages.length === 0) return;

      let touched = false;
      for (const m of messages) {
        const changed = await upsertMessageIntoChat(inst, m, { fromHistory: false });
        if (changed) touched = true;

        if (CENTRAL_WEBHOOK_URL && type === 'notify') {
          const chat = m?.key?.remoteJid ? inst.chatsMap?.get(m.key.remoteJid) : null;
          const payload = buildCentralWebhookPayload({
            accountId: inst.accountId,
            accountLabel: inst.label,
            msg: m,
            pnJid: chat?.pnJid || ''
          });
          if (payload) {
            dispatchCentralWebhook({
              url: CENTRAL_WEBHOOK_URL,
              secret: AI_WEBHOOK_SECRET,
              payload
            });
          }
        }
      }

      if (touched) {
        scheduleSaveChats(inst);
      }
    });

    return inst;
  } catch (err) {
    console.error(`[Baileys:${inst.key} Error]`, err);
    inst.starting = false;
    inst.sock = null;
    inst.state.status = 'disconnected';
    inst.state.lastError = err.message;
    inst.state.updatedAt = new Date().toISOString();
    return inst;
  }
}

async function resolveTargetSendJid(inst, rawNumber = '', rawJid = '') {
  const cleanDigits = (rawNumber || '').replace(/\D/g, '');
  const trimmedJid = String(rawJid || '').trim();

  // 1. Se o frontend informou o JID exato (grupo @g.us ou contato @lid / @s.whatsapp.net)
  if (trimmedJid) {
    if (isGroupJid(trimmedJid)) {
      return isGroupsEnabledForTenant(inst.tenantId) ? trimmedJid : null;
    }
    if (trimmedJid.endsWith('@lid')) {
      const chat = inst.chatsMap.get(trimmedJid);
      if (chat?.pnJid) return chat.pnJid;
      const pn = await resolvePhoneForJid(inst, trimmedJid);
      if (pn) return `${pn}@s.whatsapp.net`;
      return trimmedJid;
    }
    if (trimmedJid.endsWith('@s.whatsapp.net')) {
      const jidDigits = extractJidDigits(trimmedJid);
      // Garante que não é um falso @s.whatsapp.net criado a partir de um @lid
      const maybeLid = `${jidDigits}@lid`;
      if (inst.chatsMap.has(maybeLid)) {
        const lidChat = inst.chatsMap.get(maybeLid);
        if (lidChat?.pnJid) return lidChat.pnJid;
        const pn = await resolvePhoneForJid(inst, maybeLid);
        return pn ? `${pn}@s.whatsapp.net` : maybeLid;
      }
      return trimmedJid;
    }
  }

  // 2. Se enviaram só `phone`, verifica se os dígitos correspondem a um chat `@lid` conhecido
  if (cleanDigits) {
    const lidCandidate = `${cleanDigits}@lid`;
    if (inst.chatsMap.has(lidCandidate)) {
      const chat = inst.chatsMap.get(lidCandidate);
      if (chat?.pnJid) return chat.pnJid;
      const pn = await resolvePhoneForJid(inst, lidCandidate);
      return pn ? `${pn}@s.whatsapp.net` : lidCandidate;
    }
  }

  return resolveWhatsAppJid(inst, cleanDigits);
}

async function resolveWhatsAppJid(inst, rawNumber) {
  let clean = (rawNumber || '').replace(/\D/g, '');
  if (!clean) return null;

  if (clean.length === 10 || clean.length === 11) {
    clean = '55' + clean;
  } else if (clean.length === 8 || clean.length === 9) {
    const myDdd = (inst.state.user?.phone || '5548').slice(2, 4) || '48';
    clean = '55' + myDdd + clean;
  }

  if (inst.sock) {
    try {
      const check1 = await inst.sock.onWhatsApp(clean);
      if (check1 && check1.length > 0 && check1[0].exists) {
        return check1[0].jid;
      }

      if (clean.startsWith('55') && clean.length === 13 && clean[4] === '9') {
        const without9 = clean.slice(0, 4) + clean.slice(5);
        const check2 = await inst.sock.onWhatsApp(without9);
        if (check2 && check2.length > 0 && check2[0].exists) {
          return check2[0].jid;
        }
      }

      if (clean.startsWith('55') && clean.length === 12) {
        const with9 = clean.slice(0, 4) + '9' + clean.slice(4);
        const check3 = await inst.sock.onWhatsApp(with9);
        if (check3 && check3.length > 0 && check3[0].exists) {
          return check3[0].jid;
        }
      }
    } catch (err) {
      console.warn(`[Baileys:${inst.key}] onWhatsApp check failed:`, err);
    }
  }

  return `${clean}@s.whatsapp.net`;
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let bodyStr = '';
    req.on('data', chunk => { bodyStr += chunk; });
    req.on('end', () => {
      try {
        resolve(bodyStr ? JSON.parse(bodyStr) : {});
      } catch (e) {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

// HTTP API server
const server = http.createServer(async (req, res) => {
  applyCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  // Healthcheck (public for Docker / load balancers)
  if (pathname === '/health' || pathname === '/api/whatsapp/health') {
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    return res.end(JSON.stringify({
      status: 'ok',
      service: 'metrifiquese-whatsapp',
      uptimeSeconds: Math.floor(process.uptime()),
      activeInstances: instances.size,
      authProtected: Boolean(API_KEY)
    }));
  }

  if (!isAuthorized(req)) {
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 401;
    return res.end(JSON.stringify({ error: 'Unauthorized: invalid or missing API key.' }));
  }

  const queryAccountId = url.searchParams.get('accountId');
  const queryTenantId = url.searchParams.get('tenantId') || req.headers['x-tenant-id'] || '';

  // ROUTE 0: List WhatsApp instances for tenant
  if (pathname === '/api/whatsapp/accounts' || pathname === '/accounts') {
    const tenantId = normalizeTenantId(queryTenantId);
    getOrCreateInstance('default', '', tenantId);
    const tenantAccounts = Array.from(instances.values())
      .filter(inst => inst.tenantId === tenantId)
      .map(serializeAccountSummary);

    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    return res.end(JSON.stringify(tenantAccounts));
  }

  // ROUTE 1: Status and QR Code for a specific (tenantId, accountId)
  if (pathname === '/api/whatsapp/status' || pathname === '/status') {
    const tenantId = normalizeTenantId(queryTenantId);
    const inst = getOrCreateInstance(queryAccountId || 'default', '', tenantId);
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    return res.end(JSON.stringify(inst.state));
  }

  // ROUTE 2: Start connection / generate QR code or Pairing Code for (tenantId, accountId)
  if (pathname === '/api/whatsapp/connect' || pathname === '/connect') {
    const body = req.method === 'POST' ? await readJsonBody(req) : {};
    const tenantId = normalizeTenantId(body.tenantId || queryTenantId);
    const targetId = body.accountId || queryAccountId || 'default';
    const label = body.label || url.searchParams.get('label') || '';
    const methodRaw = String(body.method || url.searchParams.get('method') || 'qr').trim().toLowerCase();
    const method = methodRaw === 'pairing' ? 'pairing' : 'qr';
    const phoneDigits = String(body.phoneNumber || url.searchParams.get('phoneNumber') || '').replace(/\D/g, '');

    if (method === 'pairing' && (phoneDigits.length < 10 || phoneDigits.length > 15)) {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 400;
      return res.end(JSON.stringify({
        error: 'Informe phoneNumber valido com DDI (apenas digitos, ex.: 5548999999999) para pareamento por codigo.'
      }));
    }

    const inst = getOrCreateInstance(targetId, label, tenantId);
    if (inst.state.status === 'connected') {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 200;
      return res.end(JSON.stringify({
        message: `WhatsApp (${inst.key}) ja esta conectado.`,
        pairingCode: null,
        state: inst.state
      }));
    }

    if (method === 'pairing') {
      // If socket is already open and waiting on QR, request pairing code directly without restarting
      if (inst.sock && inst.state.status === 'qrcode') {
        try {
          const pairingCode = await requestPairingCodeForInstance(inst, phoneDigits);
          res.setHeader('Content-Type', 'application/json');
          res.statusCode = 200;
          return res.end(JSON.stringify({
            message: `Codigo de pareamento gerado para +${phoneDigits}.`,
            pairingCode,
            state: inst.state
          }));
        } catch (err) {
          res.setHeader('Content-Type', 'application/json');
          res.statusCode = 500;
          return res.end(JSON.stringify({
            error: err?.message || 'Falha ao gerar codigo de pareamento.',
            pairingCode: null,
            state: inst.state
          }));
        }
      }

      inst.pendingPairing = { phoneDigits, requested: false };
      const waiter = waitForPairingCode(inst, phoneDigits, 8500);
      await startWhatsApp(targetId, label, tenantId);

      // If socket became ready immediately after startWhatsApp without firing another qr event
      if (inst.sock && inst.state.status === 'qrcode' && inst.pendingPairing && !inst.pendingPairing.requested) {
        inst.pendingPairing.requested = true;
        try {
          const code = await requestPairingCodeForInstance(inst, phoneDigits);
          resolvePairingWaiters(inst, null, code);
        } catch (pairErr) {
          inst.pendingPairing = null;
          resolvePairingWaiters(inst, pairErr);
        }
      }

      try {
        const pairingCode = await waiter;
        res.setHeader('Content-Type', 'application/json');
        res.statusCode = 200;
        return res.end(JSON.stringify({
          message: pairingCode
            ? `Codigo de pareamento gerado para +${phoneDigits}.`
            : `Iniciando conexao com WhatsApp (${inst.key})...`,
          pairingCode: pairingCode || null,
          state: inst.state
        }));
      } catch (err) {
        res.setHeader('Content-Type', 'application/json');
        res.statusCode = 500;
        return res.end(JSON.stringify({
          error: err?.message || 'Falha ao gerar codigo de pareamento.',
          pairingCode: null,
          state: inst.state
        }));
      }
    }

    inst.pendingPairing = null;
    inst.state.pairingCode = null;
    await startWhatsApp(targetId, label, tenantId);

    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    return res.end(JSON.stringify({
      message: `Iniciando conexao com WhatsApp (${inst.key})...`,
      pairingCode: inst.state.pairingCode || null,
      state: inst.state
    }));
  }

  // ROUTE 3: Disconnect / remove instance
  if (pathname === '/api/whatsapp/disconnect' || pathname === '/disconnect') {
    const body = req.method === 'POST' ? await readJsonBody(req) : {};
    const tenantId = normalizeTenantId(body.tenantId || queryTenantId);
    const targetId = sanitizeSegment(body.accountId || queryAccountId || 'default', 'default');
    const shouldRemove = body.remove === true || url.searchParams.get('remove') === '1';
    const sessionKey = makeSessionKey(tenantId, targetId);
    const inst = instances.get(sessionKey);

    if (inst) {
      if (inst.reconnectTimer) {
        clearTimeout(inst.reconnectTimer);
        inst.reconnectTimer = null;
      }
      if (inst.sock) {
        try {
          await inst.sock.logout();
        } catch (e) {}
        try {
          inst.sock.end();
        } catch (e) {}
      }
      try {
        fs.rmSync(inst.authDir, { recursive: true, force: true });
      } catch (e) {}
      removeCachedChats(inst.key);

      inst.sock = null;
      inst.starting = false;
      inst.reconnectAttempts = 0;
      inst.chatsMap.clear();
      inst.lidToPnMap.clear();
      inst.pnToLidMap.clear();
      inst.contactsMap.clear();
      inst.mediaMessagesMap.clear();
      clearInstanceAvatarCache(inst.key);
      clearInstanceGroupMetaCache(inst.key);
      try {
        fs.rmSync(getInstanceMediaDir(inst.key), { recursive: true, force: true });
      } catch (_) {}
      inst.state = createInitialState(inst.accountId, inst.label, inst.tenantId);

      if (shouldRemove && inst.accountId !== 'default') {
        instances.delete(inst.key);
      }
    }

    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    return res.end(JSON.stringify({
      success: true,
      accountId: targetId,
      tenantId,
      message: `WhatsApp (${sessionKey}) desconectado com sucesso.`
    }));
  }

  // ROUTE 4: List chats scoped strictly to tenantId (sorted most recent first)
  if (pathname === '/api/whatsapp/chats' || pathname === '/chats') {
    const tenantId = normalizeTenantId(queryTenantId);
    const filterId = queryAccountId;
    const entries = [];

    if (filterId && filterId !== 'all') {
      const inst = instances.get(makeSessionKey(tenantId, filterId));
      if (inst) {
        for (const chat of inst.chatsMap.values()) {
          entries.push({ inst, chat });
        }
      }
    } else {
      for (const inst of instances.values()) {
        if (inst.tenantId === tenantId) {
          for (const chat of inst.chatsMap.values()) {
            entries.push({ inst, chat });
          }
        }
      }
    }

    entries.sort((a, b) => (b.chat.last_timestamp || 0) - (a.chat.last_timestamp || 0));

    let prefetched = 0;
    let metaPrefetched = 0;
    const payload = entries.map(({ inst, chat }) => {
      const cached = getCachedAvatar(inst.key, chat.jid);
      if (!cached.hit && prefetched < AVATAR_PREFETCH_LIMIT) {
        queueAvatarPrefetch(inst, chat);
        prefetched++;
      }
      if (isGroupJid(chat.jid) && (!chat.name || chat.name === 'Grupo WhatsApp') && !getCachedGroupMeta(inst.key, chat.jid) && metaPrefetched < 10) {
        fetchGroupMetadata(inst, chat.jid).catch(() => {});
        metaPrefetched++;
      }
      const { last_incoming_key: _ignoredKey, last_incoming_timestamp: _ignoredTs, ...cleanChat } = chat;
      return {
        ...cleanChat,
        is_group: Boolean(chat.is_group || isGroupJid(chat.jid)),
        avatar: cached.url,
        referral: chat.referral || null
      };
    });

    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    return res.end(JSON.stringify(payload));
  }

  // ROUTE 4B: On-demand avatar lookup for a specific JID
  if (pathname === '/api/whatsapp/avatar' || pathname === '/avatar') {
    const tenantId = normalizeTenantId(queryTenantId);
    const targetId = sanitizeSegment(queryAccountId || 'default', 'default');
    const jid = String(url.searchParams.get('jid') || '').trim();

    if (!jid) {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: 'jid e obrigatorio.' }));
    }

    const inst = instances.get(makeSessionKey(tenantId, targetId));
    if (!inst) {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 200;
      return res.end(JSON.stringify({ jid, avatar: null }));
    }

    const chat = inst.chatsMap.get(jid);
    const avatar = await fetchContactAvatar(inst, jid, chat?.pnJid || '');
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    return res.end(JSON.stringify({ jid, avatar: avatar || null }));
  }

  // ROUTE 4C: Mark chat as read on server & connected phone
  if (pathname === '/api/whatsapp/read' || pathname === '/read') {
    if (req.method !== 'POST') {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 405;
      return res.end(JSON.stringify({ error: 'Use POST' }));
    }

    const body = await readJsonBody(req);
    const tenantId = normalizeTenantId(body.tenantId || queryTenantId);
    const targetId = sanitizeSegment(body.accountId || queryAccountId || 'default', 'default');
    const jid = String(body.jid || url.searchParams.get('jid') || '').trim();

    if (!jid) {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: 'jid e obrigatorio.' }));
    }

    const inst = instances.get(makeSessionKey(tenantId, targetId));
    let chat = null;
    if (inst) {
      chat = inst.chatsMap.get(jid);
      if (!chat) {
        for (const candidate of inst.chatsMap.values()) {
          if (candidate.pnJid === jid || candidate.lidJid === jid) {
            chat = candidate;
            break;
          }
        }
      }
      if (chat && chat.unread_count > 0) {
        chat.unread_count = 0;
        scheduleSaveChats(inst);
      }
    }

    let markedOnPhone = false;
    if (inst?.sock && inst.state.status === 'connected' && chat?.last_incoming_key) {
      try {
        await inst.sock.readMessages([chat.last_incoming_key]);
        markedOnPhone = true;
      } catch (_) {}
    }

    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    return res.end(JSON.stringify({
      success: true,
      jid,
      unread_count: 0,
      markedOnPhone
    }));
  }

  // ROUTE 4D: Group details and resolved participants list
  if (pathname === '/api/whatsapp/group' || pathname === '/group') {
    const tenantId = normalizeTenantId(queryTenantId);
    const targetId = sanitizeSegment(queryAccountId || '', '');
    const jid = String(url.searchParams.get('jid') || '').trim();

    if (!targetId || !jid || !isGroupJid(jid)) {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: 'accountId e jid (@g.us) sao obrigatorios.' }));
    }

    if (!isGroupsEnabledForTenant(tenantId)) {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 403;
      return res.end(JSON.stringify({ error: 'Grupos nao habilitados para este tenant.' }));
    }

    const inst = instances.get(makeSessionKey(tenantId, targetId));
    if (!inst || !inst.sock || inst.state.status !== 'connected') {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 503;
      return res.end(JSON.stringify({ error: `WhatsApp (${targetId}) nao esta conectado no momento.` }));
    }

    try {
      const detail = await fetchGroupDetailWithParticipants(inst, jid);
      if (!detail) {
        res.setHeader('Content-Type', 'application/json');
        res.statusCode = 404;
        return res.end(JSON.stringify({ error: 'GROUP_NOT_FOUND' }));
      }
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 200;
      return res.end(JSON.stringify(detail));
    } catch (err) {
      console.error(`[Group:${inst.key}] Erro ao consultar grupo ${jid}:`, err);
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 500;
      return res.end(JSON.stringify({ error: err.message }));
    }
  }

  // ROUTE 4E: Decrypt / stream WhatsApp media binary
  if (pathname === '/api/whatsapp/media' || pathname === '/media') {
    const tenantId = normalizeTenantId(queryTenantId);
    const targetId = sanitizeSegment(queryAccountId || '', '');
    const messageId = String(url.searchParams.get('messageId') || '').trim();
    const jid = String(url.searchParams.get('jid') || '').trim();

    if (!targetId || !messageId || !jid) {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: 'accountId, messageId e jid sao obrigatorios.' }));
    }

    const inst = instances.get(makeSessionKey(tenantId, targetId));
    if (!inst) {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 404;
      return res.end(JSON.stringify({ error: 'MEDIA_NOT_FOUND' }));
    }

    const media = await getMediaBinary(inst, jid, messageId);
    if (!media) {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 404;
      return res.end(JSON.stringify({ error: 'MEDIA_NOT_FOUND' }));
    }
    if (media.tooLarge) {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 413;
      return res.end(JSON.stringify({ error: 'MEDIA_TOO_LARGE', maxBytes: MAX_MEDIA_BYTES }));
    }

    const safeFileName = String(media.fileName || 'arquivo').replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', media.mimetype || 'application/octet-stream');
    res.setHeader('Content-Length', String(media.buffer.length));
    res.setHeader('Cache-Control', 'private, max-age=86400');
    if (media.mediaType === 'document' || url.searchParams.get('download') === '1') {
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    } else {
      res.setHeader('Content-Disposition', `inline; filename="${safeFileName}"`);
    }
    res.statusCode = 200;
    return res.end(media.buffer);
  }

  // ROUTE 5: Send real WhatsApp message using target (tenantId, accountId)
  if (pathname === '/api/whatsapp/send' || pathname === '/send') {
    if (req.method !== 'POST') {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 405;
      return res.end(JSON.stringify({ error: 'Use POST' }));
    }

    const body = await readJsonBody(req);
    try {
      const tenantId = normalizeTenantId(body.tenantId || queryTenantId);
      const targetId = sanitizeSegment(body.accountId || queryAccountId || 'default', 'default');
      const phone = (body.phone || body.number || '').replace(/\D/g, '');
      const jid = String(body.jid || '').trim();
      const text = body.text || body.message || '';

      if ((!phone && !jid) || !text) {
        res.setHeader('Content-Type', 'application/json');
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: 'phone/jid e text sao obrigatorios.' }));
      }

      const inst = instances.get(makeSessionKey(tenantId, targetId));
      if (!inst || !inst.sock || inst.state.status !== 'connected') {
        res.setHeader('Content-Type', 'application/json');
        res.statusCode = 503;
        return res.end(JSON.stringify({ error: `WhatsApp (${targetId}) nao esta conectado no momento.` }));
      }

      const targetJid = await resolveTargetSendJid(inst, phone, jid);
      if (!targetJid) {
        res.setHeader('Content-Type', 'application/json');
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: 'Nao foi possivel resolver o destinatario no WhatsApp.' }));
      }

      console.log(`[Baileys:${inst.key}] Enviando mensagem para JID: ${targetJid}`);

      const sent = await inst.sock.sendMessage(targetJid, { text });
      const msgId = sent?.key?.id || 'msg-' + Date.now();
      const nowMs = Date.now();
      const timeStr = formatTimePTBR(nowMs);

      const chat = inst.chatsMap.get(jid) || inst.chatsMap.get(targetJid);
      if (chat) {
        if (!Array.isArray(chat.messages)) chat.messages = [];
        if (!chat.messages.some(m => m.id === msgId)) {
          chat.last_message = text;
          chat.last_message_time = timeStr;
          chat.last_timestamp = nowMs;
          chat.messages.push({
            id: msgId,
            from_me: true,
            text,
            time: timeStr,
            timestamp: nowMs,
            status: 'delivered',
            sender_name: 'Atendente'
          });
          if (chat.messages.length > MAX_MESSAGES_PER_CHAT) {
            chat.messages = chat.messages.slice(-MAX_MESSAGES_PER_CHAT);
          }
          scheduleSaveChats(inst);
        }
      }

      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 200;
      return res.end(JSON.stringify({
        success: true,
        accountId: inst.accountId,
        tenantId: inst.tenantId,
        messageId: msgId,
        jid: targetJid
      }));
    } catch (err) {
      console.error('[Send Error]', err);
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 500;
      return res.end(JSON.stringify({ error: err.message }));
    }
  }

  res.setHeader('Content-Type', 'application/json');
  res.statusCode = 404;
  res.end(JSON.stringify({ error: 'Rota nao encontrada' }));
});

function gracefulShutdown(signal) {
  console.log(`[WhatsApp Server] Recebido ${signal}. Salvando estado e encerrando...`);
  for (const timer of chatSaveTimers.values()) {
    clearTimeout(timer);
  }
  chatSaveTimers.clear();

  for (const inst of instances.values()) {
    if (inst.reconnectTimer) {
      clearTimeout(inst.reconnectTimer);
      inst.reconnectTimer = null;
    }
    if (inst.chatsMap.size > 0) {
      saveCachedChatsNow(inst);
    }
  }

  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

server.listen(PORT, () => {
  console.log(`[Metrifique-se WhatsApp Multi-Instance Server] Rodando na porta ${PORT} (DATA_DIR=${DATA_DIR})`);
  cleanupOldMediaFiles();
  setInterval(cleanupOldMediaFiles, 6 * 60 * 60 * 1000).unref();

  const defaultCredsPath = path.join(DEFAULT_AUTH_DIR, 'creds.json');
  if (fs.existsSync(defaultCredsPath) || AUTO_START_DEFAULT) {
    startWhatsApp('default', 'WhatsApp Principal', 'default');
  }

  // Auto-restore secondary and tenant-scoped paired sessions
  try {
    if (fs.existsSync(SESSIONS_ROOT)) {
      const dirs = fs.readdirSync(SESSIONS_ROOT, { withFileTypes: true }).filter(d => d.isDirectory());
      dirs.forEach(d => {
        const credsPath = path.join(SESSIONS_ROOT, d.name, 'creds.json');
        if (fs.existsSync(credsPath)) {
          const { tenantId, accountId } = parseSessionDirName(d.name);
          startWhatsApp(accountId, '', tenantId);
        }
      });
    }
  } catch (e) {
    console.warn('[WhatsApp Server] Erro ao restaurar sessoes secundarias:', e);
  }
});
