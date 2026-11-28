import type { StatusVigencia, TipoAtoDoerj } from "@/types/contratos";

export function formatIsoDateBr(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function formatDateTimeBr(iso: string | null | undefined): string {
  if (!iso) return "Não varrido";
  try {
    const dt = new Date(iso);
    return new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: "America/Sao_Paulo",
    }).format(dt);
  } catch {
    return iso;
  }
}

export function formatCurrencyBr(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(val);
}

export function formatPrazoLabel(diasRestantes: number): string {
  if (diasRestantes < 0) {
    const abs = Math.abs(diasRestantes);
    return `Vencido há ${abs} ${abs === 1 ? "dia" : "dias"}`;
  }
  if (diasRestantes === 0) {
    return "Vence hoje";
  }
  return `${diasRestantes} ${diasRestantes === 1 ? "dia restante" : "dias restantes"}`;
}

export function getStatusMeta(status: StatusVigencia): {
  label: string;
  shortLabel: string;
  badgeClass: string;
  dotClass: string;
} {
  switch (status) {
    case "VENCIDO":
      return {
        label: "Vencido",
        shortLabel: "Vencido",
        badgeClass: "bg-red-50 text-red-800 border-red-200",
        dotClass: "bg-red-600",
      };
    case "CRITICO_60D":
      return {
        label: "Crítico (≤ 60d)",
        shortLabel: "Crítico",
        badgeClass: "bg-orange-50 text-orange-800 border-orange-200",
        dotClass: "bg-orange-600",
      };
    case "ATENCAO_120D":
      return {
        label: "Atenção (61–120d)",
        shortLabel: "Atenção",
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
        dotClass: "bg-amber-500",
      };
    case "VIGENTE":
    default:
      return {
        label: "Vigente",
        shortLabel: "Vigente",
        badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
        dotClass: "bg-emerald-600",
      };
  }
}

export function getTipoAtoMeta(tipo: TipoAtoDoerj): {
  label: string;
  badgeClass: string;
  nodeClass: string;
} {
  switch (tipo) {
    case "TERMO_ADITIVO":
      return {
        label: "Termo Aditivo",
        badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
        nodeClass: "bg-emerald-600 ring-emerald-100",
      };
    case "APOSTILAMENTO":
      return {
        label: "Apostilamento",
        badgeClass: "bg-sky-50 text-sky-800 border-sky-200",
        nodeClass: "bg-sky-600 ring-sky-100",
      };
    case "EXTRATO_CONTRATO":
      return {
        label: "Extrato de Contrato",
        badgeClass: "bg-slate-100 text-slate-800 border-slate-300",
        nodeClass: "bg-slate-700 ring-slate-200",
      };
    case "OUTROS":
    default:
      return {
        label: "Outros Atos",
        badgeClass: "bg-slate-50 text-slate-600 border-slate-200",
        nodeClass: "bg-slate-400 ring-slate-100",
      };
  }
}
