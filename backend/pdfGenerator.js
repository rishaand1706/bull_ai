import PDFDocument from "pdfkit";
import fs from "fs";
import path from "path";

/* ═══════════════════════════════════════════════════
   DESIGN TOKENS  (matched from Geojit sample)
═══════════════════════════════════════════════════ */
const GEO_GREEN  = "#00843D";
const TABLE_HEAD = "#2E4057";
const TABLE_ALT  = "#F2F7F2";
const BLACK      = "#1A1A1A";
const GRAY       = "#666666";
const LGRAY      = "#CCCCCC";
const WHITE      = "#FFFFFF";
const WARN_BG    = "#FFF3CD";
const WARN_FG    = "#856404";

const PW     = 595.28;   // A4 pts
const PH     = 841.89;
const ML     = 36;
const MR     = 36;
const BODY_W = PW - ML - MR;   // 523.28 pts

/* ═══════════════════════════════════════════════════
   LOW-LEVEL HELPERS
═══════════════════════════════════════════════════ */

/** Period sort key: Q1FY26 → 260+1 = 261, FY26 → 260 */
function periodKey(s = "") {
  // "Q2-2026" style
  const dashQ = s.match(/Q(\d)-(\d{4})/i);
  if (dashQ) return (parseInt(dashQ[2]) % 100) * 10 + parseInt(dashQ[1]);
  // "Q1FY25" style
  const stdQ = s.match(/Q(\d)FY(\d{2,4})/i);
  if (stdQ) return parseInt(stdQ[2].slice(-2)) * 10 + parseInt(stdQ[1]);
  // "H1-2025" style
  const dashH = s.match(/H(\d)-(\d{4})/i);
  if (dashH) return (parseInt(dashH[2]) % 100) * 10 + parseInt(dashH[1]) * 2;
  // "FY25" / "FY2025"
  const fy = s.match(/FY(\d{2,4})/i);
  if (fy) return parseInt(fy[1].slice(-2)) * 10;
  return 0;
}

/** Auto column widths: first col = 28%, rest equal */
function autoW(numCols, totalW) {
  if (numCols <= 1) return [totalW];
  const first = Math.round(totalW * 0.28);
  const each  = Math.round((totalW - first) / (numCols - 1));
  return [first, ...Array(numCols - 1).fill(each)];
}

/** Convert { metric: { period: value } } → rows array */
function buildRows(data) {
  if (!data) return null;
  const keys = Object.keys(data);
  if (!keys.length) return null;

  const periodSet = new Set();
  keys.forEach(k => Object.keys(data[k] ?? {}).forEach(p => periodSet.add(p)));
  if (!periodSet.size) return null;

  const periods = [...periodSet].sort((a, b) => periodKey(a) - periodKey(b));
  const header  = ["Rs.cr", ...periods];
  const rows    = [header];
  keys.forEach(metric => {
    rows.push([
      metric,
      ...periods.map(p => {
        const v = data[metric]?.[p];
        return v != null ? Number(v).toLocaleString("en-IN") : "—";
      }),
    ]);
  });
  return rows;
}

/**
 * Core table renderer.
 * Renders starting at doc.y, advances doc.y afterward.
 * Handles page breaks per row.
 */
function renderTable(doc, rows, opts = {}) {
  if (!rows?.length) return;
  const {
    startX     = ML,
    totalW     = BODY_W,
    colWidths,
    headerBg   = TABLE_HEAD,
    headerFg   = WHITE,
    altBg      = TABLE_ALT,
    fontSize   = 8,
    rowHeight  = 14,
    padX       = 3,
    padY       = 3,
  } = opts;

  const numCols = rows[0].length;
  const widths  = colWidths ?? autoW(numCols, totalW);

  rows.forEach((row, ri) => {
    if (doc.y + rowHeight > PH - 48) {
      doc.addPage();
    }
    const y        = doc.y;
    const isHeader = ri === 0;
    const bg       = isHeader ? headerBg : (ri % 2 === 0 ? altBg : WHITE);

    doc.rect(startX, y, totalW, rowHeight).fill(bg);

    let x = startX;
    row.forEach((cell, ci) => {
      const align = ci === 0 ? "left" : "right";
      doc.font(isHeader ? "Helvetica-Bold" : "Helvetica")
         .fontSize(fontSize)
         .fillColor(isHeader ? headerFg : BLACK)
         .text(String(cell ?? "—"), x + padX, y + padY, {
           width: widths[ci] - padX * 2,
           align,
           lineBreak: false,
         });
      x += widths[ci];
    });

    doc.y = y + rowHeight;
  });

  doc.moveTo(startX, doc.y).lineTo(startX + totalW, doc.y)
     .strokeColor(LGRAY).lineWidth(0.3).stroke();
  doc.moveDown(0.5);
}

