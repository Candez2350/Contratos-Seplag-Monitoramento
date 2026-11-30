import { NextResponse, type NextRequest } from "next/server";
import { reclassificarPublicacao } from "@/lib/queries";
import type { TipoAlteracaoValor, TipoAtoDoerj } from "@/types/contratos";

export const dynamic = "force-dynamic";

const VALID_TIPOS_ATO = new Set<TipoAtoDoerj>([
  "TERMO_ADITIVO",
  "APOSTILAMENTO",
  "EXTRATO_CONTRATO",
  "OUTROS",
]);

const VALID_TIPOS_VALOR = new Set<TipoAlteracaoValor>([
  "CONTRATO_ORIGINAL",
  "PRORROGACAO_RENOVACAO",
  "REAJUSTE_REPACTUACAO",
  "ACRESCIMO",
  "SUPRESSAO",
  "SEM_ALTERACAO",
]);

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const pubId = Number(id);
    if (!Number.isInteger(pubId) || pubId <= 0) {
      return NextResponse.json({ error: "ID de publicação inválido." }, { status: 400 });
    }

    const body = await request.json();
    const tipoAto = body?.tipo_ato as TipoAtoDoerj;
    if (!VALID_TIPOS_ATO.has(tipoAto)) {
      return NextResponse.json({ error: "tipo_ato inválido." }, { status: 400 });
    }

    const tipoAlteracaoValor = body?.tipo_alteracao_valor as TipoAlteracaoValor | undefined;
    if (tipoAlteracaoValor && !VALID_TIPOS_VALOR.has(tipoAlteracaoValor)) {
      return NextResponse.json({ error: "tipo_alteracao_valor inválido." }, { status: 400 });
    }

    const novoValorRaw = body?.novo_valor;
    const novoValor =
      novoValorRaw === null || novoValorRaw === undefined || novoValorRaw === ""
        ? null
        : Number(novoValorRaw);
    if (novoValor !== null && !Number.isFinite(novoValor)) {
      return NextResponse.json({ error: "novo_valor inválido." }, { status: 400 });
    }

    const result = await reclassificarPublicacao(pubId, {
      tipo_ato: tipoAto,
      numero_termo: body?.numero_termo ? String(body.numero_termo).trim() : null,
      resumo_ato: body?.resumo_ato ? String(body.resumo_ato).trim() : null,
      nova_data_termino: body?.nova_data_termino ? String(body.nova_data_termino).trim() : null,
      novo_valor: novoValor,
      tipo_alteracao_valor: tipoAlteracaoValor ?? null,
      impacto_25_porcento:
        typeof body?.impacto_25_porcento === "boolean" ? body.impacto_25_porcento : undefined,
    });

    if (!result) {
      return NextResponse.json(
        { error: "Publicação ou contrato vinculado não encontrado." },
        { status: 404 }
      );
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("[PATCH /api/publicacoes/[id]] Erro:", error);
    return NextResponse.json(
      {
        error: "Falha ao reclassificar ato no schema 'contratos'.",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
