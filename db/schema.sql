-- =============================================================================
-- Sistema de Monitoramento de Contratos SEPLAG-RJ & Catalogação DOERJ
-- Schema dedicado exclusivo: contratos
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS contratos;

-- Permissões para uso opcional via Supabase Data API (@supabase/supabase-js .schema('contratos'))
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    GRANT USAGE ON SCHEMA contratos TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA contratos GRANT SELECT ON TABLES TO anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA contratos GRANT ALL ON TABLES TO service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA contratos GRANT USAGE, SELECT ON SEQUENCES TO service_role;
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 1. Função utilitária de cálculo de status de vigência (no schema contratos)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION contratos.calcular_status_vigencia(
  p_termino date,
  p_referencia date DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo')::date
)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_termino < p_referencia THEN 'VENCIDO'
    WHEN (p_termino - p_referencia) <= 60 THEN 'CRITICO_60D'
    WHEN (p_termino - p_referencia) <= 120 THEN 'ATENCAO_120D'
    ELSE 'VIGENTE'
  END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Tabela principal: contratos.contratos
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS contratos.contratos (
  id bigserial PRIMARY KEY,
  ordem_planilha integer,
  empresa text NOT NULL,
  processo text NOT NULL,
  objeto text NOT NULL,
  contrato text NOT NULL,
  data_assinatura date,
  publicacao_contrato date,
  termino_original date NOT NULL,
  termino_atualizado date NOT NULL,
  valor_atualizado numeric(14, 2),
  valor_original numeric(14, 2),
  valor_global_atual numeric(14, 2),
  percentual_aditivo_25 numeric(6, 2) NOT NULL DEFAULT 0,
  legislacao text,
  notas_empenho jsonb NOT NULL DEFAULT '[]'::jsonb,
  status_vigencia text NOT NULL DEFAULT 'VIGENTE'
    CHECK (status_vigencia IN ('VENCIDO', 'CRITICO_60D', 'ATENCAO_120D', 'VIGENTE')),
  ultima_varredura_doerj timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_contratos_processo_contrato UNIQUE (processo, contrato)
);