/** Green bold section title with underline */
function sectionTitle(doc, text) {
  doc.font("Helvetica-Bold").fontSize(10).fillColor(GEO_GREEN).text(text, ML);
  const ly = doc.y + 1;
  doc.moveTo(ML, ly).lineTo(PW - MR, ly)
     .strokeColor(GEO_GREEN).lineWidth(0.6).stroke();
  doc.moveDown(0.5).fillColor(BLACK);
}

/** Small dark-header label bar (for Company Data, Shareholding, etc.) */
function miniHeader(doc, text, x, y, w) {
  doc.rect(x, y, w, 13).fill(TABLE_HEAD);
  doc.font("Helvetica-Bold").fontSize(7.5).fillColor(WHITE)
     .text(text, x + 3, y + 3, { width: w - 6, lineBreak: false });
  return y + 13;
}

/** Key-value rows for left panel */
function kvRows(doc, rows, x, startY, w, rowH = 12) {
  rows.forEach(([label, val], i) => {
    const y  = startY + i * rowH;
    const bg = i % 2 === 0 ? WHITE : TABLE_ALT;
    doc.rect(x, y, w, rowH).fill(bg);
    doc.font("Helvetica").fontSize(6.8).fillColor(BLACK)
       .text(label, x + 3, y + 2.5, { width: w * 0.62, lineBreak: false });
    doc.font("Helvetica-Bold").fontSize(6.8).fillColor(BLACK)
       .text(val != null ? String(val) : "—", x + w * 0.63, y + 2.5,
             { width: w * 0.35, align: "right", lineBreak: false });
  });
  return startY + rows.length * rowH;
}

