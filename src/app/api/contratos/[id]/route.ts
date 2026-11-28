import { NextResponse, type NextRequest } from "next/server";
import { getContratoDetalheById } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const numericId = Number(id);

    if (!Number.isInteger(numericId) || numericId <= 0) {
      return NextResponse.json({ error: "ID de contrato inválido." }, { status: 400 });
    }

    const detalhe = await getContratoDetalheById(numericId);
    if (!detalhe) {
      return NextResponse.json({ error: "Contrato não encontrado." }, { status: 404 });
    }

    return NextResponse.json(detalhe);
  } catch (error) {
    console.error("[GET /api/contratos/[id]] Erro:", error);
    return NextResponse.json(
      {
        error: "Falha ao consultar detalhes do contrato e publicações DOERJ.",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