-- Evolução idempotente de colunas na tabela contratos.contratos
ALTER TABLE contratos.contratos
  ADD COLUMN IF NOT EXISTS valor_original numeric(14, 2),
  ADD COLUMN IF NOT EXISTS valor_global_atual numeric(14, 2),
  ADD COLUMN IF NOT EXISTS percentual_aditivo_25 numeric(6, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS legislacao text,
  ADD COLUMN IF NOT EXISTS notas_empenho jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_contratos_processo
  ON contratos.contratos (processo);

CREATE INDEX IF NOT EXISTS idx_contratos_termino_atualizado
  ON contratos.contratos (termino_atualizado);

CREATE INDEX IF NOT EXISTS idx_contratos_status_vigencia
  ON contratos.contratos (status_vigencia);

CREATE INDEX IF NOT EXISTS idx_contratos_empresa
  ON contratos.contratos (empresa);

-- Trigger para manter updated_at e status_vigencia sincronizados em contratos.contratos
CREATE OR REPLACE FUNCTION contratos.tg_sync_contrato_metadata()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.termino_atualizado IS NULL THEN
    NEW.termino_atualizado := NEW.termino_original;
  END IF;

  NEW.status_vigencia := contratos.calcular_status_vigencia(
    NEW.termino_atualizado,
    (now() AT TIME ZONE 'America/Sao_Paulo')::date
  );

  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_contrato_metadata ON contratos.contratos;
CREATE TRIGGER trg_sync_contrato_metadata
  BEFORE INSERT OR UPDATE ON contratos.contratos
  FOR EACH ROW
  EXECUTE FUNCTION contratos.tg_sync_contrato_metadata();

-- -----------------------------------------------------------------------------
-- 3. Tabela de publicações coletadas: contratos.publicacoes_doerj
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS contratos.publicacoes_doerj (
  id bigserial PRIMARY KEY,
  contrato_id bigint REFERENCES contratos.contratos(id) ON DELETE CASCADE,
  processo text NOT NULL,
  data_publicacao date,
  edicao_doerj text,
  secao_caderno text,
  tipo_ato text NOT NULL
    CHECK (tipo_ato IN ('TERMO_ADITIVO', 'APOSTILAMENTO', 'EXTRATO_CONTRATO', 'OUTROS')),
  numero_termo text,
  resumo_ato text,
  nova_data_termino date,
  novo_valor numeric(14, 2),
  tipo_alteracao_valor text,
  impacto_25_porcento boolean NOT NULL DEFAULT false,
  notas_empenho text[] NOT NULL DEFAULT '{}',
  validado_manualmente boolean NOT NULL DEFAULT false,
  texto_integral text NOT NULL,
  url_origem text,
  hash_conteudo text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Evolução idempotente de colunas na tabela contratos.publicacoes_doerj
ALTER TABLE contratos.publicacoes_doerj
  ADD COLUMN IF NOT EXISTS tipo_alteracao_valor text,
  ADD COLUMN IF NOT EXISTS impacto_25_porcento boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS notas_empenho text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS validado_manualmente boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Índice único idempotente exigido para reexecuções seguras do coletor DOERJ
CREATE UNIQUE INDEX IF NOT EXISTS uq_publicacoes_doerj_processo_hash
  ON contratos.publicacoes_doerj (processo, hash_conteudo);

CREATE INDEX IF NOT EXISTS idx_publicacoes_doerj_contrato_id
  ON contratos.publicacoes_doerj (contrato_id, data_publicacao DESC);

CREATE INDEX IF NOT EXISTS idx_publicacoes_doerj_tipo_ato
  ON contratos.publicacoes_doerj (tipo_ato);

-- -----------------------------------------------------------------------------
-- 4. View analítica consolidada: contratos.vw_resumo_contratos
-- -----------------------------------------------------------------------------
DROP VIEW IF EXISTS contratos.vw_resumo_contratos;
CREATE VIEW contratos.vw_resumo_contratos AS
WITH hoje AS (
  SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS data_ref
),
agregado_pub AS (
  SELECT
    p.contrato_id,
    COUNT(*) FILTER (WHERE p.tipo_ato = 'TERMO_ADITIVO')::integer AS qtd_termos_aditivos,
    COUNT(*) FILTER (WHERE p.tipo_ato = 'APOSTILAMENTO')::integer AS qtd_apostilamentos,
    COUNT(*) FILTER (WHERE p.tipo_ato = 'EXTRATO_CONTRATO')::integer AS qtd_extratos,
    COUNT(*) FILTER (WHERE p.tipo_ato = 'OUTROS')::integer AS qtd_outros_atos,
    COUNT(*)::integer AS total_publicacoes,
    MAX(p.data_publicacao) AS ultima_publicacao_doerj
  FROM contratos.publicacoes_doerj p
  WHERE p.contrato_id IS NOT NULL
  GROUP BY p.contrato_id
)
SELECT
  c.id,
  c.ordem_planilha,
  c.empresa,
  c.processo,
  c.objeto,
  c.contrato,
  c.data_assinatura,
  c.publicacao_contrato,
  c.termino_original,
  c.termino_atualizado,
  c.valor_atualizado,
  c.valor_original,
  c.valor_global_atual,
  c.percentual_aditivo_25,
  c.legislacao,
  c.notas_empenho,
  (c.termino_atualizado - h.data_ref)::integer AS dias_restantes,
  contratos.calcular_status_vigencia(c.termino_atualizado, h.data_ref) AS status_vigencia,
  (c.termino_atualizado > c.termino_original) AS prorrogado_por_aditivo,
  GREATEST(0, (c.termino_atualizado - c.termino_original))::integer AS dias_prorrogados,
  COALESCE(a.qtd_termos_aditivos, 0) AS qtd_termos_aditivos,
  COALESCE(a.qtd_apostilamentos, 0) AS qtd_apostilamentos,
  COALESCE(a.qtd_extratos, 0) AS qtd_extratos,
  COALESCE(a.qtd_outros_atos, 0) AS qtd_outros_atos,
  COALESCE(a.total_publicacoes, 0) AS total_publicacoes,
  a.ultima_publicacao_doerj,
  c.ultima_varredura_doerj,
  c.created_at,
  c.updated_at
FROM contratos.contratos c
CROSS JOIN hoje h
LEFT JOIN agregado_pub a ON a.contrato_id = c.id;

-- Garantir leitura na view para roles do Supabase caso aplicável
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    GRANT SELECT ON contratos.contratos TO anon, authenticated, service_role;
    GRANT SELECT ON contratos.publicacoes_doerj TO anon, authenticated, service_role;
    GRANT SELECT ON contratos.vw_resumo_contratos TO anon, authenticated, service_role;
    GRANT ALL ON contratos.contratos TO service_role;
    GRANT ALL ON contratos.publicacoes_doerj TO service_role;
  END IF;
END
$$;