/* ═══════════════════════════════════════════════════
   PAGE 1
   Mirrors Geojit p.1 layout exactly:
   • Top: logo strip / header / rating badge
   • Header row: Key Changes | Target/CMP/Return
   • Stock info bar
   • Left panel (Company Data + Shareholding + Price Perf)
   • Right panel (Headline + Bullets + Outlook + Annual table + Quarterly table)
═══════════════════════════════════════════════════ */
function page1(doc, report) {
  /* ── Thin green accent bar ── */
  doc.rect(0, 0, PW, 4).fill(GEO_GREEN);

  /* ── "Retail Equity Research" ── */
  doc.font("Helvetica-Bold").fontSize(10.5).fillColor(GEO_GREEN)
     .text("Retail Equity Research", ML, 10);

  /* ── HOLD / BUY badge (top-right) ── */
  const BADGE_W = 64, BADGE_H = 24;
  const badgeX  = PW - MR - BADGE_W;
  if (report.rating) {
    doc.rect(badgeX, 8, BADGE_W, BADGE_H).fill(GEO_GREEN);
    doc.font("Helvetica-Bold").fontSize(14).fillColor(WHITE)
       .text(report.rating.toUpperCase(), badgeX, 11,
             { width: BADGE_W, align: "center" });
  }

  /* ── Company name ── */
  doc.font("Helvetica-Bold").fontSize(22).fillColor(BLACK)
     .text(report.company || "Company", ML, 24);

  /* ── Sector + Date ── */
  const secY = doc.y + 2;
  doc.font("Helvetica").fontSize(8).fillColor(GRAY)
     .text(`Sector: ${report.sector || "—"}`, ML, secY);
  doc.font("Helvetica").fontSize(8).fillColor(GRAY)
     .text(report.date || new Date(report.generatedAt).toDateString(),
           PW - MR - 140, secY, { width: 140, align: "right" });

  /* ── Key Changes + Target/CMP/Return ── */
  const kcY = secY + 14;

  // Mini key-changes grid
  doc.moveTo(ML, kcY).lineTo(PW - MR, kcY)
     .strokeColor(LGRAY).lineWidth(0.4).stroke();

  const kcLabels = ["Key Changes", "Target", "Rating", "Earnings"];
  const kcVals   = ["", "▲", "▼", "▼"];
  const kcW      = [90, 70, 70, 70];
  [kcLabels, kcVals].forEach((row, ri) => {
    let kx = ML + 2;
    row.forEach((cell, ci) => {
      doc.font(ri === 0 ? "Helvetica-Bold" : "Helvetica")
         .fontSize(7.5).fillColor(ri === 0 ? GRAY : BLACK)
         .text(cell, kx, kcY + 3 + ri * 11, { width: kcW[ci], lineBreak: false });
      kx += kcW[ci];
    });
  });

  // Stock Type / Bloomberg Code / Sensex / NSE / BSE / Time Frame (second row)
  const infoLabels = ["Stock Type", "Bloomberg Code", "Sensex", "NSE Code", "BSE Code", "Time Frame"];
  const infoVals   = [
    report.stockType    || "—",
    report.bloombergCode|| "—",
    report.sensex       ? String(report.sensex) : "—",
    report.nseCode      || "—",
    report.bseCode      || "—",
    report.timeFrame    || "12 Months",
  ];
  const infoW = Math.floor(BODY_W / infoLabels.length);
  const infoY = kcY + 28;
  infoLabels.forEach((lbl, i) => {
    const ix = ML + i * infoW;
    doc.font("Helvetica").fontSize(6.5).fillColor(GRAY)
       .text(lbl, ix, infoY, { width: infoW - 2, lineBreak: false });
    doc.font("Helvetica-Bold").fontSize(7).fillColor(BLACK)
       .text(infoVals[i], ix, infoY + 9, { width: infoW - 2, lineBreak: false });
  });

  // Target / CMP / Return pills (right side, vertically stacked)
  const pills = [
    ["Target", report.targetPrice ? `Rs. ${report.targetPrice}` : "—"],
    ["CMP",    report.cmp         ? `Rs. ${report.cmp}`         : "—"],
    ["Return", report.returnPct   ? String(report.returnPct)    : "—"],
  ];
  const pillX = PW - MR - 120;
  pills.forEach(([lbl, val], i) => {
    const py = kcY + 3 + i * 13;
    doc.font("Helvetica").fontSize(7).fillColor(GRAY)
       .text(lbl, pillX, py, { width: 40 });
    doc.font("Helvetica-Bold").fontSize(9).fillColor(BLACK)
       .text(val, pillX + 44, py, { width: 76, align: "right" });
  });

  doc.moveTo(ML, infoY + 22).lineTo(PW - MR, infoY + 22)
     .strokeColor(LGRAY).lineWidth(0.4).stroke();

  /* ═══ TWO-COLUMN BODY ═══ */
  const BODY_TOP = infoY + 28;
  const LEFT_W   = 168;
  const RIGHT_X  = ML + LEFT_W + 6;
  const RIGHT_W  = PW - MR - RIGHT_X;

  /* ── LEFT PANEL ── */
  let lY = BODY_TOP;

  // Data as of line
  if (report.dataAsOf) {
    doc.font("Helvetica-Bold").fontSize(7).fillColor(BLACK)
       .text(`Data as of: ${report.dataAsOf}`, ML, lY);
    lY += 12;
  }

  // Company Data
  lY = miniHeader(doc, "Company Data", ML, lY, LEFT_W);
  lY = kvRows(doc, [
    ["Market Cap (Rs.cr)",        report.marketCap],
    ["52 Week High — Low (Rs.)",  report.highLow],
    ["Enterprise Value (Rs. cr)", report.enterpriseValue],
    ["Outstanding Shares (cr)",   report.outstandingShares],
    ["Free Float (%)",            report.freeFloat],
    ["Dividend Yield (%)",        report.dividendYield ?? "—"],
    ["6m avg volume (cr)",        report.avgVolume],
    ["Beta",                      report.beta],
    ["Face value (Rs.)",          report.faceValue],
  ], ML, lY, LEFT_W);
  lY += 5;

  // Shareholding
  if (report.shareholding?.rows?.length) {
    lY = miniHeader(doc, "Shareholding (%)", ML, lY, LEFT_W);

    const sh     = report.shareholding;
    const numSH  = sh.headers?.length ?? 4;
    const shCols = [Math.round(LEFT_W * 0.40),
                    ...Array(numSH - 1).fill(Math.round(LEFT_W * 0.60 / (numSH - 1)))];

    // sub-header
    doc.rect(ML, lY, LEFT_W, 11).fill("#E8F0E8");
    let shx = ML;
    (sh.headers ?? []).forEach((h, i) => {
      doc.font("Helvetica-Bold").fontSize(6.5).fillColor(TABLE_HEAD)
         .text(h, shx + 2, lY + 2.5,
               { width: shCols[i] - 4, lineBreak: false, align: i === 0 ? "left" : "right" });
      shx += shCols[i];
    });
    lY += 11;

    sh.rows.forEach((row, ri) => {
      const ry = lY + ri * 10;
      doc.rect(ML, ry, LEFT_W, 10).fill(ri % 2 === 0 ? WHITE : TABLE_ALT);
      let sx = ML;
      row.forEach((cell, ci) => {
        const bold = String(cell) === "Total";
        doc.font(bold ? "Helvetica-Bold" : "Helvetica")
           .fontSize(6.5).fillColor(BLACK)
           .text(String(cell ?? "—"), sx + 2, ry + 2,
                 { width: shCols[ci] - 4, lineBreak: false, align: ci === 0 ? "left" : "right" });
        sx += shCols[ci];
      });
    });
    lY += sh.rows.length * 10 + 5;
  }

  // Price Performance
  if (report.pricePerf?.rows?.length) {
    lY = miniHeader(doc, "Price Performance", ML, lY, LEFT_W);

    const pp     = report.pricePerf;
    const numPP  = pp.headers?.length ?? 4;
    const ppCols = [Math.round(LEFT_W * 0.42),
                    ...Array(numPP - 1).fill(Math.round(LEFT_W * 0.58 / (numPP - 1)))];

    if (pp.headers) {
      doc.rect(ML, lY, LEFT_W, 11).fill("#E8F0E8");
      let px = ML;
      pp.headers.forEach((h, i) => {
        doc.font("Helvetica-Bold").fontSize(6.5).fillColor(TABLE_HEAD)
           .text(h, px + 2, lY + 2.5,
                 { width: ppCols[i] - 4, lineBreak: false, align: i === 0 ? "left" : "right" });
        px += ppCols[i];
      });
      lY += 11;
    }
    pp.rows.forEach((row, ri) => {
      const ry = lY + ri * 10;
      doc.rect(ML, ry, LEFT_W, 10).fill(ri % 2 === 0 ? WHITE : TABLE_ALT);
      let px = ML;
      row.forEach((cell, ci) => {
        doc.font("Helvetica").fontSize(6.5).fillColor(BLACK)
           .text(String(cell ?? "—"), px + 2, ry + 2,
                 { width: ppCols[ci] - 4, lineBreak: false, align: ci === 0 ? "left" : "right" });
        px += ppCols[ci];
      });
    });
    lY += pp.rows.length * 10 + 4;
  }

  /* ── RIGHT PANEL ── */
  let rY = BODY_TOP;

  // Extraction warning
  if (report.extractionWarning) {
    doc.rect(RIGHT_X, rY, RIGHT_W, 16).fill(WARN_BG);
    doc.font("Helvetica").fontSize(7).fillColor(WARN_FG)
       .text("⚠ Low text quality in source PDF — some figures may be incomplete.",
             RIGHT_X + 4, rY + 4, { width: RIGHT_W - 8, lineBreak: false });
    rY += 20;
  }

  // Headline
  if (report.headlineTitle) {
    doc.font("Helvetica-Bold").fontSize(11).fillColor(GEO_GREEN)
       .text(report.headlineTitle, RIGHT_X, rY, { width: RIGHT_W });
    rY = doc.y + 5;
  }

  // Company description
  if (report.companyDesc) {
    doc.font("Helvetica").fontSize(7.8).fillColor(BLACK)
       .text(report.companyDesc, RIGHT_X, rY,
             { width: RIGHT_W, lineGap: 1.5, align: "justify" });
    rY = doc.y + 5;
  }

  // Bullet points
  if (report.highlights?.length) {
    report.highlights.slice(0, 6).forEach(item => {
      doc.circle(RIGHT_X + 4, rY + 5, 2).fill(BLACK);
      doc.font("Helvetica").fontSize(7.8).fillColor(BLACK)
         .text(item, RIGHT_X + 11, rY, { width: RIGHT_W - 13, lineGap: 1 });
      rY = doc.y + 2;
    });
    rY += 4;
  }

  // Outlook & Valuation
  if (report.outlook || report.valuation) {
    doc.font("Helvetica-Bold").fontSize(9.5).fillColor(GEO_GREEN)
       .text("Outlook & Valuation", RIGHT_X, rY);
    rY = doc.y + 3;
    const txt = [report.outlook, report.valuation].filter(Boolean).join(" ");
    doc.font("Helvetica").fontSize(7.8).fillColor(BLACK)
       .text(txt, RIGHT_X, rY, { width: RIGHT_W, lineGap: 1.5, align: "justify" });
    rY = doc.y + 8;
  }

  // Annual summary table
  const annRows = buildRows(report.annual);
  if (annRows) {
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(GEO_GREEN)
       .text("Y.E March (cr)", RIGHT_X, rY);
    rY = doc.y + 2;
    doc.y = rY;
    renderTable(doc, annRows, {
      startX: RIGHT_X, totalW: RIGHT_W,
      colWidths: autoW(annRows[0].length, RIGHT_W),
      fontSize: 7, rowHeight: 12,
    });
    rY = doc.y + 4;
  }

  // Quarterly table
  const qRows = buildRows(report.quarterly);
  if (qRows) {
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(GEO_GREEN)
       .text("Quarterly Financials Consolidated", RIGHT_X, rY);
    rY = doc.y + 2;
    doc.y = rY;
    renderTable(doc, qRows, {
      startX: RIGHT_X, totalW: RIGHT_W,
      colWidths: autoW(qRows[0].length, RIGHT_W),
      fontSize: 7, rowHeight: 12,
    });
  }

  // www.geojit.com footer bar
  doc.rect(0, PH - 22, PW, 22).fill(GEO_GREEN);
  doc.font("Helvetica").fontSize(8).fillColor(WHITE)
     .text("www.geojit.com", 0, PH - 15, { width: PW, align: "center" });
}

