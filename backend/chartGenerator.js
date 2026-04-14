import { ChartJSNodeCanvas } from "chartjs-node-canvas";

/* ─────────────────────────────────────────────
   Period sort key
   Handles BOTH formats:
     "Q1FY25"  (Geojit/broker style)
     "Q2-2026" (ICICI investor deck style)
     "FY25", "H1-2025", "FY2025"
───────────────────────────────────────────── */
function periodSortKey(label = "") {
  // "Q2-2026" → quarter=2, fy=26
  const dashQ = label.match(/Q(\d)-(\d{4})/i);
  if (dashQ) return (parseInt(dashQ[2]) % 100) * 10 + parseInt(dashQ[1]);

  // "Q1FY25" or "Q1FY2025"
  const stdQ = label.match(/Q(\d)FY(\d{2,4})/i);
  if (stdQ) return (parseInt(stdQ[2].slice(-2))) * 10 + parseInt(stdQ[1]);

  // "H1-2025" or "H1FY25"
  const dashH = label.match(/H(\d)-(\d{4})/i);
  if (dashH) return (parseInt(dashH[2]) % 100) * 10 + parseInt(dashH[1]) * 2;
  const stdH = label.match(/H(\d)FY(\d{2,4})/i);
  if (stdH) return (parseInt(stdH[2].slice(-2))) * 10 + parseInt(stdH[1]) * 2;

  // "FY2025" or "FY25"
  const fy = label.match(/FY(\d{2,4})/i);
  if (fy) return parseInt(fy[1].slice(-2)) * 10;

  return 0;
}

function sortedValidPairs(obj = {}) {
  return Object.entries(obj)
    .filter(([, v]) => typeof v === "number" && isFinite(v))
    .sort((a, b) => periodSortKey(a[0]) - periodSortKey(b[0]));
}

/* Strip rupee and other non-latin chars that ChartJS canvas can't render */
function safe(str) {
  return String(str)
    .replace(/₹/g, "Rs.")
    .replace(/[^\x20-\x7E]/g, "");
}

/* ─────────────────────────────────────────────
   Shared canvas factory
───────────────────────────────────────────── */
function makeCanvas(w = 580, h = 260) {
  return new ChartJSNodeCanvas({ width: w, height: h, backgroundColour: "white" });
}

/* ─────────────────────────────────────────────
   CHART 1 – Revenue/NII Trend  (line)
───────────────────────────────────────────── */
export async function generateRevenueChart(revenueTrend = {}) {
  const pairs = sortedValidPairs(revenueTrend);
  if (pairs.length < 2) {
    console.warn("[chart] Revenue: insufficient points", pairs.length);
    return null;
  }

  return makeCanvas().renderToBuffer({
    type: "line",
    data: {
      labels: pairs.map(([k]) => safe(k)),
      datasets: [{
        label: "Revenue / NII",
        data: pairs.map(([, v]) => v),
        borderColor: "#00843D",
        backgroundColor: "rgba(0,132,61,0.08)",
        pointBackgroundColor: "#00843D",
        pointRadius: 5,
        tension: 0.35,
        fill: true,
      }],
    },
    options: {
      animation: false,
      plugins: {
        legend: { display: false },
        title: { display: false },
      },
      scales: {
        y: { ticks: { font: { size: 9 } }, grid: { color: "#eeeeee" } },
        x: { ticks: { font: { size: 9 } }, grid: { display: false } },
      },
    },
  });
}

/* ─────────────────────────────────────────────
   CHART 2 – Multi-metric grouped bar
   Used for "Gross Order Value" / quarterly comparison
───────────────────────────────────────────── */
export async function generateQuarterlyBarChart(quarterly = {}) {
  const COLORS = ["#2E4057", "#3a7bd5", "#e87722"];
  const metrics = Object.keys(quarterly);
  if (!metrics.length) return null;

  const periodSet = new Set();
  metrics.forEach(m => sortedValidPairs(quarterly[m]).forEach(([k]) => periodSet.add(k)));
  const periods = [...periodSet].sort((a, b) => periodSortKey(a) - periodSortKey(b));
  if (!periods.length) return null;

  const datasets = metrics.slice(0, 3).map((m, i) => ({
    label: safe(m),
    data: periods.map(p => quarterly[m]?.[p] ?? null),
    backgroundColor: COLORS[i] ?? "#999",
  }));

  return makeCanvas().renderToBuffer({
    type: "bar",
    data: { labels: periods.map(safe), datasets },
    options: {
      animation: false,
      plugins: {
        legend: { display: true, position: "top", labels: { font: { size: 8 }, boxWidth: 10 } },
      },
      scales: {
        y: { ticks: { font: { size: 9 } }, grid: { color: "#eeeeee" } },
        x: { ticks: { font: { size: 9 } }, grid: { display: false } },
      },
    },
  });
}

/* ─────────────────────────────────────────────
   CHART 3 – Single metric bar over time
   Used for EBITDA, PAT, Core Operating Profit etc.
───────────────────────────────────────────── */
export async function generateMetricChart(metricData = {}, label = "Value", color = "#2E4057") {
  const pairs = sortedValidPairs(metricData);
  if (pairs.length < 2) {
    console.warn(`[chart] ${label}: insufficient points`, pairs.length);
    return null;
  }

  // Use a bar + line combo: bars for absolute values, line overlay for trend
  return makeCanvas().renderToBuffer({
    type: "bar",
    data: {
      labels: pairs.map(([k]) => safe(k)),
      datasets: [
        {
          label: safe(label),
          data: pairs.map(([, v]) => v),
          backgroundColor: color,
          borderRadius: 3,
        },
        {
          // Trend line overlay
          type: "line",
          label: "Trend",
          data: pairs.map(([, v]) => v),
          borderColor: "#e87722",
          borderWidth: 1.5,
          pointRadius: 3,
          tension: 0.3,
          fill: false,
        },
      ],
    },
    options: {
      animation: false,
      plugins: {
        legend: { display: false },
        title: { display: false },
      },
      scales: {
        y: { ticks: { font: { size: 9 } }, grid: { color: "#eeeeee" } },
        x: { ticks: { font: { size: 9 } }, grid: { display: false } },
      },
    },
  });
}
