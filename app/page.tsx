/* eslint-disable @typescript-eslint/no-explicit-any */
'use client'
import { useState, useRef, useEffect, useCallback } from 'react'
import { createClient } from '@supabase/supabase-js'

const SAMPLE = "MA0416900\tAlu Souss\tAgadir\nMA0435300\tBatifer\tMohammédia\nMA0475300\tCasa Fournitures Industrielles et Quincaillerie\tCasablanca\nMA0476600\tChantiers & Ateliers du Maroc\tCasablanca\nMA0496401\tComptoir Métallurgique Marocain\tCasablanca\nMA0556700\tFénie Brossette\tMediouna\nMA0581600\tGrillages Marocains - Griflex\tCasablanca\nMA0583900\tManufacture Marocaine des Ressorts Guillotte\tCasablanca\nMA0610900\tAluminium du Maroc\tTanger\nMA0646300\tMaghreb Steel\tTit Mellil\nMA0831900\tSociété Nationale de Siderurgie\tNador\nMA1156000\tPeinture Exportation Importation Marocaine\tMohammédia\nMA1183300\tForges Industrielles du Maroc\tMeknès\nMA1730500\tMaroc Fer\tDar Bouazza\nMA2105207\tEntreprise de Peinture et de Sofeisation\tMohammédia"

const BATCH_SIZE = 5 // parallel requests per wave

interface Result {
  code: string; name: string; city: string
  statut: string; categorie: string; site_web: string | null
  confiance: number; raison_statut: string; raison_categorie: string
  sources_consultees: string[]
}