/* ═══════════════════════════════════════════════════
   PAGE 2  —  Key Highlights + 2×2 chart grid
═══════════════════════════════════════════════════ */
function page2(doc, report) {
  doc.addPage();

  // green accent bar
  doc.rect(0, 0, PW, 4).fill(GEO_GREEN);
  doc.y = 14;

  sectionTitle(doc, "Key highlights");

  if (report.highlights?.length) {
    report.highlights.slice(0, 8).forEach(item => {
      const startY = doc.y;
      doc.circle(ML + 4, startY + 5, 2).fill(BLACK);
      doc.font("Helvetica").fontSize(8.5).fillColor(BLACK)
         .text(item, ML + 11, startY,
               { width: BODY_W - 13, lineGap: 1.5, align: "justify" });
      doc.moveDown(0.4);
    });
  }

  doc.moveDown(0.8);

  /* 2 × 2 chart grid */
  const CHART_W  = Math.floor(BODY_W / 2) - 6;
  const CHART_H  = 155;
  const GAP      = 12;
  const gridTopY = doc.y + 14; // leave room for titles

  const titles = report.chartTitles || {};

  const slots = [
    { buf: report.revenueChartBuffer,   title: titles.revenue   ?? "Revenue / NII",          x: ML,               y: gridTopY },
    { buf: report.quarterlyChartBuffer, title: titles.quarterly ?? "Operating Income",        x: ML + CHART_W + GAP, y: gridTopY },
    { buf: report.ebitdaChartBuffer,    title: titles.ebitda    ?? "Provisions / EBITDA",     x: ML,               y: gridTopY + CHART_H + GAP + 14 },
    { buf: report.patChartBuffer,       title: titles.pat       ?? "PAT / Net Profit",        x: ML + CHART_W + GAP, y: gridTopY + CHART_H + GAP + 14 },
  ];

  slots.forEach(({ buf, title, x, y }) => {
    // chart title
    doc.font("Helvetica-Bold").fontSize(9).fillColor(GEO_GREEN)
       .text(title, x, y - 12, { width: CHART_W });

    if (buf) {
      // Pin image at exact x, y with explicit width+height — no PDFKit "align" used
      doc.image(buf, x, y, { width: CHART_W, height: CHART_H });
    } else {
      doc.rect(x, y, CHART_W, CHART_H).strokeColor(LGRAY).lineWidth(0.5).stroke();
      doc.font("Helvetica").fontSize(7.5).fillColor(GRAY)
         .text("Chart not available", x, y + CHART_H / 2 - 5,
               { width: CHART_W, align: "center" });
    }
  });

  // advance past charts
  doc.y = gridTopY + CHART_H * 2 + GAP + 28;

  // Change in Estimates
  if (report.estimateChanges?.rows?.length) {
    sectionTitle(doc, "Change in Estimates");
    renderTable(doc, [report.estimateChanges.headers, ...report.estimateChanges.rows],
      { fontSize: 8, rowHeight: 14 });
  }

  // footer
  doc.rect(0, PH - 22, PW, 22).fill(GEO_GREEN);
  doc.font("Helvetica").fontSize(8).fillColor(WHITE)
     .text("www.geojit.com", 0, PH - 15, { width: PW, align: "center" });
}

