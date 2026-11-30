"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpDown,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  FilterX,
  FolderSearch,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import type { ContratoResumo, DashboardKpis } from "@/types/contratos";
import {
  formatCurrencyBr,
  formatDateTimeBr,
  formatIsoDateBr,
  formatPrazoLabel,
  getStatusMeta,
} from "@/lib/formatters";
import { ContratoDrawer } from "./ContratoDrawer";

interface ContratosDashboardProps {
  initialKpis: DashboardKpis;
  initialContratos: ContratoResumo[];
  empresas: string[];
}

type StatusFilter =
  | "TODOS"
  | "VENCIDO"
  | "CRITICO_60D"
  | "ATENCAO_120D"
  | "VIGENTE"
  | "PRORROGADOS";

type SortField =
  | "dias_restantes"
  | "empresa"
  | "contrato"
  | "termino_atualizado"
  | "aditivos";

export function ContratosDashboard({
  initialKpis,
  initialContratos,
  empresas,
}: ContratosDashboardProps) {
  const [kpis, setKpis] = useState<DashboardKpis>(initialKpis);
  const [contratos, setContratos] = useState<ContratoResumo[]>(initialContratos);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("TODOS");
  const [empresaFilter, setEmpresaFilter] = useState<string>("");
  const [processoFilter, setProcessoFilter] = useState<string>("");
  const [legislacaoFilter, setLegislacaoFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortField, setSortField] = useState<SortField>("dias_restantes");
  const [sortAsc, setSortAsc] = useState<boolean>(true);
  const [selectedContrato, setSelectedContrato] = useState<ContratoResumo | null>(null);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/contratos", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setKpis(data.kpis);
        setContratos(data.contratos);
      }
    } finally {
      setRefreshing(false);
    }
  };

  const filteredContratos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const proc = processoFilter.trim().toLowerCase();

    const list = contratos.filter((c) => {
      if (statusFilter !== "TODOS") {
        if (statusFilter === "PRORROGADOS") {
          if (!c.prorrogado_por_aditivo) return false;
        } else if (c.status_vigencia !== statusFilter) {
          return false;
        }
      }

      if (empresaFilter && c.empresa !== empresaFilter) {
        return false;
      }

      if (proc && !c.processo.toLowerCase().includes(proc)) {
        return false;
      }

      if (legislacaoFilter && c.legislacao !== legislacaoFilter) {
        return false;
      }

      if (q) {
        const hitEmpresa = c.empresa.toLowerCase().includes(q);
        const hitObjeto = c.objeto.toLowerCase().includes(q);
        const hitContrato = c.contrato.toLowerCase().includes(q);
        const hitProc = c.processo.toLowerCase().includes(q);
        if (!hitEmpresa && !hitObjeto && !hitContrato && !hitProc) {
          return false;
        }
      }

      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case "dias_restantes":
          cmp = a.dias_restantes - b.dias_restantes;
          break;
        case "empresa":
          cmp = a.empresa.localeCompare(b.empresa, "pt-BR");
          break;
        case "contrato":
          cmp = a.contrato.localeCompare(b.contrato, "pt-BR");
          break;
        case "termino_atualizado":
          cmp = a.termino_atualizado.localeCompare(b.termino_atualizado);
          break;
        case "aditivos":
          cmp =
            a.qtd_termos_aditivos +
            a.qtd_apostilamentos -
            (b.qtd_termos_aditivos + b.qtd_apostilamentos);
          break;
      }
      if (cmp === 0) {
        cmp = (a.ordem_planilha || 0) - (b.ordem_planilha || 0);
      }
      return sortAsc ? cmp : -cmp;
    });

    return list;
  }, [
    contratos,
    statusFilter,
    empresaFilter,
    processoFilter,
    legislacaoFilter,
    searchQuery,
    sortField,
    sortAsc,
  ]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortField(field);
      setSortAsc(field !== "aditivos");
    }
  };

  const hasActiveFilters =
    statusFilter !== "TODOS" ||
    Boolean(empresaFilter) ||
    Boolean(processoFilter.trim()) ||
    Boolean(legislacaoFilter) ||
    Boolean(searchQuery.trim());

  const clearFilters = () => {
    setStatusFilter("TODOS");
    setEmpresaFilter("");
    setProcessoFilter("");
    setLegislacaoFilter("");
    setSearchQuery("");
  };

  const handleExportCsv = () => {
    const headers = [
      "Ordem",
      "Empresa",
      "Processo SEI",
      "Contrato",
      "Legislacao",
      "Termino Original",
      "Termino Atualizado",
      "Valor Original",
      "Valor Global Hoje",
      "Consumo Limite 25%",
      "Prorrogado",
      "Dias Restantes",
      "Status",
      "Qtd Aditivos",
      "Qtd Apostilamentos",
    ];
    const rows = filteredContratos.map((c) => [
      c.ordem_planilha ?? "",
      `"${c.empresa.replace(/"/g, '""')}"`,
      `"${c.processo}"`,
      `"${c.contrato}"`,
      `"${c.legislacao || ""}"`,
      formatIsoDateBr(c.termino_original),
      formatIsoDateBr(c.termino_atualizado),
      c.valor_original ?? "",
      c.valor_global_atual ?? "",
      `${c.percentual_aditivo_25.toFixed(2)}%`,
      c.prorrogado_por_aditivo ? "SIM" : "NAO",
      c.dias_restantes,
      c.status_vigencia,
      c.qtd_termos_aditivos,
      c.qtd_apostilamentos,
    ]);
    const csv = "\uFEFF" + [headers.join(";"), ...rows.map((r) => r.join(";"))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `seplag-contratos-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Institutional Header Bar */}
      <header className="bg-[#0c2340] text-white border-b border-[#18385e]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-5">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-sky-200/90">
                <span>Governo do Estado do Rio de Janeiro</span>
                <span className="text-slate-400">•</span>
                <span>SEPLAG</span>
              </div>
              <h1 className="mt-1 text-xl sm:text-2xl font-semibold tracking-tight text-white">
                Monitoramento de Contratos &amp; Catalogação DOERJ
              </h1>
              <p className="mt-0.5 text-xs sm:text-sm text-slate-300">
                Controle contínuo de vigências contratuais, Termos Aditivos e Apostilamentos publicados no Diário Oficial.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 self-start md:self-center">
              <div className="rounded-lg bg-white/10 border border-white/15 px-3 py-1.5 text-xs text-slate-200">
                <span className="text-slate-300">Cobertura DOERJ:</span>{" "}
                <strong className="font-mono text-white tabular-nums">
                  {kpis.contratosVarridos}/{kpis.totalContratos}
                </strong>{" "}
                contratos ({formatDateTimeBr(kpis.ultimaVarreduraGlobal)})
              </div>

              <button
                id="btn-atualizar-painel"
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 px-3 py-1.5 text-xs font-medium text-white transition-colors cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
                <span>Atualizar</span>
              </button>

              <button
                id="btn-exportar-csv"
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white text-[#0c2340] hover:bg-slate-100 px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Exportar CSV</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* KPI Strip */}
        <section aria-label="Indicadores executivos de contratos" className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
          <button
            id="kpi-card-todos"
            type="button"
            onClick={() => setStatusFilter("TODOS")}
            className={`text-left rounded-xl border p-4 transition-all cursor-pointer bg-white shadow-2xs ${
              statusFilter === "TODOS"
                ? "border-[#0c2340] ring-2 ring-[#0c2340]/15"
                : "border-slate-200 hover:border-slate-300"
            }`}
          >
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Total de Contratos</span>
              <Building2 className="h-4 w-4 text-slate-400" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
              {kpis.totalContratos}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {kpis.prorrogados} prorrogado(s) via aditivo
            </p>
          </button>

          <button
            id="kpi-card-vigentes"
            type="button"
            onClick={() =>
              setStatusFilter((prev) => (prev === "VIGENTE" ? "TODOS" : "VIGENTE"))
            }
            className={`text-left rounded-xl border p-4 transition-all cursor-pointer bg-white shadow-2xs ${
              statusFilter === "VIGENTE"
                ? "border-emerald-600 ring-2 ring-emerald-600/15"
                : "border-slate-200 hover:border-emerald-300"
            }`}
          >
            <div className="flex items-center justify-between text-emerald-700">
              <span className="text-xs font-medium">Vigentes</span>
              <CheckCircle2 className="h-4 w-4" />
            </div>
            <p className="mt-2 text-2xl font-bold text-emerald-700 font-mono tabular-nums">
              {kpis.vigentes}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">Prazo superior a 120 dias</p>
          </button>

          <button
            id="kpi-card-atencao"
            type="button"
            onClick={() =>
              setStatusFilter((prev) => (prev === "ATENCAO_120D" ? "TODOS" : "ATENCAO_120D"))
            }
            className={`text-left rounded-xl border p-4 transition-all cursor-pointer bg-white shadow-2xs ${
              statusFilter === "ATENCAO_120D"
                ? "border-amber-500 ring-2 ring-amber-500/15"
                : "border-slate-200 hover:border-amber-300"
            }`}
          >
            <div className="flex items-center justify-between text-amber-700">
              <span className="text-xs font-medium">Atenção (61–120d)</span>
              <Clock className="h-4 w-4" />
            </div>
            <p className="mt-2 text-2xl font-bold text-amber-700 font-mono tabular-nums">
              {kpis.atencao120d}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">Planejar renovação / licitação</p>
          </button>

          <button
            id="kpi-card-criticos"
            type="button"
            onClick={() =>
              setStatusFilter((prev) => (prev === "CRITICO_60D" ? "TODOS" : "CRITICO_60D"))
            }
            className={`text-left rounded-xl border p-4 transition-all cursor-pointer bg-white shadow-2xs ${
              statusFilter === "CRITICO_60D"
                ? "border-orange-600 ring-2 ring-orange-600/15"
                : "border-slate-200 hover:border-orange-300"
            }`}
          >
            <div className="flex items-center justify-between text-orange-700">
              <span className="text-xs font-medium">Críticos (≤ 60d)</span>
              <AlertTriangle className="h-4 w-4" />
            </div>
            <p className="mt-2 text-2xl font-bold text-orange-700 font-mono tabular-nums">
              {kpis.criticos60d}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">Vencimento em até 60 dias</p>
          </button>

          <button
            id="kpi-card-vencidos"
            type="button"
            onClick={() =>
              setStatusFilter((prev) => (prev === "VENCIDO" ? "TODOS" : "VENCIDO"))
            }
            className={`text-left rounded-xl border p-4 transition-all cursor-pointer bg-white shadow-2xs ${
              statusFilter === "VENCIDO"
                ? "border-red-600 ring-2 ring-red-600/15"
                : "border-slate-200 hover:border-red-300"
            }`}
          >
            <div className="flex items-center justify-between text-red-700">
              <span className="text-xs font-medium">Vencidos</span>
              <ShieldAlert className="h-4 w-4" />
            </div>
            <p className="mt-2 text-2xl font-bold text-red-700 font-mono tabular-nums">
              {kpis.vencidos}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">Sem prorrogação ativa no DOERJ</p>
          </button>

          <button
            id="kpi-card-aditivos"
            type="button"
            onClick={() =>
              setStatusFilter((prev) => (prev === "PRORROGADOS" ? "TODOS" : "PRORROGADOS"))
            }
            className={`text-left rounded-xl border p-4 transition-all cursor-pointer bg-white shadow-2xs ${
              statusFilter === "PRORROGADOS"
                ? "border-sky-700 ring-2 ring-sky-700/15"
                : "border-slate-200 hover:border-sky-300"
            }`}
          >
            <div className="flex items-center justify-between text-[#0c2340]">
              <span className="text-xs font-medium">Aditivos &amp; Apostil.</span>
              <FileCheck2 className="h-4 w-4 text-sky-700" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
              {kpis.totalAditivos + kpis.totalApostilamentos}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {kpis.totalAditivos} Aditivos • {kpis.totalApostilamentos} Apostil.
            </p>
          </button>
        </section>

        {/* Filter Bar */}
        <section
          aria-label="Filtros de pesquisa"
          className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3"
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            {/* Busca por termo / objeto */}
            <div className="md:col-span-4 relative">
              <label htmlFor="filtro-busca-geral" className="sr-only">
                Buscar por termo, objeto, empresa ou contrato
              </label>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="filtro-busca-geral"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por objeto, contrato ou empresa..."
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0c2340] focus:outline-none"
              />
            </div>

            {/* Filtro específico Processo SEI */}
            <div className="md:col-span-3 relative">
              <label htmlFor="filtro-processo-sei" className="sr-only">
                Filtrar por Processo SEI
              </label>
              <FolderSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="filtro-processo-sei"
                type="search"
                value={processoFilter}
                onChange={(e) => setProcessoFilter(e.target.value)}
                placeholder="Processo SEI..."
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-[#0c2340] focus:outline-none"
              />
            </div>

            {/* Seletor de Empresa */}
            <div className="md:col-span-3">
              <label htmlFor="filtro-empresa" className="sr-only">
                Filtrar por Empresa contratada
              </label>
              <select
                id="filtro-empresa"
                value={empresaFilter}
                onChange={(e) => setEmpresaFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white py-2 px-3 text-sm text-slate-900 focus:border-[#0c2340] focus:outline-none"
              >
                <option value="">Todas as empresas ({empresas.length})</option>
                {empresas.map((emp) => (
                  <option key={emp} value={emp}>
                    {emp}
                  </option>
                ))}
              </select>
            </div>

            {/* Seletor de Legislação */}
            <div className="md:col-span-2">
              <label htmlFor="filtro-legislacao" className="sr-only">
                Filtrar por Legislação
              </label>
              <select
                id="filtro-legislacao"
                value={legislacaoFilter}
                onChange={(e) => setLegislacaoFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white py-2 px-3 text-sm text-slate-900 focus:border-[#0c2340] focus:outline-none"
              >
                <option value="">Legislação (Todas)</option>
                <option value="Lei 8.666/1993">Lei 8.666/1993</option>
                <option value="Lei 14.133/2021">Lei 14.133/2021</option>
              </select>
            </div>
          </div>

          {/* Segmented Status Pills & Active Summary */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["TODOS", "Todos"],
                  ["VENCIDO", "Vencidos"],
                  ["CRITICO_60D", "Críticos (≤ 60d)"],
                  ["ATENCAO_120D", "Atenção (61–120d)"],
                  ["VIGENTE", "Vigentes"],
                  ["PRORROGADOS", "Prorrogados por Aditivo"],
                ] as [StatusFilter, string][]
              ).map(([key, label]) => {
                const active = statusFilter === key;
                return (
                  <button
                    key={key}
                    id={`pill-status-${key.toLowerCase()}`}
                    type="button"
                    onClick={() => setStatusFilter(key)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-[#0c2340] text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3 text-xs text-slate-500">
              <span>
                Exibindo <strong className="text-slate-900">{filteredContratos.length}</strong> de{" "}
                {contratos.length} contratos
              </span>
              {hasActiveFilters && (
                <button
                  id="btn-limpar-filtros"
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center gap-1 font-medium text-red-700 hover:underline cursor-pointer"
                >
                  <FilterX className="h-3.5 w-3.5" />
                  <span>Limpar filtros</span>
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Main Table */}
        <section
          aria-label="Tabela de contratos monitorados"
          className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden"
        >
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 pl-4 pr-2 w-10">#</th>
                  <th className="py-3 px-3">
                    <button
                      id="sort-empresa"
                      type="button"
                      onClick={() => toggleSort("empresa")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                    >
                      <span>Empresa &amp; Objeto</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 px-3 whitespace-nowrap">Processo / Lei</th>
                  <th className="py-3 px-3 whitespace-nowrap">
                    <button
                      id="sort-contrato"
                      type="button"
                      onClick={() => toggleSort("contrato")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                    >
                      <span>Contrato</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 px-3 whitespace-nowrap">1º Vencimento</th>
                  <th className="py-3 px-3 whitespace-nowrap">
                    <button
                      id="sort-termino"
                      type="button"
                      onClick={() => toggleSort("termino_atualizado")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                    >
                      <span>Término Atualizado</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 px-3 whitespace-nowrap">Valor Global / 25%</th>
                  <th className="py-3 px-2.5 text-center whitespace-nowrap">
                    <button
                      id="sort-aditivos"
                      type="button"
                      onClick={() => toggleSort("aditivos")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                    >
                      <span>Aditivos</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 px-2.5 text-center whitespace-nowrap">Apostil.</th>
                  <th className="py-3 pl-3 pr-4 whitespace-nowrap">
                    <button
                      id="sort-prazo"
                      type="button"
                      onClick={() => toggleSort("dias_restantes")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                    >
                      <span>Status &amp; Vigência</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200/80 text-sm">
                {filteredContratos.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">
                      Nenhum contrato encontrado para os filtros aplicados.
                    </td>
                  </tr>
                ) : (
                  filteredContratos.map((c) => {
                    const statusMeta = getStatusMeta(c.status_vigencia);
                    return (
                      <tr
                        key={c.id}
                        onClick={() => setSelectedContrato(c)}
                        className="group hover:bg-slate-50/90 transition-colors cursor-pointer"
                      >
                        <td className="py-3.5 pl-4 pr-2 font-mono text-xs text-slate-400 tabular-nums align-top">
                          {c.ordem_planilha ?? c.id}
                        </td>

                        <td className="py-3.5 px-3 max-w-xs xl:max-w-md align-top">
                          <div className="font-semibold text-slate-900 group-hover:text-[#0c2340] leading-snug">
                            {c.empresa}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500 line-clamp-2 leading-relaxed">
                            {c.objeto}
                          </p>
                        </td>

                        <td className="py-3.5 px-3 whitespace-nowrap align-top">
                          <div className="flex flex-col items-start gap-1">
                            <span className="inline-block rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700 tabular-nums">
                              {c.processo}
                            </span>
                            {c.legislacao && (
                              <span
                                className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  c.legislacao.includes("14.133")
                                    ? "bg-indigo-50 text-indigo-800 border border-indigo-200"
                                    : "bg-slate-100 text-slate-700 border border-slate-200"
                                }`}
                              >
                                {c.legislacao}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-3 whitespace-nowrap font-mono text-xs font-semibold text-slate-800 tabular-nums align-top">
                          {c.contrato}
                        </td>

                        <td className="py-3.5 px-3 whitespace-nowrap font-mono text-xs tabular-nums align-top">
                          <span
                            className={
                              c.prorrogado_por_aditivo
                                ? "text-slate-400 line-through"
                                : "text-slate-600"
                            }
                          >
                            {formatIsoDateBr(c.termino_original)}
                          </span>
                        </td>

                        <td className="py-3.5 px-3 whitespace-nowrap align-top">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums ${
                                c.prorrogado_por_aditivo ? "text-emerald-700" : "text-slate-800"
                              }`}
                            >
                              {formatIsoDateBr(c.termino_atualizado)}
                            </span>
                            {c.prorrogado_por_aditivo && (
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                <Sparkles className="h-2.5 w-2.5" />
                                Prorrogado (+{c.dias_prorrogados}d)
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-3 whitespace-nowrap align-top">
                          <div className="flex flex-col items-start gap-1">
                            <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                              {formatCurrencyBr(c.valor_global_atual)}
                            </span>
                            {c.percentual_aditivo_25 !== 0 && (
                              <span
                                className={`inline-block rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                                  c.percentual_aditivo_25 > 25
                                    ? "bg-red-50 text-red-700 border border-red-200"
                                    : c.percentual_aditivo_25 < 0
                                    ? "bg-sky-50 text-sky-800 border border-sky-200"
                                    : "bg-amber-50 text-amber-800 border border-amber-200"
                                }`}
                              >
                                Limite 25%: {c.percentual_aditivo_25.toFixed(1)}%
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-2.5 text-center align-top">
                          <span
                            className={`inline-flex min-w-6 items-center justify-center rounded-md px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                              c.qtd_termos_aditivos > 0
                                ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                : "text-slate-400"
                            }`}
                          >
                            {c.qtd_termos_aditivos}
                          </span>
                        </td>

                        <td className="py-3.5 px-2.5 text-center align-top">
                          <span
                            className={`inline-flex min-w-6 items-center justify-center rounded-md px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                              c.qtd_apostilamentos > 0
                                ? "bg-sky-50 text-sky-800 border border-sky-200"
                                : "text-slate-400"
                            }`}
                          >
                            {c.qtd_apostilamentos}
                          </span>
                        </td>

                        <td className="py-3.5 pl-3 pr-4 whitespace-nowrap align-top">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium ${statusMeta.badgeClass}`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`}
                              />
                              {statusMeta.shortLabel}
                            </span>
                            <span className="flex items-center gap-1 text-[11px] text-slate-500 tabular-nums">
                              <CalendarClock className="h-3 w-3 text-slate-400" />
                              {formatPrazoLabel(c.dias_restantes)}
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-white py-4 text-xs text-slate-500">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            SEPLAG-RJ • Sistema de Monitoramento de Contratos &amp; Catalogação DOERJ (Schema{" "}
            <code className="font-mono text-slate-700">contratos</code>)
          </span>
          <span>
            Clique em qualquer contrato na tabela para inspecionar o relatório financeiro, NEs, legislação e reclassificar atos.
          </span>
        </div>
      </footer>

      {/* Slide-over Details & Timeline Drawer */}
      <ContratoDrawer
        key={selectedContrato?.id ?? "closed"}
        contrato={selectedContrato}
        onClose={() => setSelectedContrato(null)}
        onContratoUpdated={() => {
          void handleRefresh();
        }}
      />
    </div>
  );
}
