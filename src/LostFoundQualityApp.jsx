import React, { useMemo, useState, useEffect } from "react";

// --- tiny CSV parser ---
function splitCSVLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      out.push(cur); cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map(s => s.trim());
}
function parseCSV(text) {
  const lines = text.replace(/\r/g, "").split("\n").filter(Boolean);
  if (!lines.length) return [];
  const headers = splitCSVLine(lines[0]);
  return lines.slice(1).map(line => {
    const values = splitCSVLine(line);
    const row = {};
    headers.forEach((h, i) => row[h] = values[i] ?? "");
    return row;
  });
}
function toDate(v){
  if(!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
function downloadCSV(rows, filename){
  if(!rows?.length) return;
  const headers = Object.keys(rows[0]);
  const esc = (v)=>{
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g,'""')}"` : s;
  };
  const body = [headers.join(",")].concat(
    rows.map(r => headers.map(h => esc(r[h])).join(","))
  );
  const blob = new Blob([body.join("\n")], {type:"text/csv;charset=utf-8;"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

export default function LostFoundQualityApp() {
  const [rows, setRows] = useState([]);
  const [fileName, setFileName] = useState("lost_and_found.csv");
  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState("all"); // all | neg | pos
  // Demo verisini otomatik yükle (public/lost_and_found.csv)
  useEffect(() => {
    fetch("/lost_and_found.csv")
      .then((r) => r.text())
      .then((text) => {
        setRows(parseCSV(text));
        setFileName("lost_and_found.csv");
      })
      .catch(() => {});
  }, []);

  // flexible expected columns
  const config = {
    itemType: "item_type",
    location: "location",
    lostDate: "lost_date",
    foundDate: "found_date",
  };

  const derived = useMemo(() => {
    const withDates = rows.map(r => {
      const lost = toDate(r[config.lostDate]);
      const found = toDate(r[config.foundDate]);
      const days = lost && found ? Math.round((found - lost)/(1000*60*60*24)) : null;
      return {...r, __lost: lost, __found: found, __days: days};
    });

    const foundRecords = withDates.filter(r => r.__lost && r.__found);
    const positives = foundRecords.filter(r => r.__days >= 0);
    const negatives = foundRecords.filter(r => r.__days < 0);

    const rawDays = foundRecords.map(r => r.__days).filter(d => d!=null);
    const posDays = positives.map(r => r.__days);

    const avg = arr => arr.length ? arr.reduce((a,b)=>a+b,0)/arr.length : null;
    const median = arr => {
      if(!arr.length) return null;
      const s=[...arr].sort((a,b)=>a-b);
      const m=Math.floor(s.length/2);
      return s.length%2 ? s[m] : (s[m-1]+s[m])/2;
    };

    const rangeRaw = rawDays.length ? [Math.min(...rawDays), Math.max(...rawDays)] : null;

    function topCounts(key, limit=10){
      const m=new Map();
      withDates.forEach(r=>{
        const v=(r[key]??"").toString().trim();
        if(!v) return;
        m.set(v,(m.get(v)??0)+1);
      });
      return [...m.entries()].sort((a,b)=>b[1]-a[1]).slice(0,limit)
        .map(([name,value])=>({name,value}));
    }

    const topItems = topCounts(config.itemType);
    const topLocations = topCounts(config.location);

    return {
      total: withDates.length,
      foundTotal: foundRecords.length,
      positives,
      negatives,
      foundRate: withDates.length ? foundRecords.length/withDates.length : 0,
      avgDaysRaw: avg(rawDays),
      avgDaysPos: avg(posDays),
      medianDaysPos: median(posDays),
      rangeRaw,
      rowsWithDates: withDates,
      topItems,
      topLocations,
    };
  }, [rows]);

  const filteredRows = useMemo(()=>{
    let r = derived.rowsWithDates ?? [];
    if(filterMode==="neg") r = r.filter(x=>x.__days!=null && x.__days<0);
    if(filterMode==="pos") r = r.filter(x=>x.__days!=null && x.__days>=0);
    const q = query.trim().toLowerCase();
    if(!q) return r;
    return r.filter(row =>
      Object.values(row).some(v => String(v).toLowerCase().includes(q))
    );
  }, [derived.rowsWithDates, filterMode, query]);

  function onFile(e){
    const file=e.target.files?.[0];
    if(!file) return;
    setFileName(file.name);
    const reader=new FileReader();
    reader.onload=()=>{
      const text=String(reader.result||"");
      setRows(parseCSV(text));
    };
    reader.readAsText(file);
  }

  const severity = derived.foundTotal ? derived.negatives.length/derived.foundTotal : 0;
  const severityLabel = severity>0.4 ? "CRITICAL" : severity>0.15 ? "WARNING" : "OK";

  return (
    <div style={styles.page}>
      <div style={styles.container}>
        <header style={styles.header}>
          <div>
            <h1 style={styles.title}>Lost & Found Veri Kalitesi Dashboard</h1>
            <div style={styles.subtitle}>
              Day 7 – Lost & Found Data Detective • {fileName}
            </div>
          </div>

          <div style={styles.actions}>
            <label style={styles.fileLabel}>
              <input type="file" accept=".csv" onChange={onFile} style={{display:"none"}} />
              <button style={styles.btnSecondary} onClick={() => document.querySelector('input[type="file"]').click()}>
                CSV Yükle
              </button>
            </label>
            <button
              style={{...styles.btn, opacity: filteredRows.length?1:0.5}}
              onClick={() => downloadCSV(filteredRows.map(({__lost,__found,__days,...rest})=>rest),"filtered_export.csv")}
              disabled={!filteredRows.length}
            >
              Filtreli CSV İndir
            </button>
          </div>
        </header>

        {!rows.length && (
          <div style={styles.cardDashed}>
            <div style={{fontSize:14, color:"#334155"}}>
              Başlamak için <b>lost_and_found.csv</b> yükle.
            </div>
            <div style={{fontSize:12, color:"#64748b", marginTop:6}}>
              Beklenen kolonlar: item_type, location, lost_date, found_date
            </div>
          </div>
        )}

        {!!rows.length && (
          <>
            <div style={{...styles.banner, ...(severityLabel==="CRITICAL"?styles.bannerCritical:severityLabel==="WARNING"?styles.bannerWarn:styles.bannerOk)}}>
              <div style={{fontWeight:700}}>Veri Sağlığı: {severityLabel}</div>
              <div style={{fontSize:13}}>
                Found kayıtlarının {derived.foundTotal ? ((derived.negatives.length/derived.foundTotal)*100).toFixed(1) : 0}%’inde
                <b> found_date &lt; lost_date</b> anomalisi var.
              </div>
            </div>

            <section style={styles.kpis}>
              <div style={styles.kpiCard}>
                <div style={styles.kpiLabel}>Toplam Kayıt</div>
                <div style={styles.kpiValue}>{derived.total}</div>
              </div>
              <div style={styles.kpiCard}>
                <div style={styles.kpiLabel}>Found Kayıt</div>
                <div style={styles.kpiValue}>{derived.foundTotal}</div>
              </div>
              <div style={styles.kpiCard}>
                <div style={styles.kpiLabel}>Negatif Anomali</div>
                <div style={{...styles.kpiValue, color:"#dc2626"}}>
                  {derived.negatives.length} ({derived.foundTotal?((derived.negatives.length/derived.foundTotal)*100).toFixed(1):0}%)
                </div>
              </div>
              <div style={styles.kpiCard}>
                <div style={styles.kpiLabel}>Recovery Rate</div>
                <div style={styles.kpiValue}>{(derived.foundRate*100).toFixed(0)}%</div>
              </div>
            </section>

            <section style={styles.grid2}>
              <div style={styles.card}>
                <h3 style={styles.cardTitle}>Top 10 Kaybolan Eşya</h3>
                <SimpleBar data={derived.topItems} />
              </div>
              <div style={styles.card}>
                <h3 style={styles.cardTitle}>Top 10 Riskli Lokasyon</h3>
                <SimpleBar data={derived.topLocations} />
              </div>
            </section>

            <section style={styles.card}>
              <div style={styles.rowBetween}>
                <h3 style={styles.cardTitle}>Kayıtlar</h3>
                <div style={styles.filters}>
                  <button onClick={()=>setFilterMode("all")} style={filterMode==="all"?styles.filterBtnActive:styles.filterBtn}>Hepsi</button>
                  <button onClick={()=>setFilterMode("neg")} style={filterMode==="neg"?styles.filterBtnActive:styles.filterBtn}>Negatifler</button>
                  <button onClick={()=>setFilterMode("pos")} style={filterMode==="pos"?styles.filterBtnActive:styles.filterBtn}>Pozitifler</button>
                  <input
                    placeholder="Ara…"
                    value={query}
                    onChange={(e)=>setQuery(e.target.value)}
                    style={styles.search}
                  />
                </div>
              </div>

              <div style={styles.tableWrap}>
                <table style={styles.table}>
                  <thead>
                    <tr>
                      {Object.keys(filteredRows[0]||{}).filter(k=>!k.startsWith("__")).slice(0,8).map(h=>(
                        <th key={h} style={styles.th}>{h}</th>
                      ))}
                      <th style={styles.th}>days_to_recovery</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.slice(0,200).map((r,idx)=>(
                      <tr key={idx}>
                        {Object.keys(r).filter(k=>!k.startsWith("__")).slice(0,8).map(k=>(
                          <td key={k} style={styles.td}>{String(r[k])}</td>
                        ))}
                        <td style={{...styles.td, fontWeight:700, color:r.__days<0?"#dc2626":"#16a34a"}}>
                          {r.__days ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div style={{marginTop:8, fontSize:12, color:"#64748b"}}>
                İlk 200 satır gösteriliyor. Filtrelediğin tabloyu CSV olarak indirebilirsin.
              </div>
            </section>
          </>
        )}

        <footer style={styles.footer}>
          Built for Advent of AI – Day 7 • Lost & Found Data Detective
        </footer>
      </div>
    </div>
  );
}

// --- tiny bar chart with pure CSS ---
function SimpleBar({data}){
  const max = Math.max(1, ...data.map(d=>d.value));
  return (
    <div style={{display:"grid", gap:8}}>
      {data.map((d,i)=>(
        <div key={i} style={{display:"grid", gridTemplateColumns:"140px 1fr 48px", alignItems:"center", gap:8}}>
          <div style={{fontSize:13, color:"#0f172a", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap"}}>{d.name}</div>
          <div style={{background:"#e2e8f0", height:10, borderRadius:999}}>
            <div style={{width:`${(d.value/max)*100}%`, height:"100%", background:"#0ea5e9", borderRadius:999}} />
          </div>
          <div style={{fontSize:12, color:"#334155", textAlign:"right"}}>{d.value}</div>
        </div>
      ))}
      {!data.length && <div style={{fontSize:13, color:"#64748b"}}>Veri yok.</div>}
    </div>
  );
}

const styles = {
  page:{minHeight:"100vh", background:"#f8fafc", padding:"18px"},
  container:{maxWidth:1100, margin:"0 auto", display:"grid", gap:14},
  header:{display:"flex", justifyContent:"space-between", alignItems:"center", gap:12, flexWrap:"wrap"},
  title:{fontSize:28, margin:0, fontWeight:800, color:"#0f172a"},
  subtitle:{fontSize:13, color:"#64748b", marginTop:4},
  actions:{display:"flex", gap:8, alignItems:"center"},
  fileLabel:{display:"inline-flex"},
  btn:{padding:"8px 12px", borderRadius:10, border:"1px solid #0f172a", background:"#0f172a", color:"white", cursor:"pointer", fontSize:13},
  btnSecondary:{padding:"8px 12px", borderRadius:10, border:"1px solid #cbd5e1", background:"white", cursor:"pointer", fontSize:13},
  banner:{padding:"10px 12px", borderRadius:12, border:"1px solid transparent", display:"grid", gap:4},
  bannerCritical:{background:"#fef2f2", borderColor:"#fecaca"},
  bannerWarn:{background:"#fffbeb", borderColor:"#fde68a"},
  bannerOk:{background:"#ecfdf5", borderColor:"#a7f3d0"},
  kpis:{display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))", gap:10},
  kpiCard:{background:"white", border:"1px solid #e2e8f0", borderRadius:14, padding:"12px"},
  kpiLabel:{fontSize:12, color:"#64748b"},
  kpiValue:{fontSize:22, fontWeight:800, color:"#0f172a", marginTop:4},
  grid2:{display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(320px,1fr))", gap:10},
  card:{background:"white", border:"1px solid #e2e8f0", borderRadius:14, padding:"12px"},
  cardTitle:{fontSize:15, fontWeight:700, marginBottom:8},
  cardDashed:{background:"white", border:"2px dashed #cbd5e1", borderRadius:14, padding:"18px"},
  rowBetween:{display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, flexWrap:"wrap"},
  filters:{display:"flex", gap:6, alignItems:"center", flexWrap:"wrap"},
  filterBtn:{padding:"6px 10px", fontSize:12, borderRadius:999, border:"1px solid #cbd5e1", background:"white", cursor:"pointer"},
  filterBtnActive:{padding:"6px 10px", fontSize:12, borderRadius:999, border:"1px solid #0f172a", background:"#0f172a", color:"white", cursor:"pointer"},
  search:{padding:"6px 10px", fontSize:12, borderRadius:8, border:"1px solid #cbd5e1"},
  tableWrap:{overflow:"auto", maxHeight:420, border:"1px solid #e2e8f0", borderRadius:10},
  table:{width:"100%", borderCollapse:"collapse", fontSize:12},
  th:{position:"sticky", top:0, background:"#f1f5f9", textAlign:"left", padding:"8px", borderBottom:"1px solid #e2e8f0"},
  td:{padding:"8px", borderBottom:"1px solid #f1f5f9", whiteSpace:"nowrap"},
  footer:{fontSize:11, color:"#94a3b8", textAlign:"center", paddingTop:6},
};