/* ═══════════════════════════════════════════════════
   PAGE 3  —  Consolidated Financials (P&L | BS | CF | Ratio)
═══════════════════════════════════════════════════ */
function page3(doc, report) {
  doc.addPage();
  doc.rect(0, 0, PW, 4).fill(GEO_GREEN);
  doc.y = 14;

  doc.font("Helvetica-Bold").fontSize(11).fillColor(GEO_GREEN)
     .text("Consolidated Financials", ML, doc.y);
  doc.moveDown(0.6);

  const COL_W   = Math.floor(BODY_W / 2) - 5;
  const RIGHT_X = ML + COL_W + 10;
  const startY  = doc.y;

  // P&L (left)
  const plRows = buildRows(report.pnl ?? report.annual);
  if (plRows) {
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(GEO_GREEN)
       .text("Profit & Loss", ML, startY);
    doc.y = startY + 12;
    renderTable(doc, plRows, {
      startX: ML, totalW: COL_W,
      colWidths: autoW(plRows[0].length, COL_W),
      fontSize: 6.5, rowHeight: 11,
    });
  }
  const plEndY = doc.y;

  // Balance Sheet (right)
  const bsRows = buildRows(report.balanceSheet);
  if (bsRows) {
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(GEO_GREEN)
       .text("Balance Sheet", RIGHT_X, startY);
    doc.y = startY + 12;
    renderTable(doc, bsRows, {
      startX: RIGHT_X, totalW: COL_W,
      colWidths: autoW(bsRows[0].length, COL_W),
      fontSize: 6.5, rowHeight: 11,
    });
  }

  const cfStart = Math.max(plEndY, doc.y) + 8;

  // Cashflow (left)
  const cfRows = buildRows(report.cashflow);
  if (cfRows) {
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(GEO_GREEN)
       .text("Cashflow", ML, cfStart);
    doc.y = cfStart + 12;
    renderTable(doc, cfRows, {
      startX: ML, totalW: COL_W,
      colWidths: autoW(cfRows[0].length, COL_W),
      fontSize: 6.5, rowHeight: 11,
    });
  }

  // Ratios (right)
  const ratioRows = buildRows(report.ratios);
  if (ratioRows) {
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(GEO_GREEN)
       .text("Ratio", RIGHT_X, cfStart);
    doc.y = cfStart + 12;
    renderTable(doc, ratioRows, {
      startX: RIGHT_X, totalW: COL_W,
      colWidths: autoW(ratioRows[0].length, COL_W),
      fontSize: 6.5, rowHeight: 11,
    });
  }

  // footer
  doc.rect(0, PH - 22, PW, 22).fill(GEO_GREEN);
  doc.font("Helvetica").fontSize(8).fillColor(WHITE)
     .text("www.geojit.com", 0, PH - 15, { width: PW, align: "center" });
}

