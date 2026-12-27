/**
 * Metrifique-se CRM - Create Checkout (Mercado Pago for BRL / Stripe for USD).
 * POST /api/billing/checkout
 * Body: { tenant_id, email, plan_id: 'professional'|'enterprise', billing_mode: 'monthly'|'recurring', provider?: 'mercadopago'|'stripe', locale?: 'pt-BR'|'en' }
 */
const {
  MP_ACCESS_TOKEN,
  STRIPE_SECRET_KEY,
  getPlan,
  getBaseUrl,
  parseBody,
  supabaseFetch,
  stripeFetch,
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

  try {
    const body = await parseBody(req);
    const tenantId = String(body.tenant_id || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const plan = getPlan(body.plan_id);
    const billingMode = body.billing_mode === 'recurring' ? 'recurring' : 'monthly';
    const isStripe = body.provider === 'stripe' || String(body.currency || '').toUpperCase() === 'USD' || String(body.locale || '').toLowerCase().startsWith('en');

    if (!tenantId) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ success: false, error: 'tenant_id obrigatório.' }));
    }

    if (isStripe && !STRIPE_SECRET_KEY) {
      res.statusCode = 503;
      return res.end(JSON.stringify({
        success: false,
        code: 'STRIPE_NOT_CONFIGURED',
        error: 'Stripe checkout is not configured yet. Add STRIPE_SECRET_KEY in Vercel Environment Variables.'
      }));
    }
    if (!isStripe && !MP_ACCESS_TOKEN) {
      res.statusCode = 503;
      return res.end(JSON.stringify({
        success: false,
        code: 'MP_NOT_CONFIGURED',
        error: 'Pagamento automático ainda não configurado. Adicione MP_ACCESS_TOKEN nas variáveis de ambiente da Vercel.'
      }));
    }

    // Confirm tenant exists in Supabase
    const tenantRes = await supabaseFetch(`tenants?id=eq.${encodeURIComponent(tenantId)}&select=id,name,status&limit=1`);
    if (!tenantRes.ok || !Array.isArray(tenantRes.data) || tenantRes.data.length === 0) {
      res.statusCode = 404;
      return res.end(JSON.stringify({ success: false, error: isStripe ? 'Company not found.' : 'Empresa não encontrada no banco de dados.' }));
    }

    const baseUrl = getBaseUrl(req);
    const returnBase = `${baseUrl}/src/html/login.html`;

    // ===== STRIPE (International / USD) =====
    if (isStripe) {
      const unitAmountCents = Math.round(plan.price_usd * 100);
      const isRecurring = billingMode === 'recurring';
      const params = new URLSearchParams();
      params.set('mode', isRecurring ? 'subscription' : 'payment');
      params.set('success_url', `${returnBase}?payment=success&provider=stripe&mode=${billingMode}&tenant_id=${encodeURIComponent(tenantId)}&lang=en`);
      params.set('cancel_url', `${returnBase}?payment=failure&provider=stripe&mode=${billingMode}&tenant_id=${encodeURIComponent(tenantId)}&lang=en`);
      params.set('client_reference_id', tenantId);
      params.set('metadata[tenant_id]', tenantId);
      params.set('metadata[plan_id]', plan.id);
      params.set('metadata[billing_mode]', billingMode);
      if (email && email.includes('@')) params.set('customer_email', email);

      params.set('line_items[0][quantity]', '1');
      params.set('line_items[0][price_data][currency]', 'usd');
      params.set('line_items[0][price_data][unit_amount]', String(unitAmountCents));
      params.set('line_items[0][price_data][product_data][name]', `Metrifique-se CRM — ${plan.name_en}${isRecurring ? ' (Monthly Subscription)' : ' (30 Days)'}`);
      if (isRecurring) {
        params.set('line_items[0][price_data][recurring][interval]', 'month');
        params.set('subscription_data[metadata][tenant_id]', tenantId);
        params.set('subscription_data[metadata][plan_id]', plan.id);
        params.set('subscription_data[metadata][billing_mode]', 'recurring');
      }

      const stRes = await stripeFetch('/checkout/sessions', {
        method: 'POST',
        body: params.toString()
      });

      if (!stRes.ok || !stRes.data?.url) {
        res.statusCode = 502;
        return res.end(JSON.stringify({
          success: false,
          error: stRes.data?.error?.message || 'Failed to create Stripe Checkout session.',
          details: stRes.data
        }));
      }

      res.statusCode = 200;
      return res.end(JSON.stringify({
        success: true,
        provider: 'stripe',
        billing_mode: billingMode,
        currency: 'USD',
        plan_id: plan.id,
        plan_name: plan.name_en,
        amount: plan.price_usd,
        session_id: stRes.data.id,
        checkout_url: stRes.data.url
      }));
    }

    // ===== MERCADO PAGO (Brazil / BRL) =====
    const notificationUrl = `${baseUrl}/api/billing/mercadopago/webhook`;
    const externalRef = `${tenantId}|${plan.id}|${billingMode}`;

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
