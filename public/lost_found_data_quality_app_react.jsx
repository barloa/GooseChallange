import React, { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, CartesianGrid, Legend, LineChart, Line } from "recharts";
import { Download, Upload, ShieldAlert, CheckCircle2, Filter, Search } from "lucide-react";

// --- Minimal CSV parser (no external deps) ---
function parseCSV(text) {
  const lines = text.replace(/\r/g, "").split("\n").filter(Boolean);
  if (!lines.length) return [];
  const headers = splitCSVLine(lines[0]);
  return lines.slice(1).map((line) => {
    const values = splitCSVLine(line);
    const row = {};
    headers.forEach((h, i) => (row[h] = values[i] ?? ""));
    return row;
  });
}
function splitCSVLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function toDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function downloadCSV(rows, filename) {
  if (!rows?.length) return;
  const headers = Object.keys(rows[0]);
  const esc = (v) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body = [headers.join(",")].concat(
    rows.map((r) => headers.map((h) => esc(r[h])).join(","))
  );
  const blob = new Blob([body.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const COLORS = ["#ef4444", "#22c55e", "#3b82f6", "#f59e0b", "#a855f7", "#14b8a6"]; // only for pie slices

export default function LostFoundQualityApp() {
  const [rows, setRows] = useState([]);
  const [fileName, setFileName] = useState("lost_and_found.csv");
  const [query, setQuery] = useState("");
  const [showNegativesOnly, setShowNegativesOnly] = useState(false);
  const [showPositivesOnly, setShowPositivesOnly] = useState(false);

  // Expected columns (flexible)
  const config = {
    itemType: "item_type",
    location: "location",
    lostDate: "lost_date",
    foundDate: "found_date",
  };

  const derived = useMemo(() => {
    if (!rows.length) {
      return {
        total: 0,
        foundTotal: 0,
        negatives: [],
        positives: [],
        foundRate: 0,
        avgDaysRaw: null,
        avgDaysPos: null,
        medianDaysPos: null,
        rangeRaw: null,
        distributionPos: [],
        topItems: [],
        topLocations: [],
        trendLostByMonth: [],
      };
    }

    const withDates = rows.map((r) => {
      const lost = toDate(r[config.lostDate]);
      const found = toDate(r[config.foundDate]);
      const days = lost && found ? Math.round((found - lost) / (1000 * 60 * 60 * 24)) : null;
      return { ...r, __lost: lost, __found: found, __days: days };
    });

    const foundRecords = withDates.filter((r) => r.__found && r.__lost);
    const positives = foundRecords.filter((r) => r.__days >= 0);
    const negatives = foundRecords.filter((r) => r.__days < 0);

    const foundRate = foundRecords.length / withDates.length;

    const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
    const median = (arr) => {
      if (!arr.length) return null;
      const s = [...arr].sort((a, b) => a - b);
      const mid = Math.floor(s.length / 2);
      return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
    };

    const rawDays = foundRecords.map((r) => r.__days).filter((d) => d != null);
    const posDays = positives.map((r) => r.__days);

    const rangeRaw = rawDays.length ? [Math.min(...rawDays), Math.max(...rawDays)] : null;

    const avgDaysRaw = avg(rawDays);
    const avgDaysPos = avg(posDays);
    const medianDaysPos = median(posDays);

    // distribution buckets for positive days
    const buckets = [
      { label: "1–6", min: 1, max: 6 },
      { label: "7–29", min: 7, max: 29 },
      { label: "30–89", min: 30, max: 89 },
      { label: "90–364", min: 90, max: 364 },
      { label: "365+", min: 365, max: Infinity },
    ];
    const distributionPos = buckets.map((b) => {
      const count = positives.filter((r) => r.__days >= b.min && r.__days <= b.max).length;
      const pct = positives.length ? (count / positives.length) * 100 : 0;
      return { bucket: b.label, count, pct: Number(pct.toFixed(1)) };
    });

    // top items/locations overall
    function topCounts(key, limit = 10) {
      const m = new Map();
      withDates.forEach((r) => {
        const v = (r[key] ?? "").toString().trim();
        if (!v) return;
        m.set(v, (m.get(v) ?? 0) + 1);
      });
      return [...m.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([name, value]) => ({ name, value }));
    }

    const topItems = topCounts(config.itemType);
    const topLocations = topCounts(config.location);

    // monthly lost trend
    const monthMap = new Map();
    withDates.forEach((r) => {
      if (!r.__lost) return;
      const k = `${r.__lost.getFullYear()}-${String(r.__lost.getMonth() + 1).padStart(2, "0")}`;
      monthMap.set(k, (monthMap.get(k) ?? 0) + 1);
    });
    const trendLostByMonth = [...monthMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, value]) => ({ month, value }));

    return {
      total: withDates.length,
      foundTotal: foundRecords.length,
      positives,
      negatives,
      foundRate,
      avgDaysRaw,
      avgDaysPos,
      medianDaysPos,
      rangeRaw,
      distributionPos,
      topItems,
      topLocations,
      trendLostByMonth,
      rowsWithDates: withDates,
    };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    let r = derived.rowsWithDates ?? [];
    if (showNegativesOnly) r = r.filter((x) => x.__days != null && x.__days < 0);
    if (showPositivesOnly) r = r.filter((x) => x.__days != null && x.__days >= 0);
    if (!q) return r;
    return r.filter((row) =>
      Object.values(row).some((v) => String(v).toLowerCase().includes(q))
    );
  }, [derived.rowsWithDates, query, showNegativesOnly, showPositivesOnly]);

  function onFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || "");
      const parsed = parseCSV(text);
      setRows(parsed);
    };
    reader.readAsText(file);
  }

  const severity = derived.total
    ? derived.negatives.length / Math.max(derived.foundTotal, 1)
    : 0;
  const severityLabel = severity > 0.4 ? "CRITICAL" : severity > 0.15 ? "WARNING" : "OK";

  return (
    <div className="min-h-screen w-full bg-slate-50 text-slate-900 p-4 md:p-8">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <h1 className="text-2xl md:text-3xl font-semibold">Lost &amp; Found Veri Kalitesi Dashboard</h1>
            <p className="text-sm text-slate-600">Day 7 – Lost &amp; Found Data Detective • {fileName}</p>
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-2">
              <Input type="file" accept=".csv" onChange={onFile} className="hidden" />
              <Button variant="secondary" onClick={() => document.querySelector('input[type="file"]').click()}>
                <Upload className="w-4 h-4 mr-2" /> CSV Yükle
              </Button>
            </label>
            <Button
              onClick={() => downloadCSV(filteredRows.map(({ __lost, __found, __days, ...rest }) => rest), "filtered_export.csv")}
              disabled={!filteredRows.length}
            >
              <Download className="w-4 h-4 mr-2" /> Filtreli CSV İndir
            </Button>
          </div>
        </div>

        {/* Empty state */}
        {!rows.length && (
          <Card className="border-dashed">
            <CardContent className="p-8 text-center space-y-2">
              <div className="mx-auto w-12 h-12 rounded-full bg-slate-100 grid place-items-center">
                <Upload className="w-6 h-6 text-slate-500" />
              </div>
              <p className="text-slate-700">Başlamak için <b>lost_and_found.csv</b> dosyanı yükle.</p>
              <p className="text-xs text-slate-500">Beklenen kolonlar: item_type, location, lost_date, found_date (ISO 8601 önerilir)</p>
            </CardContent>
          </Card>
        )}

        {rows.length > 0 && (
          <>
            {/* Severity Banner */}
            <Alert className={severityLabel === "CRITICAL" ? "border-red-200 bg-red-50" : severityLabel === "WARNING" ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-emerald-50"}>
              {severityLabel === "CRITICAL" ? <ShieldAlert className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
              <AlertTitle className="flex items-center gap-2">
                Veri Sağlığı: <Badge variant={severityLabel === "CRITICAL" ? "destructive" : "secondary"}>{severityLabel}</Badge>
              </AlertTitle>
              <AlertDescription>
                Found kayıtlarının {derived.foundTotal ? ((derived.negatives.length / derived.foundTotal) * 100).toFixed(1) : 0}%’inde <b>found_date &lt; lost_date</b> anomalisi var.
                {severityLabel === "CRITICAL" && " Bu oran üretim raporlaması/ML için kritik risk oluşturur."}
              </AlertDescription>
            </Alert>

            {/* KPI Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Toplam Kayıt</CardTitle></CardHeader>
                <CardContent className="text-2xl font-semibold">{derived.total}</CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Found Kayıt</CardTitle></CardHeader>
                <CardContent className="text-2xl font-semibold">{derived.foundTotal}</CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Negatif Anomali</CardTitle></CardHeader>
                <CardContent className="text-2xl font-semibold text-red-600">{derived.negatives.length} ({derived.foundTotal ? ((derived.negatives.length/derived.foundTotal)*100).toFixed(1) : 0}%)</CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Recovery Rate</CardTitle></CardHeader>
                <CardContent className="text-2xl font-semibold">{(derived.foundRate*100).toFixed(0)}%</CardContent>
              </Card>
            </div>

            {/* Tabs */}
            <Tabs defaultValue="overview" className="w-full">
              <TabsList className="grid grid-cols-4 md:w-[520px]">
                <TabsTrigger value="overview">Genel</TabsTrigger>
                <TabsTrigger value="recovery">Recovery</TabsTrigger>
                <TabsTrigger value="anomalies">Anomaliler</TabsTrigger>
                <TabsTrigger value="data">Veri</TabsTrigger>
              </TabsList>

              {/* Overview */}
              <TabsContent value="overview" className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Card>
                    <CardHeader><CardTitle className="text-base">En Çok Kaybolan Eşyalar (Top 10)</CardTitle></CardHeader>
                    <CardContent className="h-72">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={derived.topItems} layout="vertical" margin={{ left: 24 }}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis type="number" />
                          <YAxis type="category" dataKey="name" width={120} />
                          <Tooltip />
                          <Bar dataKey="value" radius={[6,6,6,6]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader><CardTitle className="text-base">En Riskli Lokasyonlar (Top 10)</CardTitle></CardHeader>
                    <CardContent className="h-72">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={derived.topLocations} layout="vertical" margin={{ left: 24 }}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis type="number" />
                          <YAxis type="category" dataKey="name" width={120} />
                          <Tooltip />
                          <Bar dataKey="value" radius={[6,6,6,6]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </CardContent>
                  </Card>
                </div>

                <Card>
                  <CardHeader><CardTitle className="text-base">Aylık Kayıp Trend’i</CardTitle></CardHeader>
                  <CardContent className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={derived.trendLostByMonth}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="month" />
                        <YAxis />
                        <Tooltip />
                        <Legend />
                        <Line type="monotone" dataKey="value" name="Kayıp adedi" strokeWidth={2} dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
              </TabsContent>

              {/* Recovery tab */}
              <TabsContent value="recovery" className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <Card>
                    <CardHeader><CardTitle className="text-base">Raw Recovery (Tüm Found)</CardTitle></CardHeader>
                    <CardContent className="space-y-1">
                      <div className="text-3xl font-semibold">{derived.avgDaysRaw == null ? "—" : derived.avgDaysRaw.toFixed(2)} <span className="text-base font-normal text-slate-500">gün</span></div>
                      <div className="text-sm text-slate-600">Negatifler dahil ortalama</div>
                      {derived.rangeRaw && (
                        <div className="text-xs text-slate-500">Range: {derived.rangeRaw[0]} – {derived.rangeRaw[1]} gün</div>
                      )}
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader><CardTitle className="text-base">Valid Recovery (Pozitifler)</CardTitle></CardHeader>
                    <CardContent className="space-y-1">
                      <div className="text-3xl font-semibold">{derived.avgDaysPos == null ? "—" : derived.avgDaysPos.toFixed(2)} <span className="text-base font-normal text-slate-500">gün</span></div>
                      <div className="text-sm text-slate-600">Negatifler filtrelenmiş ortalama</div>
                      <div className="text-xs text-slate-500">Medyan: {derived.medianDaysPos ?? "—"} gün</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader><CardTitle className="text-base">Valid / Invalid Oranı</CardTitle></CardHeader>
                    <CardContent className="h-40">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={[{ name: "Invalid (Negatif)", value: derived.negatives.length }, { name: "Valid (Pozitif)", value: derived.positives.length }]} dataKey="value" nameKey="name" outerRadius={60} label>
                            {[0,1].map((i)=> <Cell key={i} fill={COLORS[i]} />)}
                          </Pie>
                          <Tooltip />
                        </PieChart>
                      </ResponsiveContainer>
                    </CardContent>
                  </Card>
                </div>

                <Card>
                  <CardHeader><CardTitle className="text-base">Pozitif Recovery Dağılımı</CardTitle></CardHeader>
                  <CardContent className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={derived.distributionPos}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="bucket" />
                        <YAxis />
                        <Tooltip />
                        <Bar dataKey="count" name="Kayıt sayısı" radius={[6,6,0,0]} />
                      </BarChart>
                    </ResponsiveContainer>
                    <div className="mt-2 text-xs text-slate-500">Not: Pozitif metriklerin yüksekliği tarih semantiği/formatı sorununa işaret edebilir.</div>
                  </CardContent>
                </Card>
              </TabsContent>

              {/* Anomalies tab */}
              <TabsContent value="anomalies" className="space-y-4">
                <Card>
                  <CardHeader><CardTitle className="text-base">Negatif Kayıtlar (found_date &lt; lost_date)</CardTitle></CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant={showNegativesOnly ? "default" : "secondary"} onClick={() => {setShowNegativesOnly((v)=>!v); setShowPositivesOnly(false);}}>
                          <Filter className="w-4 h-4 mr-1" /> Negatifleri Göster
                        </Button>
                        <Button size="sm" variant={showPositivesOnly ? "default" : "secondary"} onClick={() => {setShowPositivesOnly((v)=>!v); setShowNegativesOnly(false);}}>
                          <Filter className="w-4 h-4 mr-1" /> Pozitifleri Göster
                        </Button>
                      </div>
                      <div className="flex items-center gap-2">
                        <Search className="w-4 h-4 text-slate-500" />
                        <Input placeholder="Ara… (eşya, lokasyon, id vb.)" value={query} onChange={(e)=>setQuery(e.target.value)} className="w-64" />
                      </div>
                    </div>

                    <div className="rounded-xl border bg-white overflow-auto max-h-[420px]">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            {Object.keys((filteredRows[0] || {})).filter(k=>!k.startsWith("__")).slice(0,8).map((h)=> (
                              <TableHead key={h} className="whitespace-nowrap">{h}</TableHead>
                            ))}
                            <TableHead className="whitespace-nowrap">days_to_recovery</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredRows.slice(0,200).map((r, idx)=> (
                            <TableRow key={idx}>
                              {Object.keys(r).filter(k=>!k.startsWith("__")).slice(0,8).map((k)=> (
                                <TableCell key={k} className="whitespace-nowrap">{String(r[k])}</TableCell>
                              ))}
                              <TableCell className={r.__days < 0 ? "text-red-600 font-medium" : "text-emerald-700 font-medium"}>{r.__days ?? "—"}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                    <div className="text-xs text-slate-500">İlk 200 satır gösterilir. Filtrelenen sonuçları CSV olarak indirebilirsin.</div>

                    <div className="flex gap-2">
                      <Button size="sm" variant="secondary" onClick={() => downloadCSV(derived.negatives.map(({ __lost, __found, __days, ...rest }) => rest), "negative_records.csv")}>
                        Negatifleri İndir
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => downloadCSV(derived.positives.map(({ __lost, __found, __days, ...rest }) => rest), "positive_records.csv")}>
                        Pozitifleri İndir
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              {/* Data tab */}
              <TabsContent value="data" className="space-y-4">
                <Card>
                  <CardHeader><CardTitle className="text-base">Veri Sözlüğü & Varsayımlar</CardTitle></CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    <ul className="list-disc pl-5 space-y-1">
                      <li><b>lost_date</b>: Kayıp tarihi. (Semantik belirsizse “kayıp bildirim tarihi” olabilir.)</li>
                      <li><b>found_date</b>: Bulunma tarihi / sisteme bulunmuş olarak girilen tarih.</li>
                      <li>Tarih formatı önerisi: <b>ISO 8601 (YYYY-MM-DD)</b>.</li>
                      <li>Validasyon kuralı: <b>found_date ≥ lost_date</b>.</li>
                    </ul>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader><CardTitle className="text-base">Ham Veri (Örnek)</CardTitle></CardHeader>
                  <CardContent className="rounded-xl border bg-white overflow-auto max-h-[420px]">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          {Object.keys((rows[0] || {})).slice(0,10).map((h)=> (
                            <TableHead key={h} className="whitespace-nowrap">{h}</TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.slice(0,50).map((r, idx)=> (
                          <TableRow key={idx}>
                            {Object.keys(r).slice(0,10).map((k)=> (
                              <TableCell key={k} className="whitespace-nowrap">{String(r[k])}</TableCell>
                            ))}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                  <div className="px-6 pb-4 text-xs text-slate-500">İlk 50 satır gösterilir.</div>
                </Card>
              </TabsContent>
            </Tabs>
          </>
        )}

        {/* Footer */}
        <div className="text-xs text-slate-500 text-center pt-4">
          Built for Advent of AI – Day 7 • Lost &amp; Found Data Detective
        </div>
      </div>
    </div>
  );
}
