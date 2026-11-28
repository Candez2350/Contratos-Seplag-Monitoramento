import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { createDbClient } from "./lib/db.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const CANDIDATE_PATHS = [
  path.join(rootDir, "data", "SEPLAG - Contratos.xlsx"),
  path.join(rootDir, "SEPLAG - Contratos.xlsx"),
  "/home/antigravity/SEPLAG - Contratos.xlsx",
  "/home/antigravity/upload/SEPLAG - Contratos.xlsx",
];

function resolveExcelPath(cliArg) {
  if (cliArg && fs.existsSync(cliArg)) return cliArg;
  for (const p of CANDIDATE_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error(
    `Planilha 'SEPLAG - Contratos.xlsx' não encontrada. Caminhos verificados: ${CANDIDATE_PATHS.join(", ")}`
  );
}

/**
 * Converte um Date (gerado pelo ExcelJS em UTC) ou serial numérico do Excel para 'YYYY-MM-DD'.
 */
function parseExcelDate(cell) {
  if (!cell || cell.value === null || cell.value === undefined || cell.value === "") {
    return null;
  }
  const val = cell.value;
  if (val instanceof Date) {
    const yyyy = val.getUTCFullYear();
    const mm = String(val.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(val.getUTCDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }
  if (typeof val === "number") {
    // Epoch Excel 1900 (com ajuste do bug de 1900)
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(val) * 86400000;
    const dt = new Date(utcMs);
    const yyyy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(dt.getUTCDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }
  const str = String(val).trim();
  const brMatch = str.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brMatch) {
    return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  throw new Error(`Formato de data inválido na célula ${cell.address}: ${JSON.stringify(val)}`);
}

/**
 * Formata fielmente a coluna CONTRATO respeitando o formato visual da planilha:
 * - Quando o Excel armazenou como Data/Serial com máscara 'mm/yyyy' -> retorna 'MM/YYYY' (ex.: '03/2026', '04/2026')
 * - Quando for string literal -> preserva exatamente (ex.: '19/2022', 'SECC Nº 010/2026')
 */
function formatContratoCell(cell) {
  if (!cell || cell.value === null || cell.value === undefined) {
    throw new Error(`Coluna CONTRATO vazia na célula ${cell?.address ?? "?"}`);
  }
  const val = cell.value;
  const numFmt = (cell.numFmt || "").toLowerCase();

  if (val instanceof Date) {
    const mm = String(val.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = val.getUTCFullYear();
    return `${mm}/${yyyy}`;
  }

  if (typeof val === "number" && numFmt.includes("mm") && numFmt.includes("yy")) {
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(val) * 86400000;
    const dt = new Date(utcMs);
    const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = dt.getUTCFullYear();
    return `${mm}/${yyyy}`;
  }

  if (typeof val === "object" && Array.isArray(val.richText)) {
    return val.richText.map((r) => r.text).join("").trim();
  }

  return String(val).trim();
}

function extractText(cell) {
  if (!cell || cell.value === null || cell.value === undefined) return "";
  const val = cell.value;
  if (typeof val === "object" && Array.isArray(val.richText)) {
    return val.richText.map((r) => r.text).join("").trim();
  }
  return String(val).replace(/\r\n/g, "\n").trim();
}

async function main() {
  const args = process.argv.slice(2);
  const forceResetTermino = args.includes("--force");
  const customFile = args.find((a) => !a.startsWith("--"));
  const excelPath = resolveExcelPath(customFile);

  console.log(`📄 Lendo planilha: ${excelPath}`);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(excelPath);

  const worksheet = workbook.getWorksheet("Planilha1") || workbook.worksheets[0];
  if (!worksheet) {
    throw new Error("Aba 'Planilha1' não encontrada no arquivo Excel.");
  }

  const records = [];
  worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return; // Cabeçalho

    const empresa = extractText(row.getCell(2));
    const processo = extractText(row.getCell(3));
    if (!empresa && !processo) return;

    const ordemRaw = row.getCell(1).value;
    const ordemPlanilha = ordemRaw !== null && ordemRaw !== undefined ? Number(ordemRaw) : rowNumber - 1;
    const objeto = extractText(row.getCell(4));
    const contrato = formatContratoCell(row.getCell(5));
    const dataAssinatura = parseExcelDate(row.getCell(6));
    const publicacaoContrato = parseExcelDate(row.getCell(7));
    const terminoOriginal = parseExcelDate(row.getCell(8));

    if (!terminoOriginal) {
      throw new Error(`TÉRMINO DO CONTRATO ausente na linha ${rowNumber} (${empresa})`);
    }

    records.push({
      ordemPlanilha,
      empresa,
      processo,
      objeto,
      contrato,
      dataAssinatura,
      publicacaoContrato,
      terminoOriginal,
    });
  });

  console.log(`📊 Total de contratos lidos da aba '${worksheet.name}': ${records.length}`);

  const client = await createDbClient();
  try {
    await client.query("BEGIN");

    let upserted = 0;
    for (const rec of records) {
      const query = `
        INSERT INTO contratos.contratos (
          ordem_planilha,
          empresa,
          processo,
          objeto,
          contrato,
          data_assinatura,
          publicacao_contrato,
          termino_original,
          termino_atualizado
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
        ON CONFLICT (processo, contrato) DO UPDATE SET
          ordem_planilha = EXCLUDED.ordem_planilha,
          empresa = EXCLUDED.empresa,
          objeto = EXCLUDED.objeto,
          data_assinatura = EXCLUDED.data_assinatura,
          publicacao_contrato = EXCLUDED.publicacao_contrato,
          termino_original = EXCLUDED.termino_original,
          termino_atualizado = CASE
            WHEN $9::boolean THEN EXCLUDED.termino_original
            WHEN contratos.contratos.termino_atualizado > EXCLUDED.termino_original
              THEN contratos.contratos.termino_atualizado
            ELSE EXCLUDED.termino_original
          END;
      `;

      await client.query(query, [
        rec.ordemPlanilha,
        rec.empresa,
        rec.processo,
        rec.objeto,
        rec.contrato,
        rec.dataAssinatura,
        rec.publicacaoContrato,
        rec.terminoOriginal,
        forceResetTermino,
      ]);
      upserted++;
    }

    await client.query("COMMIT");
    console.log(
      `✅ Upsert idempotente concluído no schema 'contratos': ${upserted} contratos processados (force=${forceResetTermino}).`
    );

    const { rows: summary } = await client.query(`
      SELECT
        status_vigencia,
        COUNT(*)::int AS quantidade
      FROM contratos.vw_resumo_contratos
      GROUP BY status_vigencia
      ORDER BY
        CASE status_vigencia
          WHEN 'VENCIDO' THEN 1
          WHEN 'CRITICO_60D' THEN 2
          WHEN 'ATENCAO_120D' THEN 3
          ELSE 4
        END;
    `);
    console.log("\n📈 Resumo inicial por Status de Vigência (contratos.vw_resumo_contratos):");
    console.table(summary);

    const { rows: criticalAndShared } = await client.query(`
      SELECT
        ordem_planilha AS "#",
        contrato,
        processo,
        LEFT(empresa, 38) AS empresa,
        termino_original,
        termino_atualizado,
        dias_restantes,
        status_vigencia
      FROM contratos.vw_resumo_contratos
      WHERE status_vigencia IN ('VENCIDO', 'CRITICO_60D', 'ATENCAO_120D')
         OR processo IN ('SEI-120001/001459/2025', 'SEI-150001/005315/2024')
         OR contrato LIKE 'SECC%'
      ORDER BY dias_restantes ASC, ordem_planilha ASC;
    `);
    console.log("\n🔍 Verificação de contratos vencidos/atenção, processos compartilhados e contratos literais:");
    console.table(criticalAndShared);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("❌ Falha na ingestão da planilha:", err);
  process.exit(1);
});