export default function Home() {
  const [anthropicKey, setAnthropicKey] = useState('')
  const [supabaseUrl, setSupabaseUrl] = useState('')
  const [supabaseKey, setSupabaseKey] = useState('')
  const [raw, setRaw] = useState('')
  const [results, setResults] = useState<Result[]>([])
  const [logs, setLogs] = useState<string[]>(['[ AGENT ] Prêt. Entrez vos clés et lancez.'])
  const [running, setRunning] = useState(false)
  const [paused, setPaused] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0, wave: 0, totalWaves: 0 })
  const [filter, setFilter] = useState('all')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [dbConnected, setDbConnected] = useState(false)
  const [tab, setTab] = useState<'config'|'results'>('config')
  const pauseRef = useRef(false)
  const stopRef = useRef(false)
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight }, [logs])
  const addLog = useCallback((m: string) => setLogs(p => [...p, m]), [])
  const addLogs = useCallback((ms: string[]) => setLogs(p => [...p, ...ms]), [])

  const parse = (s: string) => s.split('\n').filter(l => l.trim()).map(l => {
    const [code, name, city] = l.split('\t')
    return { code: code?.trim() || '', name: name?.trim() || '', city: city?.trim() || '' }
  }).filter(c => c.name)

  const testDb = async () => {
    if (!supabaseUrl || !supabaseKey) return
    try {
      const sb = createClient(supabaseUrl, supabaseKey)
      const { error } = await sb.from('classifications').select('code').limit(1)
      if (!error) { setDbConnected(true); addLog('✅ Supabase connecté') }
      else addLog(`❌ Supabase: ${error.message}`)
    } catch (e: any) { addLog(`❌ Supabase: ${e.message}`) }
  }

  const start = async () => {
    if (!anthropicKey.trim()) { addLog('❌ Clé Anthropic manquante'); return }
    const companies = parse(raw)
    if (!companies.length) { addLog('❌ Aucune donnée'); return }

    setResults([]); setLogs([])
    stopRef.current = false; pauseRef.current = false
    setRunning(true); setPaused(false)
    setTab('results')

    const totalWaves = Math.ceil(companies.length / BATCH_SIZE)
    setProgress({ done: 0, total: companies.length, wave: 0, totalWaves })
    addLog(`🚀 Agent démarré — ${companies.length} entreprises — ${BATCH_SIZE} en parallèle — ${totalWaves} vagues`)

    for (let w = 0; w < totalWaves; w++) {
      if (stopRef.current) break
      while (pauseRef.current) await sleep(300)

      const batch = companies.slice(w * BATCH_SIZE, (w + 1) * BATCH_SIZE)
      setProgress(p => ({ ...p, wave: w + 1 }))
      addLog(`\n⚡ Vague ${w + 1}/${totalWaves} — ${batch.map(c => c.name).join(', ')}`)

      try {
        const res = await fetch('/api/classify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companies: batch,
            anthropicKey,
            supabaseUrl,
            supabaseKey,
            concurrency: BATCH_SIZE
          })
        })
        const data = await res.json()
        if (data.logs) addLogs(data.logs)
        if (data.results) setResults(p => [...p, ...data.results])
        setProgress(p => ({ ...p, done: Math.min(p.done + batch.length, companies.length) }))
      } catch (e: any) {
        addLog(`❌ Vague ${w + 1} error: ${e.message}`)
      }

      // Small delay between waves to respect rate limits
      if (w < totalWaves - 1) await sleep(1000)
    }

    setRunning(false)
    addLog(`\n✅ Terminé`)
  }

  const togglePause = () => { pauseRef.current = !pauseRef.current; setPaused(pauseRef.current); addLog(pauseRef.current ? '⏸ Pause après vague en cours...' : '▶ Reprise') }
  const stop = () => { stopRef.current = true; pauseRef.current = false; setPaused(false); addLog('⏹ Arrêt après vague en cours...') }

  const exportCSV = () => {
    const h = ['Code','Nom','Ville','Statut','Categorie','Site Web','Confiance','Raison Statut','Raison Categorie','Sources']
    const rows = results.map(r => [
      r.code, `"${r.name}"`, r.city, r.statut, `"${r.categorie}"`,
      r.site_web || '', Math.round(r.confiance * 100) + '%',
      `"${(r.raison_statut||'').replace(/"/g,'""')}"`,
      `"${(r.raison_categorie||'').replace(/"/g,'""')}"`,
      `"${(r.sources_consultees||[]).join(', ')}"`
    ].join(','))
    const blob = new Blob([[h.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'classification.csv'; a.click()
  }

  const exportJSON = () => {
    const blob = new Blob([JSON.stringify(results, null, 2)], { type: 'application/json' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'classification.json'; a.click()
  }

  const pct = progress.total ? Math.round(progress.done / progress.total * 100) : 0
  const fab = results.filter(r => r.statut === 'FABRICANT').length
  const nonFab = results.filter(r => r.statut === 'NON-FABRICANT').length
  const filtered = filter === 'all' ? results : results.filter(r => r.statut === filter)

  const A = '#00e5a0'; const P = '#a78bfa'; const O = '#ff6b35'; const Y = '#ffd166'
  const c = (o: number) => `rgba(255,255,255,${o})`
  const sc = (s: string) => s === 'FABRICANT' ? A : s === 'NON-FABRICANT' ? O : Y
  const card = { background: c(.03), border: `1px solid ${c(.08)}`, borderRadius: 12, padding: 20 }
  const inp = { width: '100%', background: c(.05), border: `1px solid ${c(.1)}`, borderRadius: 8, padding: '9px 12px', color: 'white', fontFamily: 'monospace', fontSize: 12, outline: 'none', boxSizing: 'border-box' as const }
  const lbl = { display: 'block', fontSize: 10, fontFamily: 'monospace', color: c(.3), marginBottom: 6, textTransform: 'uppercase' as const, letterSpacing: '0.08em' }

  return (
    <div style={{ minHeight: '100vh', background: '#09090f', color: 'white', fontFamily: 'system-ui,sans-serif' }}>
      <div style={{ position: 'fixed', inset: 0, pointerEvents: 'none', backgroundImage: 'linear-gradient(rgba(0,229,160,.04) 1px,transparent 1px),linear-gradient(90deg,rgba(0,229,160,.04) 1px,transparent 1px)', backgroundSize: '40px 40px' }} />

      <div style={{ position: 'relative', zIndex: 10, maxWidth: 1300, margin: '0 auto', padding: 24 }}>

        {/* HEADER */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24, paddingBottom: 20, borderBottom: `1px solid ${c(.08)}` }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 900, background: `linear-gradient(135deg,${A},${P})`, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
              🤖 Agent IA — Classification Entreprises Maroc
            </h1>
            <p style={{ margin: '4px 0 0', fontSize: 11, fontFamily: 'monospace', color: c(.3), textTransform: 'uppercase', letterSpacing: '0.1em' }}>
              Claude Web Search · {BATCH_SIZE} parallèles · Supabase · Vercel
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {dbConnected && <span style={{ fontSize: 11, fontFamily: 'monospace', color: A }}>💾 DB connectée</span>}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 14px', borderRadius: 8, border: `1px solid ${running ? 'rgba(0,229,160,.4)' : c(.1)}`, fontSize: 11, fontFamily: 'monospace', color: running ? A : c(.3) }}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: running ? A : c(.2), display: 'inline-block', animation: running ? 'pulse 1.5s infinite' : 'none' }} />
              {running ? (paused ? 'EN PAUSE' : `VAGUE ${progress.wave}/${progress.totalWaves}`) : 'EN ATTENTE'}
            </div>
          </div>
        </div>

        {/* TABS */}
        <div style={{ display: 'flex', gap: 2, marginBottom: 20, background: c(.03), borderRadius: 10, padding: 4, width: 'fit-content', border: `1px solid ${c(.08)}` }}>
          {[['config','⚙ Config'],['results','📊 Résultats']].map(([t,l]) => (
            <button key={t} onClick={() => setTab(t as any)}
              style={{ padding: '7px 20px', borderRadius: 8, border: 'none', background: tab === t ? A : 'transparent', color: tab === t ? '#000' : c(.5), fontWeight: tab === t ? 700 : 400, fontSize: 13, cursor: 'pointer', transition: 'all .2s' }}>
              {l}
            </button>
          ))}
        </div>

        {/* CONFIG TAB */}
        {tab === 'config' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 20 }}>

            {/* API Keys */}
            <div style={card}>
              <p style={{ margin: '0 0 16px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.12em', color: c(.3) }}>Clés API</p>
              <div style={{ marginBottom: 12 }}>
                <label style={lbl}>Clé Anthropic</label>
                <input type="password" value={anthropicKey} onChange={e => setAnthropicKey(e.target.value)} placeholder="sk-ant-api03-..." style={inp} />
              </div>
              <div style={{ marginBottom: 12 }}>
                <label style={lbl}>Supabase URL</label>
                <input type="text" value={supabaseUrl} onChange={e => setSupabaseUrl(e.target.value)} placeholder="https://xxx.supabase.co" style={inp} />
              </div>
              <div style={{ marginBottom: 12 }}>
                <label style={lbl}>Supabase Anon Key</label>
                <input type="password" value={supabaseKey} onChange={e => setSupabaseKey(e.target.value)} placeholder="eyJhbGciOi..." style={inp} />
              </div>
              <button onClick={testDb} style={{ padding: '8px 16px', background: 'rgba(0,229,160,.1)', border: `1px solid rgba(0,229,160,.3)`, borderRadius: 8, color: A, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                🔌 Tester connexion DB
              </button>
              <div style={{ marginTop: 14, padding: '10px 12px', background: 'rgba(0,229,160,.04)', border: `1px solid rgba(0,229,160,.1)`, borderRadius: 8, fontSize: 11, fontFamily: 'monospace', color: c(.4), lineHeight: 1.7 }}>
                ⚡ {BATCH_SIZE} entreprises en parallèle<br />
                💰 ~$4 pour 1000 entreprises<br />
                💾 Sauvegarde auto Supabase<br />
                🚀 Deployable sur Vercel
              </div>
            </div>

            {/* Data input */}
            <div style={card}>
              <p style={{ margin: '0 0 16px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.12em', color: c(.3) }}>Données Entreprises</p>
              <label style={lbl}>TSV — Copie depuis Excel (3 colonnes: code, nom, ville)</label>
              <textarea value={raw} onChange={e => setRaw(e.target.value)} rows={10}
                placeholder={"MA0646300\tMaghreb Steel\tTit Mellil\nMA0610900\tAluminium du Maroc\tTanger"}
                style={{ ...inp, resize: 'vertical', lineHeight: 1.6 }} />
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button onClick={() => setRaw(SAMPLE)} style={{ padding: '7px 14px', background: c(.05), border: `1px solid ${c(.1)}`, borderRadius: 8, color: c(.6), fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                  📂 Données exemple
                </button>
                {raw && <span style={{ alignSelf: 'center', fontSize: 11, fontFamily: 'monospace', color: c(.3) }}>{parse(raw).length} entreprises</span>}
              </div>
            </div>
          </div>
        )}

        {/* CONTROLS — always visible */}
        <div style={{ display: 'flex', gap: 10, marginBottom: 20, flexWrap: 'wrap', alignItems: 'center' }}>
          <button onClick={start} disabled={running}
            style={{ padding: '11px 24px', background: running ? c(.1) : A, color: running ? c(.4) : '#000', border: 'none', borderRadius: 8, fontWeight: 900, fontSize: 14, cursor: running ? 'not-allowed' : 'pointer', transition: 'all .2s' }}>
            ▶ Lancer l&apos;Agent
          </button>
          <button onClick={togglePause} disabled={!running}
            style={{ padding: '11px 20px', background: c(.05), border: `1px solid ${c(.1)}`, borderRadius: 8, color: 'white', fontWeight: 700, fontSize: 13, cursor: !running ? 'not-allowed' : 'pointer', opacity: !running ? .4 : 1 }}>
            {paused ? '▶ Reprendre' : '⏸ Pause'}
          </button>
          <button onClick={stop} disabled={!running}
            style={{ padding: '11px 20px', background: 'rgba(255,80,50,.1)', border: `1px solid rgba(255,80,50,.3)`, borderRadius: 8, color: O, fontWeight: 700, fontSize: 13, cursor: !running ? 'not-allowed' : 'pointer', opacity: !running ? .4 : 1 }}>
            ⏹ Arrêter
          </button>
          {running && (
            <span style={{ fontSize: 11, fontFamily: 'monospace', color: c(.4), marginLeft: 8 }}>
              {progress.done}/{progress.total} entreprises · vague {progress.wave}/{progress.totalWaves}
            </span>
          )}
        </div>

        {/* STATS */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 12, marginBottom: 14 }}>
          {[
            { l: 'Total', v: progress.total || results.length, col: 'white' },
            { l: 'Traités', v: results.length, col: P },
            { l: 'Fabricants', v: fab, col: A },
            { l: 'Non-Fab', v: nonFab, col: O },
            { l: 'Sites trouvés', v: results.filter(r => r.site_web).length, col: Y },
          ].map(s => (
            <div key={s.l} style={{ ...card, padding: '14px 16px', textAlign: 'center' }}>
              <div style={{ fontSize: 28, fontWeight: 900, fontFamily: 'monospace', color: s.col, lineHeight: 1 }}>{s.v}</div>
              <div style={{ fontSize: 10, color: c(.25), textTransform: 'uppercase', letterSpacing: '0.1em', marginTop: 4 }}>{s.l}</div>
            </div>
          ))}
        </div>

        {/* PROGRESS */}
        <div style={{ ...card, padding: '11px 18px', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 14 }}>
          <span style={{ fontSize: 10, fontFamily: 'monospace', color: c(.25), textTransform: 'uppercase', letterSpacing: '0.1em', whiteSpace: 'nowrap' }}>
            {running ? `Vague ${progress.wave}/${progress.totalWaves}` : 'Progression'}
          </span>
          <div style={{ flex: 1, height: 4, background: c(.08), borderRadius: 2, overflow: 'hidden' }}>
            <div style={{ height: '100%', background: `linear-gradient(90deg,${A},${P})`, borderRadius: 2, width: pct + '%', transition: 'width .4s' }} />
          </div>
          <span style={{ fontSize: 14, fontWeight: 900, fontFamily: 'monospace', color: A, minWidth: 40, textAlign: 'right' }}>{pct}%</span>
        </div>

        {/* LOGS */}
        <div ref={logRef} style={{ background: 'rgba(0,0,0,.4)', border: `1px solid ${c(.08)}`, borderRadius: 10, padding: 14, height: 150, overflowY: 'auto', fontFamily: 'monospace', fontSize: 11, lineHeight: 1.8, marginBottom: 16 }}>
          {logs.map((l, i) => (
            <div key={i} style={{ color: l.includes('❌') ? O : l.includes('✅') || l.includes('✓') ? A : l.includes('⚠') ? Y : l.includes('🚀') || l.includes('⚡') || l.includes('▶') ? P : c(.35) }}>{l}</div>
          ))}
        </div>

        {/* RESULTS TABLE */}
        <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '13px 18px', borderBottom: `1px solid ${c(.08)}`, flexWrap: 'wrap', gap: 10 }}>
            <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.12em', color: c(.3) }}>Résultats</span>
            <div style={{ display: 'flex', gap: 6 }}>
              {[['all','Tous'],['FABRICANT','🏭 Fabricants'],['NON-FABRICANT','🛒 Non-Fab']].map(([f,l]) => (
                <button key={f} onClick={() => setFilter(f)}
                  style={{ padding: '4px 12px', borderRadius: 20, fontSize: 11, fontFamily: 'monospace', cursor: 'pointer', border: `1px solid ${filter === f ? A : c(.1)}`, background: filter === f ? A : 'transparent', color: filter === f ? '#000' : c(.4), fontWeight: filter === f ? 700 : 400, transition: 'all .2s' }}>
                  {l}
                </button>
              ))}
            </div>
          </div>

          <div style={{ overflowX: 'auto', maxHeight: 550, overflowY: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 10, background: '#0f0f18' }}>
                <tr style={{ borderBottom: `1px solid ${c(.08)}` }}>
                  {['#','Code','Nom','Ville','Statut','Catégorie','Site Web','Conf.',''].map((h,i) => (
                    <th key={i} style={{ padding: '10px 14px', textAlign: 'left', fontSize: 10, fontFamily: 'monospace', textTransform: 'uppercase', letterSpacing: '0.08em', color: c(.25), whiteSpace: 'nowrap' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 && (
                  <tr><td colSpan={9} style={{ padding: '48px 20px', textAlign: 'center', color: c(.15), fontFamily: 'monospace' }}>
                    Les résultats apparaîtront ici en temps réel ⚡
                  </td></tr>
                )}
                {filtered.map((r, i) => {
                  const rowKey = `${r.code}-${i}`
                  const isExp = expanded === rowKey
                  return [
                    <tr key={rowKey} style={{ borderBottom: `1px solid ${c(.04)}`, cursor: 'pointer' }} onClick={() => setExpanded(isExp ? null : rowKey)}>
                      <td style={{ padding: '10px 14px', color: c(.25), fontFamily: 'monospace', fontSize: 11 }}>{results.indexOf(r) + 1}</td>
                      <td style={{ padding: '10px 14px', fontFamily: 'monospace', fontSize: 10, color: c(.3) }}>{r.code}</td>
                      <td style={{ padding: '10px 14px', fontWeight: 600 }}>{r.name}</td>
                      <td style={{ padding: '10px 14px', color: c(.45), fontSize: 11 }}>{r.city}</td>
                      <td style={{ padding: '10px 14px' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 10px', borderRadius: 20, fontSize: 10, fontFamily: 'monospace', fontWeight: 700, whiteSpace: 'nowrap', background: `${sc(r.statut)}18`, color: sc(r.statut), border: `1px solid ${sc(r.statut)}44` }}>
                          {r.statut === 'FABRICANT' ? '🏭' : r.statut === 'NON-FABRICANT' ? '🛒' : '❓'} {r.statut}
                        </span>
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <span style={{ padding: '2px 8px', borderRadius: 4, fontSize: 10, fontFamily: 'monospace', background: 'rgba(124,77,255,.1)', color: P, border: '1px solid rgba(124,77,255,.2)', whiteSpace: 'nowrap' }}>{r.categorie}</span>
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        {r.site_web
                          ? <a href={r.site_web.startsWith('http') ? r.site_web : 'https://' + r.site_web} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}
                              style={{ color: A, fontSize: 11, fontFamily: 'monospace', textDecoration: 'none' }}>
                              🔗 {r.site_web.replace(/^https?:\/\//, '').split('/')[0]}
                            </a>
                          : <span style={{ color: c(.2), fontSize: 10 }}>—</span>}
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <div style={{ width: 40, height: 3, background: c(.08), borderRadius: 2, overflow: 'hidden' }}>
                            <div style={{ height: '100%', background: r.confiance >= .85 ? A : r.confiance >= .65 ? Y : O, width: (r.confiance * 100) + '%' }} />
                          </div>
                          <span style={{ fontFamily: 'monospace', fontSize: 10, color: c(.35) }}>{Math.round(r.confiance * 100)}%</span>
                        </div>
                      </td>
                      <td style={{ padding: '10px 14px', color: c(.25), fontSize: 14 }}>{isExp ? '▲' : '▼'}</td>
                    </tr>,
                    isExp && (
                      <tr key={`${rowKey}-exp`} style={{ background: 'rgba(0,0,0,.3)' }}>
                        <td colSpan={9} style={{ padding: '16px 20px' }}>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                            <div>
                              <p style={{ margin: '0 0 8px', fontSize: 10, fontFamily: 'monospace', color: A, textTransform: 'uppercase', letterSpacing: '0.1em' }}>🏭 Pourquoi {r.statut} ?</p>
                              <p style={{ margin: 0, fontSize: 12, color: c(.7), lineHeight: 1.7 }}>{r.raison_statut || '—'}</p>
                            </div>
                            <div>
                              <p style={{ margin: '0 0 8px', fontSize: 10, fontFamily: 'monospace', color: P, textTransform: 'uppercase', letterSpacing: '0.1em' }}>📦 Pourquoi &quot;{r.categorie}&quot; ?</p>
                              <p style={{ margin: 0, fontSize: 12, color: c(.7), lineHeight: 1.7 }}>{r.raison_categorie || '—'}</p>
                            </div>
                            {r.sources_consultees?.length > 0 && (
                              <div style={{ gridColumn: '1/-1' }}>
                                <p style={{ margin: '0 0 8px', fontSize: 10, fontFamily: 'monospace', color: Y, textTransform: 'uppercase', letterSpacing: '0.1em' }}>🔍 Sources</p>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                  {r.sources_consultees.map((s, si) => (
                                    <span key={si} style={{ padding: '2px 8px', background: c(.05), border: `1px solid ${c(.1)}`, borderRadius: 4, fontSize: 10, fontFamily: 'monospace', color: c(.5) }}>{s}</span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  ].filter(Boolean)
                })}
              </tbody>
            </table>
          </div>

          <div style={{ padding: '13px 18px', borderTop: `1px solid ${c(.08)}`, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {[{ l: '⬇ Export CSV', fn: exportCSV }, { l: '⬇ Export JSON', fn: exportJSON }].map(b => (
              <button key={b.l} onClick={b.fn} disabled={!results.length}
                style={{ padding: '8px 16px', background: c(.05), border: `1px solid ${c(.1)}`, borderRadius: 8, color: 'white', fontSize: 12, fontWeight: 700, cursor: results.length ? 'pointer' : 'not-allowed', opacity: results.length ? 1 : .4 }}>
                {b.l}
              </button>
            ))}
            <span style={{ marginLeft: 'auto', fontSize: 11, fontFamily: 'monospace', color: c(.25) }}>
              {results.length > 0 ? `${results.length} résultats · ${fab} fabricants · ${nonFab} non-fab · ${results.filter(r => r.site_web).length} sites` : 'Aucune donnée'}
            </span>
          </div>
        </div>

      </div>
      <style>{`@keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}`}</style>
    </div>
  )
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)) }
