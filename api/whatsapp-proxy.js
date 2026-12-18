/**
 * Metrifique-se CRM - Proxy Serverless para o Motor WhatsApp 24h (Oracle Cloud / VPS)
 * Encaminha chamadas /api/whatsapp/:action do frontend HTTPS para o servidor Baileys
 * mantendo WHATSAPP_API_KEY protegida nas variáveis de ambiente da Vercel.
 */

const ALLOWED_ACTIONS = new Set([
  'accounts',
  'status',
  'connect',
  'disconnect',
  'chats',
  'send',
  'avatar',
  'read',
  'group',
  'media',
  'health'
]);

const ALLOWED_QUERY_PARAMS = ['tenantId', 'accountId', 'label', 'remove', 'jid', 'messageId', 'download'];

function extractAction(req) {
  const queryAction = req.query?.action;
  if (queryAction) return String(queryAction).trim();

  const rawUrl = String(req.url || '');
  const pathname = rawUrl.split('?')[0];
  const match = pathname.match(/^\/api\/whatsapp\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : '';
}

function parseQueryParams(req) {
  if (req.query && typeof req.query === 'object') {
    return req.query;
  }
  const rawUrl = String(req.url || '');
  const queryStr = rawUrl.includes('?') ? rawUrl.split('?')[1] : '';
  const searchParams = new URLSearchParams(queryStr);
  const parsed = {};
  for (const [k, v] of searchParams.entries()) {
    parsed[k] = v;
  }
  return parsed;
}

async function readRawBody(req) {
  if (req.body !== undefined && req.body !== null) {
    return typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function handleWhatsAppProxy(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, apikey, x-api-key, x-tenant-id');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  const action = extractAction(req);
  if (!ALLOWED_ACTIONS.has(action)) {
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 400;
    return res.end(JSON.stringify({
      error: 'Acao invalida para o proxy WhatsApp.',
      allowed: Array.from(ALLOWED_ACTIONS)
    }));
  }

  const upstreamBase = (process.env.WHATSAPP_SERVER_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (process.env.WHATSAPP_API_KEY || '').trim();

  if (!upstreamBase) {
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 503;
    return res.end(JSON.stringify({
      configured: false,
      error: 'Servidor WhatsApp 24h (WHATSAPP_SERVER_URL) nao configurado.'
    }));
  }

  try {
    const incomingQuery = parseQueryParams(req);
    const upstreamUrl = new URL(`${upstreamBase}/api/whatsapp/${action}`);

    ALLOWED_QUERY_PARAMS.forEach((param) => {
      const value = incomingQuery[param];
      if (value !== undefined && value !== null && String(value) !== '') {
        upstreamUrl.searchParams.set(param, String(value));
      }
    });

    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.apikey = apiKey;
    if (req.headers['x-tenant-id']) {
      headers['x-tenant-id'] = String(req.headers['x-tenant-id']);
    }

    const fetchOptions = {
      method: req.method || 'GET',
      headers,
      signal: AbortSignal.timeout(12000)
    };

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const bodyStr = await readRawBody(req);
      if (bodyStr) fetchOptions.body = bodyStr;
    }

    const upstreamRes = await fetch(upstreamUrl.toString(), fetchOptions);
    const contentType = upstreamRes.headers.get('content-type') || 'application/json';
    const contentDisposition = upstreamRes.headers.get('content-disposition');
    const cacheControl = upstreamRes.headers.get('cache-control');
    const buffer = Buffer.from(await upstreamRes.arrayBuffer());

    res.setHeader('Content-Type', contentType);
    if (contentDisposition) res.setHeader('Content-Disposition', contentDisposition);
    if (cacheControl) res.setHeader('Cache-Control', cacheControl);
    res.setHeader('Content-Length', String(buffer.length));
    res.statusCode = upstreamRes.status;
    return res.end(buffer);
  } catch (err) {
    console.error('[WhatsApp Proxy Error]', err);
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 502;
    return res.end(JSON.stringify({
      error: 'Falha ao comunicar com o servidor WhatsApp 24h.',
      details: err.message
    }));
  }
}

module.exports = handleWhatsAppProxy;
module.exports.default = handleWhatsAppProxy;
