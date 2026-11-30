import { createDbClient } from "./lib/db.mjs";
import { extractDoerjActWithAI } from "./lib/ai-extractor.mjs";
import { syncContratosFromPublicacoes } from "./parser-atos.mjs";

const VALID_TIPOS_ATO = new Set([
  "TERMO_ADITIVO",
  "APOSTILAMENTO",
  "EXTRATO_CONTRATO",
  "OUTROS",
]);

const VALID_TIPOS_VALOR = new Set([
  "CONTRATO_ORIGINAL",
  "PRORROGACAO_RENOVACAO",
  "REAJUSTE_REPACTUACAO",
  "ACRESCIMO",
  "SUPRESSAO",
  "SEM_ALTERACAO",
]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const args = process.argv.slice(2);
  const limitArg = args.find((a) => a.startsWith("--limit="));
  const offsetArg = args.find((a) => a.startsWith("--offset="));
  const concArg = args.find((a) => a.startsWith("--concurrency="));
  const limit = limitArg ? Number(limitArg.replace("--limit=", "")) : null;
  const offset = offsetArg ? Number(offsetArg.replace("--offset=", "")) : 0;
  const concurrency = concArg ? Math.max(1, Number(concArg.replace("--concurrency=", ""))) : 3;

  const client = await createDbClient();
  try {
    const { rows: contratos } = await client.query("SELECT * FROM contratos.contratos;");
    const byProcesso = new Map();
    for (const c of contratos) {
      const arr = byProcesso.get(c.processo) || [];
      arr.push(c);
      byProcesso.set(c.processo, arr);
    }

    // Seleciona todos os atos contratuais (TERMO_ADITIVO, APOSTILAMENTO, EXTRATO_CONTRATO)
    // e também publicações OUTROS que não sejam portarias de fiscalização
    const { rows: pubs } = await client.query(
      `
      SELECT *
      FROM contratos.publicacoes_doerj
      WHERE tipo_ato IN ('TERMO_ADITIVO', 'APOSTILAMENTO', 'EXTRATO_CONTRATO')
         OR (
           tipo_ato = 'OUTROS'
           AND COALESCE(resumo_ato, '') NOT ILIKE '%Portaria de Fiscalização%'
           AND texto_integral ~* '(OBJETO\\s*:|INSTRUMENTO\\s*:|TERMO ADITIVO|APOSTILAMENTO|EXTRATO DE)'
         )
      ORDER BY processo, data_publicacao ASC NULLS LAST, id ASC
      ${limit ? `LIMIT ${limit}` : ""}
      ${offset ? `OFFSET ${offset}` : ""};
      `
    );

    console.log(
      `\n🤖 Auditoria & Padronização via OpenRouter (${process.env.OPENROUTER_MODEL || "nvidia/nemotron-3.5-super-vl:free"}): ${pubs.length} publicação(ões) (offset=${offset}, concurrency=${concurrency}).\n`
    );

    let aiSuccess = 0;
    let updatedCount = 0;
    let cursor = 0;

    async function worker() {
      while (true) {
        const i = cursor++;
        if (i >= pubs.length) break;
        const pub = pubs[i];
        const candidates = byProcesso.get(pub.processo) || [];

        const ai = await extractDoerjActWithAI({
          textoIntegral: pub.texto_integral,
          processo: pub.processo,
          contratosCandidatos: candidates,
        });

        if (!ai || !VALID_TIPOS_ATO.has(ai.tipo_ato)) {
          console.log(`   ⚠️ [${i + 1}/${pubs.length}] Sem resposta IA válida para Id ${pub.id}`);
          await sleep(400);
          continue;
        }

        aiSuccess++;

        const tipoAto = ai.tipo_ato;
        const numeroTermo = ai.numero_termo ? String(ai.numero_termo).trim() : pub.numero_termo;
        const resumoAto = ai.resumo_ato ? String(ai.resumo_ato).trim() : pub.resumo_ato;
        const novaDataTermino =
          ai.nova_data_termino && /^\d{4}-\d{2}-\d{2}$/.test(ai.nova_data_termino)
            ? ai.nova_data_termino
            : pub.nova_data_termino;
        const novoValor =
          typeof ai.novo_valor === "number" && Number.isFinite(ai.novo_valor) && ai.novo_valor > 0
            ? Number(ai.novo_valor.toFixed(2))
            : pub.novo_valor;
        const tipoAlteracaoValor = VALID_TIPOS_VALOR.has(ai.tipo_alteracao_valor)
          ? ai.tipo_alteracao_valor
          : pub.tipo_alteracao_valor;
        const impacto25 =
          typeof ai.impacto_25_porcento === "boolean"
            ? ai.impacto_25_porcento
            : pub.impacto_25_porcento;

        const nes = Array.isArray(ai.notas_empenho)
          ? [
              ...new Set([
                ...(pub.notas_empenho || []),
                ...ai.notas_empenho.map((n) => String(n).toUpperCase()),
              ]),
            ]
          : pub.notas_empenho;

        const changed =
          tipoAto !== pub.tipo_ato ||
          novaDataTermino !== pub.nova_data_termino ||
          Number(novoValor || 0) !== Number(pub.novo_valor || 0) ||
          tipoAlteracaoValor !== pub.tipo_alteracao_valor ||
          impacto25 !== pub.impacto_25_porcento;

        if (changed) {
          console.log(
            `   ✨ [${i + 1}/${pubs.length}] ${pub.processo} (${pub.data_publicacao}): ` +
              `${pub.tipo_ato}->${tipoAto} | Data:${pub.nova_data_termino || "-"}->${novaDataTermino || "-"} | ` +
              `Valor:${pub.novo_valor || "-"}->${novoValor || "-"} | 25%:${impacto25}`
          );
        }

        await client.query(
          `
          UPDATE contratos.publicacoes_doerj
          SET
            tipo_ato = $1,
            numero_termo = $2,
            resumo_ato = $3,
            nova_data_termino = $4,
            novo_valor = $5,
            tipo_alteracao_valor = $6,
            impacto_25_porcento = $7,
            notas_empenho = $8
          WHERE id = $9;
          `,
          [
            tipoAto,
            numeroTermo,
            resumoAto,
            novaDataTermino,
            novoValor,
            tipoAlteracaoValor,
            impacto25,
            nes,
            pub.id,
          ]
        );
        updatedCount++;
        await sleep(250);
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    console.log("\n🔁 Recalculando consolidados dos contratos após auditoria IA...");
    await syncContratosFromPublicacoes(client);

    console.log(
      `\n✅ Auditoria IA concluída: ${aiSuccess}/${pubs.length} analisadas pela IA, ${updatedCount} atualizadas.`
    );
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("❌ Erro na auditoria IA:", err);
  process.exit(1);
});
