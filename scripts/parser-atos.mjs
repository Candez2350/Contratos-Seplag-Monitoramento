import { fileURLToPath } from "node:url";
import { createDbClient } from "./lib/db.mjs";

const MONTHS_PT = {
  janeiro: 1,
  fevereiro: 2,
  marco: 3,
  março: 3,
  abril: 4,
  maio: 5,
  junho: 6,
  julho: 7,
  agosto: 8,
  setembro: 9,
  outubro: 10,
  novembro: 11,
  dezembro: 12,
};

const WORD_ORDINALS = [
  [/\b(?:primeiro|primeira)\b/i, "1º"],
  [/\b(?:segundo|segunda)\b/i, "2º"],
  [/\b(?:terceiro|terceira)\b/i, "3º"],
  [/\b(?:quarto|quarta)\b/i, "4º"],
  [/\b(?:quinto|quinta)\b/i, "5º"],
  [/\b(?:sexto|sexta)\b/i, "6º"],
  [/\b(?:s[eé]timo|s[eé]tima)\b/i, "7º"],
  [/\b(?:oitavo|oitava)\b/i, "8º"],
  [/\b(?:nono|nona)\b/i, "9º"],
  [/\b(?:d[eé]cimo|d[eé]cima)\b/i, "10º"],
];

const NUMBER_WORDS = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  três: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  onze: 11,
  doze: 12,
  dezoito: 18,
  vinte: 20,
  "vinte e quatro": 24,
  trinta: 30,
  "trinta e seis": 36,
  quarenta: 40,
  "quarenta e oito": 48,
  sessenta: 60,
};

