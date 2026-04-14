import Anthropic from "@anthropic-ai/sdk";

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

/* ─────────────────────────────────────────────
   PASS 1 – Structural Discovery
   Ask Claude to identify what periods and metrics
   actually exist in this specific document.
   Returns a lightweight "schema map" we use in Pass 2.
───────────────────────────────────────────── */
async function discoverSchema(text, company) {
  const trimmed = text.slice(0, 40000); // fast discovery pass on first chunk

  const response = await anthropic.messages.create({
    model: "claude-3-haiku-20240307",
    max_tokens: 800,
    temperature: 0,
    messages: [
      {
        role: "user",
        content: `
You are a financial data analyst. Read this excerpt from a broker research report for ${company}.

${trimmed}

TASK: Identify the time periods and financial metrics that actually appear in this document.

Return ONLY strict JSON (no markdown, no explanation):

{
  "reportType": "broker_note | earnings_presentation | investor_deck | annual_report | other",
  "currency": "INR | USD | GBP | EUR | other",
  "unit": "Cr | Mn | Bn | K | units",

  "quarters": ["e.g. Q1FY25", "Q4FY25", "Q1FY26"],
  "fiscalYears": ["e.g. FY25", "FY26", "FY27"],

  "metricsFound": {
    "revenue": "exact label used in doc (e.g. Revenue, Net Sales, Total Income)",
    "ebitda": "exact label or null",
    "pat": "exact label (e.g. PAT, Net Profit, Net Income, Profit After Tax)",
    "eps": "exact label or null",
    "grossProfit": "exact label or null"
  },

  "hasNarrativeFinancials": true,
  "hasTableFinancials": true,
  "confidence": "high | medium | low"
}
`
      }
    ]
  });

  const raw = response.content[0].text;
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("Schema discovery failed – no JSON returned");

  try {
    return JSON.parse(match[0]);
  } catch {
    throw new Error("Schema discovery returned invalid JSON");
  }
}

/* ─────────────────────────────────────────────
   PASS 2 – Deep Extraction
   Uses the schema map from Pass 1 to ask precise,
   document-aware questions. Handles chunking for
   large PDFs. Merges results across chunks.
───────────────────────────────────────────── */
async function extractChunk(chunk, company, schema, chunkIndex, totalChunks) {
  const { quarters = [], fiscalYears = [], metricsFound = {}, currency, unit } = schema;

  const revenueLabel = metricsFound.revenue || "Revenue or Net Sales";
  const ebitdaLabel  = metricsFound.ebitda  || "EBITDA or Operating Profit";
  const patLabel     = metricsFound.pat     || "PAT or Net Profit or Net Income";
  const epsLabel     = metricsFound.eps     || "EPS or Earnings Per Share";

  const quartersStr   = quarters.length   ? quarters.join(", ")   : "any quarterly periods you find";
  const fiscalYearsStr = fiscalYears.length ? fiscalYears.join(", ") : "any annual periods you find";

  const response = await anthropic.messages.create({
    model: "claude-3-haiku-20240307",
    max_tokens: 3000,
    temperature: 0,
    messages: [
      {
        role: "user",
        content: `
You are a senior equity research analyst extracting financial data from a research report.
Company: ${company}
Document chunk: ${chunkIndex + 1} of ${totalChunks}
Currency: ${currency || "INR"}, Unit: ${unit || "Cr"}

Known periods to look for:
- Quarters: ${quartersStr}
- Fiscal Years: ${fiscalYearsStr}

Known metric labels used in this document:
- Revenue/Sales: "${revenueLabel}"
- EBITDA: "${ebitdaLabel}"
- PAT/Net Profit: "${patLabel}"
- EPS: "${epsLabel}"

DOCUMENT TEXT:
${chunk}

EXTRACTION TASK:
Extract ALL financial data. Look in BOTH tables AND narrative text.
Use the EXACT periods found in this document (do not assume fixed periods).

Return STRICT JSON only (no markdown):

{
  "sector": "string or null",
  "date": "report date string or null",
  "dataAsOf": "data timestamp string or null",
  "headlineTitle": "main headline of the report or null",
  "companyDesc": "1-2 sentence company description or null",

  "rating": "BUY|HOLD|SELL|ACCUMULATE or null",
  "targetPrice": "string or null",
  "cmp": "string or null",
  "returnPct": "e.g. +10% or null",

  "stockType": "Large Cap|Mid Cap|Small Cap or null",
  "bloombergCode": "string or null",
  "sensex": number or null,
  "nseCode": "string or null",
  "bseCode": "string or null",
  "timeFrame": "string or null",

  "marketCap": "string or null",
  "highLow": "string or null",
  "enterpriseValue": "string or null",
  "outstandingShares": "string or null",
  "freeFloat": "string or null",
  "dividendYield": "string or null",
  "avgVolume": "string or null",
  "beta": number or null,
  "faceValue": "string or null",

  "shareholding": {
    "headers": ["Shareholding (%)", "<period1>", "<period2>", "<period3>"],
    "rows": [["Promoters", v1, v2, v3], ["FII's", ...], ["MFs/Institutions", ...], ["Public", ...], ["Others", ...], ["Total", ...]]
  },

  "pricePerf": {
    "headers": ["Price Performance", "3 Month", "6 Month", "1 Year"],
    "rows": [["Absolute Return", v1, v2, v3], ["Absolute Sensex", ...], ["Relative Return", ...]]
  },

  "highlights": ["up to 8 key bullet points as strings"],
  "outlook": "outlook paragraph or null",
  "valuation": "valuation rationale or null",

  "quarterly": {
    "<MetricName>": { "<PeriodLabel>": number or null }
  },

  "annual": {
    "<MetricName>": { "<PeriodLabel>": number or null }
  },

  "revenueTrend": {
    "<PeriodLabel>": number or null
  },

  "estimateChanges": {
    "headers": ["Year / Rs cr", "FY26E (old)", "FY27E (old)", "FY26E (new)", "FY27E (new)", "FY26E chg%", "FY27E chg%"],
    "rows": [["Revenue", ...], ["EBITDA", ...], ["Adj. PAT", ...], ["EPS", ...]]
  }
}

RULES:
1. Use ACTUAL period labels from the document (e.g. "Q1FY26" not a made-up one)
2. Use null for any value you cannot find with confidence
3. Do NOT invent numbers — only extract what is explicitly stated
4. Parse numbers: strip commas, convert "2,345.6" → 2345.6
5. Omit metrics entirely if no data found for them
6. For revenueTrend: include ALL revenue/sales data points you find, quarterly preferred
`
      }
    ]
  });

  const raw = response.content[0].text;
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;

  try {
    return JSON.parse(match[0]);
  } catch {
    console.warn(`Chunk ${chunkIndex + 1} returned invalid JSON, skipping`);
    return null;
  }
}

