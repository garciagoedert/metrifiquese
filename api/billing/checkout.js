/**
 * Metrifique-se CRM - Create Mercado Pago Checkout (Monthly Pix/Card OR Recurring Subscription).
 * POST /api/billing/checkout
 * Body: { tenant_id, email, plan_id: 'professional'|'enterprise', billing_mode: 'monthly'|'recurring' }
 */
const {
  MP_ACCESS_TOKEN,
  getPlan,
  getBaseUrl,
  parseBody,
  supabaseFetch,
  mpFetch
} = require('./_shared');

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ success: false, error: 'Método não permitido. Use POST.' }));
  }

  if (!MP_ACCESS_TOKEN) {
    res.statusCode = 503;
    return res.end(JSON.stringify({
      success: false,
      code: 'MP_NOT_CONFIGURED',
      error: 'Pagamento automático ainda não configurado. Adicione MP_ACCESS_TOKEN nas variáveis de ambiente da Vercel.'
    }));
  }

  try {
    const body = await parseBody(req);
    const tenantId = String(body.tenant_id || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const plan = getPlan(body.plan_id);
    const billingMode = body.billing_mode === 'recurring' ? 'recurring' : 'monthly';

    if (!tenantId) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ success: false, error: 'tenant_id obrigatório.' }));
    }

    // Confirm tenant exists in Supabase
    const tenantRes = await supabaseFetch(`tenants?id=eq.${encodeURIComponent(tenantId)}&select=id,name,status&limit=1`);
    if (!tenantRes.ok || !Array.isArray(tenantRes.data) || tenantRes.data.length === 0) {
      res.statusCode = 404;
      return res.end(JSON.stringify({ success: false, error: 'Empresa não encontrada no banco de dados.' }));
    }

    const baseUrl = getBaseUrl(req);
    const notificationUrl = `${baseUrl}/api/billing/mercadopago/webhook`;
    const externalRef = `${tenantId}|${plan.id}|${billingMode}`;
    const returnBase = `${baseUrl}/src/html/login.html`;

    if (billingMode === 'recurring') {
      if (!email || !email.includes('@')) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ success: false, error: 'Informe um e-mail válido para assinatura recorrente.' }));
      }

      const subPayload = {
        reason: `Metrifique-se CRM — ${plan.name} (Assinatura Mensal)`,
        external_reference: externalRef,
        payer_email: email,
        auto_recurring: {
          frequency: 1,
          frequency_type: 'months',
          transaction_amount: plan.price,
          currency_id: plan.currency
        },
        back_url: `${returnBase}?payment=success&mode=recurring&tenant_id=${encodeURIComponent(tenantId)}`,
        status: 'pending'
      };

      const mpRes = await mpFetch('/preapproval', {
        method: 'POST',
        body: JSON.stringify(subPayload)
      });

      if (!mpRes.ok || !mpRes.data?.init_point) {
        res.statusCode = 502;
        return res.end(JSON.stringify({
          success: false,
          error: mpRes.data?.message || 'Erro ao criar assinatura recorrente no Mercado Pago.',
          details: mpRes.data
        }));
      }

      res.statusCode = 200;
      return res.end(JSON.stringify({
        success: true,
        billing_mode: 'recurring',
        plan_id: plan.id,
        plan_name: plan.name,
        amount: plan.price,
        subscription_id: mpRes.data.id,
        checkout_url: mpRes.data.init_point
      }));
    }

    // Monthly one-time checkout (Pix, Card, Boleto via Checkout Pro)
    const prefPayload = {
      items: [
        {
          id: plan.id,
          title: `Metrifique-se CRM — ${plan.name} (30 dias)`,
          description: 'Acesso completo por 30 dias ao Metrifique-se CRM',
          quantity: 1,
          currency_id: plan.currency,
          unit_price: plan.price
        }
      ],
      payer: email && email.includes('@') ? { email } : undefined,
      external_reference: externalRef,
      notification_url: notificationUrl,
      statement_descriptor: 'METRIFIQUESE CRM',
      back_urls: {
        success: `${returnBase}?payment=success&mode=monthly&tenant_id=${encodeURIComponent(tenantId)}`,
        pending: `${returnBase}?payment=pending&mode=monthly&tenant_id=${encodeURIComponent(tenantId)}`,
        failure: `${returnBase}?payment=failure&mode=monthly&tenant_id=${encodeURIComponent(tenantId)}`
      },
      auto_return: 'approved'
    };

    const mpRes = await mpFetch('/checkout/preferences', {
      method: 'POST',
      body: JSON.stringify(prefPayload)
    });

    const checkoutUrl = mpRes.data?.init_point || mpRes.data?.sandbox_init_point;
    if (!mpRes.ok || !checkoutUrl) {
      res.statusCode = 502;
      return res.end(JSON.stringify({
        success: false,
        error: mpRes.data?.message || 'Erro ao criar link de pagamento no Mercado Pago.',
        details: mpRes.data
      }));
    }

    res.statusCode = 200;
    return res.end(JSON.stringify({
      success: true,
      billing_mode: 'monthly',
      plan_id: plan.id,
      plan_name: plan.name,
      amount: plan.price,
      preference_id: mpRes.data.id,
      checkout_url: checkoutUrl
    }));
  } catch (err) {
    console.error('[Billing Checkout Error]', err);
    res.statusCode = 500;
    return res.end(JSON.stringify({ success: false, error: err.message || 'Erro interno ao gerar pagamento.' }));
  }
};
