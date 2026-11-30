export type StatusVigencia = "VENCIDO" | "CRITICO_60D" | "ATENCAO_120D" | "VIGENTE";

export type TipoAtoDoerj =
  | "TERMO_ADITIVO"
  | "APOSTILAMENTO"
  | "EXTRATO_CONTRATO"
  | "OUTROS";

export type TipoAlteracaoValor =
  | "CONTRATO_ORIGINAL"
  | "PRORROGACAO_RENOVACAO"
  | "REAJUSTE_REPACTUACAO"
  | "ACRESCIMO"
  | "SUPRESSAO"
  | "SEM_ALTERACAO";

export interface NotaEmpenhoItem {
  ne: string;
  data_publicacao: string | null;
  tipo_ato: TipoAtoDoerj;
  numero_termo: string | null;
  edicao_doerj: string | null;
  publicacao_id: number;
}

export interface ContratoResumo {
  id: number;
  ordem_planilha: number | null;
  empresa: string;
  processo: string;
  objeto: string;
  contrato: string;
  data_assinatura: string | null;
  publicacao_contrato: string | null;
  termino_original: string;
  termino_atualizado: string;
  valor_atualizado: number | null;
  valor_original: number | null;
  valor_global_atual: number | null;
  percentual_aditivo_25: number;
  legislacao: string | null;
  notas_empenho: NotaEmpenhoItem[];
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
  ultima_varredura_doerj: string | null;
}

export interface PublicacaoDoerj {
  id: number;
  contrato_id: number | null;
  processo: string;
  data_publicacao: string | null;
  edicao_doerj: string | null;
  secao_caderno: string | null;
  tipo_ato: TipoAtoDoerj;
  numero_termo: string | null;
  resumo_ato: string | null;
  nova_data_termino: string | null;
  novo_valor: number | null;
  tipo_alteracao_valor: TipoAlteracaoValor | null;
  impacto_25_porcento: boolean;
  notas_empenho: string[];
  validado_manualmente: boolean;
  texto_integral: string;
  url_origem: string | null;
  hash_conteudo: string;
  created_at: string;
}

export interface DashboardKpis {
  totalContratos: number;
  vigentes: number;
  atencao120d: number;
  criticos60d: number;
  vencidos: number;
  prorrogados: number;
  contratosVarridos: number;
  totalAditivos: number;
  totalApostilamentos: number;
  totalPublicacoesCatalogadas: number;
  ultimaVarreduraGlobal: string | null;
}

export interface ContratoDetalheResponse {
  contrato: ContratoResumo;
  publicacoes: PublicacaoDoerj[];
}