function stripAccents(str) {
  return (str || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/**
 * Normaliza quebras de linha e hifenização típica de colunas estreitas do DOERJ.
 */
export function normalizeDoerjText(raw) {
  if (!raw) return "";
  return raw
    .replace(/\r\n/g, "\n")
    // Une palavras quebradas por hífen no fim da linha (ex.: "ses-\nsenta" -> "sessenta"),
    // preservando prefixos como "SEI-\n120001"
    .replace(/([a-záàâãéêíóôõúç])-\s*\n\s*([a-záàâãéêíóôõúç])/gi, "$1$2")
    .replace(/(SEI)-\s*\n\s*(\d)/gi, "$1-$2")
    // Normaliza rótulos espaçados pelo QuarkXPress (ex.: "VA L O R :" -> "VALOR:")
    .replace(/\bV\s*A\s*L\s*O\s*R\b/g, "VALOR")
    .replace(/\bO\s*B\s*J\s*E\s*T\s*O\b/g, "OBJETO")
    .replace(/\bP\s*R\s*A\s*Z\s*O\b/g, "PRAZO")
    .replace(/\bV\s*I\s*G\s*[EÊ]\s*N\s*C\s*I\s*A\b/g, "VIGÊNCIA")
    .replace(/\bF\s*U\s*N\s*D\s*A\s*M\s*E\s*N\s*T\s*O\b/g, "FUNDAMENTO")
    .replace(/\bI\s*N\s*S\s*T\s*R\s*U\s*M\s*E\s*N\s*T\s*O\b/g, "INSTRUMENTO")
    .replace(/\bP\s*A\s*R\s*T\s*E\s*S\b/g, "PARTES")
    .replace(/\bN\s*O\s*T\s*A\s+D\s*E\s+E\s*M\s*P\s*E\s*N\s*H\s*O\b/g, "NOTA DE EMPENHO")
    .replace(/\bD\s*A\s*T\s*A\s+D\s*E\s+A\s*S\s*S\s*I\s*N\s*A\s*T\s*U\s*R\s*A\b/g, "DATA DE ASSINATURA")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isValidIsoDate(yyyy, mm, dd) {
  const y = Number(yyyy);
  const m = Number(mm);
  const d = Number(dd);
  if (y < 2018 || y > 2036 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function toIsoDate(dd, mm, yyyy) {
  if (!isValidIsoDate(yyyy, mm, dd)) return null;
  return `${String(yyyy).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

/**
 * Converte data numérica ('16/10/2027') ou por extenso ('16 de outubro de 2027' / '1º de março de 2026') em YYYY-MM-DD.
 */
export function parsePortugueseDate(fragment) {
  if (!fragment) return null;
  const clean = fragment.trim();

  const numMatch = clean.match(/\b(\d{1,2})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(20\d{2})\b/);
  if (numMatch) {
    return toIsoDate(numMatch[1], numMatch[2], numMatch[3]);
  }

  const extMatch = clean.match(
    /\b(\d{1,2})(?:º|°)?\s+de\s+([a-zçãéêíóôú]+)\s+de\s+(20\d{2})\b/i
  );
  if (extMatch) {
    const day = Number(extMatch[1]);
    const monthKey = extMatch[2].toLowerCase();
    const month = MONTHS_PT[monthKey] || MONTHS_PT[stripAccents(monthKey)];
    if (month) {
      return toIsoDate(day, month, extMatch[3]);
    }
  }
  return null;
}

function addDurationToIsoDate(isoStart, amount, unitRaw, contratoTerminoOriginal) {
  const [y, m, d] = isoStart.split("-").map(Number);
  const startUtc = new Date(Date.UTC(y, m - 1, d));
  const unit = stripAccents(unitRaw.toLowerCase());

  // Verifica se o início da prorrogação é (termino_anterior + 1 dia), ex.: término 16/10 e vigência a contar de 17/10
  let subtractOneDay = false;
  if (contratoTerminoOriginal) {
    const [ty, tm, td] = contratoTerminoOriginal.split("-").map(Number);
    const termPlusOne = new Date(Date.UTC(ty, tm - 1, td + 1));
    if (
      termPlusOne.getUTCFullYear() === y &&
      termPlusOne.getUTCMonth() === m - 1 &&
      termPlusOne.getUTCDate() === d
    ) {
      subtractOneDay = true;
    }
  }

  let endUtc;
  if (unit.startsWith("mes")) {
    const targetMonthIndex = m - 1 + amount;
    const targetYear = y + Math.floor(targetMonthIndex / 12);
    const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
    const maxDayInTarget = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    endUtc = new Date(Date.UTC(targetYear, targetMonth, Math.min(d, maxDayInTarget)));
    if (subtractOneDay) {
      endUtc = new Date(endUtc.getTime() - 86400000);
    }
  } else if (unit.startsWith("ano")) {
    const targetYear = y + amount;
    const maxDayInTarget = new Date(Date.UTC(targetYear, m, 0)).getUTCDate();
    endUtc = new Date(Date.UTC(targetYear, m - 1, Math.min(d, maxDayInTarget)));
    if (subtractOneDay) {
      endUtc = new Date(endUtc.getTime() - 86400000);
    }
  } else if (unit.startsWith("dia")) {
    const deltaDays = subtractOneDay ? amount - 1 : amount;
    endUtc = new Date(startUtc.getTime() + deltaDays * 86400000);
  } else {
    return null;
  }

  return toIsoDate(endUtc.getUTCDate(), endUtc.getUTCMonth() + 1, endUtc.getUTCFullYear());
}

/**
 * Classifica o tipo do ato publicado no DOERJ com foco no cabeçalho e campo INSTRUMENTO/ESPÉCIE.
 */
export function classifyTipoAto(textoIntegral, tipoMateriaIoerj = "") {
  const normalized = normalizeDoerjText(textoIntegral);
  const head = normalized.slice(0, 750);
  const headUpper = stripAccents(head).toUpperCase();
  const fullUpper = stripAccents(normalized).toUpperCase();
  const metaUpper = stripAccents(tipoMateriaIoerj).toUpperCase();

  // Portarias (designação de fiscais), avisos de licitação, editais, atas e despachos administrativos -> OUTROS
  const isPortariaOrAviso =
    /\bPORTARIA\b/.test(metaUpper) ||
    /\bAVISO\b/.test(metaUpper) ||
    /\bEDITAL\b/.test(metaUpper) ||
    /\bRESOLUCAO\b/.test(metaUpper) ||
    /^(?:SECRETARIA[^\n]*\n+)*(?:SUBSECRETARIA[^\n]*\n+)*(?:PORTARIA|AVISO DE|EDITAL|DESPACHO|ORDEM DE SERVICO|ATA DE REGISTRO)\b/m.test(
      headUpper
    );

  if (isPortariaOrAviso && !/EXTRATO DE TERMO ADITIVO|TERMO DE APOSTILAMENTO|TERMO APOSTILAMENTO/.test(headUpper)) {
    return "OUTROS";
  }

  // Extrai linha de INSTRUMENTO / ESPÉCIE se existir
  const instrumentoMatch = normalized.match(/(?:INSTRUMENTO|ESP[EÉ]CIE)\s*:\s*([^\n]+(?:\n[^\n:]+)?)/i);
  const instrumentoUpper = instrumentoMatch ? stripAccents(instrumentoMatch[1]).toUpperCase() : "";

  if (
    instrumentoUpper.includes("APOSTILAMENTO") ||
    /EXTRATO DE (?:TERMO DE )?APOSTILAMENTO/.test(headUpper) ||
    /\bTERMO (?:DE )?APOSTILAMENTO\b/.test(headUpper)
  ) {
    return "APOSTILAMENTO";
  }

  if (
    instrumentoUpper.includes("ADITIVO") ||
    instrumentoUpper.includes("ADITAMENTO") ||
    /EXTRATO DE TERMO ADITIVO/.test(headUpper) ||
    /\b\d+\s*[º°]?\s*(?:\([^)]+\)\s*)?TERMO ADITIVO\b/.test(headUpper) ||
    /\b(?:PRIMEIRO|SEGUNDO|TERCEIRO|QUARTO|QUINTO|SEXTO|SETIMO|OITAVO|NONO|DECIMO)\s+TERMO ADITIVO\b/.test(
      headUpper
    )
  ) {
    return "TERMO_ADITIVO";
  }

  // Termos que NÃO são contrato nem aditivo (cooperação, ajustamento, quitação, rescisão, reconhecimento de dívida)
  if (
    /TERMO DE (?:RECUSA|RESCISAO|QUITACAO|ENCERRAMENTO|RECONHECIMENTO|COOPERACAO|CESSAO|DOACAO|ADESAO)/.test(
      instrumentoUpper || headUpper
    )
  ) {
    return "OUTROS";
  }

  if (
    /CONTRATO/.test(instrumentoUpper) ||
    /EXTRATO DE INSTRUMENTO CONTRATUAL/.test(headUpper) ||
    /EXTRATO DE CONTRATO/.test(headUpper) ||
    (/\bEXTRATO DE TERMO\b/.test(headUpper) && /\bCONTRATO\s*N[º°.]?\s*\d+/i.test(headUpper))
  ) {
    if (/\bTERMO (?:DE )?APOSTILAMENTO\b/.test(fullUpper.slice(0, 900))) {
      return "APOSTILAMENTO";
    }
    if (/\bTERMO ADITIVO\b/.test(fullUpper.slice(0, 900))) {
      return "TERMO_ADITIVO";
    }
    return "EXTRATO_CONTRATO";
  }

  // Camada 3 (Fallback pelo corpo): quando o cabeçalho foi truncado entre colunas,
  // mas o corpo traz OBJETO + VIGÊNCIA / PRORROGAÇÃO / APOSTILAMENTO do contrato
  if (/\bOBJETO\s*:/.test(fullUpper) && !/\b(PREGAO|LICITACAO|EDITAL|PORTARIA)\b/.test(headUpper)) {
    if (/\b(APOSTILAMENTO|REPACTUACAO|DOTACAO ORCAMENTARIA)\b/.test(fullUpper) && /\bVALOR\s*:/.test(fullUpper)) {
      return "APOSTILAMENTO";
    }
    if (
      /\bPRORROGACAO DO PRAZO DE VIGENCIA\b/.test(fullUpper) ||
      (/\bVIGENCIA\s*:/.test(fullUpper) && /\b(ACRESCIMO|SUPRESSAO|REAJUSTE CONTRATUAL)\b/.test(fullUpper))
    ) {
      return "TERMO_ADITIVO";
    }
  }

  return "OUTROS";
}

/**
 * Extrai número do termo (ex.: '1º Termo Aditivo', '3º Termo de Apostilamento').
 */
export function extractNumeroTermo(textoIntegral, tipoAto) {
  if (tipoAto !== "TERMO_ADITIVO" && tipoAto !== "APOSTILAMENTO") {
    return null;
  }

  const normalized = normalizeDoerjText(textoIntegral);
  const scope = normalized.slice(0, 1200);

  if (tipoAto === "TERMO_ADITIVO") {
    const numRegex =
      /\b(\d{1,2})\s*[º°ª]?\s*(?:\([^)]+\)\s*)?Termo\s+Aditivo(?:\s*n[º°.]?\s*([\w\/.-]+))?/i;
    const m = scope.match(numRegex);
    if (m) {
      const ord = `${Number(m[1])}º`;
      return `${ord} Termo Aditivo`;
    }
    for (const [rx, ord] of WORD_ORDINALS) {
      const wordTermo = new RegExp(`${rx.source}\\s+Termo\\s+Aditivo`, "i");
      if (wordTermo.test(scope)) {
        return `${ord} Termo Aditivo`;
      }
    }
    if (/Termo\s+Aditivo\s+n[º°.]?\s*([\d\/.-]+)/i.test(scope)) {
      const code = scope.match(/Termo\s+Aditivo\s+n[º°.]?\s*([\d\/.-]+)/i)[1].replace(/\.$/, "");
      return `Termo Aditivo nº ${code}`;
    }
    return "Termo Aditivo";
  }

  if (tipoAto === "APOSTILAMENTO") {
    const numRegex =
      /\b(\d{1,2})\s*[º°ª]?\s*(?:\([^)]+\)\s*)?(?:Termo\s+(?:de\s+)?)?Apostilamento/i;
    const m = scope.match(numRegex);
    if (m) {
      const ord = `${Number(m[1])}º`;
      return `${ord} Apostilamento`;
    }
    for (const [rx, ord] of WORD_ORDINALS) {
      const wordTermo = new RegExp(`${rx.source}\\s+(?:Termo\\s+(?:de\\s+)?)?Apostilamento`, "i");
      if (wordTermo.test(scope)) {
        return `${ord} Apostilamento`;
      }
    }
    if (/Apostilamento\s+n[º°.]?\s*([\d\/.-]+)/i.test(scope)) {
      const code = scope.match(/Apostilamento\s+n[º°.]?\s*([\d\/.-]+)/i)[1].replace(/\.$/, "");
      return `Apostilamento nº ${code}`;
    }
    return "Termo de Apostilamento";
  }

  return null;
}

/**
 * Gera resumo objetivo do ato publicado.
 */
export function extractResumoAto(textoIntegral, tipoAto, tipoMateriaIoerj = "") {
  const norm = normalizeDoerjText(textoIntegral);
  const upper = stripAccents(norm).toUpperCase();

  if (tipoAto === "TERMO_ADITIVO" || tipoAto === "APOSTILAMENTO") {
    // Foca preferencialmente no campo OBJETO do extrato
    const objMatch = norm.match(/OBJETO\s*:\s*([\s\S]{10,600}?)(?:\n[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ ]{3,25}\s*:|$)/i);
    const targetUpper = stripAccents(objMatch ? objMatch[1] : norm.slice(0, 1200)).toUpperCase();

    const tags = [];
    if (/PRORROGAC|PRORROGA-SE|PRORROGAR|RENOVACAO DO PRAZO|PRORROGADO O PRAZO/.test(targetUpper)) {
      tags.push("Prorrogação de prazo");
    }
    if (/REPACTUAC/.test(targetUpper)) {
      tags.push("Repactuação");
    }
    if (/\bREAJUST/.test(targetUpper) && !/SEM RENUNCIA DE REAJUSTE|RESSALVA DE REAJUSTE/.test(targetUpper)) {
      tags.push("Reajuste");
    } else if (/REAJUST/.test(targetUpper) && tags.length === 0) {
      tags.push("Reajuste");
    }
    if (/ACRESCIMO/.test(targetUpper) && /SUPRESSAO/.test(targetUpper)) {
      tags.push("Acréscimo e Supressão");
    } else if (/ACRESCIMO|ALTERACAO QUANTITATIVA/.test(targetUpper)) {
      tags.push("Acréscimo contratual");
    } else if (/SUPRESSAO/.test(targetUpper)) {
      tags.push("Supressão contratual");
    }
    if (/DOTACAO|PROGRAMA DE TRABALHO|FONTE DE RECURSOS|NOTA DE EMPENHO/.test(targetUpper) && tags.length === 0) {
      tags.push("Alteração de dotação orçamentária");
    }
    if (/RAZAO SOCIAL|CNPJ|ENDERECO|ALTERACAO CONTRATUAL|ALTERACAO DE CLAUSULA/.test(targetUpper) && tags.length === 0) {
      tags.push("Alteração cadastral / cláusula");
    }

    if (tags.length > 0) {
      return tags.join(" • ");
    }
    return tipoAto === "TERMO_ADITIVO" ? "Termo Aditivo contratual" : "Apostilamento contratual";
  }

  if (tipoAto === "EXTRATO_CONTRATO") {
    return "Extrato do Contrato original";
  }

  // OUTROS: detalha o tipo de ato administrativo
  if (/DESIGNAR|COMISSAO DE FISCALIZACAO|GESTOR E FISCAIS|FISCALIZACAO DO CONTRATO/.test(upper)) {
    return "Portaria de Fiscalização / Gestão";
  }
  if (/ERRATA|RETIFICAC/.test(upper)) {
    return "Retificação / Errata";
  }
  if (/RECONHECIMENTO DE DIVIDA/.test(upper)) {
    return "Reconhecimento de dívida";
  }
  if (/PREGAO|LICITACAO|DISPENSA|EDITAL|HOMOLOG/.test(upper)) {
    return "Ato licitatório / Homologação";
  }
  if (tipoMateriaIoerj) {
    return `Ato correlato (${tipoMateriaIoerj.replace(/^I+\s*-\s*/i, "").trim()})`;
  }
  return "Publicação administrativa correlata";
}

/**
 * Extrai a nova data de término quando um Termo Aditivo prorroga o prazo de vigência.
 */
export function extractNovaDataTermino(textoIntegral, tipoAto, contratoRef = null) {
  if (tipoAto !== "TERMO_ADITIVO") {
    return null;
  }

  const norm = normalizeDoerjText(textoIntegral);
  const upper = stripAccents(norm).toUpperCase();

  // Confirma indício de prorrogação/vigência
  const hasProrrogacao =
    /PRORROG|VIGENCIA|PRAZO|PERIODO DE|ENCERRANDO-SE|TERMINO EM|ATE O DIA/.test(upper);
  if (!hasProrrogacao) {
    return null;
  }

  const datePattern =
    "(?:\\d{1,2}\\s*[\\/.-]\\s*\\d{1,2}\\s*[\\/.-]\\s*20\\d{2}|\\d{1,2}(?:º|°)?\\s+de\\s+[a-zçãéêíóôú]+\\s+de\\s+20\\d{2})";

  // 1) Intervalo explícito: "de DD/MM/YYYY a/até DD/MM/YYYY" ou "período de X a Y"
  const rangeRegex = new RegExp(
    `(?:per[ií]odo\\s+de|vig[eê]ncia\\s+de|compreendido\\s+entre|contados?\\s+de|a\\s+partir\\s+de)\\s*(${datePattern})\\s*(?:a|at[eé])\\s*(?:o\\s+dia\\s+)?(${datePattern})`,
    "gi"
  );
  const candidates = [];
  for (const m of norm.matchAll(rangeRegex)) {
    const endIso = parsePortugueseDate(m[2]);
    if (endIso) candidates.push(endIso);
  }

  // 2) Data final explícita: "até DD/MM/YYYY", "término em DD/MM/YYYY", "VIGÊNCIA: DD/MM/YYYY"
  const explicitEndRegex = new RegExp(
    `(?:at[eé](?:\\s+o\\s+dia)?|t[eé]rmino\\s+(?:em|previsto\\s+para)|encerrando-se\\s+em|passando\\s+a\\s+vencer\\s+em|vigorando\\s+at[eé]|vig[eê]ncia\\s+at[eé]|VIG[EÊ]NCIA\\s*:)\\s*(${datePattern})`,
    "gi"
  );
  for (const m of norm.matchAll(explicitEndRegex)) {
    const endIso = parsePortugueseDate(m[1]);
    if (endIso) candidates.push(endIso);
  }

  // 3) Prazo por duração + data de início: "por 12 (doze) meses, a contar de 16/10/2026"
  if (candidates.length === 0) {
    const durationRegex = new RegExp(
      `(?:prorrogad[oa][^.;\\n]{0,120}?|pelo\\s+prazo\\s+de|por\\s+mais|por)\\s*(\\d{1,3}|um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|dezoito|vinte\\s+e\\s+quatro|trinta|trinta\\s+e\\s+seis|quarenta\\s+e\\s+oito|sessenta)\\s*(?:\\([^)]+\\)\\s*)?(meses|m[eê]s|dias|anos|ano)[^.;]{0,120}?(?:a\\s+contar\\s+de|a\\s+partir\\s+de|contados?\\s+(?:a\\s+partir\\s+)?de|com\\s+in[ií]cio\\s+em)\\s*(${datePattern})`,
      "gi"
    );
    for (const m of norm.matchAll(durationRegex)) {
      const rawNum = stripAccents(m[1].toLowerCase().trim());
      const amount = /^\d+$/.test(rawNum) ? Number(rawNum) : NUMBER_WORDS[rawNum];
      const unit = m[2];
      const startIso = parsePortugueseDate(m[3]);
      if (amount && startIso) {
        const computed = addDurationToIsoDate(
          startIso,
          amount,
          unit,
          contratoRef?.termino_original || null
        );
        if (computed) candidates.push(computed);
      }
    }
  }

  // 4) Cláusula objetiva "VIGÊNCIA: 12 (doze) meses" / "PRAZO: 12 meses" em Termo Aditivo de prorrogação
  // sem data explícita no texto -> soma a duração ao término vigente anterior do contrato
  if (
    candidates.length === 0 &&
    /PRORROGAC|PRORROGA-SE|PRORROGAR|PRORROGADO O PRAZO/.test(upper) &&
    contratoRef?.termino_original
  ) {
    const standaloneVigenciaRegex =
      /(?:VIG[EÊ]NCIA|PRAZO(?:\s+DE\s+VIG[EÊ]NCIA)?)\s*:\s*(?:por\s+(?:mais\s+)?)?(\d{1,3}|um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|dezoito|vinte\s+e\s+quatro|trinta|trinta\s+e\s+seis|quarenta\s+e\s+oito|sessenta)\s*(?:\([^)]+\)\s*)?(meses|m[eê]s|dias|anos|ano)\b/i;
    const mVig = norm.match(standaloneVigenciaRegex);
    if (mVig) {
      const rawNum = stripAccents(mVig[1].toLowerCase().trim());
      const amount = /^\d+$/.test(rawNum) ? Number(rawNum) : NUMBER_WORDS[rawNum];
      const baseIso = contratoRef.termino_base_calculo || contratoRef.termino_original;
      if (amount && baseIso) {
        const computed = addDurationToIsoDate(baseIso, amount, mVig[2], null);
        if (computed) candidates.push(computed);
      }
    }
  }

  // Filtra datas plausíveis (não inferiores à assinatura do contrato e posteriores a 2022)
  const minDate = contratoRef?.data_assinatura || "2022-01-01";
  const plausible = candidates.filter((iso) => iso >= minDate && iso <= "2035-12-31");
  if (plausible.length === 0) return null;

  // Retorna a maior data de término encontrada no aditivo
  plausible.sort();
  return plausible[plausible.length - 1];
}

/**
 * Extrai o valor monetário principal do ato (VALOR / VALOR GLOBAL / VALOR TOTAL: [R$] X.XXX,XX).
 */
export function extractNovoValor(textoIntegral, tipoAto) {
  if (tipoAto === "OUTROS") return null;

  const norm = normalizeDoerjText(textoIntegral);

  const parseBrMoney = (raw) => {
    const cleaned = raw.replace(/\./g, "").replace(",", ".");
    const val = Number(cleaned);
    if (!Number.isFinite(val) || val <= 0 || val >= 100000000000) return null;
    return Number(val.toFixed(2));
  };

  // Prioriza rótulo explícito VALOR GLOBAL / VALOR TOTAL / VALOR DO TERMO / VALOR: (mesmo quando 'R$' é omitido no DOERJ)
  const labeledRegex =
    /VALOR(?:\s+GLOBAL|\s+TOTAL|\s+ATUALIZADO|\s+ESTIMADO|\s+DO\s+CONTRATO|\s+DO\s+TERMO|\s+DO\s+ADITIVO|\s+DO\s+APOSTILAMENTO)?\s*:\s*(?:R\$\s*)?([\d.]+,\d{2})\b/gi;
  const labeledMatches = [...norm.matchAll(labeledRegex)];
  if (labeledMatches.length > 0) {
    const globalMatch = labeledMatches.find((m) => /GLOBAL|TOTAL|ATUALIZADO/i.test(m[0]));
    const chosen = globalMatch || labeledMatches[0];
    return parseBrMoney(chosen[1]);
  }

  const inlineRegex =
    /(?:valor\s+global(?:\s+atualizado)?|valor\s+total|perfazendo\s+o\s+valor(?:\s+global)?|no\s+valor)\s+(?:de\s+)?R\$\s*([\d.]+,\d{2})/i;
  const inlineMatch = norm.match(inlineRegex);
  if (inlineMatch) {
    return parseBrMoney(inlineMatch[1]);
  }

  return null;
}

/**
 * Vincula com precisão uma publicação DOERJ ao contrato correto, resolvendo processos SEI compartilhados
 * (ex.: SEI-120001/001459/2025 e SEI-150001/005315/2024) via número do contrato, empresa e palavras-chave do objeto.
 */
export function linkPublicationToContrato(textoIntegral, candidateContratos) {
  if (!candidateContratos || candidateContratos.length === 0) {
    return null;
  }
  if (candidateContratos.length === 1) {
    return candidateContratos[0];
  }

  const normUpper = stripAccents(normalizeDoerjText(textoIntegral)).toUpperCase();

  let best = candidateContratos[0];
  let bestScore = -1;

  for (const c of candidateContratos) {
    let score = 0;

    // 1. Cruzamento pelo número do CONTRATO (tratando variações de zero à esquerda: 04/2026 vs 4/2026 vs 004/2026)
    const rawContrato = stripAccents(c.contrato).toUpperCase().trim();
    if (rawContrato && normUpper.includes(rawContrato)) {
      score += 100;
    }

    const slashMatch = rawContrato.match(/(\d{1,4})\/(20\d{2})$/);
    if (slashMatch) {
      const numInt = Number(slashMatch[1]);
      const year = slashMatch[2];
      const contratoPattern = new RegExp(`CONTRATO[^\\n]{0,35}?\\b0*${numInt}\\/${year}\\b`, "i");
      if (contratoPattern.test(normUpper)) {
        score += 140;
      } else {
        const barePattern = new RegExp(`\\b0*${numInt}\\/${year}\\b`);
        if (barePattern.test(normUpper)) {
          score += 60;
        }
      }
    }

    // 2. Cruzamento por tokens distintivos da EMPRESA
    const stopWords = new Set([
      "LTDA",
      "EIRELI",
      "SA",
      "S/A",
      "SERVICOS",
      "COMERCIO",
      "EMPRESA",
      "CONSORCIO",
      "ESTADO",
      "JANEIRO",
      "TECNOLOGIA",
      "INFORMACAO",
      "AUTOMACAO",
      "COMERCIAL",
    ]);
    const empTokens = stripAccents(c.empresa)
      .toUpperCase()
      .split(/[^A-Z0-9]+/)
      .filter((t) => t.length >= 4 && !stopWords.has(t));

    for (const tok of empTokens) {
      if (normUpper.includes(tok)) {
        score += 35;
      }
    }

    // 3. Cruzamento por palavras-chave distintivas do OBJETO (ex.: 'COPA' vs 'CONSUMO ADMINISTRATIVO')
    const objUpper = stripAccents(c.objeto).toUpperCase();
    const distinctivePhrases = [
      "MATERIAIS DE COPA",
      "CONSUMO ADMINISTRATIVO",
      "TELEFONIA MOVEL",
      "SERVICO MOVEL PESSOAL",
      "CONVERSAO DIGITAL",
      "RDC-ARQ",
    ];
    for (const phrase of distinctivePhrases) {
      if (objUpper.includes(phrase) && normUpper.includes(phrase)) {
        score += 50;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }

  return best;
}

/**
 * Extrai Notas de Empenho (ex.: 2024NE00264) de uma publicação do DOERJ.
 * Ignora portarias globais que citam dezenas de processos distintos para não atribuir NEs alheias.
 */
export function extractNotasEmpenho(textoIntegral, tipoAto) {
  const norm = normalizeDoerjText(textoIntegral);
  if (tipoAto === "OUTROS") {
    const processosCitados = new Set(
      (norm.match(/\b(?:SEI-\d+\/\d+\/\d+|E-\d+\/\d+\/\d+\/\d+)\b/gi) || []).map((s) =>
        s.toUpperCase()
      )
    );
    if (processosCitados.size > 2) {
      return [];
    }
  }
  const matches = norm.match(/\b20\d{2}NE\d{4,6}\b/gi) || [];
  return [...new Set(matches.map((m) => m.toUpperCase()))];
}

/**
 * Classifica a natureza financeira do ato e define se ele consome o limite legal de 25%
 * (art. 65, §1º da Lei 8.666/93 e art. 125 da Lei 14.133/21).
 * Prorrogações de prazo e reajustes (IPCA/repactuação) NÃO consomem o limite de 25%.
 */
export function classifyAlteracaoValor(textoIntegral, tipoAto, resumoAto = "") {
  if (tipoAto === "EXTRATO_CONTRATO") {
    return { tipoAlteracaoValor: "CONTRATO_ORIGINAL", impacto25Porcento: false };
  }
  if (tipoAto === "OUTROS") {
    return { tipoAlteracaoValor: "SEM_ALTERACAO", impacto25Porcento: false };
  }

  const norm = normalizeDoerjText(textoIntegral);
  const objMatch = norm.match(
    /OBJETO\s*:\s*([\s\S]{10,800}?)(?:\n[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ ]{3,25}\s*:|$)/i
  );
  const targetUpper = stripAccents(objMatch ? objMatch[1] : norm.slice(0, 1400)).toUpperCase();
  const resumoUpper = stripAccents(resumoAto || "").toUpperCase();

  if (/SUPRESSAO/.test(targetUpper) || /SUPRESSAO/.test(resumoUpper)) {
    return { tipoAlteracaoValor: "SUPRESSAO", impacto25Porcento: true };
  }

  const hasAcrescimo =
    /ACRESCIMO|ALTERACAO QUANTITATIVA|ALTERACAO QUALITATIVA|ADITAMENTO QUANTITATIVO/.test(
      targetUpper
    ) || /ACRESCIMO/.test(resumoUpper);

  if (hasAcrescimo) {
    return { tipoAlteracaoValor: "ACRESCIMO", impacto25Porcento: true };
  }

  if (/REPACTUAC|\bREAJUST|\bIPCA\b|\bIGPM\b|\bINPC\b/.test(targetUpper)) {
    return { tipoAlteracaoValor: "REAJUSTE_REPACTUACAO", impacto25Porcento: false };
  }

  if (/PRORROG|RENOVACAO/.test(targetUpper)) {
    return { tipoAlteracaoValor: "PRORROGACAO_RENOVACAO", impacto25Porcento: false };
  }

  return { tipoAlteracaoValor: "SEM_ALTERACAO", impacto25Porcento: false };
}

/**
 * Identifica o regime legal do contrato (Lei 8.666/1993 ou Lei 14.133/2021) a partir de atos específicos do contrato.
 */
export function extractLegislacaoFromText(textoIntegral) {
  const norm = normalizeDoerjText(textoIntegral);
  const fundMatch = norm.match(/FUNDAMENTO[^:]*:\s*([^\n]+(?:\n[^\n:]+)?)/i);
  const scope = fundMatch ? fundMatch[1] : norm.slice(0, 2200);

  if (/\b14\.?133\b/.test(scope)) return "Lei 14.133/2021";
  if (/\b8\.?666\b/.test(scope)) return "Lei 8.666/1993";

  // Fallback no texto completo do extrato/aditivo (ex.: "com fundamento no art. 57, II, da Lei nº 8.666/93")
  if (/\b14\.?133(?:\/20?21)?\b/.test(norm)) return "Lei 14.133/2021";
  if (/\b8\.?666(?:\/(?:19)?93)?\b/.test(norm)) return "Lei 8.666/1993";
  return null;
}

/**
 * Calcula o primeiro vencimento (Término Original) diretamente a partir do Extrato do Contrato.
 */
export function extractTerminoOriginalFromExtrato(textoIntegral, contratoRef = null) {
  const norm = normalizeDoerjText(textoIntegral);

  // 1) Verifica se o Extrato traz data final explícita em VIGÊNCIA:
  const datePattern =
    "(?:\\d{1,2}\\s*[\\/.-]\\s*\\d{1,2}\\s*[\\/.-]\\s*20\\d{2}|\\d{1,2}(?:º|°)?\\s+de\\s+[a-zçãéêíóôú]+\\s+de\\s+20\\d{2})";
  const vigRange = norm.match(
    new RegExp(`VIG[EÊ]NCIA\\s*:[^\\n]{0,80}?(?:a|at[eé])\\s*(${datePattern})`, "i")
  );
  if (vigRange) {
    const dt = parsePortugueseDate(vigRange[1]);
    if (dt) return dt;
  }

  // 2) Extrai PRAZO / VIGÊNCIA em meses/anos/dias e soma à Data de Assinatura (ou Publicação)
  const prazoMatch = norm.match(
    /(?:PRAZO|VIG[EÊ]NCIA)\s*:\s*(\d{1,3}|um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|dezoito|vinte\s+e\s+quatro|trinta|trinta\s+e\s+seis|quarenta\s+e\s+oito|sessenta)\s*(?:\([^)]+\)\s*)?(meses|m[eê]s|dias|anos|ano)\b([^\n]{0,120})/i
  );
  if (!prazoMatch) return null;

  const rawNum = stripAccents(prazoMatch[1].toLowerCase().trim());
  const amount = /^\d+$/.test(rawNum) ? Number(rawNum) : NUMBER_WORDS[rawNum];
  const unit = prazoMatch[2];
  const tail = stripAccents(prazoMatch[3] || "").toUpperCase();
  if (!amount) return null;

  const assMatch = norm.match(new RegExp(`DATA\\s+(?:DE|DA)\\s+ASSINATURA\\s*:\\s*(${datePattern})`, "i"));
  const assIso = assMatch ? parsePortugueseDate(assMatch[1]) : null;

  let baseIso = null;
  if (/A CONTAR DA PUBLICACAO|DA PUBLICACAO|DIVULGACAO/.test(tail)) {
    baseIso = contratoRef?.publicacao_contrato || assIso || contratoRef?.data_assinatura;
  } else {
    baseIso = assIso || contratoRef?.data_assinatura || contratoRef?.publicacao_contrato;
  }

  if (!baseIso) return null;
  return addDurationToIsoDate(baseIso, amount, unit, null);
}

/**
 * Pipeline completo de classificação e extração estruturada de uma publicação DOERJ.
 */
export function parsePublicacaoDoerj(textoIntegral, candidatesForProcesso = [], tipoMateriaIoerj = "") {
  const matchedContrato = linkPublicationToContrato(textoIntegral, candidatesForProcesso);
  const tipoAto = classifyTipoAto(textoIntegral, tipoMateriaIoerj);
  const numeroTermo = extractNumeroTermo(textoIntegral, tipoAto);
  const resumoAto = extractResumoAto(textoIntegral, tipoAto, tipoMateriaIoerj);
  const novaDataTermino = extractNovaDataTermino(textoIntegral, tipoAto, matchedContrato);
  const novoValor = extractNovoValor(textoIntegral, tipoAto);
  const { tipoAlteracaoValor, impacto25Porcento } = classifyAlteracaoValor(
    textoIntegral,
    tipoAto,
    resumoAto
  );
  const notasEmpenho = extractNotasEmpenho(textoIntegral, tipoAto);

  return {
    contratoId: matchedContrato ? Number(matchedContrato.id) : null,
    matchedContrato,
    tipoAto,
    numeroTermo,
    resumoAto,
    novaDataTermino,
    novoValor,
    tipoAlteracaoValor,
    impacto25Porcento,
    notasEmpenho,
  };
}

/**
 * Reconcilia na tabela contratos.contratos os efeitos dos atos catalogados:
 * - termino_original (primeiro vencimento obtido do Extrato do Contrato quando disponível)
 * - termino_atualizado (prorrogações por Termo Aditivo)
 * - valor_original, valor_atualizado, valor_global_atual (Contrato + Aditivos + Apostilamentos)
 * - percentual_aditivo_25 (apenas acréscimos/supressões; exclui renovações de prazo e IPCA/repactuação)
 * - legislacao (Lei 8.666/1993 ou Lei 14.133/2021)
 * - notas_empenho (evolução cronológica de NEs)
 */
export async function syncContratosFromPublicacoes(client, processoFilter = null) {
  const params = [];
  let whereClause = "";
  if (processoFilter && processoFilter.length > 0) {
    params.push(processoFilter);
    whereClause = "WHERE c.processo = ANY($1::text[])";
  }

  const { rows: targetContratos } = await client.query(
    `SELECT * FROM contratos.contratos c ${whereClause} ORDER BY c.id;`,
    params
  );

  if (targetContratos.length === 0) return [];

  const targetIds = targetContratos.map((c) => Number(c.id));
  const { rows: allPubs } = await client.query(
    `
    SELECT *
    FROM contratos.publicacoes_doerj
    WHERE contrato_id = ANY($1::bigint[])
    ORDER BY data_publicacao ASC NULLS LAST, id ASC;
    `,
    [targetIds]
  );

  const pubsByContrato = new Map();
  for (const p of allPubs) {
    const cid = Number(p.contrato_id);
    const list = pubsByContrato.get(cid) || [];
    list.push(p);
    pubsByContrato.set(cid, list);
  }

  const updatedRows = [];

  for (const c of targetContratos) {
    const cid = Number(c.id);
    const pubs = pubsByContrato.get(cid) || [];

    // 1. Término Original (primeiro vencimento a partir do Extrato do Contrato)
    const extratos = pubs.filter((p) => p.tipo_ato === "EXTRATO_CONTRATO");
    let terminoOriginal = c.termino_original;
    let terminoAtualizado = c.termino_atualizado;

    for (const ex of extratos) {
      const firstTerm = extractTerminoOriginalFromExtrato(ex.texto_integral, c);
      if (firstTerm && firstTerm < terminoOriginal) {
        // Preserva o término atual da planilha como piso de termino_atualizado antes de aplicar aditivos
        if (c.termino_atualizado < c.termino_original) {
          terminoAtualizado = c.termino_original;
        }
        terminoOriginal = firstTerm;
        break;
      }
    }

    // Garante que termino_atualizado incorpore a maior data de prorrogação dos Termos Aditivos
    for (const p of pubs) {
      if (p.tipo_ato === "TERMO_ADITIVO" && p.nova_data_termino && p.nova_data_termino > terminoAtualizado) {
        terminoAtualizado = p.nova_data_termino;
      }
    }
    if (terminoAtualizado < terminoOriginal) {
      terminoAtualizado = terminoOriginal;
    }

    // 2. Legislação (prioriza EXTRATO_CONTRATO -> TERMO_ADITIVO -> APOSTILAMENTO)
    let legislacao = null;
    for (const p of [...extratos, ...pubs.filter((x) => x.tipo_ato === "TERMO_ADITIVO" || x.tipo_ato === "APOSTILAMENTO")]) {
      legislacao = extractLegislacaoFromText(p.texto_integral);
      if (legislacao) break;
    }

    // 3. Valores, Valor Global Hoje (Contrato + Aditivos + Apostilamentos) e Limite de 25%
    const valorOriginal =
      extratos.find((e) => e.novo_valor !== null)?.novo_valor !== undefined
        ? Number(extratos.find((e) => e.novo_valor !== null).novo_valor)
        : null;

    let valorAtualizado = valorOriginal;
    let valorGlobalAtual = valorOriginal !== null ? valorOriginal : 0;
    let hasAnyValor = valorOriginal !== null;
    let delta25Amount = 0;

    for (const p of pubs) {
      if (p.tipo_ato !== "TERMO_ADITIVO" && p.tipo_ato !== "APOSTILAMENTO") continue;
      if (p.novo_valor === null || p.novo_valor === undefined) continue;

      const val = Number(p.novo_valor);
      if (!Number.isFinite(val)) continue;
      hasAnyValor = true;

      const tipoAlt = p.tipo_alteracao_valor || "SEM_ALTERACAO";

      if (tipoAlt === "SUPRESSAO") {
        valorGlobalAtual -= val;
        if (p.impacto_25_porcento) {
          const isExplicitDelta = /consistente em\s*R\$|supress[aã]o\s+(?:de|no valor de)\s*R\$/i.test(
            p.texto_integral || ""
          );
          if (!isExplicitDelta && valorOriginal && val < valorOriginal && val > valorOriginal * 0.5) {
            delta25Amount -= valorOriginal - val;
          } else {
            delta25Amount -= val;
          }
        }
      } else {
        valorGlobalAtual += val;
        if (p.tipo_ato === "TERMO_ADITIVO") {
          valorAtualizado = val;
        }
        if (p.impacto_25_porcento) {
          const isProrrogacaoComAcrescimo =
            /Prorroga/i.test(p.resumo_ato || "") && valorOriginal && val > valorOriginal;
          if (isProrrogacaoComAcrescimo) {
            delta25Amount += val - valorOriginal;
          } else if (valorOriginal && val < valorOriginal && val > valorOriginal * 0.5 && /Prorroga|redu|supress/i.test(p.texto_integral || "")) {
            delta25Amount -= valorOriginal - val;
          } else {
            delta25Amount += val;
          }
        }
      }
    }

    const percentualAditivo25 =
      valorOriginal && valorOriginal > 0
        ? Number(((delta25Amount / valorOriginal) * 100).toFixed(2))
        : 0;

    // 4. Evolução cronológica de Notas de Empenho (NEs)
    const seenNe = new Set();
    const notasEmpenho = [];
    for (const p of pubs) {
      const nes = Array.isArray(p.notas_empenho) ? p.notas_empenho : [];
      for (const ne of nes) {
        const key = `${ne}|${p.data_publicacao || ""}`;
        if (!seenNe.has(key)) {
          seenNe.add(key);
          notasEmpenho.push({
            ne,
            data_publicacao: p.data_publicacao,
            tipo_ato: p.tipo_ato,
            numero_termo: p.numero_termo,
            edicao_doerj: p.edicao_doerj,
            publicacao_id: Number(p.id),
          });
        }
      }
    }

    const { rows } = await client.query(
      `
      UPDATE contratos.contratos
      SET
        termino_original = $1,
        termino_atualizado = $2,
        valor_original = $3,
        valor_atualizado = $4,
        valor_global_atual = $5,
        percentual_aditivo_25 = $6,
        legislacao = $7,
        notas_empenho = $8::jsonb
      WHERE id = $9
      RETURNING
        id, contrato, processo, empresa, legislacao,
        termino_original, termino_atualizado,
        valor_original, valor_atualizado, valor_global_atual, percentual_aditivo_25,
        status_vigencia;
      `,
      [
        terminoOriginal,
        terminoAtualizado,
        valorOriginal,
        valorAtualizado,
        hasAnyValor ? Number(valorGlobalAtual.toFixed(2)) : null,
        percentualAditivo25,
        legislacao,
        JSON.stringify(notasEmpenho),
        cid,
      ]
    );
    if (rows[0]) updatedRows.push(rows[0]);
  }

  return updatedRows;
}

/**
 * Modo CLI (--reprocess): reclassifica todas as publicações já salvas no banco e ressincroniza contratos.
 */
async function runCliReprocess() {
  console.log("🔄 Reprocessando classificação, extração financeira, NEs, legislação e vigências...");
  const client = await createDbClient();

  try {
    const { rows: contratos } = await client.query("SELECT * FROM contratos.contratos ORDER BY id;");
    const byProcesso = new Map();
    for (const c of contratos) {
      const list = byProcesso.get(c.processo) || [];
      list.push(c);
      byProcesso.set(c.processo, list);
    }

    const { rows: pubs } = await client.query(
      "SELECT * FROM contratos.publicacoes_doerj ORDER BY data_publicacao ASC NULLS LAST, id ASC;"
    );

    let updated = 0;
    for (const pub of pubs) {
      const candidates = byProcesso.get(pub.processo) || [];
      const tipoMeta = pub.secao_caderno?.split("|")[1]?.trim() || "";
      const normText = normalizeDoerjText(pub.texto_integral);
      const parsed = parsePublicacaoDoerj(normText, candidates, tipoMeta);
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
          tipo_alteracao_valor = $7,
          impacto_25_porcento = $8,
          notas_empenho = $9,
          texto_integral = $10
        WHERE id = $11;
        `,
        [
          parsed.contratoId,
          parsed.tipoAto,
          parsed.numeroTermo,
          parsed.resumoAto,
          parsed.novaDataTermino,
          parsed.novoValor,
          parsed.tipoAlteracaoValor,
          parsed.impacto25Porcento,
          parsed.notasEmpenho,
          normText,
          pub.id,
        ]
      );
      updated++;
    }

    const synced = await syncContratosFromPublicacoes(client);
    console.log(`✅ ${updated} publicações reprocessadas e ${synced.length} contratos sincronizados.`);
    console.table(
      synced.slice(0, 15).map((r) => ({
        contrato: r.contrato,
        leg: r.legislacao,
        term_orig: r.termino_original,
        term_atual: r.termino_atualizado,
        v_orig: r.valor_original,
        v_global: r.valor_global_atual,
        pct_25: r.percentual_aditivo_25,
      }))
    );
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runCliReprocess().catch((err) => {
    console.error("❌ Erro no reprocessamento de atos:", err);
    process.exit(1);
  });
}
