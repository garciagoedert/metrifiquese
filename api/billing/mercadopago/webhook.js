/**
 * Metrifique-se CRM - Mercado Pago Webhook Handler
 * Automatically activates/renews tenants on approved payments & authorized subscriptions,
 * and blocks access when recurring subscriptions are cancelled/paused.
 */
const {
  MP_ACCESS_TOKEN,
  getPlan,
  parseBody,
  supabaseFetch,
  mpFetch,
  updateTenantBilling,
  addDaysIsoDate,
  parseExternalRef
} = require('../_shared');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'GET') {
    res.statusCode = 200;
    return res.end(JSON.stringify({
      status: 'active',
      service: 'Metrifique-se Mercado Pago Billing Webhook',
      configured: Boolean(MP_ACCESS_TOKEN)
    }));
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }

  if (!MP_ACCESS_TOKEN) {
    res.statusCode = 503;
    return res.end(JSON.stringify({ error: 'MP_ACCESS_TOKEN not configured' }));
  }

  try {
    const body = await parseBody(req);
    const topic = String(req.query?.topic || req.query?.type || body.type || body.topic || '').toLowerCase();
    const resourceId = req.query?.['data.id'] || req.query?.id || body.data?.id || body.id || '';

    if (!resourceId) {
      res.statusCode = 200;
      return res.end(JSON.stringify({ received: true, ignored: 'no_resource_id' }));
    }

    // 1. Payment event (Checkout Pro Pix/Card OR recurring renewal payment)
    if (topic === 'payment' || topic === 'merchant_order' || (!topic && body.action && String(body.action).includes('payment'))) {
      const paymentRes = await mpFetch(`/v1/payments/${encodeURIComponent(resourceId)}`);
      if (!paymentRes.ok || !paymentRes.data) {
        res.statusCode = 200;
        return res.end(JSON.stringify({ received: true, ignored: 'payment_not_found' }));
      }

      const payment = paymentRes.data;
      const { tenantId, planId, billingMode } = parseExternalRef(payment.external_reference);
      if (!tenantId) {
        res.statusCode = 200;
        return res.end(JSON.stringify({ received: true, ignored: 'missing_tenant_reference' }));
      }

      const plan = getPlan(planId);
      const currentRes = await supabaseFetch(`tenants?id=eq.${encodeURIComponent(tenantId)}&select=*&limit=1`);
      const currentTenant = Array.isArray(currentRes.data) ? currentRes.data[0] : null;

      if (payment.status === 'approved') {
        const nextBillingDate = addDaysIsoDate(currentTenant?.next_billing_date, 30);
        await updateTenantBilling(tenantId, {
          status: 'active',
          plan: plan.name,
          monthly_price: plan.price,
          billing_mode: billingMode,
          next_billing_date: nextBillingDate,
          mp_last_payment_id: String(payment.id),
          updated_at: new Date().toISOString()
        });
        return res.end(JSON.stringify({
          received: true,
          action: 'activated',
          tenant_id: tenantId,
          billing_mode: billingMode,
          next_billing_date: nextBillingDate
        }));
      }

      res.statusCode = 200;
      return res.end(JSON.stringify({ received: true, payment_status: payment.status, tenant_id: tenantId }));
    }

    // 2. Recurring subscription (Preapproval) lifecycle
    if (topic.includes('preapproval') || topic.includes('subscription')) {
      const subRes = await mpFetch(`/preapproval/${encodeURIComponent(resourceId)}`);
      if (!subRes.ok || !subRes.data) {
        res.statusCode = 200;
        return res.end(JSON.stringify({ received: true, ignored: 'subscription_not_found' }));
      }

      const sub = subRes.data;
      const { tenantId, planId } = parseExternalRef(sub.external_reference);
      if (!tenantId) {
        res.statusCode = 200;
        return res.end(JSON.stringify({ received: true, ignored: 'missing_tenant_reference' }));
      }

      const plan = getPlan(planId);
      if (sub.status === 'authorized') {
        const nextBillingDate = sub.next_payment_date
          ? String(sub.next_payment_date).split('T')[0]
          : addDaysIsoDate(null, 30);

        await updateTenantBilling(tenantId, {
          status: 'active',
          plan: plan.name,
          monthly_price: plan.price,
          billing_mode: 'recurring',
          mp_subscription_id: String(sub.id),
          next_billing_date: nextBillingDate,
          updated_at: new Date().toISOString()
        });
        return res.end(JSON.stringify({
          received: true,
          action: 'subscription_authorized',
          tenant_id: tenantId,
          next_billing_date: nextBillingDate
        }));
      }

      if (sub.status === 'cancelled' || sub.status === 'paused') {
        await updateTenantBilling(tenantId, {
          status: 'pending_payment',
          billing_mode: 'recurring',
          mp_subscription_id: String(sub.id),
          updated_at: new Date().toISOString()
        });
        return res.end(JSON.stringify({
          received: true,
          action: 'subscription_blocked',
          sub_status: sub.status,
          tenant_id: tenantId
        }));
      }

      res.statusCode = 200;
      return res.end(JSON.stringify({ received: true, sub_status: sub.status, tenant_id: tenantId }));
    }

    res.statusCode = 200;
    return res.end(JSON.stringify({ received: true, ignored: 'unhandled_topic', topic }));
  } catch (err) {
    console.error('[MP Webhook Error]', err);
    res.statusCode = 200;
    return res.end(JSON.stringify({ received: true, error: err.message }));
  }
};
