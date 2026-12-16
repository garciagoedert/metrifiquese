/**
 * Metrifique-se CRM - Multi-Instance WhatsApp Baileys Engine
 * Runs multiple concurrent WhatsApp Multi-Device WebSocket sessions isolated by tenant,
 * generates authentic QR codes per account, persists chat snapshots, and optionally
 * forwards inbound/outbound events to the CRM webhook.
 */

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');
const QRCode = require('qrcode');

const PORT = Number(process.env.WHATSAPP_PORT) || 8006;
const DATA_DIR = process.env.WHATSAPP_DATA_DIR
  ? path.resolve(process.env.WHATSAPP_DATA_DIR)
  : path.join(__dirname, '..');
const DEFAULT_AUTH_DIR = path.join(DATA_DIR, '.whatsapp_auth');
const SESSIONS_ROOT = path.join(DATA_DIR, '.whatsapp_auth_sessions');
const CHATS_CACHE_DIR = path.join(DATA_DIR, '.whatsapp_chats');
const API_KEY = (process.env.WHATSAPP_API_KEY || '').trim();
const WEBHOOK_URL = (process.env.WEBHOOK_URL || '').trim();
const ALLOWED_ORIGINS = (process.env.WHATSAPP_ALLOWED_ORIGINS || '*')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
const AUTO_START_DEFAULT = process.env.AUTO_START_DEFAULT !== 'false';

// Multi-instance registry keyed by sessionKey (`tenantId__accountId` or `accountId` for default tenant)
const instances = new Map();
const chatSaveTimers = new Map();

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

function loadCachedChats(sessionKey) {
  const chatsMap = new Map();
  try {
    const cacheFile = getChatsCachePath(sessionKey);
    if (!fs.existsSync(cacheFile)) return chatsMap;
    const raw = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    if (Array.isArray(raw)) {
      raw.forEach(chat => {
        if (chat && chat.jid) {
          chatsMap.set(chat.jid, chat);
        }
      });
    }
  } catch (e) {
    console.warn(`[WhatsApp:${sessionKey}] Nao foi possivel carregar cache de conversas:`, e.message);
  }
  return chatsMap;
}

