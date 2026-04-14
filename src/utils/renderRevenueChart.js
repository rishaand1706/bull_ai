import { Chart } from "chart.js/auto";

export function renderRevenueChart(canvasId, labels, values) {
  const canvas = document.getElementById(canvasId);

  const chart = new Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Revenue (Rs Cr)",
          data: values,
          borderColor: "#2563eb",
          backgroundColor: "rgba(37,99,235,0.1)",
          tension: 0.3
        }
      ]
    },
    options: {
      responsive: false,
      plugins: {
        legend: { display: false }
      }
    }
  });

  return chart;
}
