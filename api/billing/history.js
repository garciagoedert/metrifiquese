/**
 * Metrifique-se CRM - Tenant Billing Info & Payment History API
 * GET /api/billing/history?tenant_id=...
 * Reads tenant billing metadata from Supabase and fetches live payments & subscriptions
 * from Mercado Pago using external_reference prefix matching (no extra table needed).
 */
const { MP_ACCESS_TOKEN, supabaseFetch, mpFetch } = require('./_shared');

function formatPaymentMethod(payment) {
  const type = String(payment.payment_type_id || '').toLowerCase();
  const method = String(payment.payment_method_id || '').toLowerCase();
  if (method === 'pix' || type === 'bank_transfer') return 'Pix';
  if (type === 'credit_card') return method ? `Cartão (${method.toUpperCase()})` : 'Cartão de crédito';
  if (type === 'debit_card') return 'Cartão de débito';
  if (type === 'ticket' || method === 'bolbradesco' || method === 'pec') return 'Boleto';
  if (type === 'account_money') return 'Saldo Mercado Pago';
  return method || type || '—';
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  const tenantId = String(req.query?.tenant_id || '').trim();
  if (!tenantId) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ success: false, error: 'tenant_id obrigatório.' }));
  }

  try {
    const tenantRes = await supabaseFetch(`tenants?id=eq.${encodeURIComponent(tenantId)}&select=*&limit=1`);
    const tenant = (tenantRes.ok && Array.isArray(tenantRes.data) && tenantRes.data[0]) ? tenantRes.data[0] : null;

    if (!tenant) {
      res.statusCode = 404;
      return res.end(JSON.stringify({ success: false, error: 'Empresa não encontrada.' }));
    }

    const summary = {
      id: tenant.id,
      name: tenant.name,
      status: tenant.status || 'active',
      plan: tenant.plan || null,
      monthly_price: tenant.monthly_price !== undefined ? Number(tenant.monthly_price) : 0,
      billing_mode: tenant.billing_mode || null,
      next_billing_date: tenant.next_billing_date || null,
      billing_phone: tenant.billing_phone || null,
      mp_subscription_id: tenant.mp_subscription_id || null,
      mp_last_payment_id: tenant.mp_last_payment_id || null
    };

    if (!MP_ACCESS_TOKEN) {
      return res.end(JSON.stringify({
        success: true,
        mp_configured: false,
        tenant: summary,
        subscription: null,
        payments: [],
        totals: { total_paid: 0, approved_count: 0 }
      }));
    }

    const prefix = `${tenantId}|`;
    const payments = [];
    let subscription = null;

    // Fetch payments & subscriptions in parallel for fast drawer load
    const [paySearchRes, subSearchRes] = await Promise.allSettled([
      mpFetch(`/v1/payments/search?sort=date_created&criteria=desc&limit=50&external_reference=${encodeURIComponent(prefix)}`),
      summary.mp_subscription_id
        ? mpFetch(`/preapproval/${encodeURIComponent(summary.mp_subscription_id)}`)
        : mpFetch(`/preapproval/search?limit=5&external_reference=${encodeURIComponent(prefix)}`)
    ]);

    if (paySearchRes.status === 'fulfilled' && paySearchRes.value.ok) {
      const results = Array.isArray(paySearchRes.value.data?.results) ? paySearchRes.value.data.results : [];
      // Fallback filter in case Mercado Pago returns broader matches
      for (const p of results) {
        const ref = String(p.external_reference || '');
        if (!ref.startsWith(prefix) && ref !== tenantId) continue;
        payments.push({
          id: String(p.id),
          date: p.date_approved || p.date_created || null,
          amount: Number(p.transaction_amount || 0),
          currency: p.currency_id || 'BRL',
          status: p.status || 'unknown',
          status_detail: p.status_detail || '',
          method: formatPaymentMethod(p),
          installments: Number(p.installments || 1),
          description: p.description || summary.plan || 'Mensalidade CRM',
          payer_email: p.payer?.email || ''
        });
      }
    }

    if (subSearchRes.status === 'fulfilled' && subSearchRes.value.ok) {
      const d = subSearchRes.value.data;
      let subObj = null;
      if (d && Array.isArray(d.results)) {
        subObj = d.results.find(s => String(s.external_reference || '').startsWith(prefix)) || null;
      } else if (d && d.id) {
        subObj = d;
      }
      if (subObj) {
        subscription = {
          id: String(subObj.id),
          status: subObj.status || 'unknown',
          reason: subObj.reason || '',
          amount: Number(subObj.auto_recurring?.transaction_amount || summary.monthly_price || 0),
          frequency: subObj.auto_recurring?.frequency || 1,
          frequency_type: subObj.auto_recurring?.frequency_type || 'months',
          next_payment_date: subObj.next_payment_date || summary.next_billing_date || null,
          payer_email: subObj.payer_email || ''
        };
      }
    }

    let totalPaid = 0;
    let approvedCount = 0;
    for (const p of payments) {
      if (p.status === 'approved') {
        totalPaid += p.amount;
        approvedCount += 1;
      }
    }

    return res.end(JSON.stringify({
      success: true,
      mp_configured: true,
      tenant: summary,
      subscription,
      payments,
      totals: {
        total_paid: totalPaid,
        approved_count: approvedCount
      }
    }));
  } catch (err) {
    console.error('[Billing History Error]', err);
    res.statusCode = 500;
    return res.end(JSON.stringify({ success: false, error: err.message || 'Erro ao carregar histórico de pagamentos.' }));
  }
};
