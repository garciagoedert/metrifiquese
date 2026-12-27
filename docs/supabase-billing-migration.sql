-- Optional migration to enable automatic renewal tracking & Mercado Pago metadata.
-- Run this once in Supabase Dashboard -> SQL Editor.
-- Existing tenants stay active (status = 'active') with zero impact.

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS next_billing_date date,
  ADD COLUMN IF NOT EXISTS billing_phone text,
  ADD COLUMN IF NOT EXISTS billing_mode text, -- 'monthly' | 'recurring'
  ADD COLUMN IF NOT EXISTS mp_subscription_id text,
  ADD COLUMN IF NOT EXISTS mp_last_payment_id text;
