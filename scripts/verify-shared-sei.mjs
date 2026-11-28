import assert from "node:assert/strict";
import { createDbClient } from "./lib/db.mjs";
import { parsePublicacaoDoerj } from "./parser-atos.mjs";

async function main() {
  const client = await createDbClient();
  try {
    const { rows: autopel } = await client.query(
      "SELECT * FROM contratos.contratos WHERE processo = 'SEI-120001/001459/2025' ORDER BY contrato;"
    );
    const { rows: shared2024 } = await client.query(
      "SELECT * FROM contratos.contratos WHERE processo = 'SEI-150001/005315/2024' ORDER BY contrato;"
    );

    assert.equal(autopel.length, 2, "Deve haver 2 contratos para SEI-120001/001459/2025");
    assert.equal(shared2024.length, 2, "Deve haver 2 contratos para SEI-150001/005315/2024");

    const sampleAutopelCopa = `
      SECRETARIA DE ESTADO DE PLANEJAMENTO E GESTÃO
      EXTRATO DE TERMO ADITIVO
      INSTRUMENTO: 1º Termo Aditivo ao Contrato nº 05/2026.
      PARTES: SEPLAG e AUTOPEL AUTOMAÇÃO COMERCIAL E INFORMATICA LTDA.
      OBJETO: Prorrogação do prazo de vigência referente ao fornecimento de materiais de copa até 11/09/2029.
      VALOR: R$ 180.000,00.
      PROCESSO Nº SEI-120001/001459/2025.
    `;
    const r1 = parsePublicacaoDoerj(sampleAutopelCopa, autopel, "I - Extrato de Termo Aditivo");
    assert.equal(r1.matchedContrato.contrato, "05/2026");
    assert.equal(r1.tipoAto, "TERMO_ADITIVO");
    assert.equal(r1.novaDataTermino, "2029-09-11");

    const sampleAutopelAdm = `
      SECRETARIA DE ESTADO DE PLANEJAMENTO E GESTÃO
      EXTRATO DE TERMO
      INSTRUMENTO: 1º Termo de Apostilamento ao Contrato nº 4/2026.
      PARTES: SEPLAG e AUTOPEL AUTOMAÇÃO COMERCIAL E INFORMATICA LTDA.
      OBJETO: Reajuste contratual referente ao fornecimento de materiais de consumo administrativo.
      PROCESSO Nº SEI-120001/001459/2025.
    `;
    const r2 = parsePublicacaoDoerj(sampleAutopelAdm, autopel, "I - Extrato de Termo");
    assert.equal(r2.matchedContrato.contrato, "04/2026");
    assert.equal(r2.tipoAto, "APOSTILAMENTO");

    const sampleClaro = `
      SECRETARIA DE ESTADO DA CASA CIVIL
      EXTRATO DE TERMO ADITIVO
      INSTRUMENTO: 3º Termo Aditivo ao Contrato nº 09/2022.
      PARTES: SEPLAG e CLARO S/A.
      OBJETO: Prorrogação por 12 (doze) meses, a contar de 05/07/2027, prestação de serviços de telefonia móvel.
      PROCESSO Nº SEI-150001/005315/2024.
    `;
    const r3 = parsePublicacaoDoerj(sampleClaro, shared2024, "I - Extrato de Termo Aditivo");
    assert.equal(r3.matchedContrato.contrato, "09/2022");
    assert.equal(r3.novaDataTermino, "2028-07-05");

    const sampleArchivarius = `
      SECRETARIA DE ESTADO DE PLANEJAMENTO E GESTÃO
      EXTRATO DE INSTRUMENTO CONTRATUAL
      INSTRUMENTO: Contrato nº 23/2024.
      PARTES: SEPLAG e CONSÓRCIO ARCHIVARIUS.
      OBJETO: Conversão digital de documentos e RDC-Arq.
      PROCESSO Nº SEI-150001/005315/2024.
    `;
    const r4 = parsePublicacaoDoerj(sampleArchivarius, shared2024, "I - Extrato de Contrato");
    assert.equal(r4.matchedContrato.contrato, "23/2024");
    assert.equal(r4.tipoAto, "EXTRATO_CONTRATO");

    console.log("✅ Todos os testes de desambiguação de Processos SEI compartilhados passaram!");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("❌ Falha nos testes:", err);
  process.exit(1);
});
