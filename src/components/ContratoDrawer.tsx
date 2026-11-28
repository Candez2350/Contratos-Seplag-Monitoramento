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
  ExternalLink,
  FileText,
  Search,
  X,
} from "lucide-react";
import type {
  ContratoDetalheResponse,
  ContratoResumo,
  PublicacaoDoerj,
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
}

type TimelineFilter = "TODOS" | TipoAtoDoerj;

export function ContratoDrawer({ contrato, onClose }: ContratoDrawerProps) {
  const [loading, setLoading] = useState<boolean>(() => Boolean(contrato));
  const [error, setError] = useState<string | null>(null);
  const [publicacoes, setPublicacoes] = useState<PublicacaoDoerj[]>([]);
  const [tipoFilter, setTipoFilter] = useState<TimelineFilter>("TODOS");
  const [searchTerm, setSearchTerm] = useState("");
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        return (await res.json()) as ContratoDetalheResponse;
      })
      .then((data) => {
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

    return () => {
      controller.abort();
    };
  }, [contrato]);

  const filteredPublicacoes = useMemo(() => {
    return publicacoes.filter((p) => {
      if (tipoFilter !== "TODOS" && p.tipo_ato !== tipoFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase().trim();
        const inTexto = p.texto_integral.toLowerCase().includes(q);
        const inResumo = (p.resumo_ato || "").toLowerCase().includes(q);
        const inTermo = (p.numero_termo || "").toLowerCase().includes(q);
        const inEdicao = (p.edicao_doerj || "").toLowerCase().includes(q);
        return inTexto || inResumo || inTermo || inEdicao;
      }
      return true;
    });
  }, [publicacoes, tipoFilter, searchTerm]);

  if (!contrato) return null;

  const statusMeta = getStatusMeta(contrato.status_vigencia);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const toggleExpanded = (id: number) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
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
                  Contrato {contrato.contrato}
                </span>
                <span>•</span>
                <button
                  id="btn-copiar-processo-drawer"
                  type="button"
                  onClick={() => handleCopy("sei", contrato.processo)}
                  className="inline-flex items-center gap-1.5 font-mono text-slate-200 hover:text-white transition-colors cursor-pointer"
                  title="Copiar número do Processo SEI"
                >
                  <span>{contrato.processo}</span>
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
                {contrato.empresa}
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
              {statusMeta.label} — {formatPrazoLabel(contrato.dias_restantes)}
            </span>

            {contrato.prorrogado_por_aditivo && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 border border-emerald-400/30 px-2.5 py-1 font-medium text-emerald-100">
                Vigência prorrogada (+{contrato.dias_prorrogados} dias)
              </span>
            )}

            <span className="ml-auto text-slate-300 flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />
              Varredura DOERJ: {formatDateTimeBr(contrato.ultima_varredura_doerj)}
            </span>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6 bg-[#f8fafc]">
          {/* Resumo Contratual */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Objeto Contratual
              </h3>
              <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                {contrato.objeto}
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 text-xs">
              <div>
                <span className="block text-slate-500">Assinatura</span>
                <span className="mt-0.5 block font-mono font-medium text-slate-900 tabular-nums">
                  {formatIsoDateBr(contrato.data_assinatura)}
                </span>
              </div>
              <div>
                <span className="block text-slate-500">Publicação Inicial</span>
                <span className="mt-0.5 block font-mono font-medium text-slate-900 tabular-nums">
                  {formatIsoDateBr(contrato.publicacao_contrato)}
                </span>
              </div>
              <div>
                <span className="block text-slate-500">Término Original</span>
                <span
                  className={`mt-0.5 block font-mono font-medium tabular-nums ${
                    contrato.prorrogado_por_aditivo
                      ? "text-slate-400 line-through"
                      : "text-slate-900"
                  }`}
                >
                  {formatIsoDateBr(contrato.termino_original)}
                </span>
              </div>
              <div>
                <span className="block text-slate-500">Término Atualizado</span>
                <span
                  className={`mt-0.5 inline-flex items-center gap-1 font-mono font-semibold tabular-nums ${
                    contrato.prorrogado_por_aditivo ? "text-emerald-700" : "text-slate-900"
                  }`}
                >
                  {formatIsoDateBr(contrato.termino_atualizado)}
                </span>
              </div>
            </div>

            {contrato.valor_atualizado !== null && (
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                <span className="text-slate-500">Último Valor Registrado em Publicação DOERJ</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums text-sm">
                  {formatCurrencyBr(contrato.valor_atualizado)}
                </span>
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
                { !contrato.ultima_varredura_doerj && (
                  <p className="text-xs text-slate-500">
                    Este processo SEI aguarda execução da varredura em lote (<code className="font-mono">npm run scraper:all</code>).
                  </p>
                )}
              </div>
            ) : (
              <ol className="relative ml-3 border-l-2 border-slate-200 space-y-4 pt-1">
                {filteredPublicacoes.map((pub) => {
                  const atoMeta = getTipoAtoMeta(pub.tipo_ato);
                  const isExpanded = Boolean(expandedIds[pub.id]);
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
                            </div>

                            <div className="flex items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                              <Calendar className="h-3.5 w-3.5 text-slate-400" />
                              <span>{formatIsoDateBr(pub.data_publicacao)}</span>
                            </div>
                          </div>

                          {pub.resumo_ato && (
                            <p className="text-sm font-medium text-slate-800">{pub.resumo_ato}</p>
                          )}

                          {(pub.nova_data_termino || pub.novo_valor !== null) && (
                            <div className="flex flex-wrap gap-3 rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2 text-xs">
                              {pub.nova_data_termino && (
                                <div className="flex items-center gap-1.5 text-emerald-800 font-medium">
                                  <span>Novo término de vigência:</span>
                                  <ArrowRight className="h-3.5 w-3.5" />
                                  <span className="font-mono font-semibold tabular-nums">
                                    {formatIsoDateBr(pub.nova_data_termino)}
                                  </span>
                                </div>
                              )}
                              {pub.novo_valor !== null && (
                                <div className="flex items-center gap-1.5 text-slate-700">
                                  <span>Valor no ato:</span>
                                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                                    {formatCurrencyBr(pub.novo_valor)}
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
