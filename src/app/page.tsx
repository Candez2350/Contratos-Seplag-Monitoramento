import { ContratosDashboard } from "@/components/ContratosDashboard";
import { getDashboardSnapshot } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { kpis, contratos, empresas } = await getDashboardSnapshot();

  return (
    <ContratosDashboard
      initialKpis={kpis}
      initialContratos={contratos}
      empresas={empresas}
    />
  );
}
