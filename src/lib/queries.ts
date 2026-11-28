import { queryContratos } from "./db";
import type {
  ContratoDetalheResponse,
  ContratoResumo,
  DashboardKpis,
  PublicacaoDoerj,
  StatusVigencia,
  TipoAtoDoerj,
} from "@/types/contratos";

interface RawContratoRow {
  id: string | number;
  ordem_planilha: number | null;
  empresa: string;
  processo: string;
  objeto: string;
  contrato: string;
  data_assinatura: string | null;
  publicacao_contrato: string | null;
  termino_original: string;
  termino_atualizado: string;
  valor_atualizado: string | number | null;
  dias_restantes: number;
  status_vigencia: StatusVigencia;
  prorrogado_por_aditivo: boolean;
  dias_prorrogados: number;
  qtd_termos_aditivos: number;
  qtd_apostilamentos: number;
  qtd_extratos: number;
  qtd_outros_atos: number;
  total_publicacoes: number;
  ultima_publicacao_doerj: string | null;
  ultima_varredura_doerj: Date | string | null;
}

interface RawPublicacaoRow {
  id: string | number;
  contrato_id: string | number | null;
  processo: string;
  data_publicacao: string | null;
  edicao_doerj: string | null;
  secao_caderno: string | null;
  tipo_ato: TipoAtoDoerj;
  numero_termo: string | null;
  resumo_ato: string | null;
  nova_data_termino: string | null;
  novo_valor: string | number | null;
  texto_integral: string;
  url_origem: string | null;
  hash_conteudo: string;
  created_at: Date | string;
}

function mapContratoRow(row: RawContratoRow): ContratoResumo {
  return {
    id: Number(row.id),
    ordem_planilha: row.ordem_planilha !== null ? Number(row.ordem_planilha) : null,
    empresa: row.empresa,
    processo: row.processo,
    objeto: row.objeto,
    contrato: row.contrato,
    data_assinatura: row.data_assinatura,
    publicacao_contrato: row.publicacao_contrato,
    termino_original: row.termino_original,
    termino_atualizado: row.termino_atualizado,
    valor_atualizado: row.valor_atualizado !== null ? Number(row.valor_atualizado) : null,
    dias_restantes: Number(row.dias_restantes),
    status_vigencia: row.status_vigencia,
    prorrogado_por_aditivo: Boolean(row.prorrogado_por_aditivo),
    dias_prorrogados: Number(row.dias_prorrogados),
    qtd_termos_aditivos: Number(row.qtd_termos_aditivos),
    qtd_apostilamentos: Number(row.qtd_apostilamentos),
    qtd_extratos: Number(row.qtd_extratos),
    qtd_outros_atos: Number(row.qtd_outros_atos),
    total_publicacoes: Number(row.total_publicacoes),
    ultima_publicacao_doerj: row.ultima_publicacao_doerj,
    ultima_varredura_doerj: row.ultima_varredura_doerj
      ? new Date(row.ultima_varredura_doerj).toISOString()
      : null,
  };
}

function mapPublicacaoRow(row: RawPublicacaoRow): PublicacaoDoerj {
  return {
    id: Number(row.id),
    contrato_id: row.contrato_id !== null ? Number(row.contrato_id) : null,
    processo: row.processo,
    data_publicacao: row.data_publicacao,
    edicao_doerj: row.edicao_doerj,
    secao_caderno: row.secao_caderno,
    tipo_ato: row.tipo_ato,
    numero_termo: row.numero_termo,
    resumo_ato: row.resumo_ato,
    nova_data_termino: row.nova_data_termino,
    novo_valor: row.novo_valor !== null ? Number(row.novo_valor) : null,
    texto_integral: row.texto_integral,
    url_origem: row.url_origem,
    hash_conteudo: row.hash_conteudo,
    created_at: new Date(row.created_at).toISOString(),
  };
}

export interface ContratosQueryFilters {
  status?: string;
  empresa?: string;
  processo?: string;
  q?: string;
}

