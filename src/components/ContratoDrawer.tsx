"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  Landmark,
  Receipt,
  Scale,
  Search,
  TrendingUp,
  X,
} from "lucide-react";
import type {
  ContratoDetalheResponse,
  ContratoResumo,
  PublicacaoDoerj,
  TipoAlteracaoValor,
  TipoAtoDoerj,
} from "@/types/contratos";
import {
  formatCurrencyBr,
  formatDateTimeBr,
  formatIsoDateBr,
  formatPrazoLabel,
  getStatusMeta,
  getTipoAtoMeta,
} from "@/lib/formatters";

interface ContratoDrawerProps {
  contrato: ContratoResumo | null;
  onClose: () => void;
  onContratoUpdated?: (updatedContrato: ContratoResumo) => void;
}

type TimelineFilter = "TODOS" | TipoAtoDoerj;

const TIPO_ALTERACAO_LABEL: Record<TipoAlteracaoValor, string> = {
  CONTRATO_ORIGINAL: "Contrato Original",
  PRORROGACAO_RENOVACAO: "Prorrogação / Renovação (não consome 25%)",
  REAJUSTE_REPACTUACAO: "Reajuste IPCA / Repactuação (não consome 25%)",
  ACRESCIMO: "Acréscimo Quantitativo (consome 25%)",
  SUPRESSAO: "Supressão Quantitativa (abate 25%)",
  SEM_ALTERACAO: "Sem alteração financeira",
};

