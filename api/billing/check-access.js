/**
 * Metrifique-se CRM - Tenant Access & Renewal Check
 * GET /api/billing/check-access?tenant_id=...
 * Checks if a monthly tenant has expired past next_billing_date and automatically
 * switches status to pending_payment so access is blocked until renewed.
 */
const { supabaseFetch, updateTenantBilling } = require('./_shared');

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  const tenantId = String(req.query?.tenant_id || '').trim();
  if (!tenantId) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ allowed: false, error: 'tenant_id obrigatório.' }));
  }

  try {
    const result = await supabaseFetch(`tenants?id=eq.${encodeURIComponent(tenantId)}&select=*&limit=1`);
    if (!result.ok || !Array.isArray(result.data) || result.data.length === 0) {
      res.statusCode = 200;
      return res.end(JSON.stringify({ allowed: true, reason: 'not_found_passthrough' }));
    }

    const tenant = result.data[0];

    // Suspended or waiting for payment -> blocked
    if (tenant.status === 'suspended') {
      return res.end(JSON.stringify({ allowed: false, status: 'suspended', reason: 'suspended' }));
    }
    if (tenant.status === 'pending_payment') {
      return res.end(JSON.stringify({ allowed: false, status: 'pending_payment', reason: 'payment_required' }));
    }

    // Check expiration for monthly (non-recurring) tenants with a due date set
    if (tenant.billing_mode === 'monthly' && tenant.next_billing_date) {
      const dueEnd = new Date(`${tenant.next_billing_date}T23:59:59Z`);
      if (!Number.isNaN(dueEnd.getTime()) && Date.now() > dueEnd.getTime()) {
        await updateTenantBilling(tenantId, {
          status: 'pending_payment',
          updated_at: new Date().toISOString()
        });
        return res.end(JSON.stringify({
          allowed: false,
          status: 'pending_payment',
          reason: 'expired',
          next_billing_date: tenant.next_billing_date
        }));
      }
    }

    return res.end(JSON.stringify({
      allowed: true,
      status: tenant.status || 'active',
      billing_mode: tenant.billing_mode || null,
      next_billing_date: tenant.next_billing_date || null
    }));
  } catch (err) {
    res.statusCode = 500;
    return res.end(JSON.stringify({ allowed: false, error: err.message }));
  }
};
