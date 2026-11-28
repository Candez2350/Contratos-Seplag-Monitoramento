import { NextResponse, type NextRequest } from "next/server";
import { getDashboardSnapshot } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const status = searchParams.get("status") || undefined;
    const empresa = searchParams.get("empresa") || undefined;
    const processo = searchParams.get("processo") || undefined;
    const q = searchParams.get("q") || undefined;

    const data = await getDashboardSnapshot({ status, empresa, processo, q });
    return NextResponse.json(data);
  } catch (error) {
    console.error("[GET /api/contratos] Erro:", error);
    return NextResponse.json(
      {
        error: "Falha ao consultar contratos no schema 'contratos'.",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
