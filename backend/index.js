import express from "express";
import multer from "multer";
import cors from "cors";
import fs from "fs";
import path from "path";
import "dotenv/config";

import { extractText } from "./extractText.js";
import { extractWithAI } from "./aiExtract.js";
import { extractWithVision } from "./visionExtract.js";
import { generatePDF } from "./pdfGenerator.js";
import { generateRevenueChart, generateQuarterlyBarChart, generateMetricChart } from "./chartGenerator.js";

console.log("ANTHROPIC KEY PREFIX:", process.env.ANTHROPIC_API_KEY?.slice(0, 8));

const app   = express();
const upload = multer({
  dest: "uploads/",
  limits: { fileSize: 50 * 1024 * 1024 } // 50MB max
});

app.use(cors());
app.use(express.json({ limit: "10mb" }));
app.use(express.static("public"));
/* ─────────────────────────────────────────────
   Cleanup helper
   Always delete temp uploads after processing.
───────────────────────────────────────────── */
function cleanupUpload(filePath) {
  if (filePath && fs.existsSync(filePath)) {
    fs.unlink(filePath, err => {
      if (err) console.warn("[cleanup] Could not delete:", filePath);
    });
  }
}

/* ─────────────────────────────────────────────
   POST /generate
   Main pipeline endpoint.
───────────────────────────────────────────── */
app.post("/generate", upload.single("file"), async (req, res) => {
  const uploadedPath = req.file?.path;

  try {
    const { company } = req.body;

    if (!company?.trim()) {
      return res.status(400).json({ error: "Company name is required" });
    }

    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    console.log(`\n[pipeline] ── START: ${company} ──`);
    console.log(`[pipeline] File: ${req.file.originalname} (${(req.file.size / 1024).toFixed(1)} KB)`);

    // ── Step 1: Text extraction
    let text;
    try {
      text = await extractText(req.file);
    } catch (err) {
      console.error("[pipeline] Text extraction failed:", err.message);
      return res.status(422).json({ error: "Could not extract text from this file.", details: err.message });
    }

    // ── Step 2: Check for low-quality extraction warning
    const isLowQuality = text.startsWith("[EXTRACTION_WARNING:");
    if (isLowQuality) {
      console.warn("[pipeline] Low text quality detected — vision fallback may be needed.");
      // If you have vision extraction enabled, you can do:
      // text = await extractWithVision(req.file.path);
      // For now, we proceed with degraded text and warn in output.
    }

    // ── Step 3: AI extraction (two-pass: schema discovery + deep extraction)
    let aiResult;
    try {
      aiResult = await extractWithAI(text, company);
    } catch (err) {
      console.error("[pipeline] AI extraction failed:", err.message);
      return res.status(422).json({ error: "AI extraction failed.", details: err.message });
    }

    console.log("[pipeline] AI result summary:", {
      highlights:      aiResult.highlights?.length ?? 0,
      quarterlyKeys:   Object.keys(aiResult.quarterly ?? {}).join(", ") || "none",
      annualKeys:      Object.keys(aiResult.annual ?? {}).join(", ") || "none",
      revenuePeriods:  Object.keys(aiResult.revenueTrend ?? {}).length,
    });

    // ── Step 4: Chart generation (non-blocking — missing charts are tolerated)
    let revenueChartBuffer   = null;
    let quarterlyChartBuffer = null;
    let ebitdaChartBuffer    = null;
    let patChartBuffer       = null;

    const quarterly = aiResult.quarterly || {};
    const annual    = aiResult.annual    || {};

    /* ── Helper: fuzzy-find a metric key by name aliases ── */
    function findMetric(data = {}, ...aliases) {
      const keys = Object.keys(data);
      for (const alias of aliases) {
        const match = keys.find(k => k.toLowerCase().includes(alias.toLowerCase()));
        if (match) return { key: match, data: data[match] };
      }
      return null;
    }

    /* ── Helper: filter an object to only keep entries that share
       the same granularity (all quarterly OR all annual, not mixed) ──
       Strategy: if there are quarterly-style keys, keep only those.
       Quarterly keys contain "-" (Q2-2026) or "Q" prefix (Q1FY25).
       Annual keys are FY25, FY2025. ── */
    function filterToQuarterly(obj = {}) {
      const out = {};
      for (const [k, v] of Object.entries(obj)) {
        if (/^Q\d/i.test(k) || /Q\d-\d{4}/i.test(k)) out[k] = v;
      }
      return Object.keys(out).length >= 2 ? out : obj; // fallback to all if not enough
    }

    /* ── Chart 1: Revenue / NII — quarterly points only ── */
    const niiMatch = findMetric(quarterly,
      "Net interest income", "NII", "Revenue", "Net Sales", "Sales", "Total Income"
    );
    const revenueTrend = niiMatch
      ? filterToQuarterly(niiMatch.data)
      : filterToQuarterly(aiResult.revenueTrend || {});

    if (Object.values(revenueTrend).filter(v => v != null).length >= 2) {
      try { revenueChartBuffer = await generateRevenueChart(revenueTrend); }
      catch (err) { console.warn("[pipeline] Revenue chart failed:", err.message); }
    }

    /* ── Chart 2: Core Operating Income / Operating Profit (bar) ── */
    const opMatch = findMetric(quarterly,
      "Core operating income", "Core operating profit", "Operating income",
      "Operating profit", "EBIT", "Total income", "Core Income"
    );
    if (opMatch && Object.keys(filterToQuarterly(opMatch.data)).length >= 2) {
      try {
        quarterlyChartBuffer = await generateMetricChart(
          filterToQuarterly(opMatch.data),
          opMatch.key,      // use exact label from document
          "#2E4057"
        );
      } catch (err) { console.warn("[pipeline] Op income chart failed:", err.message); }
    } else if (Object.keys(quarterly).length >= 1) {
      // Fallback: multi-metric bar of top 3 quarterly metrics
      try { quarterlyChartBuffer = await generateQuarterlyBarChart(quarterly); }
      catch (err) { console.warn("[pipeline] Quarterly chart failed:", err.message); }
    }

    /* ── Chart 3: Provisions or EBITDA ── */
    const provMatch = findMetric(quarterly,
      "Provisions", "EBITDA", "Operating Profit", "Core operating profit"
    );
    if (provMatch && Object.keys(filterToQuarterly(provMatch.data)).length >= 2) {
      try {
        ebitdaChartBuffer = await generateMetricChart(
          filterToQuarterly(provMatch.data),
          provMatch.key,
          "#8B2500"
        );
      } catch (err) { console.warn("[pipeline] Provisions/EBITDA chart failed:", err.message); }
    }

    /* ── Chart 4: PAT / Profit after tax ── */
    const patMatch = findMetric(quarterly,
      "Profit after tax", "PAT", "Net profit", "Net income",
      "Profit After Tax", "Rep. PAT", "Adj PAT"
    );
    if (patMatch && Object.keys(filterToQuarterly(patMatch.data)).length >= 2) {
      try {
        patChartBuffer = await generateMetricChart(
          filterToQuarterly(patMatch.data),
          patMatch.key,
          "#00843D"
        );
      } catch (err) { console.warn("[pipeline] PAT chart failed:", err.message); }
    }

    /* ── Derive chart slot titles from actual matched metric names ── */
    const chartTitles = {
      revenue:   niiMatch?.key   ?? "Revenue / NII",
      quarterly: opMatch?.key    ?? "Operating Income",
      ebitda:    provMatch?.key  ?? "Provisions / EBITDA",
      pat:       patMatch?.key   ?? "PAT / Net Profit",
    };

    // ── Step 5: Build the report object (matches Geojit layout fields)
    const report = {
      company:      company.trim(),
      generatedAt:  new Date().toISOString(),

      // Header fields
      sector:         aiResult.sector        ?? null,
      date:           aiResult.date          ?? null,
      dataAsOf:       aiResult.dataAsOf      ?? null,
      rating:         aiResult.rating        ?? null,
      targetPrice:    aiResult.targetPrice   ?? null,
      cmp:            aiResult.cmp           ?? null,
      returnPct:      aiResult.returnPct     ?? null,

      // Stock info bar
      stockType:      aiResult.stockType     ?? null,
      bloombergCode:  aiResult.bloombergCode ?? null,
      sensex:         aiResult.sensex        ?? null,
      nseCode:        aiResult.nseCode       ?? null,
      bseCode:        aiResult.bseCode       ?? null,
      timeFrame:      aiResult.timeFrame     ?? "12 Months",

      // Company Data (left panel)
      marketCap:          aiResult.marketCap          ?? null,
      highLow:            aiResult.highLow            ?? null,
      enterpriseValue:    aiResult.enterpriseValue    ?? null,
      outstandingShares:  aiResult.outstandingShares  ?? null,
      freeFloat:          aiResult.freeFloat          ?? null,
      dividendYield:      aiResult.dividendYield      ?? null,
      avgVolume:          aiResult.avgVolume          ?? null,
      beta:               aiResult.beta               ?? null,
      faceValue:          aiResult.faceValue          ?? null,

      // Shareholding & Price Performance tables
      shareholding: aiResult.shareholding ?? null,
      pricePerf:    aiResult.pricePerf    ?? null,

      // Right panel narrative
      headlineTitle: aiResult.headlineTitle ?? null,
      companyDesc:   aiResult.companyDesc   ?? null,
      highlights:    aiResult.highlights    ?? [],
      outlook:       aiResult.outlook       ?? null,
      valuation:     aiResult.valuation     ?? null,

      // Financial tables
      quarterly:    aiResult.quarterly    ?? {},
      annual:       aiResult.annual       ?? {},
      pnl:          aiResult.pnl          ?? null,
      balanceSheet: aiResult.balanceSheet ?? null,
      cashflow:     aiResult.cashflow     ?? null,
      ratios:       aiResult.ratios       ?? null,

      // Estimate changes table (page 2)
      estimateChanges: aiResult.estimateChanges ?? null,

      // Charts (4 total for 2×2 grid)
      revenueChartBuffer,
      quarterlyChartBuffer,
      ebitdaChartBuffer,
      patChartBuffer,
      chartTitles,

      // Metadata
      extractionWarning: isLowQuality,
    };

    // ── Step 6: PDF generation
    let pdfPath;
    try {
      pdfPath = await generatePDF(report);
    } catch (err) {
      console.error("[pipeline] PDF generation failed:", err.message);
      return res.status(500).json({ error: "PDF generation failed.", details: err.message });
    }

    console.log(`[pipeline] ── DONE: ${company} → ${pdfPath} ──\n`);

    // ── Step 7: Stream the file back, then clean up
    res.download(pdfPath, `${company.replace(/\s+/g, "_")}_Research.pdf`, err => {
      if (err) console.error("[pipeline] Download error:", err.message);
      // Clean up the generated PDF and uploaded file
      fs.unlink(pdfPath, () => {});
      cleanupUpload(uploadedPath);
    });

  } catch (err) {
    console.error("[pipeline] Unexpected error:", err);
    cleanupUpload(uploadedPath);
    res.status(500).json({ error: "Unexpected server error.", details: err.message });
  }
});

/* ─────────────────────────────────────────────
   GET /health
   Simple health check for uptime monitoring.
───────────────────────────────────────────── */
app.get("/health", (req, res) => {
  res.json({ status: "ok", ts: new Date().toISOString() });
});

app.listen(3001, () => {
  console.log("Backend running on http://localhost:3001");
});
