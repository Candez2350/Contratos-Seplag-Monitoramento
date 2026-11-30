import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as cheerio from "cheerio";
import { createDbClient } from "./lib/db.mjs";
import {
  normalizeDoerjText,
  parsePublicacaoDoerj,
  syncContratosFromPublicacoes,
} from "./parser-atos.mjs";

const IOERJ_BASE = "https://www.ioerj.com.br";
const IOERJ_SEARCH_URL = `${IOERJ_BASE}/portal/modules/conteudoonline/busca_do.php?acao=busca`;

export const PILOT_PROCESSOS = [
  "SEI-120001/002017/2023",
  "SEI-120001/003857/2024",
  "SEI-120001/002652/2024",
];

const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function sleep(minMs = 1500, maxMs = 2600) {
  const ms = Math.floor(minMs + Math.random() * (maxMs - minMs));
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sha256(content) {
  return crypto.createHash("sha256").update(content, "utf-8").digest("hex");
}

function stripHtmlComments(html) {
  return html.replace(/<!--[\s\S]*?-->/g, "");
}

function brDateToIso(ddmmyyyy) {
  const m = (ddmmyyyy || "").match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * Reconstrói o texto da página do DOERJ respeitando variações de layout:
 * - Detecta faixas horizontais largas (tabelas/portarias de página inteira) vs faixas de 3 colunas
 * - Nas faixas de 3 colunas, lê rigorosamente Coluna 1 -> Coluna 2 -> Coluna 3 (cima para baixo)
 */
function reconstruct3ColumnFromBbox(xml) {
  const pageMatch = xml.match(/<page\s+width="([\d.]+)"\s+height="([\d.]+)">/);
  if (!pageMatch) return "";

  const wPage = Number(pageMatch[1]);
  const hPage = Number(pageMatch[2]);

  const rawWords = [];
  const wordRegex =
    /<word\s+xMin="([\d.]+)"\s+yMin="([\d.]+)"\s+xMax="([\d.]+)"\s+yMax="([\d.]+)">([\s\S]*?)<\/word>/g;

  for (const m of xml.matchAll(wordRegex)) {
    const xmin = Number(m[1]);
    const ymin = Number(m[2]);
    const xmax = Number(m[3]);
    const txt = decodeXmlEntities(m[5]);

    // Descarta cabeçalho de página (nº página/data) e rodapé de certificação digital
    if (ymin < 72 || ymin > hPage - 68) continue;
    rawWords.push({ xmin, ymin, xmax, txt });
  }

  if (rawWords.length === 0) return "";

  // Detecta os vãos verticais (gutters) das 3 colunas próximo a 1/3 e 2/3 da largura da página
  const findGutter = (targetX) => {
    let bestX = targetX;
    let bestCount = Infinity;
    for (let x = Math.floor(targetX - 40); x <= Math.ceil(targetX + 40); x++) {
      let count = 0;
      for (const w of rawWords) {
        if (w.xmin <= x && x <= w.xmax) count++;
      }
      if (count < bestCount) {
        bestCount = count;
        bestX = x;
      }
    }
    return bestX;
  };

  const g1 = findGutter(wPage / 3);
  const g2 = findGutter((2 * wPage) / 3);

  // Agrupa palavras em fatias horizontais de 8pt para detectar faixas largas (portarias/tabelas)
  const yBins = new Map();
  for (const w of rawWords) {
    const b = Math.floor(w.ymin / 8);
    const list = yBins.get(b) || [];
    list.push(w);
    yBins.set(b, list);
  }

  const binKeys = [...yBins.keys()].sort((a, b) => a - b);
  const minBin = binKeys[0];
  const maxBin = binKeys[binKeys.length - 1];

  const wideBins = new Set();
  for (const b of binKeys) {
    const ws = yBins.get(b);
    const crossesBoth =
      ws.some((w) => w.xmin < g1 - 2 && w.xmax > g1 + 2) &&
      ws.some((w) => w.xmin < g2 - 2 && w.xmax > g2 + 2);
    if (crossesBoth) {
      wideBins.add(b);
    }
  }

  const rawBands = [];
  let curType = wideBins.has(minBin) ? "wide" : "3col";
  let curStart = minBin;
  for (let b = minBin + 1; b <= maxBin; b++) {
    const t = wideBins.has(b) ? "wide" : "3col";
    if (t !== curType) {
      rawBands.push({ type: curType, y0: curStart * 8, y1: b * 8 });
      curType = t;
      curStart = b;
    }
  }
  rawBands.push({ type: curType, y0: curStart * 8, y1: (maxBin + 1) * 8 });

  // Descarta micro-oscilações (< 24pt) e une faixas adjacentes do mesmo tipo
  const bands = [];
  for (const b of rawBands) {
    const normalizedType = b.type === "wide" && b.y1 - b.y0 < 24 ? "3col" : b.type;
    if (bands.length > 0 && bands[bands.length - 1].type === normalizedType) {
      bands[bands.length - 1].y1 = b.y1;
    } else {
      bands.push({ type: normalizedType, y0: b.y0, y1: b.y1 });
    }
  }

  const lines = [];
  for (const band of bands) {
    const bWords = rawWords.filter((w) => w.ymin >= band.y0 && w.ymin < band.y1);
    if (bWords.length === 0) continue;

    if (band.type === "wide") {
      bWords.sort((a, b) => a.ymin - b.ymin || a.xmin - b.xmin);
      let curY = null;
      let curLine = [];
      for (const w of bWords) {
        if (curY === null || Math.abs(w.ymin - curY) > 4.0) {
          if (curLine.length > 0) {
            curLine.sort((a, b) => a.xmin - b.xmin);
            lines.push(curLine.map((item) => item.txt).join(" "));
          }
          curY = w.ymin;
          curLine = [w];
        } else {
          curLine.push(w);
        }
      }
      if (curLine.length > 0) {
        curLine.sort((a, b) => a.xmin - b.xmin);
        lines.push(curLine.map((item) => item.txt).join(" "));
      }
    } else {
      const colWords = bWords.map((w) => ({
        col: w.xmin < g1 ? 0 : w.xmin < g2 ? 1 : 2,
        ymin: w.ymin,
        xmin: w.xmin,
        txt: w.txt,
      }));
      colWords.sort((a, b) => a.col - b.col || a.ymin - b.ymin || a.xmin - b.xmin);

      let curCol = null;
      let curY = null;
      let curLine = [];
      for (const w of colWords) {
        if (curCol !== w.col || curY === null || Math.abs(w.ymin - curY) > 4.0) {
          if (curLine.length > 0) {
            curLine.sort((a, b) => a.xmin - b.xmin);
            lines.push(curLine.map((item) => item.txt).join(" "));
          }
          curCol = w.col;
          curY = w.ymin;
          curLine = [w];
        } else {
          curLine.push(w);
        }
      }
      if (curLine.length > 0) {
        curLine.sort((a, b) => a.xmin - b.xmin);
        lines.push(curLine.map((item) => item.txt).join(" "));
      }
    }
  }

  return lines.join("\n");
}

/**
 * Extrai texto de um Buffer PDF usando pdftotext -bbox (leitura híbrida 3 colunas + faixas largas) com fallback.
 */
async function extractTextFromPdfBuffer(pdfBuffer, layoutMode = false) {
  const tmpFile = path.join(
    os.tmpdir(),
    `doerj_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2)}.pdf`
  );
  try {
    fs.writeFileSync(tmpFile, pdfBuffer);
    if (layoutMode === "raw") {
      const rawOut = execFileSync("pdftotext", ["-raw", tmpFile, "-"], {
        maxBuffer: 10 * 1024 * 1024,
      });
      return rawOut.toString("utf-8");
    }
    if (layoutMode) {
      const out = execFileSync("pdftotext", [tmpFile, "-"], {
        maxBuffer: 10 * 1024 * 1024,
      });
      return out.toString("utf-8");
    }

    const bboxXml = execFileSync("pdftotext", ["-bbox", tmpFile, "-"], {
      maxBuffer: 15 * 1024 * 1024,
    }).toString("utf-8");
    const reconstructed = reconstruct3ColumnFromBbox(bboxXml);
    if (reconstructed && reconstructed.length > 50) {
      return reconstructed;
    }

    const rawOut = execFileSync("pdftotext", ["-raw", tmpFile, "-"], {
      maxBuffer: 10 * 1024 * 1024,
    });
    return rawOut.toString("utf-8");
  } catch {
    const pdfParseMod = await import("pdf-parse");
    if (typeof pdfParseMod.default === "function") {
      const res = await pdfParseMod.default(pdfBuffer);
      return res.text || "";
    }
    if (pdfParseMod.PDFParse) {
      const parser = new pdfParseMod.PDFParse({ data: pdfBuffer });
      const res = await parser.getText();
      return res.text || "";
    }
    return "";
  } finally {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup error
    }
  }
}

/**
 * Remove cabeçalhos e rodapés de certificação digital da página do DOERJ.
 */
function cleanPageChrome(pageText) {
  return (pageText || "")
    .replace(
      /A IMPRENSA OFICIAL DO ESTADO DO RIO DE JANEIRO garante a autenticidade deste[\s\S]*?$/gi,
      ""
    )
    .replace(/Assinado digitalmente em [^\n]+/gi, "")
    .replace(/\f/g, "\n")
    .trim();
}

function extractBlockById(text, materiaId) {
  const idRegex = /\bId:\s*(\d{5,10})\b/g;
  const blocks = [];
  let lastIndex = 0;
  for (const match of text.matchAll(idRegex)) {
    const idVal = match[1];
    const endPos = match.index + match[0].length;
    blocks.push({ id: idVal, text: text.slice(lastIndex, endPos).trim() });
    lastIndex = endPos;
  }
  return blocks.find((b) => b.id === String(materiaId)) || null;
}

function trimToCanonicalAgencyHeader(rawText) {
  let text = normalizeDoerjText(rawText);
  const headerMatches = [
    ...text.matchAll(
      /(?:^|\n)((?:Secretaria de Estado de (?:Planejamento e Gest[aã]o|Casa Civil)|SECRETARIA DE ESTADO DE (?:PLANEJAMENTO E GEST[AÃ]O|CASA CIVIL)|EXTRATO DE TERMO ADITIVO|EXTRATO DE INSTRUMENTO CONTRATUAL|EXTRATO DE TERMO|PORTARIA\s+SEPLAG[^\n]+))(?:\s*(?:\n|$))/g
    ),
  ];
  if (headerMatches.length > 0) {
    const seplagHeader = [...headerMatches]
      .reverse()
      .find((m) => /PLANEJAMENTO E GEST|CASA CIVIL|PORTARIA SEPLAG/i.test(m[1]));
    const fallbackHeader = [...headerMatches]
      .reverse()
      .find((m) => /EXTRATO DE/i.test(m[1]));
    const chosen = seplagHeader || (headerMatches.length > 1 ? fallbackHeader : null);
    if (chosen && chosen.index !== undefined) {
      const sliced = text.slice(chosen.index).trim();
      if (sliced.length >= 80 && /\bPROCESSO\b/i.test(sliced)) {
        text = sliced;
      }
    }
  }
  return text;
}

/**
 * Isola o bloco exato da matéria pelo identificador 'Id: <materiaId>' e âncora semântica SEPLAG/SECC.
 */
function isolateMateriaBlock(
  pageText,
  materiaId,
  prevPageText = "",
  nextPageText = "",
  layoutText = "",
  candidates = [],
  rawPageText = ""
) {
  const cleanedMain = cleanPageChrome(pageText);
  if (!materiaId) {
    return normalizeDoerjText(cleanedMain);
  }

  const combined = [
    prevPageText ? cleanPageChrome(prevPageText) : "",
    cleanedMain,
    nextPageText ? cleanPageChrome(nextPageText) : "",
  ]
    .filter(Boolean)
    .join("\n");

  const found = extractBlockById(combined, materiaId);
  if (found && found.text.length >= 40) {
    let text = trimToCanonicalAgencyHeader(found.text);

    // Se o bloco reconstruído via bbox ainda não contém o cabeçalho SEPLAG/SECC ou INSTRUMENTO
    // (ex.: tabela larga no topo interrompeu a coluna), verifica se o fluxo -raw preservou o bloco íntegro
    const hasCleanHeader =
      /\b(?:PLANEJAMENTO E GEST|CASA CIVIL|PORTARIA SEPLAG)\b/i.test(text) &&
      /\b(?:INSTRUMENTO|PORTARIA|EXTRATO DE)\b/i.test(text);

    if (!hasCleanHeader && rawPageText) {
      const rawFound = extractBlockById(cleanPageChrome(rawPageText), materiaId);
      if (rawFound && rawFound.text.length >= 80) {
        const rawTrimmed = trimToCanonicalAgencyHeader(rawFound.text);
        if (
          /\b(?:PLANEJAMENTO E GEST|CASA CIVIL|PORTARIA SEPLAG)\b/i.test(rawTrimmed) &&
          /\b(?:INSTRUMENTO|PORTARIA|EXTRATO DE)\b/i.test(rawTrimmed)
        ) {
          text = rawTrimmed;
        }
      }
    }

    // Se o quadro foi quebrado e faltou o cabeçalho INSTRUMENTO:, busca no layoutText
    if (
      text.length < 180 &&
      !/\b(?:INSTRUMENTO|ESP[EÉ]CIE|PORTARIA|AVISO|DESPACHO)\b/i.test(text) &&
      layoutText
    ) {
      for (const c of candidates) {
        const escapedContrato = c.contrato.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const orphanHeaderRx = new RegExp(
          `(INSTRUMENTO\\s*:[^\\n]*?(?:\\n[^\\n]*?){0,2}?${escapedContrato}[\\s\\S]{20,600}?)(?:\\n\\s*\\n|\\nSecretaria|$)`,
          "i"
        );
        const m = layoutText.match(orphanHeaderRx);
        if (m) {
          return normalizeDoerjText(`${m[1].trim()}\n${text}`);
        }
      }
    }
    return text;
  }

  return normalizeDoerjText(cleanedMain);
}

/**
 * Baixa o texto integral da matéria a partir do link view_publicacao.php do IOERJ.
 */
export async function fetchPublicationFullText(viewPath, materiaId, candidates = []) {
  const fullViewUrl = viewPath.startsWith("http") ? viewPath : `${IOERJ_BASE}${viewPath}`;

  const r1 = await fetch(fullViewUrl, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!r1.ok) {
    throw new Error(`HTTP ${r1.status} ao abrir view_publicacao.php`);
  }

  const cookies = (r1.headers.getSetCookie?.() || [])
    .map((c) => c.split(";")[0])
    .join("; ");
  const html1 = await r1.text();

  const refreshMatch = html1.match(/url=([^"'>\s]+)/i);
  if (!refreshMatch) {
    throw new Error("Meta refresh para mostra_edicao.php não encontrado.");
  }

  const edicaoRelUrl = refreshMatch[1].replace(/&amp;/g, "&");
  const edicaoUrl = edicaoRelUrl.startsWith("http")
    ? edicaoRelUrl
    : `${IOERJ_BASE}${edicaoRelUrl.startsWith("/") ? "" : "/portal/modules/conteudoonline/"}${edicaoRelUrl}`;

  const r2 = await fetch(edicaoUrl, {
    headers: {
      "User-Agent": USER_AGENT,
      ...(cookies ? { Cookie: cookies } : {}),
    },
  });
  if (!r2.ok) {
    throw new Error(`HTTP ${r2.status} ao abrir mostra_edicao.php`);
  }

  const cookies2 = (r2.headers.getSetCookie?.() || [])
    .map((c) => c.split(";")[0])
    .join("; ");
  const mergedCookie = [cookies, cookies2].filter(Boolean).join("; ");
  const html2 = await r2.text();

  const pdMatch = html2.match(/var\s+pd\s*=\s*"([^"]+)"/);
  const pageMatch = html2.match(/InitialBookmark\s*=\s*"page=(\d+)"/);
  if (!pdMatch || !pageMatch) {
    throw new Error("Token 'pd' ou página inicial não encontrados em mostra_edicao.php");
  }

  const pd = pdMatch[1];
  const pageNum = Number(pageMatch[1]);

  const fetchSinglePagePdfBuf = async (pNum) => {
    if (pNum < 1) return null;
    const singlePdfUrl = `${IOERJ_BASE}/portal/modules/conteudoonline/mostra_edicao.php?k=${pd.slice(
      0,
      12
    )}F${pd.slice(12)}${pNum}`;
    const rPdf = await fetch(singlePdfUrl, {
      headers: {
        "User-Agent": USER_AGENT,
        ...(mergedCookie ? { Cookie: mergedCookie } : {}),
      },
    });
    if (!rPdf.ok) return null;
    const buf = Buffer.from(await rPdf.arrayBuffer());
    if (buf.length < 100 || buf.subarray(0, 5).toString() !== "%PDF-") {
      return null;
    }
    return buf;
  };

  const mainBuf = await fetchSinglePagePdfBuf(pageNum);
  const mainPageText = mainBuf ? await extractTextFromPdfBuffer(mainBuf, false) : "";
  if (!mainPageText) {
    return { fullText: null, resolvedUrl: fullViewUrl };
  }

  const layoutText = mainBuf ? await extractTextFromPdfBuffer(mainBuf, true) : "";
  const rawPageText = mainBuf ? await extractTextFromPdfBuffer(mainBuf, "raw") : "";
  let prevPageText = "";
  let nextPageText = "";

  if (materiaId) {
    const idRegex = new RegExp(`\\bId:\\s*${materiaId}\\b`);
    if (!idRegex.test(mainPageText)) {
      const nextBuf = await fetchSinglePagePdfBuf(pageNum + 1);
      nextPageText = nextBuf ? await extractTextFromPdfBuffer(nextBuf, false) : "";
    } else {
      const firstIdMatch = mainPageText.match(/\bId:\s*(\d{5,10})\b/);
      if (firstIdMatch && firstIdMatch[1] === String(materiaId) && pageNum > 1) {
        const beforeFirstId = mainPageText.slice(0, firstIdMatch.index);
        if (
          !/\b(?:INSTRUMENTO\s*:|ESP[EÉ]CIE\s*:|EXTRATO\s+DE|PORTARIA\b|RESOLU[ÇC][ÃA]O\b|AVISO\b|DESPACHO\b|EDITAL\b)/i.test(
            beforeFirstId
          )
        ) {
          const prevBuf = await fetchSinglePagePdfBuf(pageNum - 1);
          prevPageText = prevBuf ? await extractTextFromPdfBuffer(prevBuf, false) : "";
        }
      }
    }
  }

  const isolated = isolateMateriaBlock(
    mainPageText,
    materiaId,
    prevPageText,
    nextPageText,
    layoutText,
    candidates,
    rawPageText
  );
  return {
    fullText: isolated,
    resolvedUrl: fullViewUrl,
  };
}

/**
 * Executa busca exata por processo SEI no portal de busca do IOERJ.
 */
export async function searchIoerjByProcesso(processo) {
  const exactQuery = `"${processo.trim()}"`;
  const form = new URLSearchParams();
  form.set("textobusca", exactQuery);
  form.set("busca[jornal]", "");
  form.set("datapublicacao[dia]", "");
  form.set("datapublicacao[mes]", "");
  form.set("datapublicacao[ano]", "");
  form.set("tipobusca", "texto");
  form.set("buscaordem", "datapublicacao desc");
  form.set("buscar", "Buscar");

  const res = await fetch(IOERJ_SEARCH_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
      Origin: IOERJ_BASE,
      Referer: `${IOERJ_BASE}/portal/modules/conteudoonline/busca_do.php`,
    },
    body: form.toString(),
  });

  if (!res.ok) {
    throw new Error(`Falha HTTP ${res.status} na busca IOERJ para ${processo}`);
  }

  const rawHtml = await res.text();
  // Remove blocos legados comentados para ler apenas a tabela ativa de resultados
  const activeHtml = stripHtmlComments(rawHtml);
  const $ = cheerio.load(activeHtml);

  const results = [];
  $('a[href*="view_publicacao.php"]').each((_, el) => {
    const anchor = $(el);
    const href = anchor.attr("href") || "";
    // Remove o parâmetro tb= com aspas para manter URL limpa e clicável
    const cleanHref = href.replace(/&tb=.*$/i, "");

    const row1 = anchor.closest("tr");
    const row2 = row1.next("tr");
    const row3 = row2.next("tr");

    const headerSpan = row1.find(".style2").text().replace(/\s+/g, " ").trim();
    // Ex.: "19/10/2026 página 53 - Matéria Id: 2771246"
    const dateMatch = headerSpan.match(/(\d{2}\/\d{2}\/\d{4})/);
    const pageMatch = headerSpan.match(/p[áa]gina\s*(\d+)/i);
    const idMatch = headerSpan.match(/Mat[ée]ria\s*Id:\s*(\d+)/i);

    const dataPublicacao = dateMatch ? brDateToIso(dateMatch[1]) : null;
    const pagina = pageMatch ? pageMatch[1] : null;
    const materiaId = idMatch ? idMatch[1] : null;

    const row2Cells = row2.find("td");
    const jornalText = $(row2Cells[0])
      .text()
      .replace(/^Jornal:\s*/i, "")
      .replace(/\s+/g, " ")
      .trim();
    const tipoMateria = $(row2Cells[1])
      .text()
      .replace(/^Tipo:\s*/i, "")
      .replace(/\s+/g, " ")
      .trim();

    const snippet = row3.find(".style4").text().replace(/\s+/g, " ").trim();

    results.push({
      processo,
      dataPublicacao,
      pagina,
      materiaId,
      jornal: jornalText || null,
      tipoMateria: tipoMateria || null,
      edicaoDoerj: [
        dateMatch ? `DOERJ ${dateMatch[1]}` : "DOERJ",
        pagina ? `pág. ${pagina}` : null,
        materiaId ? `Id ${materiaId}` : null,
      ]
        .filter(Boolean)
        .join(" • "),
      secaoCaderno: [jornalText, tipoMateria].filter(Boolean).join(" | ") || null,
      snippet,
      urlOrigem: cleanHref.startsWith("http") ? cleanHref : `${IOERJ_BASE}${cleanHref}`,
      viewPath: cleanHref,
    });
  });

  return results;
}

async function main() {
  const args = process.argv.slice(2);
  const isPilot = args.includes("--pilot");
  const isAll = args.includes("--all");
  const customProcessos = args
    .filter((a) => !a.startsWith("--"))
    .map((s) => s.trim())
    .filter(Boolean);

  if (!isPilot && !isAll && customProcessos.length === 0) {
    console.log(
      "ℹ️ Uso:\n" +
        "  node scripts/scraper-ioerj.mjs --pilot            # Executa nos 3 processos vencidos da planilha inicial\n" +
        "  node scripts/scraper-ioerj.mjs --all              # Executa em todos os processos únicos da base\n" +
        "  node scripts/scraper-ioerj.mjs SEI-120001/...     # Executa em processo(s) específico(s)"
    );
    process.exit(0);
  }

  const client = await createDbClient();
  const todayIso = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

  try {
    const { rows: allContratos } = await client.query(`
      SELECT *
      FROM contratos.contratos
      ORDER BY ordem_planilha ASC, id ASC;
    `);

    const contratosByProcesso = new Map();
    for (const c of allContratos) {
      const list = contratosByProcesso.get(c.processo) || [];
      list.push(c);
      contratosByProcesso.set(c.processo, list);
    }

    let targetProcessos = [];
    if (customProcessos.length > 0) {
      targetProcessos = customProcessos;
    } else if (isPilot) {
      targetProcessos = PILOT_PROCESSOS;
    } else {
      targetProcessos = [...contratosByProcesso.keys()];
    }

    console.log(
      `\n🔎 Iniciando varredura no IOERJ (${
        isPilot ? "MODO PILOTO OBRIGATÓRIO" : isAll ? "LOTE COMPLETO" : "PROCESSOS ESPECÍFICOS"
      }) — ${targetProcessos.length} processo(s) SEI até ${todayIso}\n`
    );

    let totalInseridosOuAtualizados = 0;
    let totalIgnoradosDataAnterior = 0;

    for (let idx = 0; idx < targetProcessos.length; idx++) {
      const processo = targetProcessos[idx];
      const candidates = contratosByProcesso.get(processo) || [];

      // Calcula data inicial mínima entre publicacao_contrato e data_assinatura dos contratos desse SEI
      const candidateStartDates = candidates
        .flatMap((c) => [c.data_assinatura, c.publicacao_contrato])
        .filter(Boolean)
        .sort();
      const dataInicialFiltro = candidateStartDates.length > 0 ? candidateStartDates[0] : null;

      console.log(
        `[${idx + 1}/${targetProcessos.length}] Buscando "${processo}" ` +
          `(contratos vinculados: ${candidates.map((c) => c.contrato).join(", ") || "N/A"} | ` +
          `data inicial: ${dataInicialFiltro || "sem restrição"})...`
      );

      if (idx > 0) {
        await sleep(1600, 2700);
      }

      const items = await searchIoerjByProcesso(processo);
      const filteredItems = items.filter((item) => {
        if (!item.dataPublicacao) return true;
        if (item.dataPublicacao > todayIso) return false;
        if (dataInicialFiltro && item.dataPublicacao < dataInicialFiltro) {
          totalIgnoradosDataAnterior++;
          return false;
        }
        return true;
      });

      const { rows: existingPubs } = await client.query(
        `
        SELECT edicao_doerj
        FROM contratos.publicacoes_doerj
        WHERE processo = $1;
        `,
        [processo]
      );
      const existingMateriaIds = new Set();
      for (const ep of existingPubs) {
        const m = ep.edicao_doerj?.match(/Id\s+(\d+)/i);
        if (m) existingMateriaIds.add(m[1]);
      }

      const newItems = filteredItems.filter(
        (item) => !(item.materiaId && existingMateriaIds.has(String(item.materiaId)))
      );

      console.log(
        `   ↳ ${items.length} matéria(s) brutas no IOERJ | ${filteredItems.length} na janela [${
          dataInicialFiltro || "*"
        } .. ${todayIso}] | ${newItems.length} nova(s) para inserir (${
          filteredItems.length - newItems.length
        } já salvas preservadas)`
      );

      let insertedForProcesso = 0;

      for (const item of newItems) {
        await sleep(1500, 2400);

        let textoIntegral = "";
        let finalUrl = item.urlOrigem;

        try {
          const fetched = await fetchPublicationFullText(item.viewPath, item.materiaId, candidates);
          if (fetched.fullText && fetched.fullText.length >= 30) {
            textoIntegral = fetched.fullText;
            finalUrl = fetched.resolvedUrl;
          }
        } catch (err) {
          console.warn(
            `   ⚠️ Falha ao extrair PDF da página (${item.edicaoDoerj}): ${err.message}. Usando trecho indexado.`
          );
        }

        if (!textoIntegral) {
          textoIntegral = normalizeDoerjText(
            `[${item.edicaoDoerj} - ${item.secaoCaderno || "DOERJ"}]\n${item.snippet}`
          );
        }

        const hashConteudo = sha256(
          item.materiaId ? `id:${item.materiaId}|${textoIntegral}` : textoIntegral
        );

        const parsed = parsePublicacaoDoerj(textoIntegral, candidates, item.tipoMateria || "");

        const insertRes = await client.query(
          `
          INSERT INTO contratos.publicacoes_doerj (
            contrato_id,
            processo,
            data_publicacao,
            edicao_doerj,
            secao_caderno,
            tipo_ato,
            numero_termo,
            resumo_ato,
            nova_data_termino,
            novo_valor,
            tipo_alteracao_valor,
            impacto_25_porcento,
            notas_empenho,
            texto_integral,
            url_origem,
            hash_conteudo
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
          ON CONFLICT (processo, hash_conteudo) DO NOTHING
          RETURNING id;
          `,
          [
            parsed.contratoId,
            processo,
            item.dataPublicacao,
            item.edicaoDoerj,
            item.secaoCaderno,
            parsed.tipoAto,
            parsed.numeroTermo,
            parsed.resumoAto,
            parsed.novaDataTermino,
            parsed.novoValor,
            parsed.tipoAlteracaoValor,
            parsed.impacto25Porcento,
            parsed.notasEmpenho,
            textoIntegral,
            finalUrl,
            hashConteudo,
          ]
        );

        if (insertRes.rowCount > 0) {
          totalInseridosOuAtualizados++;
          insertedForProcesso++;
          const badge =
            parsed.tipoAto === "TERMO_ADITIVO"
              ? `🟢 ${parsed.tipoAto} (${parsed.numeroTermo || "s/n"})`
              : parsed.tipoAto === "APOSTILAMENTO"
              ? `🔵 ${parsed.tipoAto} (${parsed.numeroTermo || "s/n"})`
              : parsed.tipoAto === "EXTRATO_CONTRATO"
              ? `🟣 ${parsed.tipoAto}`
              : `⚪ ${parsed.tipoAto}`;

          console.log(
            `      • [NOVA] ${item.dataPublicacao || "s/data"} | ${badge} | ${parsed.resumoAto}` +
              (parsed.novaDataTermino ? ` | Novo Término: ${parsed.novaDataTermino}` : "") +
              (parsed.novoValor ? ` | Valor: R$ ${parsed.novoValor.toLocaleString("pt-BR")}` : "") +
              (parsed.matchedContrato ? ` -> Contrato ${parsed.matchedContrato.contrato}` : "")
          );
        }
      }

      // Registra timestamp de última varredura nos contratos do processo
      await client.query(
        `
        UPDATE contratos.contratos
        SET ultima_varredura_doerj = now()
        WHERE processo = $1;
        `,
        [processo]
      );

      if (insertedForProcesso > 0) {
        await syncContratosFromPublicacoes(client, [processo]);
      }
    }

    console.log(
      `\n✅ Coleta concluída! ${totalInseridosOuAtualizados} publicação(ões) gravadas/atualizadas ` +
        `(${totalIgnoradosDataAnterior} ato(s) pré-assinatura ignorados).`
    );

    const { rows: updatedRows } = await client.query(
      `
      SELECT
        ordem_planilha AS "#",
        contrato,
        processo,
        LEFT(empresa, 34) AS empresa,
        termino_original,
        termino_atualizado,
        dias_restantes,
        status_vigencia,
        qtd_termos_aditivos AS aditivos,
        qtd_apostilamentos AS apostilamentos,
        total_publicacoes AS total_pubs
      FROM contratos.vw_resumo_contratos
      WHERE processo = ANY($1::text[])
      ORDER BY ordem_planilha ASC;
      `,
      [targetProcessos]
    );

    console.log("\n📊 Resultado consolidado nos contratos varridos:");
    console.table(updatedRows);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error("❌ Erro na execução do coletor IOERJ:", err);
    process.exit(1);
  });
}