export function ContratoDrawer({
  contrato,
  onClose,
  onContratoUpdated,
}: ContratoDrawerProps) {
  const [currentContrato, setCurrentContrato] = useState<ContratoResumo | null>(contrato);
  const [loading, setLoading] = useState<boolean>(() => Boolean(contrato));
  const [error, setError] = useState<string | null>(null);
  const [publicacoes, setPublicacoes] = useState<PublicacaoDoerj[]>([]);
  const [tipoFilter, setTipoFilter] = useState<TimelineFilter>("TODOS");
  const [searchTerm, setSearchTerm] = useState("");
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Estado de reclassificação manual
  const [editingPubId, setEditingPubId] = useState<number | null>(null);
  const [editTipoAto, setEditTipoAto] = useState<TipoAtoDoerj>("OUTROS");
  const [editNumeroTermo, setEditNumeroTermo] = useState("");
  const [editResumoAto, setEditResumoAto] = useState("");
  const [editNovaData, setEditNovaData] = useState("");
  const [editNovoValor, setEditNovoValor] = useState("");
  const [editTipoValor, setEditTipoValor] = useState<TipoAlteracaoValor>("SEM_ALTERACAO");
  const [savingEdit, setSavingEdit] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!contrato) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [contrato, onClose]);

  useEffect(() => {
    if (!contrato) return;

    const controller = new AbortController();

    fetch(`/api/contratos/${contrato.id}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as ContratoDetalheResponse;
      })
      .then((data) => {
        setCurrentContrato(data.contrato);
        setPublicacoes(data.publicacoes);
        const initialExpanded: Record<number, boolean> = {};
        data.publicacoes.forEach((p, idx) => {
          if (p.tipo_ato === "TERMO_ADITIVO" || p.tipo_ato === "APOSTILAMENTO" || idx === 0) {
            initialExpanded[p.id] = true;
          }
        });
        setExpandedIds(initialExpanded);
        setError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Erro ao carregar publicações.");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [contrato]);

  const filteredPublicacoes = useMemo(() => {
    return publicacoes.filter((p) => {
      if (tipoFilter !== "TODOS" && p.tipo_ato !== tipoFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase().trim();
        return (
          p.texto_integral.toLowerCase().includes(q) ||
          (p.resumo_ato || "").toLowerCase().includes(q) ||
          (p.numero_termo || "").toLowerCase().includes(q) ||
          (p.edicao_doerj || "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [publicacoes, tipoFilter, searchTerm]);

  const financialEvents = useMemo(() => {
    return [...publicacoes]
      .filter(
        (p) =>
          (p.tipo_ato === "EXTRATO_CONTRATO" ||
            p.tipo_ato === "TERMO_ADITIVO" ||
            p.tipo_ato === "APOSTILAMENTO") &&
          p.novo_valor !== null
      )
      .sort((a, b) => (a.data_publicacao || "").localeCompare(b.data_publicacao || ""));
  }, [publicacoes]);

  const financialBreakdown = useMemo(() => {
    let somaAditivos = 0;
    let somaApostilamentos = 0;
    for (const ev of financialEvents) {
      if (ev.novo_valor === null) continue;
      const signed = ev.tipo_alteracao_valor === "SUPRESSAO" ? -ev.novo_valor : ev.novo_valor;
      if (ev.tipo_ato === "TERMO_ADITIVO") somaAditivos += signed;
      if (ev.tipo_ato === "APOSTILAMENTO") somaApostilamentos += signed;
    }
    return { somaAditivos, somaApostilamentos };
  }, [financialEvents]);

  if (!currentContrato) return null;

  const statusMeta = getStatusMeta(currentContrato.status_vigencia);
  const pct25 = currentContrato.percentual_aditivo_25 ?? 0;
  const pct25Clamped = Math.max(0, Math.min(100, (pct25 / 25) * 100));
  const pct25Disponivel = Number((25 - pct25).toFixed(2));

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // ignore
    }
  };

  const toggleExpanded = (id: number) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const startEditing = (pub: PublicacaoDoerj) => {
    setEditingPubId(pub.id);
    setEditTipoAto(pub.tipo_ato);
    setEditNumeroTermo(pub.numero_termo || "");
    setEditResumoAto(pub.resumo_ato || "");
    setEditNovaData(pub.nova_data_termino || "");
    setEditNovoValor(pub.novo_valor !== null ? String(pub.novo_valor) : "");
    setEditTipoValor(pub.tipo_alteracao_valor || "SEM_ALTERACAO");
    setSaveError(null);
  };

  const handleSaveReclassificacao = async (pubId: number) => {
    setSavingEdit(true);
    setSaveError(null);
    try {
      const res = await fetch(`/api/publicacoes/${pubId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tipo_ato: editTipoAto,
          numero_termo: editNumeroTermo || null,
          resumo_ato: editResumoAto || null,
          nova_data_termino: editNovaData || null,
          novo_valor: editNovoValor === "" ? null : Number(editNovoValor),
          tipo_alteracao_valor: editTipoValor,
          impacto_25_porcento: editTipoValor === "ACRESCIMO" || editTipoValor === "SUPRESSAO",
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as ContratoDetalheResponse;
      setCurrentContrato(data.contrato);
      setPublicacoes(data.publicacoes);
      setEditingPubId(null);
      if (onContratoUpdated) {
        onContratoUpdated(data.contrato);
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Erro ao salvar reclassificação.");
    } finally {
      setSavingEdit(false);
    }
  };

  const renderHighlightedText = (text: string, query: string) => {
    const trimmed = query.trim();
    if (!trimmed) return text;
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const parts = text.split(new RegExp(`(${escaped})`, "gi"));
    return parts.map((part, idx) =>
      part.toLowerCase() === trimmed.toLowerCase() ? (
        <mark key={idx} className="bg-amber-200 text-slate-900 rounded px-0.5">
          {part}
        </mark>
      ) : (
        <React.Fragment key={idx}>{part}</React.Fragment>
      )
    );
  };

  const counts = {
    TODOS: publicacoes.length,
    TERMO_ADITIVO: publicacoes.filter((p) => p.tipo_ato === "TERMO_ADITIVO").length,
    APOSTILAMENTO: publicacoes.filter((p) => p.tipo_ato === "APOSTILAMENTO").length,
    EXTRATO_CONTRATO: publicacoes.filter((p) => p.tipo_ato === "EXTRATO_CONTRATO").length,
    OUTROS: publicacoes.filter((p) => p.tipo_ato === "OUTROS").length,
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-[1px] transition-opacity"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-contrato-titulo"
      onClick={onClose}
    >
      <div
        className="relative flex h-full w-full max-w-3xl flex-col bg-white shadow-2xl border-l border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Institutional Header */}
        <div className="border-b border-slate-200 bg-[#0c2340] px-6 py-5 text-white">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 mb-1.5">
                <span className="font-mono font-semibold text-white bg-white/15 px-2 py-0.5 rounded">
                  Contrato {currentContrato.contrato}
                </span>
                {currentContrato.legislacao && (
                  <span className="inline-flex items-center gap-1 rounded bg-sky-500/25 border border-sky-400/30 px-2 py-0.5 font-medium text-sky-100">
                    <Scale className="h-3 w-3" />
                    {currentContrato.legislacao}
                  </span>
                )}
                <span>•</span>
                <button
                  id="btn-copiar-processo-drawer"
                  type="button"
                  onClick={() => handleCopy("sei", currentContrato.processo)}
                  className="inline-flex items-center gap-1.5 font-mono text-slate-200 hover:text-white transition-colors cursor-pointer"
                  title="Copiar número do Processo SEI"
                >
                  <span>{currentContrato.processo}</span>
                  {copiedKey === "sei" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 opacity-75" />
                  )}
                </button>
              </div>
              <h2
                id="drawer-contrato-titulo"
                className="text-lg font-semibold leading-snug text-white"
              >
                {currentContrato.empresa}
              </h2>
            </div>

            <button
              id="btn-fechar-drawer"
              type="button"
              onClick={onClose}
              className="rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
              aria-label="Fechar detalhes do contrato"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2.5 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium ${statusMeta.badgeClass}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
              {statusMeta.label} — {formatPrazoLabel(currentContrato.dias_restantes)}
            </span>

            {currentContrato.prorrogado_por_aditivo && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 border border-emerald-400/30 px-2.5 py-1 font-medium text-emerald-100">
                Prorrogado (+{currentContrato.dias_prorrogados} dias desde 1º venc.)
              </span>
            )}

            <span className="ml-auto text-slate-300 flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />
              Varredura: {formatDateTimeBr(currentContrato.ultima_varredura_doerj)}
            </span>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 bg-[#f8fafc]">
          {/* Resumo Contratual */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Objeto Contratual
              </h3>
              <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                {currentContrato.objeto}
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t border-slate-100 text-xs">
              <div>
                <span className="block text-slate-500">Assinatura</span>
                <span className="mt-0.5 block font-mono font-medium text-slate-900 tabular-nums">
                  {formatIsoDateBr(currentContrato.data_assinatura)}
                </span>
              </div>
              <div>
                <span className="block text-slate-500">Publicação</span>
                <span className="mt-0.5 block font-mono font-medium text-slate-900 tabular-nums">
                  {formatIsoDateBr(currentContrato.publicacao_contrato)}
                </span>
              </div>
              <div>
                <span className="block text-slate-500">1º Vencimento (Extrato)</span>
                <span
                  className={`mt-0.5 block font-mono font-medium tabular-nums ${
                    currentContrato.prorrogado_por_aditivo
                      ? "text-slate-400 line-through"
                      : "text-slate-900"
                  }`}
                >
                  {formatIsoDateBr(currentContrato.termino_original)}
                </span>
              </div>
              <div>
                <span className="block text-slate-500">Término Atualizado</span>
                <span
                  className={`mt-0.5 inline-flex items-center gap-1 font-mono font-semibold tabular-nums ${
                    currentContrato.prorrogado_por_aditivo ? "text-emerald-700" : "text-slate-900"
                  }`}
                >
                  {formatIsoDateBr(currentContrato.termino_atualizado)}
                </span>
              </div>
              <div>
                <span className="block text-slate-500">Regime Legal</span>
                <span className="mt-0.5 block font-medium text-slate-900">
                  {currentContrato.legislacao || "Não identificado"}
                </span>
              </div>
            </div>
          </section>

          {/* Relatório Financeiro: Valor Global, Evolução de Valores e Limite de 25% */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Landmark className="h-4 w-4 text-[#0c2340]" />
                Relatório Financeiro &amp; Limite de 25%
              </h3>
              <span className="text-[11px] text-slate-500">
                Contrato + Termos Aditivos + Apostilamentos
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <span className="block text-[11px] text-slate-500">Contrato Original</span>
                <span className="mt-1 block font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {formatCurrencyBr(currentContrato.valor_original)}
                </span>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <span className="block text-[11px] text-slate-500">Soma Aditivos</span>
                <span className="mt-1 block font-mono text-sm font-semibold text-emerald-700 tabular-nums">
                  {formatCurrencyBr(financialBreakdown.somaAditivos)}
                </span>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <span className="block text-[11px] text-slate-500">Soma Apostilamentos</span>
                <span className="mt-1 block font-mono text-sm font-semibold text-sky-700 tabular-nums">
                  {formatCurrencyBr(financialBreakdown.somaApostilamentos)}
                </span>
              </div>
              <div className="rounded-lg border border-[#0c2340]/20 bg-[#0c2340]/5 p-3">
                <span className="block text-[11px] font-medium text-[#0c2340]">
                  Valor Global Hoje
                </span>
                <span className="mt-1 block font-mono text-sm font-bold text-[#0c2340] tabular-nums">
                  {formatCurrencyBr(currentContrato.valor_global_atual)}
                </span>
              </div>
            </div>

            {/* Termômetro Limite Legal de 25% */}
            <div className="rounded-lg border border-slate-200 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-800">
                  Consumo do Limite Legal de 25% (Acréscimos / Supressões)
                </span>
                <span
                  className={`font-mono font-bold tabular-nums ${
                    pct25 > 25
                      ? "text-red-700"
                      : pct25 >= 20
                      ? "text-orange-700"
                      : "text-emerald-700"
                  }`}
                >
                  {pct25.toFixed(2)}% utilizado • Margem: {pct25Disponivel.toFixed(2)}%
                </span>
              </div>

              <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    pct25 > 25
                      ? "bg-red-600"
                      : pct25 >= 20
                      ? "bg-orange-500"
                      : "bg-emerald-600"
                  }`}
                  style={{ width: `${pct25Clamped}%` }}
                />
              </div>

              <p className="text-[11px] text-slate-500">
                Renovações com prorrogação de prazo e reajustes de IPCA/repactuação não são subtraídos do limite de 25%.
              </p>
            </div>

            {/* Evolução dos Valores */}
            {financialEvents.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <TrendingUp className="h-3.5 w-3.5" />
                  Evolução dos Valores ({financialEvents.length})
                </h4>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                        <th className="py-2 px-3">Data</th>
                        <th className="py-2 px-3">Ato</th>
                        <th className="py-2 px-3">Natureza</th>
                        <th className="py-2 px-3 text-right">Valor</th>
                        <th className="py-2 px-3 text-center">25%</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {financialEvents.map((ev) => (
                        <tr key={ev.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {formatIsoDateBr(ev.data_publicacao)}
                          </td>
                          <td className="py-2 px-3 font-medium text-slate-900">
                            {ev.numero_termo || getTipoAtoMeta(ev.tipo_ato).label}
                          </td>
                          <td className="py-2 px-3 text-slate-600">
                            {ev.tipo_alteracao_valor
                              ? TIPO_ALTERACAO_LABEL[ev.tipo_alteracao_valor].split(" (")[0]
                              : ev.resumo_ato || "—"}
                          </td>
                          <td
                            className={`py-2 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                              ev.tipo_alteracao_valor === "SUPRESSAO"
                                ? "text-red-700"
                                : "text-slate-900"
                            }`}
                          >
                            {ev.tipo_alteracao_valor === "SUPRESSAO" ? "− " : ""}
                            {formatCurrencyBr(ev.novo_valor)}
                          </td>
                          <td className="py-2 px-3 text-center">
                            {ev.impacto_25_porcento ? (
                              <span className="inline-block rounded bg-amber-100 text-amber-800 px-1.5 py-0.5 text-[10px] font-semibold">
                                Sim
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400">Não</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          {/* Evolução de Notas de Empenho (NEs) */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Receipt className="h-4 w-4 text-[#0c2340]" />
              Evolução de Notas de Empenho ({currentContrato.notas_empenho?.length || 0})
            </h3>

            {!currentContrato.notas_empenho || currentContrato.notas_empenho.length === 0 ? (
              <p className="text-xs text-slate-500">
                Nenhuma Nota de Empenho (NE) identificada nos extratos publicados no DOERJ para este contrato.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {currentContrato.notas_empenho.map((item, idx) => (
                  <div
                    key={`${item.ne}-${idx}`}
                    className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                  >
                    <span className="font-mono font-bold text-[#0c2340]">{item.ne}</span>
                    <span className="text-slate-400">•</span>
                    <span className="font-mono text-slate-600 tabular-nums">
                      {formatIsoDateBr(item.data_publicacao)}
                    </span>
                    <span className="rounded bg-white border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                      {item.numero_termo || getTipoAtoMeta(item.tipo_ato).label}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Barra de Filtros da Linha do Tempo DOERJ */}
          <section className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <FileText className="h-4 w-4 text-[#0c2340]" />
                Linha do Tempo de Publicações no DOERJ ({publicacoes.length})
              </h3>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  id="input-busca-publicacoes-drawer"
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Filtrar no texto integral..."
                  className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#0c2340] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["TODOS", `Todos (${counts.TODOS})`],
                  ["TERMO_ADITIVO", `Termos Aditivos (${counts.TERMO_ADITIVO})`],
                  ["APOSTILAMENTO", `Apostilamentos (${counts.APOSTILAMENTO})`],
                  ["EXTRATO_CONTRATO", `Extratos (${counts.EXTRATO_CONTRATO})`],
                  ["OUTROS", `Outros (${counts.OUTROS})`],
                ] as [TimelineFilter, string][]
              ).map(([key, label]) => {
                const active = tipoFilter === key;
                return (
                  <button
                    key={key}
                    id={`btn-tab-ato-${key.toLowerCase()}`}
                    type="button"
                    onClick={() => setTipoFilter(key)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-[#0c2340] text-white"
                        : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {/* Estados da Linha do Tempo */}
            {loading ? (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                Carregando histórico de publicações no schema <code className="font-mono">contratos</code>...
              </div>
            ) : error ? (
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
                Erro ao carregar publicações: {error}
              </div>
            ) : filteredPublicacoes.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-1.5">
                <p className="text-sm font-medium text-slate-700">
                  {publicacoes.length === 0
                    ? "Nenhuma publicação DOERJ catalogada para este contrato até o momento."
                    : "Nenhuma publicação corresponde ao filtro selecionado."}
                </p>
              </div>
            ) : (
              <ol className="relative ml-3 border-l-2 border-slate-200 space-y-4 pt-1">
                {filteredPublicacoes.map((pub) => {
                  const atoMeta = getTipoAtoMeta(pub.tipo_ato);
                  const isExpanded = Boolean(expandedIds[pub.id]);
                  const isEditing = editingPubId === pub.id;
                  const copyId = `pub-${pub.id}`;

                  return (
                    <li key={pub.id} className="ml-5">
                      <span
                        className={`absolute -left-[7px] mt-3 h-3 w-3 rounded-full ring-4 ${atoMeta.nodeClass}`}
                      />

                      <article className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
                        <div className="p-4 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${atoMeta.badgeClass}`}
                              >
                                {pub.numero_termo || atoMeta.label}
                              </span>
                              {pub.numero_termo && (
                                <span className="text-[11px] font-medium text-slate-500">
                                  {atoMeta.label}
                                </span>
                              )}
                              {pub.validado_manualmente && (
                                <span className="inline-flex items-center gap-1 rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                  <Check className="h-2.5 w-2.5" />
                                  Validado
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-3 text-xs text-slate-500 font-mono tabular-nums">
                              <button
                                id={`btn-reclassificar-${pub.id}`}
                                type="button"
                                onClick={() =>
                                  isEditing ? setEditingPubId(null) : startEditing(pub)
                                }
                                className="inline-flex items-center gap-1 font-sans text-xs font-medium text-[#0c2340] hover:underline cursor-pointer"
                              >
                                <Edit3 className="h-3 w-3" />
                                <span>{isEditing ? "Cancelar" : "Reclassificar"}</span>
                              </button>
                              <span className="flex items-center gap-1">
                                <Calendar className="h-3.5 w-3.5 text-slate-400" />
                                {formatIsoDateBr(pub.data_publicacao)}
                              </span>
                            </div>
                          </div>

                          {/* Formulário Inline de Reclassificação Manual */}
                          {isEditing && (
                            <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-3 space-y-2.5 text-xs">
                              <div className="font-semibold text-[#0c2340]">
                                Reclassificação Manual do Ato
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <div>
                                  <label className="block text-[11px] text-slate-600 mb-0.5">
                                    Tipo do Ato
                                  </label>
                                  <select
                                    value={editTipoAto}
                                    onChange={(e) => setEditTipoAto(e.target.value as TipoAtoDoerj)}
                                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                                  >
                                    <option value="TERMO_ADITIVO">Termo Aditivo</option>
                                    <option value="APOSTILAMENTO">Apostilamento</option>
                                    <option value="EXTRATO_CONTRATO">Extrato de Contrato</option>
                                    <option value="OUTROS">Outros Atos</option>
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-[11px] text-slate-600 mb-0.5">
                                    Número do Termo
                                  </label>
                                  <input
                                    type="text"
                                    value={editNumeroTermo}
                                    onChange={(e) => setEditNumeroTermo(e.target.value)}
                                    placeholder="Ex.: 2º Termo Aditivo"
                                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] text-slate-600 mb-0.5">
                                    Nova Data de Término (AAAA-MM-DD)
                                  </label>
                                  <input
                                    type="date"
                                    value={editNovaData}
                                    onChange={(e) => setEditNovaData(e.target.value)}
                                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] text-slate-600 mb-0.5">
                                    Valor no Ato (R$)
                                  </label>
                                  <input
                                    type="number"
                                    step="0.01"
                                    value={editNovoValor}
                                    onChange={(e) => setEditNovoValor(e.target.value)}
                                    placeholder="Ex.: 146004.00"
                                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-[11px] text-slate-600 mb-0.5">
                                    Natureza Financeira / Regra dos 25%
                                  </label>
                                  <select
                                    value={editTipoValor}
                                    onChange={(e) =>
                                      setEditTipoValor(e.target.value as TipoAlteracaoValor)
                                    }
                                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                                  >
                                    {Object.entries(TIPO_ALTERACAO_LABEL).map(([val, lbl]) => (
                                      <option key={val} value={val}>
                                        {lbl}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-[11px] text-slate-600 mb-0.5">
                                    Resumo do Ato
                                  </label>
                                  <input
                                    type="text"
                                    value={editResumoAto}
                                    onChange={(e) => setEditResumoAto(e.target.value)}
                                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                                  />
                                </div>
                              </div>

                              {saveError && (
                                <p className="text-[11px] text-red-700 font-medium">{saveError}</p>
                              )}

                              <div className="flex justify-end gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => setEditingPubId(null)}
                                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                                >
                                  Cancelar
                                </button>
                                <button
                                  id={`btn-salvar-reclassificacao-${pub.id}`}
                                  type="button"
                                  disabled={savingEdit}
                                  onClick={() => handleSaveReclassificacao(pub.id)}
                                  className="rounded bg-[#0c2340] px-3 py-1 text-xs font-semibold text-white hover:bg-[#163a66] disabled:opacity-50 cursor-pointer"
                                >
                                  {savingEdit ? "Salvando..." : "Salvar Reclassificação"}
                                </button>
                              </div>
                            </div>
                          )}

                          {pub.resumo_ato && (
                            <p className="text-sm font-medium text-slate-800">{pub.resumo_ato}</p>
                          )}

                          {(pub.nova_data_termino || pub.novo_valor !== null || pub.notas_empenho.length > 0) && (
                            <div className="flex flex-wrap gap-3 rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2 text-xs">
                              {pub.nova_data_termino && (
                                <div className="flex items-center gap-1.5 text-emerald-800 font-medium">
                                  <span>Novo término:</span>
                                  <ArrowRight className="h-3.5 w-3.5" />
                                  <span className="font-mono font-semibold tabular-nums">
                                    {formatIsoDateBr(pub.nova_data_termino)}
                                  </span>
                                </div>
                              )}
                              {pub.novo_valor !== null && (
                                <div className="flex items-center gap-1.5 text-slate-700">
                                  <span>Valor:</span>
                                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                                    {formatCurrencyBr(pub.novo_valor)}
                                  </span>
                                </div>
                              )}
                              {pub.notas_empenho.length > 0 && (
                                <div className="flex items-center gap-1 text-slate-700">
                                  <span>NE:</span>
                                  <span className="font-mono font-semibold text-[#0c2340]">
                                    {pub.notas_empenho.join(", ")}
                                  </span>
                                </div>
                              )}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-500">
                            <span>
                              {pub.edicao_doerj || "Edição DOERJ"}
                              {pub.secao_caderno ? ` • ${pub.secao_caderno}` : ""}
                            </span>

                            <div className="flex items-center gap-3">
                              {pub.url_origem && (
                                <a
                                  href={pub.url_origem}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-medium text-[#0c2340] hover:underline"
                                >
                                  <span>Abrir no IOERJ</span>
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}

                              <button
                                id={`btn-expandir-pub-${pub.id}`}
                                type="button"
                                onClick={() => toggleExpanded(pub.id)}
                                className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-slate-950 cursor-pointer"
                              >
                                <span>{isExpanded ? "Ocultar texto" : "Ver texto integral"}</span>
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="border-t border-slate-200 bg-slate-900 text-slate-100 p-4">
                            <div className="flex items-center justify-between mb-2 pb-2 border-b border-slate-800 text-[11px] text-slate-400">
                              <span className="font-mono uppercase tracking-wider">
                                Texto Integral — Diário Oficial RJ
                              </span>
                              <button
                                id={`btn-copiar-texto-${pub.id}`}
                                type="button"
                                onClick={() => handleCopy(copyId, pub.texto_integral)}
                                className="inline-flex items-center gap-1 text-slate-300 hover:text-white cursor-pointer"
                              >
                                {copiedKey === copyId ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                                    <span>Copiado</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5" />
                                    <span>Copiar texto</span>
                                  </>
                                )}
                              </button>
                            </div>
                            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-slate-100 max-h-80 overflow-y-auto pr-1">
                              {renderHighlightedText(pub.texto_integral, searchTerm)}
                            </pre>
                          </div>
                        )}
                      </article>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
