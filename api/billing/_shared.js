/**
 * Metrifique-se CRM - Shared helpers for Mercado Pago billing & Supabase updates.
 * Secrets (MP_ACCESS_TOKEN, SUPABASE_SERVICE_ROLE_KEY) are read strictly from env vars.
 */

const crypto = require('crypto');

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || 'https://syvqisjpulryjlgksjrk.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || 'sb_publishable_O0sjGeACkgzBZJOlMMGpaA_LMHn3Ihl';
const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN || '';
const MP_API_BASE = 'https://api.mercadopago.com';
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const STRIPE_API_BASE = 'https://api.stripe.com/v1';

const PLANS = {
  professional: {
    id: 'professional',
    name: 'Plano Profissional',
    name_en: 'Professional Plan',
    price: 297.00,
    price_usd: 59.00,
    currency: 'BRL'
  },
  enterprise: {
    id: 'enterprise',
    name: 'Plano Enterprise',
    name_en: 'Enterprise Plan',
    price: 597.00,
    price_usd: 119.00,
    currency: 'BRL'
  }
};

function getPlan(planId) {
  const key = String(planId || 'professional').toLowerCase().trim();
  if (key.includes('enterprise')) return PLANS.enterprise;
  return PLANS[key] || PLANS.professional;
}

function getBaseUrl(req) {
  if (process.env.APP_BASE_URL) return process.env.APP_BASE_URL.replace(/\/+$/, '');
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'metrifiquese.vercel.app';
  return `${proto}://${host}`;
}

async function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch (_) { return {}; }
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return raw ? JSON.parse(raw) : {}; } catch (_) { return {}; }
}

async function supabaseFetch(path, options = {}) {
  const url = `${SUPABASE_URL}/rest/v1/${path}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  return { ok: response.ok, status: response.status, data };
}

async function mpFetch(path, options = {}) {
  if (!MP_ACCESS_TOKEN) {
    throw new Error('MP_ACCESS_TOKEN não configurado nas variáveis de ambiente da Vercel.');
  }
  const response = await fetch(`${MP_API_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${MP_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  return { ok: response.ok, status: response.status, data };
}

/**
 * Updates tenant billing fields safely. If optional migration columns do not exist yet
 * in Supabase, falls back automatically to core columns (status, plan, monthly_price).
 */
async function updateTenantBilling(tenantId, fullPayload) {
  const res = await supabaseFetch(`tenants?id=eq.${encodeURIComponent(tenantId)}`, {
    method: 'PATCH',
    body: JSON.stringify(fullPayload)
  });
  if (res.ok) return res;

  // Graceful fallback when optional columns have not been migrated yet
  const errStr = typeof res.data === 'string' ? res.data : JSON.stringify(res.data || {});
  if (res.status === 400 && (errStr.includes('PGRST204') || errStr.includes('column'))) {
    const corePayload = {};
    for (const k of ['status', 'plan', 'monthly_price', 'updated_at']) {
      if (fullPayload[k] !== undefined) corePayload[k] = fullPayload[k];
    }
    return supabaseFetch(`tenants?id=eq.${encodeURIComponent(tenantId)}`, {
      method: 'PATCH',
      body: JSON.stringify(corePayload)
    });
  }
  return res;
}

function addDaysIsoDate(baseDateStr, days = 30) {
  const now = new Date();
  let base = now;
  if (baseDateStr) {
    const parsed = new Date(`${baseDateStr}T12:00:00Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed > now) base = parsed;
  }
  const next = new Date(base.getTime() + days * 86400000);
  return next.toISOString().split('T')[0];
}

function parseExternalRef(ref) {
  const [tenantId, planId, billingMode] = String(ref || '').split('|');
  return {
    tenantId: (tenantId || '').trim(),
    planId: (planId || 'professional').trim(),
    billingMode: billingMode === 'recurring' ? 'recurring' : 'monthly'
  };
}

async function readRawBody(req) {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  if (req.body && typeof req.body === 'object') return JSON.stringify(req.body);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function stripeFetch(path, options = {}) {
  if (!STRIPE_SECRET_KEY) {
    throw new Error('STRIPE_SECRET_KEY não configurado nas variáveis de ambiente da Vercel.');
  }
  const headers = {
    Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
    ...(options.body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    ...(options.headers || {})
  };
  const response = await fetch(`${STRIPE_API_BASE}${path}`, {
    ...options,
    headers
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  return { ok: response.ok, status: response.status, data };
}

function verifyStripeSignature(rawBody, sigHeader, secret) {
  if (!secret) return true;
  if (!sigHeader || typeof sigHeader !== 'string') return false;
  const parts = Object.fromEntries(sigHeader.split(',').map(p => {
    const idx = p.indexOf('=');
    return idx > 0 ? [p.slice(0, idx).trim(), p.slice(idx + 1).trim()] : ['', ''];
  }));
  const ts = parts.t;
  const v1 = parts.v1;
  if (!ts || !v1) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${ts}.${rawBody}`, 'utf8')
    .digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(v1, 'hex'));
  } catch (_) {
    return false;
  }
}

module.exports = {
  PLANS,
  MP_ACCESS_TOKEN,
  STRIPE_SECRET_KEY,
  STRIPE_WEBHOOK_SECRET,
  getPlan,
  getBaseUrl,
  parseBody,
  readRawBody,
  supabaseFetch,
  mpFetch,
  stripeFetch,
  verifyStripeSignature,
  updateTenantBilling,
  addDaysIsoDate,
  parseExternalRef
};
