-- ====================================================================
-- METRIFIQUE-SE CRM — MIGRAÇÃO V2: MULTI-ACESSO, AUDITORIA E ORIGENS
-- Execute este script no SQL Editor do Supabase (idempotente)
-- ====================================================================

-- 1. Multi-acesso e papéis (admin / gestor / vendedor)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS crm_role VARCHAR(30) DEFAULT 'vendedor';

-- 2. Diferenciação de leads: responsável, data de entrada e autor do cadastro
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS assigned_to VARCHAR(255) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS entry_date TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS created_by VARCHAR(255) REFERENCES public.profiles(id) ON DELETE SET NULL;

-- Retrocompatibilidade: preencher entry_date nos leads já existentes
UPDATE public.leads
SET entry_date = COALESCE(entry_date, created_at, NOW())
WHERE entry_date IS NULL;

-- 3. Responsável em oportunidades / deals
ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS assigned_to VARCHAR(255) REFERENCES public.profiles(id) ON DELETE SET NULL;

-- 4. Tabela de Histórico Global de Ações (Audit Log)
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id VARCHAR(255) PRIMARY KEY,
  tenant_id VARCHAR(255) NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id VARCHAR(255),
  user_name VARCHAR(255),
  entity_type VARCHAR(50) NOT NULL,
  entity_id VARCHAR(255),
  entity_name VARCHAR(255),
  action_type VARCHAR(60) NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Permitir tudo em activity_logs" ON public.activity_logs;
CREATE POLICY "Permitir tudo em activity_logs"
  ON public.activity_logs
  FOR ALL
  TO public
  USING (true)
  WITH CHECK (true);

GRANT ALL ON TABLE public.activity_logs TO anon, authenticated, service_role;

-- 5. Índices para performance em filtros, histórico e isolamento por responsável
CREATE INDEX IF NOT EXISTS idx_activity_logs_tenant_created
  ON public.activity_logs (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_leads_tenant_assigned
  ON public.leads (tenant_id, assigned_to);

CREATE INDEX IF NOT EXISTS idx_leads_tenant_entry_date
  ON public.leads (tenant_id, entry_date DESC);

CREATE INDEX IF NOT EXISTS idx_deals_tenant_assigned
  ON public.deals (tenant_id, assigned_to);