/* ─────────────────────────────────────────────
   MERGE RESULTS
   Deep-merges multiple chunk extractions.
   Later chunks do not overwrite earlier non-null values
   unless they have more data.
───────────────────────────────────────────── */
function mergeResults(results) {
  const merged = {
    marketCap: null,
    highLow: null,
    freeFloat: null,
    beta: null,
    targetPrice: null,
    rating: null,
    cmp: null,
    highlights: [],
    outlook: null,
    valuation: null,
    quarterly: {},
    annual: {},
    revenueTrend: {}
  };

  for (const r of results) {
    if (!r) continue;

    // Scalar fields: take first non-null value
    for (const key of [
      "marketCap", "highLow", "freeFloat", "beta", "targetPrice", "rating", "cmp", "outlook", "valuation",
      "sector", "date", "dataAsOf", "headlineTitle", "companyDesc", "returnPct",
      "stockType", "bloombergCode", "sensex", "nseCode", "bseCode", "timeFrame",
      "enterpriseValue", "outstandingShares", "dividendYield", "avgVolume", "faceValue",
      "shareholding", "pricePerf", "estimateChanges",
    ]) {
      if (merged[key] == null && r[key] != null) {
        merged[key] = r[key];
      }
    }

    // Highlights: accumulate unique strings
    if (Array.isArray(r.highlights)) {
      for (const h of r.highlights) {
        if (h && !merged.highlights.includes(h)) {
          merged.highlights.push(h);
        }
      }
    }

    // Nested financial tables: deep merge, prefer non-null
    for (const table of ["quarterly", "annual"]) {
      if (r[table] && typeof r[table] === "object") {
        for (const [metric, periods] of Object.entries(r[table])) {
          if (!merged[table][metric]) merged[table][metric] = {};
          for (const [period, value] of Object.entries(periods)) {
            if (merged[table][metric][period] == null && value != null) {
              merged[table][metric][period] = value;
            }
          }
        }
      }
    }

    // Revenue trend: merge all periods
    if (r.revenueTrend && typeof r.revenueTrend === "object") {
      for (const [period, value] of Object.entries(r.revenueTrend)) {
        if (merged.revenueTrend[period] == null && value != null) {
          merged.revenueTrend[period] = value;
        }
      }
    }
  }

  // Deduplicate and cap highlights
  merged.highlights = [...new Set(merged.highlights)].slice(0, 6);

  return merged;
}

