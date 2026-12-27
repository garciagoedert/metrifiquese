/**
 * Metrifique-se CRM - Stripe Webhook Handler (International / USD)
 * Activates/renews tenants on checkout.session.completed and invoice.paid,
 * and blocks access on customer.subscription.deleted or invoice.payment_failed.
 */
const {
  STRIPE_SECRET_KEY,
  STRIPE_WEBHOOK_SECRET,
  getPlan,
  readRawBody,
  supabaseFetch,
  stripeFetch,
  verifyStripeSignature,
  updateTenantBilling,
  addDaysIsoDate
} = require('../_shared');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'GET') {
    res.statusCode = 200;
    return res.end(JSON.stringify({
      status: 'active',
      service: 'Metrifique-se Stripe Billing Webhook',
      configured: Boolean(STRIPE_SECRET_KEY),
      signature_verification: Boolean(STRIPE_WEBHOOK_SECRET)
    }));
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }

  if (!STRIPE_SECRET_KEY) {
    res.statusCode = 503;
    return res.end(JSON.stringify({ error: 'STRIPE_SECRET_KEY not configured' }));
  }

  try {
    const rawBody = await readRawBody(req);
    const sig = req.headers['stripe-signature'];
    if (STRIPE_WEBHOOK_SECRET && !verifyStripeSignature(rawBody, sig, STRIPE_WEBHOOK_SECRET)) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: 'Invalid Stripe webhook signature' }));
    }

    const event = rawBody ? JSON.parse(rawBody) : {};
    const type = String(event.type || '');
    const obj = event.data?.object || {};

    // 1. Checkout completed (one-time monthly payment OR new recurring subscription)
    if (type === 'checkout.session.completed') {
      const tenantId = obj.metadata?.tenant_id || obj.client_reference_id || '';
      if (!tenantId) {
        res.statusCode = 200;
        return res.end(JSON.stringify({ received: true, ignored: 'missing_tenant_id' }));
      }
      const plan = getPlan(obj.metadata?.plan_id);
      const billingMode = obj.mode === 'subscription' || obj.metadata?.billing_mode === 'recurring' ? 'recurring' : 'monthly';
      const currentRes = await supabaseFetch(`tenants?id=eq.${encodeURIComponent(tenantId)}&select=*&limit=1`);
      const currentTenant = Array.isArray(currentRes.data) ? currentRes.data[0] : null;
      const nextBillingDate = addDaysIsoDate(currentTenant?.next_billing_date, 30);

      await updateTenantBilling(tenantId, {
        status: 'active',
        plan: plan.name,
        monthly_price: plan.price_usd,
        billing_mode: billingMode,
        next_billing_date: nextBillingDate,
        mp_subscription_id: obj.subscription ? String(obj.subscription) : (currentTenant?.mp_subscription_id || null),
        mp_last_payment_id: String(obj.payment_intent || obj.id || ''),
        updated_at: new Date().toISOString()
      });

      return res.end(JSON.stringify({ received: true, action: 'activated', provider: 'stripe', tenant_id: tenantId, next_billing_date: nextBillingDate }));
    }

    // 2. Recurring renewal invoice paid
    if (type === 'invoice.paid') {
      const subId = obj.subscription ? String(obj.subscription) : '';
      let tenantId = obj.subscription_details?.metadata?.tenant_id || obj.metadata?.tenant_id || '';
      let planId = obj.subscription_details?.metadata?.plan_id || obj.metadata?.plan_id || 'professional';

      if (!tenantId && subId) {
        const subRes = await stripeFetch(`/subscriptions/${encodeURIComponent(subId)}`);
        if (subRes.ok && subRes.data) {
          tenantId = subRes.data.metadata?.tenant_id || '';
          planId = subRes.data.metadata?.plan_id || planId;
        }
      }
      if (!tenantId) {
        res.statusCode = 200;
        return res.end(JSON.stringify({ received: true, ignored: 'missing_tenant_id' }));
      }

      const plan = getPlan(planId);
      const currentRes = await supabaseFetch(`tenants?id=eq.${encodeURIComponent(tenantId)}&select=*&limit=1`);
      const currentTenant = Array.isArray(currentRes.data) ? currentRes.data[0] : null;
      const nextBillingDate = addDaysIsoDate(currentTenant?.next_billing_date, 30);

      await updateTenantBilling(tenantId, {
        status: 'active',
        plan: plan.name,
        monthly_price: plan.price_usd,
        billing_mode: 'recurring',
        next_billing_date: nextBillingDate,
        mp_subscription_id: subId || null,
        mp_last_payment_id: String(obj.payment_intent || obj.id || ''),
        updated_at: new Date().toISOString()
      });

      return res.end(JSON.stringify({ received: true, action: 'renewed', provider: 'stripe', tenant_id: tenantId, next_billing_date: nextBillingDate }));
    }

    // 3. Subscription cancelled or renewal payment failed -> block access
    if (type === 'customer.subscription.deleted' || type === 'invoice.payment_failed') {
      let tenantId = obj.metadata?.tenant_id || obj.subscription_details?.metadata?.tenant_id || '';
      const subId = type === 'customer.subscription.deleted' ? String(obj.id || '') : String(obj.subscription || '');

      if (!tenantId && subId) {
        const subRes = await stripeFetch(`/subscriptions/${encodeURIComponent(subId)}`);
        if (subRes.ok && subRes.data) tenantId = subRes.data.metadata?.tenant_id || '';
      }
      if (!tenantId) {
        res.statusCode = 200;
        return res.end(JSON.stringify({ received: true, ignored: 'missing_tenant_id' }));
      }

      await updateTenantBilling(tenantId, {
        status: 'pending_payment',
        billing_mode: 'recurring',
        updated_at: new Date().toISOString()
      });

      return res.end(JSON.stringify({ received: true, action: 'blocked', provider: 'stripe', event: type, tenant_id: tenantId }));
    }

    res.statusCode = 200;
    return res.end(JSON.stringify({ received: true, ignored: 'unhandled_event', type }));
  } catch (err) {
    console.error('[Stripe Webhook Error]', err);
    res.statusCode = 200;
    return res.end(JSON.stringify({ received: true, error: err.message }));
  }
};
