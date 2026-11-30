import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");

dotenv.config({ path: path.join(rootDir, ".env.local") });
dotenv.config({ path: path.join(rootDir, ".env") });

const DEFAULT_MODEL = process.env.OPENROUTER_MODEL || "nvidia/nemotron-3.5-super-vl:free";

/**
 * Chama o OpenRouter (ex.: nvidia/nemotron-3.5-super-vl:free) para extração estruturada
 * de atos do DOERJ (Termo Aditivo, Apostilamento, Extrato de Contrato, Outros).
 * Retorna null se OPENROUTER_API_KEY não estiver configurada ou em caso de erro de API.
 */
export async function extractDoerjActWithAI({
  textoIntegral,
  processo,
  contratosCandidatos = [],
  imageBase64Png = null,
}) {
  const apiKey = (process.env.OPENROUTER_API_KEY || "").trim();
  if (!apiKey) return null;

  const model = (process.env.OPENROUTER_MODEL || DEFAULT_MODEL).trim();
  const candidatosDesc = contratosCandidatos
    .map((c) => `- Contrato "${c.contrato}" | Empresa: "${c.empresa}" | Objeto: "${c.objeto.slice(0, 120)}"`)
    .join("\n");

  const systemPrompt = `Você é um especialista jurídico-administrativo em contratos públicos do Estado do Rio de Janeiro (SEPLAG-RJ) e leitura do DOERJ.
Analise a publicação do DOERJ referente ao processo ${processo} e retorne APENAS um JSON válido (sem markdown) com o seguinte formato:
{
  "tipo_ato": "TERMO_ADITIVO" | "APOSTILAMENTO" | "EXTRATO_CONTRATO" | "OUTROS",
  "contrato_numero": string | null,
  "numero_termo": string | null,
  "resumo_ato": string,
  "nova_data_termino": "YYYY-MM-DD" | null,
  "novo_valor": number | null,
  "tipo_alteracao_valor": "CONTRATO_ORIGINAL" | "PRORROGACAO_RENOVACAO" | "REAJUSTE_REPACTUACAO" | "ACRESCIMO" | "SUPRESSAO" | "SEM_ALTERACAO",
  "impacto_25_porcento": boolean,
  "legislacao": "Lei 8.666/1993" | "Lei 14.133/2021" | null,
  "notas_empenho": string[]
}

Regras obrigatórias:
1. Portarias de designação de fiscais, avisos de licitação, editais e despachos são "OUTROS".
2. Renovações com prorrogação de prazo e/ou reajuste IPCA/IGPM/repactuação NÃO consomem o limite de 25% ("impacto_25_porcento": false).
3. Apenas acréscimos e supressões quantitativas/qualitativas têm "impacto_25_porcento": true.
4. "novo_valor" deve ser número decimal (ex: 146004.00) ou null.`;

  const userText = `Contratos candidatos no processo ${processo}:
${candidatosDesc || "Não especificado"}

Texto extraído do DOERJ:
"""
${textoIntegral.slice(0, 6000)}
"""`;

  const userContent = imageBase64Png
    ? [
        { type: "text", text: userText },
        { type: "image_url", image_url: { url: `data:image/png;base64,${imageBase64Png}` } },
      ]
    : userText;

  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://contratos-seplag.vercel.app",
        "X-Title": "SEPLAG Contratos DOERJ",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userContent },
        ],
      }),
    });

    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      console.warn(`[OpenRouter] HTTP ${res.status}: ${errTxt.slice(0, 200)}`);
      return null;
    }

    const data = await res.json();
    const rawContent = data?.choices?.[0]?.message?.content;
    if (!rawContent) return null;

    const jsonMatch = rawContent.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;

    return JSON.parse(jsonMatch[0]);
  } catch (err) {
    console.warn(`[OpenRouter] Falha na chamada: ${err.message}`);
    return null;
  }
}