export async function getDashboardSnapshot(filters: ContratosQueryFilters = {}): Promise<{
  kpis: DashboardKpis;
  contratos: ContratoResumo[];
  empresas: string[];
}> {
  const allRows = await queryContratos<RawContratoRow>(`
    SELECT *
    FROM contratos.vw_resumo_contratos
    ORDER BY dias_restantes ASC, ordem_planilha ASC;
  `);

  const allContratos = allRows.map(mapContratoRow);

  const pubTotals = await queryContratos<{
    total_aditivos: number;
    total_apostilamentos: number;
    total_geral: number;
  }>(`
    SELECT
      COUNT(*) FILTER (WHERE tipo_ato = 'TERMO_ADITIVO')::int AS total_aditivos,
      COUNT(*) FILTER (WHERE tipo_ato = 'APOSTILAMENTO')::int AS total_apostilamentos,
      COUNT(*)::int AS total_geral
    FROM contratos.publicacoes_doerj;
  `);

  const pt = pubTotals[0] || {
    total_aditivos: 0,
    total_apostilamentos: 0,
    total_geral: 0,
  };

  const varreduras = allContratos
    .map((c) => c.ultima_varredura_doerj)
    .filter((d): d is string => Boolean(d))
    .sort();

  const kpis: DashboardKpis = {
    totalContratos: allContratos.length,
    vigentes: allContratos.filter((c) => c.status_vigencia === "VIGENTE").length,
    atencao120d: allContratos.filter((c) => c.status_vigencia === "ATENCAO_120D").length,
    criticos60d: allContratos.filter((c) => c.status_vigencia === "CRITICO_60D").length,
    vencidos: allContratos.filter((c) => c.status_vigencia === "VENCIDO").length,
    prorrogados: allContratos.filter((c) => c.prorrogado_por_aditivo).length,
    contratosVarridos: allContratos.filter((c) => Boolean(c.ultima_varredura_doerj)).length,
    totalAditivos: Number(pt.total_aditivos),
    totalApostilamentos: Number(pt.total_apostilamentos),
    totalPublicacoesCatalogadas: Number(pt.total_geral),
    ultimaVarreduraGlobal: varreduras.length > 0 ? varreduras[varreduras.length - 1] : null,
  };

  const empresas = [...new Set(allContratos.map((c) => c.empresa))].sort((a, b) =>
    a.localeCompare(b, "pt-BR")
  );

  // Aplica filtros opcionais caso solicitados via API Route
  let filtered = allContratos;
  if (filters.status && filters.status !== "TODOS") {
    if (filters.status === "PRORROGADOS") {
      filtered = filtered.filter((c) => c.prorrogado_por_aditivo);
    } else {
      filtered = filtered.filter((c) => c.status_vigencia === filters.status);
    }
  }
  if (filters.empresa) {
    const empLower = filters.empresa.toLowerCase();
    filtered = filtered.filter((c) => c.empresa.toLowerCase().includes(empLower));
  }
  if (filters.processo) {
    const procLower = filters.processo.toLowerCase().trim();
    filtered = filtered.filter((c) => c.processo.toLowerCase().includes(procLower));
  }
  if (filters.q) {
    const qLower = filters.q.toLowerCase().trim();
    filtered = filtered.filter(
      (c) =>
        c.empresa.toLowerCase().includes(qLower) ||
        c.objeto.toLowerCase().includes(qLower) ||
        c.contrato.toLowerCase().includes(qLower) ||
        c.processo.toLowerCase().includes(qLower)
    );
  }

  return {
    kpis,
    contratos: filtered,
    empresas,
  };
}

export async function getContratoDetalheById(
  contratoId: number
): Promise<ContratoDetalheResponse | null> {
  const contratoRows = await queryContratos<RawContratoRow>(
    `
    SELECT *
    FROM contratos.vw_resumo_contratos
    WHERE id = $1
    LIMIT 1;
    `,
    [contratoId]
  );

  if (contratoRows.length === 0) {
    return null;
  }

  const contrato = mapContratoRow(contratoRows[0]);

  const pubRows = await queryContratos<RawPublicacaoRow>(
    `
    SELECT *
    FROM contratos.publicacoes_doerj
    WHERE contrato_id = $1
    ORDER BY data_publicacao DESC NULLS LAST, id DESC;
    `,
    [contratoId]
  );

  return {
    contrato,
    publicacoes: pubRows.map(mapPublicacaoRow),
  };
}