/* ═══════════════════════════════════════════════════
   PAGE 4  —  Disclaimer (matches Geojit p.4)
═══════════════════════════════════════════════════ */
function pageDisclaimer(doc) {
  doc.addPage();
  doc.rect(0, 0, PW, 4).fill(GEO_GREEN);
  doc.y = 14;

  doc.font("Helvetica-Bold").fontSize(9.5).fillColor(GEO_GREEN)
     .text("Investment Rating Criteria", ML, doc.y);
  doc.moveDown(0.4);

  renderTable(doc, [
    ["Ratings",      "Large caps",           "Midcaps",               "Small Caps"],
    ["Buy",          "Upside above 10%",     "Upside above 15%",      "Upside above 20%"],
    ["Accumulate",   "—",                    "Upside 10%–15%",        "Upside 10%–20%"],
    ["Hold",         "Upside 0%–10%",        "Upside 0%–10%",         "Upside 0%–10%"],
    ["Reduce/Sell",  "Downside > 0%",        "Downside > 0%",         "Downside > 0%"],
    ["Not Rated",    "No opinion",           "No opinion",            "No opinion"],
  ], { fontSize: 8, rowHeight: 14 });

  doc.moveDown(1);

  doc.font("Helvetica-Bold").fontSize(9).fillColor(GEO_GREEN)
     .text("Disclaimer & Disclosures", ML, doc.y);
  doc.moveDown(0.3);

  doc.font("Helvetica").fontSize(6.8).fillColor(BLACK)
     .text(
       "This report is generated automatically using AI-based extraction from publicly available " +
       "financial documents. It is intended for informational purposes only and does not constitute " +
       "investment advice, a solicitation, or an offer to buy or sell any security. " +
       "The information contained herein may be incomplete or subject to change without notice. " +
       "Past performance is not indicative of future results. Always verify financial data against " +
       "original source documents before making any investment decision. " +
       "Investment in securities markets are subject to market risks. " +
       "Read all related documents carefully before investing.",
       ML, doc.y, { width: BODY_W, lineGap: 2, align: "justify" }
     );

  // footer
  doc.rect(0, PH - 22, PW, 22).fill(GEO_GREEN);
  doc.font("Helvetica").fontSize(8).fillColor(WHITE)
     .text("www.geojit.com", 0, PH - 15, { width: PW, align: "center" });
}

/* ═══════════════════════════════════════════════════
   MAIN EXPORT
═══════════════════════════════════════════════════ */
export function generatePDF(report) {
  const outputPath = path.join(process.cwd(), `report_${Date.now()}.pdf`);

  return new Promise((resolve, reject) => {
    const doc    = new PDFDocument({ margin: 0, size: "A4", autoFirstPage: true });
    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    page1(doc, report);
    page2(doc, report);

    const hasDetailedFinancials =
      report.pnl || report.balanceSheet || report.cashflow || report.ratios;
    if (hasDetailedFinancials) page3(doc, report);

    pageDisclaimer(doc);

    doc.end();
    stream.on("finish", () => resolve(outputPath));
    stream.on("error",  reject);
  });
}
