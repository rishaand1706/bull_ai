import React, { useState } from 'react';
import jsPDF from 'jspdf';
import { FileText, Upload, Download, AlertCircle, CheckCircle, Loader2 } from 'lucide-react';
import { renderRevenueChart } from "./utils/renderRevenueChart";
import { useRef } from "react";

const FinancialRG = () => {
  const [companyName, setCompanyName] = useState('');
  const [file, setFile] = useState(null);
  const [processing, setProcessing] = useState(false);
  const [reportData, setReportData] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const canvasRef = useRef(null);

  const handleFileChange = (e) => {
    const selectedFile = e.target.files[0];
    if (!selectedFile) return;

    const validTypes = [
      'application/pdf',
      'text/plain',
      'text/csv',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ];

    if (validTypes.includes(selectedFile.type) || selectedFile.name.endsWith('.txt')) {
      setFile(selectedFile);
      setError('');
    } else {
      setError('Please upload a PDF, TXT, CSV, or DOCX file');
      setFile(null);
    }
  };

  const readFileContent = (file) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.onerror = reject;
      reader.readAsText(file);
    });
  };

  const generatePDF = async () => {
    try {
      if (!companyName || !file) {
        alert("Please enter company name and upload a file");
        return;
      }
  
      setProcessing(true);
  
      const labels = ["Q2FY25", "Q1FY26", "Q2FY26"];
      const values = [39200, 43100, 45200];
  
      // Render chart
      renderRevenueChart(canvasRef.current, labels, values);
  
      // Convert chart to base64
      const chartBase64 = canvasRef.current.toDataURL("image/png");
  
      const formData = new FormData();
      formData.append("company", companyName);
      formData.append("file", file);
      formData.append("chartBase64", chartBase64);
  
      const response = await fetch("http://localhost:3001/generate", {
        method: "POST",
        body: formData
      });
  
      if (!response.ok) {
        throw new Error("Backend failed");
      }
  
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
  
      const a = document.createElement("a");
      a.href = url;
      a.download = `${companyName}_Research_Report.pdf`;
      a.click();
  
    } catch (err) {
      console.error(err);
      alert("Failed to generate report");
    } finally {
      setProcessing(false);
    }
  };
  

  const downloadPDF = () => {
    if (!reportData) return;

    const doc = new jsPDF();
    let y = 20;

    doc.setFontSize(18);
    doc.text(reportData.companyName, 14, y);
    y += 10;

    doc.setFontSize(11);
    doc.text(`Sector: ${reportData.sector}`, 14, y);
    y += 8;

    doc.text(`Rating: ${reportData.rating}`, 14, y);
    y += 8;

    doc.text(`Target Price: ₹${reportData.targetPrice}`, 14, y);
    y += 8;

    doc.text(`Current Price: ₹${reportData.currentPrice}`, 14, y);
    y += 12;

    doc.setFontSize(12);
    doc.text('Business Overview', 14, y);
    y += 8;

    doc.setFontSize(10);
    const desc = doc.splitTextToSize(reportData.businessDescription, 180);
    doc.text(desc, 14, y);
    y += desc.length * 6 + 5;

    doc.setFontSize(12);
    doc.text('Key Highlights', 14, y);
    y += 8;

    doc.setFontSize(10);
    reportData.keyHighlights.forEach((h) => {
      doc.text(`• ${h}`, 16, y);
      y += 6;
    });

    y += 5;
    doc.setFontSize(12);
    doc.text('Outlook', 14, y);
    y += 8;

    doc.setFontSize(10);
    doc.text(doc.splitTextToSize(reportData.outlook, 180), 14, y);
    y += 15;

    doc.setFontSize(12);
    doc.text('Valuation', 14, y);
    y += 8;

    doc.setFontSize(10);
    doc.text(doc.splitTextToSize(reportData.valuation, 180), 14, y);

    doc.save(`${companyName.replace(/\s+/g, '_')}_Report.pdf`);
  };

  return (
    <div className="min-h-screen bg-[#0b1220] flex justify-center px-6 py-12">
      <div className="w-full max-w-4xl">
  
        {/* Top header bar */}
        <div className="flex items-center gap-3 mb-10">
          <div className="p-2 rounded-md bg-slate-800 border border-slate-700">
            <FileText className="w-6 h-6 text-emerald-400" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              Financial Research Report Generator
            </h1>
            <p className="text-sm text-slate-400">
              Automated equity-research style report
            </p>
          </div>
        </div>
  
        {/* Main card */}
        <div className="bg-[#0f172a] border border-slate-700 rounded-xl shadow-xl p-8 space-y-8">
  
          {/* Inputs */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block text-xs uppercase tracking-wide text-slate-400 mb-2">
                Company Name
              </label>
              <input
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="e.g. Tata Consultancy Services"
                className="w-full bg-slate-900 border border-slate-700 rounded-md px-4 py-3 text-sm placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
            </div>
  
            <div>
              <label className="block text-xs uppercase tracking-wide text-slate-400 mb-2">
                Financial Document
              </label>
              <input
                type="file"
                onChange={handleFileChange}
                className="block w-full text-sm text-slate-300
                           file:mr-4 file:py-2 file:px-4
                           file:rounded-md file:border-0
                           file:bg-slate-700 file:text-white
                           hover:file:bg-slate-600"
              />
            </div>
          </div>
  
          {/* Status messages */}
          {error && (
            <div className="flex items-center gap-2 text-sm text-red-400 bg-red-500/10 border border-red-500/30 rounded-md px-4 py-3">
              <AlertCircle className="w-4 h-4" />
              {error}
            </div>
          )}
  
          {success && (
            <div className="flex items-center gap-2 text-sm text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-md px-4 py-3">
              <CheckCircle className="w-4 h-4" />
              {success}
            </div>
          )}
  
          {/* Actions */}
          <div className="flex items-center gap-4 pt-2">
            <button
              onClick={generatePDF}
              disabled={processing}
              className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-6 py-3 rounded-md text-sm font-medium transition"
            >
              {processing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Generating…
                </>
              ) : (
                'Generate Research Report'
              )}
            </button>
  
            {reportData && (
              <button
                onClick={downloadPDF}
                className="inline-flex items-center gap-2 bg-slate-700 hover:bg-slate-600 px-6 py-3 rounded-md text-sm font-medium transition"
              >
                <Download className="w-4 h-4" />
                Download PDF
              </button>
            )}
          </div>
        </div>
  
        {/* Footer disclaimer */}
        <p className="text-xs text-slate-500 mt-6 leading-relaxed">
          Disclaimer: This report is generated automatically for academic and informational purposes.
          It does not constitute investment advice. Financial figures should be independently verified.
        </p>
      </div>
      <canvas
  id="revenueChart"
  ref={canvasRef}
  width="600"
  height="300"
  style={{ display: "none" }}
/>

    </div>
  );
  
  
};

export default FinancialRG;