/* ─────────────────────────────────────────────
   VALIDATE & REPAIR
   Post-processing to normalize the merged result.
   Ensures revenueTrend is populated even if Claude
   named the metric differently.
───────────────────────────────────────────── */
function validateAndRepair(data, schema) {
  // If revenueTrend is empty, try to populate from quarterly data
  if (!data.revenueTrend || Object.keys(data.revenueTrend).length === 0) {
    const revenueKey = Object.keys(data.quarterly || {}).find(k =>
      /sales|revenue|income|turnover/i.test(k)
    );
    if (revenueKey) {
      data.revenueTrend = { ...data.quarterly[revenueKey] };
    }
  }

  // Remove null-only period entries from revenueTrend
  data.revenueTrend = Object.fromEntries(
    Object.entries(data.revenueTrend || {}).filter(([, v]) => v != null)
  );

  // Normalize period labels to a consistent format for sorting
  // e.g. "Q1 FY25" → "Q1FY25", "FY 2025" → "FY25"
  data.revenueTrend = normalizePeriodKeys(data.revenueTrend);
  data.quarterly    = normalizePeriodKeysNested(data.quarterly || {});
  data.annual       = normalizePeriodKeysNested(data.annual || {});

  return data;
}

function normalizePeriodKey(key) {
  // Preserve "Q2-2026" style (ICICI investor deck format) — do NOT collapse these
  if (/Q\d-\d{4}/i.test(key)) return key.trim();
  if (/H\d-\d{4}/i.test(key)) return key.trim();

  return key
    .replace(/\s+/g, "")                                      // "Q1 FY25" → "Q1FY25"
    .replace(/FY(\d{4})/i, (_, y) => `FY${y.slice(-2)}`);    // FY2025 → FY25
}

/** Strip rupee symbol and non-ASCII from any string value in the data */
function sanitizeStrings(obj) {
  if (typeof obj === "string") return obj.replace(/₹/g, "Rs.").replace(/[^\x20-\x7E]/g, " ").trim();
  if (Array.isArray(obj)) return obj.map(sanitizeStrings);
  if (obj && typeof obj === "object") {
    return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, sanitizeStrings(v)]));
  }
  return obj;
}

function normalizePeriodKeys(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    out[normalizePeriodKey(k)] = v;
  }
  return out;
}

function normalizePeriodKeysNested(obj) {
  const out = {};
  for (const [metric, periods] of Object.entries(obj)) {
    out[metric] = normalizePeriodKeys(periods);
  }
  return out;
}

/* ─────────────────────────────────────────────
   MAIN EXPORT
   Orchestrates the full two-pass pipeline.
───────────────────────────────────────────── */
export async function extractWithAI(text, company) {
  console.log(`[aiExtract] Starting extraction for "${company}" | text length: ${text.length}`);

  // ── Pass 1: Schema discovery (fast, cheap)
  let schema;
  try {
    schema = await discoverSchema(text, company);
    console.log("[aiExtract] Schema discovered:", JSON.stringify(schema, null, 2));
  } catch (err) {
    console.warn("[aiExtract] Schema discovery failed, using defaults:", err.message);
    schema = {
      reportType: "unknown",
      currency: "INR",
      unit: "Cr",
      quarters: [],
      fiscalYears: [],
      metricsFound: {},
      hasNarrativeFinancials: true,
      hasTableFinancials: true
    };
  }

  // ── Pass 2: Chunked deep extraction
  const CHUNK_SIZE   = 80000;  // ~60k tokens safety margin
  const CHUNK_OVERLAP = 2000;  // overlap to avoid cutting mid-table
  const chunks = [];

  for (let i = 0; i < text.length; i += CHUNK_SIZE - CHUNK_OVERLAP) {
    chunks.push(text.slice(i, i + CHUNK_SIZE));
  }

  console.log(`[aiExtract] Splitting into ${chunks.length} chunk(s)`);

  const chunkResults = await Promise.all(
    chunks.map((chunk, i) => extractChunk(chunk, company, schema, i, chunks.length))
  );

  // ── Merge + validate + sanitize
  const merged    = mergeResults(chunkResults);
  const validated = validateAndRepair(merged, schema);
  const sanitized = sanitizeStrings(validated);

  console.log("[aiExtract] Final extraction complete:", {
    hasHighlights:    sanitized.highlights.length > 0,
    revenuePeriods:   Object.keys(sanitized.revenueTrend).length,
    quarterlyMetrics: Object.keys(sanitized.quarterly).length,
    annualMetrics:    Object.keys(sanitized.annual).length,
  });

  return sanitized;
}