function saveCachedChatsNow(inst) {
  try {
    if (!fs.existsSync(CHATS_CACHE_DIR)) {
      fs.mkdirSync(CHATS_CACHE_DIR, { recursive: true });
    }
    const serialized = Array.from(inst.chatsMap.values());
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
  }, 500);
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
    status: 'disconnected', // 'disconnected', 'connecting', 'qrcode', 'connected'
    qr: null,
    qrRaw: null,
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
      state: createInitialState(accountId, label, tenantId),
      chatsMap: loadCachedChats(sessionKey)
    };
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
    user: inst.state.user,
    lastError: inst.state.lastError,
    updatedAt: inst.state.updatedAt,
    chatsCount: inst.chatsMap.size
  };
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

  try {
    const { state, saveCreds } = await useMultiFileAuthState(inst.authDir);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: [2, 3000, 1015901307] }));

    if (state.creds && state.creds.me) {
      const me = state.creds.me;
      const phone = (me.id || '').split(':')[0] || (me.id || '').split('@')[0];
      inst.state.status = 'connected';
      inst.state.qr = null;
      inst.state.qrRaw = null;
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
      syncFullHistory: false
    });

    inst.sock = sock;
    inst.starting = false;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (sock.user || state.creds?.me) {
        const me = sock.user || state.creds?.me;
        const phone = (me.id || '').split(':')[0] || (me.id || '').split('@')[0];
        inst.state.status = 'connected';
        inst.state.qr = null;
        inst.state.qrRaw = null;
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
      }

      if (connection === 'open') {
        const userId = sock.user?.id || state.creds?.me?.id || '';
        const phone = userId.split(':')[0] || userId.split('@')[0];
        const name = sock.user?.name || state.creds?.me?.name || inst.label || 'WhatsApp Metrifique-se';

        inst.reconnectAttempts = 0;
        inst.state.status = 'connected';
        inst.state.qr = null;
        inst.state.qrRaw = null;
        inst.state.lastError = null;
        inst.state.user = {
          id: userId,
          phone: `+${phone}`,
          name
        };
        inst.state.updatedAt = new Date().toISOString();
        console.log(`[Baileys:${inst.key}] CONECTADO! Telefone: +${phone} (${name})`);
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
        console.log(`[Baileys:${inst.key}] Conexao encerrada. Motivo: ${statusCode}. Reconectar? ${shouldReconnect}`);

        if (statusCode === DisconnectReason.loggedOut) {
          inst.sock = null;
          inst.reconnectAttempts = 0;
          inst.state.status = 'disconnected';
          inst.state.user = null;
          inst.state.qr = null;
          inst.state.qrRaw = null;
          inst.state.lastError = 'Sessao desconectada no aparelho (401).';
          try {
            fs.rmSync(inst.authDir, { recursive: true, force: true });
          } catch (e) {}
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

    sock.ev.on('messages.upsert', async ({ messages }) => {
      if (!messages || messages.length === 0) return;

      let touched = false;
      for (const m of messages) {
        const key = m.key;
        if (!key || !key.remoteJid) continue;
        const jid = key.remoteJid;
        if (jid.endsWith('@g.us')) continue; // ignora grupos

        const text = m.message?.conversation ||
                     m.message?.extendedTextMessage?.text ||
                     m.message?.imageMessage?.caption ||
                     '';

        const phone = jid.split('@')[0];
        const isMe = key.fromMe === true;
        const pushName = m.pushName || (isMe ? 'Eu' : `+${phone}`);

        let chat = inst.chatsMap.get(jid);
        if (!chat) {
          chat = {
            id: inst.accountId === 'default' ? `chat-${phone}` : `chat-${inst.accountId}-${phone}`,
            account_id: inst.accountId,
            tenant_id: inst.tenantId,
            jid,
            phone: `+${phone}`,
            name: pushName,
            avatar: '../assets/images/profile/user-1.jpg',
            last_message: text,
            last_message_time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
            unread_count: isMe ? 0 : 1,
            messages: []
          };
          inst.chatsMap.set(jid, chat);
          touched = true;
        }

        if (text) {
          chat.last_message = text;
          chat.last_message_time = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
          if (!isMe) chat.unread_count++;

          chat.messages.push({
            id: key.id || 'msg-' + Date.now(),
            from_me: isMe,
            text,
            time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
            status: isMe ? 'delivered' : 'read',
            sender_name: isMe ? 'Atendente' : pushName
          });

          if (chat.messages.length > 100) {
            chat.messages.shift();
          }

          touched = true;
          forwardWebhookEvent(inst, m);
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

  // ROUTE 2: Start connection / generate QR code for (tenantId, accountId)
  if (pathname === '/api/whatsapp/connect' || pathname === '/connect') {
    const body = req.method === 'POST' ? await readJsonBody(req) : {};
    const tenantId = normalizeTenantId(body.tenantId || queryTenantId);
    const targetId = body.accountId || queryAccountId || 'default';
    const label = body.label || url.searchParams.get('label') || '';
    const inst = await startWhatsApp(targetId, label, tenantId);

    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    return res.end(JSON.stringify({
      message: `Iniciando conexao com WhatsApp (${inst.key})...`,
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

  // ROUTE 4: List chats scoped strictly to tenantId (specific accountId or all for that tenant)
  if (pathname === '/api/whatsapp/chats' || pathname === '/chats') {
    const tenantId = normalizeTenantId(queryTenantId);
    const filterId = queryAccountId;
    let allChats = [];

    if (filterId && filterId !== 'all') {
      const inst = instances.get(makeSessionKey(tenantId, filterId));
      allChats = inst ? Array.from(inst.chatsMap.values()) : [];
    } else {
      for (const inst of instances.values()) {
        if (inst.tenantId === tenantId) {
          allChats.push(...inst.chatsMap.values());
        }
      }
    }

    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    return res.end(JSON.stringify(allChats));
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
      const text = body.text || body.message || '';

      if (!phone || !text) {
        res.setHeader('Content-Type', 'application/json');
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: 'phone e text sao obrigatorios.' }));
      }

      const inst = instances.get(makeSessionKey(tenantId, targetId));
      if (!inst || !inst.sock || inst.state.status !== 'connected') {
        res.setHeader('Content-Type', 'application/json');
        res.statusCode = 503;
        return res.end(JSON.stringify({ error: `WhatsApp (${targetId}) nao esta conectado no momento.` }));
      }

      const targetJid = await resolveWhatsAppJid(inst, phone);
      console.log(`[Baileys:${inst.key}] Enviando mensagem para JID: ${targetJid}`);

      const sent = await inst.sock.sendMessage(targetJid, { text });

      const chat = inst.chatsMap.get(targetJid);
      if (chat) {
        chat.last_message = text;
        chat.last_message_time = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        chat.messages.push({
          id: sent.key.id || 'msg-' + Date.now(),
          from_me: true,
          text,
          time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
          status: 'delivered',
          sender_name: 'Atendente'
        });
        scheduleSaveChats(inst);
      }

      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 200;
      return res.end(JSON.stringify({
        success: true,
        accountId: inst.accountId,
        tenantId: inst.tenantId,
        messageId: sent.key.id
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
