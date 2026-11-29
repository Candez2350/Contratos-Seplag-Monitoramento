import crypto from "node:crypto";
import { createDbClient } from "./lib/db.mjs";
import { parsePublicacaoDoerj, syncContratosFromPublicacoes } from "./parser-atos.mjs";
import { fetchPublicationFullText } from "./scraper-ioerj.mjs";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sha256(content) {
  return crypto.createHash("sha256").update(content, "utf-8").digest("hex");
}

async function main() {
  const args = process.argv.slice(2);
  const batchArg = args.find((a) => a.startsWith("--batch="));
  let batchIndex = 1;
  let batchTotal = 1;
  if (batchArg) {
    const [i, t] = batchArg.replace("--batch=", "").split("/").map(Number);
    if (i >= 1 && t >= i) {
      batchIndex = i;
      batchTotal = t;
    }
  }

  const client = await createDbClient();
  try {
    const { rows: contratos } = await client.query(
      "SELECT * FROM contratos.contratos ORDER BY id;"
    );
    const byProcesso = new Map();
    for (const ct of contratos) {
      const arr = byProcesso.get(ct.processo) || [];
      arr.push(ct);
      byProcesso.set(ct.processo, arr);
    }

    const { rows: allPubs } = await client.query(`
      SELECT *
      FROM contratos.publicacoes_doerj
      ORDER BY id ASC;
    `);

    // Agrupa por materiaId único para não baixar a mesma página/matéria várias vezes
    const uniqueGroups = [];
    const groupMap = new Map();
    for (const p of allPubs) {
      const mId = p.edicao_doerj?.match(/Id\s+(\d+)/i)?.[1] || `row:${p.id}`;
      if (!groupMap.has(mId)) {
        const entry = { mId, urlOrigem: p.url_origem, rows: [] };
        groupMap.set(mId, entry);
        uniqueGroups.push(entry);
      }
      groupMap.get(mId).rows.push(p);
    }

    const chunkSize = Math.ceil(uniqueGroups.length / batchTotal);
    const startIdx = (batchIndex - 1) * chunkSize;
    const endIdx = Math.min(uniqueGroups.length, startIdx + chunkSize);
    const slice = uniqueGroups.slice(startIdx, endIdx);

    console.log(
      `\n🔄 Reextração 3-Colunas (Lote ${batchIndex}/${batchTotal}): ` +
        `${slice.length} matéria(s) únicas (de ${uniqueGroups.length} totais, cobrindo ${allPubs.length} linhas)\n`
    );

    let updatedCount = 0;
    let changedTypeCount = 0;

    for (let i = 0; i < slice.length; i++) {
      const group = slice[i];
      const realMateriaId = group.mId.startsWith("row:") ? null : group.mId;
      const firstRow = group.rows[0];
      const allCandidatesForGroup = group.rows.flatMap((r) => byProcesso.get(r.processo) || []);

      if (i > 0) {
        await sleep(1400 + Math.floor(Math.random() * 500));
      }

      let fullText = null;
      try {
        const fetched = await fetchPublicationFullText(
          group.urlOrigem,
          realMateriaId,
          allCandidatesForGroup
        );
        if (fetched.fullText && fetched.fullText.length >= 30) {
          fullText = fetched.fullText;
        }
      } catch (err) {
        console.warn(`⚠️ [${i + 1}/${slice.length}] Erro Id ${group.mId}: ${err.message}`);
        continue;
      }

      if (!fullText) continue;

      const newHash = sha256(realMateriaId ? `id:${realMateriaId}|${fullText}` : fullText);

      for (const pub of group.rows) {
        const candidates = byProcesso.get(pub.processo) || [];
        const tipoMeta = pub.secao_caderno?.split("|")[1]?.trim() || "";
        const parsed = parsePublicacaoDoerj(fullText, candidates, tipoMeta);

        if (parsed.tipoAto !== pub.tipo_ato) {
          changedTypeCount++;
          console.log(
            `   ✏️ [${i + 1}/${slice.length}] ${pub.processo} (${pub.data_publicacao} | Id ${
              realMateriaId || "?"
            }): ${pub.tipo_ato} -> ${parsed.tipoAto} (${parsed.numeroTermo || "-"})`
          );
        }

        // Remove eventual duplicata pré-existente com mesmo (processo, newHash) antes do update
        await client.query(
          `
          DELETE FROM contratos.publicacoes_doerj
          WHERE processo = $1 AND hash_conteudo = $2 AND id <> $3;
          `,
          [pub.processo, newHash, pub.id]
        );

        await client.query(
          `
          UPDATE contratos.publicacoes_doerj
          SET
            contrato_id = $1,
            tipo_ato = $2,
            numero_termo = $3,
            resumo_ato = $4,
            nova_data_termino = $5,
            novo_valor = $6,
            texto_integral = $7,
            hash_conteudo = $8
          WHERE id = $9;
          `,
          [
            parsed.contratoId,
            parsed.tipoAto,
            parsed.numeroTermo,
            parsed.resumoAto,
            parsed.novaDataTermino,
            parsed.novoValor,
            fullText,
            newHash,
            pub.id,
          ]
        );
        updatedCount++;
      }

      if ((i + 1) % 25 === 0) {
        console.log(`   ... progresso: ${i + 1}/${slice.length} matérias únicas (${updatedCount} linhas atualizadas)`);
      }
    }

    if (batchIndex === batchTotal) {
      console.log("\n🔁 Recalculando vigências e valores consolidados em contratos.contratos...");
      await client.query(`
        UPDATE contratos.contratos
        SET
          termino_atualizado = termino_original,
          valor_atualizado = NULL;
      `);
      await syncContratosFromPublicacoes(client);
    }

    console.log(
      `\n✅ Lote ${batchIndex}/${batchTotal} concluído: ${updatedCount} linha(s) reextraídas, ${changedTypeCount} mudança(s) de classificação.`
    );
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("❌ Erro na reextração:", err);
  process.exit(1);
});
