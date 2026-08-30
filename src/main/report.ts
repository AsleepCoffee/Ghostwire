import type { Activity, Board, EntityEdge, EntityNode, Evidence, Note, Persona, PersonaAccount, Project } from '../shared/types'

/** EXIF/metadata summary attached to each image exhibit for the report. */
export interface ReportExif {
  gps?: { lat: number; lng: number }
  make?: string
  model?: string
  software?: string
  dateTime?: string
  fileSize?: number
  all?: Record<string, string>
}

/** Everything needed to render a self-contained case report. */
export interface ReportData {
  project: Project
  evidence: (Evidence & { dataUri: string | null; exif?: ReportExif })[]
  notes: Note[]
  activity: Activity[]
  personas: Persona[]
  graphs: { board: Board; entities: EntityNode[]; edges: EntityEdge[] }[]
  /** GhostWire logo as a data URI for the report header. */
  logo?: string
  /** Include GhostWire branding (logo, name, footer). Default true. */
  branded?: boolean
  /** "Prepared by" — analyst/investigator on the cover. */
  analyst?: string
  /** Organisation / agency on the cover. */
  org?: string
  /** Confidentiality marking shown on the cover and page headers. */
  classification?: string
}

/** A stable-ish case reference for the cover, e.g. GW-1A2B3C4D-20260627. */
function reportRef(p: Project): string {
  const d = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  const ymd = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`
  return `GW-${String(p.id).replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase()}-${ymd}`
}

/** Auto executive summary sentences from the case data. */
function execSummaryText(d: ReportData): string {
  const p = d.project
  const entities = d.graphs.reduce((s, g) => s + g.entities.length, 0)
  const geo = d.evidence.filter((e) => evidenceGeo(e)).length
  const bits: string[] = []
  bits.push(
    `This report documents the findings of an open-source intelligence (OSINT) investigation${
      p.subject ? ` into ${p.subject}` : ''
    }, designated case reference ${reportRef(p)}.`
  )
  if (p.objectives) bits.push(`The investigation set out to: ${p.objectives.replace(/\s+/g, ' ').trim()}`)
  bits.push(
    `It collected ${d.evidence.length} exhibit${d.evidence.length === 1 ? '' : 's'}` +
      (entities ? `, mapped ${entities} entit${entities === 1 ? 'y' : 'ies'} across ${d.graphs.length} link chart${d.graphs.length === 1 ? '' : 's'}` : '') +
      (geo ? `, and geolocated ${geo} item${geo === 1 ? '' : 's'}` : '') +
      `. Every exhibit was hashed (SHA-256) at capture to support integrity verification.`
  )
  return bits.join(' ')
}

const SCOPE_TEXT =
  'This assessment relied solely on passive, open-source and publicly available information (OSINT). No intrusive techniques, authentication bypass, or access to non-public systems was performed. Sources include public records, certificate transparency logs, DNS and WHOIS data, social media, search engines and web archives. Findings reflect information available at the time of collection and should be corroborated before any action is taken.'

const DISCLAIMER_TEXT =
  'Open-source information can be incomplete, outdated, deliberately falsified, or attributed to the wrong individual. Identifiers (names, usernames, photos) may be shared by unrelated parties. Nothing in this report should be treated as definitive proof; it is intended as investigative lead material. The author accepts no liability for decisions made on the basis of this document. Handle in accordance with its confidentiality marking.'

/** Cover metadata rows shared by every format: label/value pairs. */
function coverRows(d: ReportData): [string, string][] {
  const p = d.project
  const rows: [string, string][] = []
  if (p.subject) rows.push(['Subject', p.subject])
  rows.push(['Case type', p.type])
  rows.push(['Status', p.status])
  rows.push(['Case reference', reportRef(p)])
  rows.push(['Classification', (d.classification || 'CONFIDENTIAL').toUpperCase()])
  if (d.analyst) rows.push(['Prepared by', d.analyst])
  if (d.org) rows.push(['Organisation', d.org])
  rows.push(['Opened', fmt(p.createdAt)])
  rows.push(['Report generated', fmtFull(new Date())])
  return rows
}

/** Best location for an exhibit: a pinned location wins, else raw EXIF GPS. */
function evidenceGeo(e: ReportData['evidence'][number]): { lat: number; lng: number; label: string } | null {
  if (e.geoLat != null && e.geoLng != null) return { lat: e.geoLat, lng: e.geoLng, label: e.geoLabel || e.title || 'Exhibit' }
  if (e.exif?.gps) return { lat: e.exif.gps.lat, lng: e.exif.gps.lng, label: e.title || 'Exhibit' }
  return null
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Day Month Year, 24h HH:MM — e.g. "24 Jun 2026, 14:32". */
function fmt(ts: number | string | Date): string {
  const d = ts instanceof Date ? ts : new Date(ts)
  if (isNaN(d.getTime())) return ''
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** Full timestamp with seconds + UTC offset — used for the chain-of-custody record. */
function fmtFull(ts: number | string | Date): string {
  const d = ts instanceof Date ? ts : new Date(ts)
  if (isNaN(d.getTime())) return ''
  const p = (n: number): string => String(n).padStart(2, '0')
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const tz = `UTC${sign}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} (${tz})`
}

function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

/** Camera / capture metadata line for an exhibit (from EXIF). */
function evidenceCamera(e: ReportData['evidence'][number]): string {
  const x = e.exif
  if (!x) return ''
  const bits: string[] = []
  const cam = [x.make, x.model].filter(Boolean).join(' ').trim()
  if (cam) bits.push(`📷 ${esc(cam)}`)
  if (x.dateTime) bits.push(`🕑 ${esc(x.dateTime)}`)
  if (x.software) bits.push(`🛠 ${esc(x.software)}`)
  if (x.fileSize) bits.push(`${(x.fileSize / 1024).toFixed(0)} KB`)
  return bits.length ? `<div class="exif">${bits.join(' · ')}</div>` : ''
}

/** Location line + map link for an exhibit (pinned location or EXIF GPS). */
function evidenceLocation(e: ReportData['evidence'][number]): string {
  const g = evidenceGeo(e)
  if (!g) return ''
  const pinned = e.geoLat != null && e.geoLng != null
  return `<div class="evgeo">📍 ${esc(g.label)} <span class="muted">(${g.lat.toFixed(5)}, ${g.lng.toFixed(5)}${pinned ? ', pinned' : ', EXIF'})</span></div>`
}

const kindLabel: Record<string, string> = {
  screenshot: 'Screenshot', image: 'Image', file: 'File', document: 'Document'
}

/** Forensic sidecar artifacts (MHTML archive, manifest) with their hashes. */
function evidenceArtifacts(e: ReportData['evidence'][number]): string {
  const a = e.artifacts ?? []
  if (!a.length) return ''
  return `<div class="arts"><div class="artlabel">Forensic artifacts</div>${a
    .map(
      (x) =>
        `<div class="art"><span>${esc(x.name)}</span> <span class="muted">${(x.bytes / 1024).toFixed(1)} KB</span><br><code class="mono">${esc(x.sha256)}</code></div>`
    )
    .join('')}</div>`
}

/** Entity type → colour (mirrors the in-app palette) for the report's chart. */
const COLORS: Record<string, string> = {
  person: '#60a5fa', username: '#a78bfa', email: '#f472b6', phone: '#34d399', domain: '#22d3ee',
  ip: '#fbbf24', organization: '#fb923c', location: '#4ade80', social: '#818cf8', image: '#e879f9',
  document: '#94a3b8', wallet: '#facc15', custom: '#cbd5e1'
}
const colorOf = (t: string): string => COLORS[t] ?? '#cbd5e1'

/** Render a board as a static SVG link chart using stored node positions.
 *  Styled to match the in-app graph: dark rounded cards, type-coloured border,
 *  and the node's thumbnail (when present, already inlined as a data URI). */
function graphSvg(entities: EntityNode[], edges: EntityEdge[], idx?: number): string {
  if (entities.length === 0) return '<p class="muted">No entities on this chart.</p>'
  const NW = 210
  const NH = 60
  const pad = 44
  const xs = entities.map((e) => e.x)
  const ys = entities.map((e) => e.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  const W = Math.max(...xs) + NW - minX + pad * 2
  const H = Math.max(...ys) + NH - minY + pad * 2
  const pos = new Map(entities.map((e) => [e.id, { x: e.x - minX + pad, y: e.y - minY + pad }]))

  const lines = edges
    .map((ed) => {
      const a = pos.get(ed.source)
      const b = pos.get(ed.target)
      if (!a || !b) return ''
      const x1 = a.x + NW / 2, y1 = a.y + NH / 2, x2 = b.x + NW / 2, y2 = b.y + NH / 2
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#3a4661" stroke-width="2"/>${
        ed.label ? `<rect x="${mx - ed.label.length * 3.2 - 4}" y="${my - 12}" width="${ed.label.length * 6.4 + 8}" height="16" rx="8" fill="#0b1120"/><text x="${mx}" y="${my}" class="edgelbl">${esc(ed.label)}</text>` : ''
      }`
    })
    .join('')

  const clips = entities
    .map((e, i) => (e.props?.image ? `<clipPath id="gc${idx ?? ''}${i}"><rect x="${pos.get(e.id)!.x + 12}" y="${pos.get(e.id)!.y + 12}" width="36" height="36" rx="9"/></clipPath>` : ''))
    .join('')

  const boxes = entities
    .map((e, i) => {
      const pt = pos.get(e.id)!
      const c = colorOf(e.type)
      const img = e.props?.image as string | undefined
      const tx = img ? pt.x + 58 : pt.x + 16
      const maxChars = img ? 18 : 24
      const label = e.label.length > maxChars ? e.label.slice(0, maxChars - 1) + '…' : e.label
      return `<g>
        <rect x="${pt.x}" y="${pt.y}" width="${NW}" height="${NH}" rx="14" fill="#0e1729" stroke="${c}" stroke-width="2"/>
        ${img ? `<image href="${img}" x="${pt.x + 12}" y="${pt.y + 12}" width="36" height="36" preserveAspectRatio="xMidYMid slice" clip-path="url(#gc${idx ?? ''}${i})"/>` : ''}
        <text x="${tx}" y="${pt.y + 25}" class="ntype" fill="${c}">${esc(e.type.toUpperCase())}</text>
        <text x="${tx}" y="${pt.y + 43}" class="nlbl">${esc(label)}</text>
      </g>`
    })
    .join('')

  const svgStyle = `
      .edgelbl{ font:600 10px ui-sans-serif,system-ui,sans-serif; fill:#cbd5e1; text-anchor:middle; }
      .ntype{ font:bold 9px ui-sans-serif,system-ui,sans-serif; letter-spacing:.6px; }
      .nlbl{ font:600 13px ui-sans-serif,system-ui,sans-serif; fill:#e6edf6; }`

  if (idx === undefined) {
    return `<svg viewBox="0 0 ${W} ${H}" class="chart" preserveAspectRatio="xMidYMid meet" style="width:100%;max-width:${Math.max(W, 420)}px;display:block;margin:0 auto">
    <defs>${clips}</defs>
    <style>${svgStyle}</style>
    ${lines}${boxes}
  </svg>`
  }

  return `<div class="graphwrap" id="gw${idx}" data-cw="${W}" data-ch="${H}">
  <div class="graph-ctrls">
    <button class="gc-btn" onclick="graphZoom('gw${idx}',1.25)" title="Zoom in">+</button>
    <button class="gc-btn" onclick="graphZoom('gw${idx}',0.8)" title="Zoom out">−</button>
    <button class="gc-btn" onclick="graphReset('gw${idx}')" title="Fit to view">⊡</button>
  </div>
  <svg class="chart" width="100%" height="520" xmlns="http://www.w3.org/2000/svg">
    <defs>${clips}</defs>
    <style>${svgStyle}</style>
    <g class="gvp">${lines}${boxes}</g>
  </svg>
</div>`
}

// ============================================================================
//  Section data — shared across every output format.
// ============================================================================

interface Section {
  id: string
  title: string
  count?: number
}

/** Which sections this report actually has, in order, for the table of contents. */
function tocSections(d: ReportData): Section[] {
  const p = d.project
  const out: Section[] = [
    { id: 'overview', title: 'Overview' },
    { id: 'summary', title: 'Executive summary' }
  ]
  if (p.objectives) out.push({ id: 'objectives', title: 'Objectives' })
  out.push({ id: 'scope', title: 'Scope & methodology' })
  if (p.known) out.push({ id: 'background', title: 'Background' })
  if (p.dataPoints?.length) out.push({ id: 'known', title: 'Known information', count: p.dataPoints.length })
  if (d.graphs.length) out.push({ id: 'links', title: 'Link analysis', count: d.graphs.length })
  const geoCount = d.evidence.filter((e) => evidenceGeo(e)).length
  if (geoCount) out.push({ id: 'map', title: 'Location map', count: geoCount })
  out.push({ id: 'evidence', title: 'Evidence', count: d.evidence.length })
  if (d.notes.length) out.push({ id: 'notes', title: 'Notes', count: d.notes.length })
  if (d.personas.length) out.push({ id: 'personas', title: 'Personas', count: d.personas.length })
  if (d.activity.length) out.push({ id: 'timeline', title: 'Activity timeline', count: d.activity.length })
  out.push({ id: 'custody', title: 'Chain of custody', count: d.evidence.length })
  out.push({ id: 'disclaimer', title: 'Limitations & disclaimer' })
  if (d.evidence.length) out.push({ id: 'appendix', title: 'Appendix: Technical details', count: d.evidence.length })
  return out
}

function dataPointsTable(d: ReportData): string {
  const dp = d.project.dataPoints ?? []
  if (!dp.length) return '<p class="muted">No structured data points recorded.</p>'
  return `<table><thead><tr><th>Type</th><th>Value</th><th>Note</th></tr></thead><tbody>${dp
    .map((x) => `<tr class="searchable"><td>${esc(x.type)}</td><td>${esc(x.value)}</td><td>${esc(x.note ?? '')}</td></tr>`)
    .join('')}</tbody></table>`
}

/** Chain-of-custody appendix: one row per exhibit with its integrity hash. */
function custodyTable(d: ReportData): string {
  if (!d.evidence.length) return '<p class="muted">No evidence captured.</p>'
  return `<table class="custody"><thead><tr><th>#</th><th>Exhibit</th><th>Type</th><th>Captured</th><th>Source</th><th>SHA-256</th></tr></thead><tbody>${d.evidence
    .map(
      (e, i) => `<tr class="searchable">
        <td>${i + 1}</td>
        <td>${esc(e.title || 'Untitled')}</td>
        <td>${esc(kindLabel[e.kind] ?? e.kind)}</td>
        <td>${esc(fmtFull(e.capturedAt))}</td>
        <td class="break">${e.sourceUrl ? esc(e.sourceUrl) : '—'}</td>
        <td class="mono break">${e.sha256 ? esc(e.sha256) : '<span class="muted">not hashed</span>'}</td>
      </tr>`
    )
    .join('')}</tbody></table>`
}

// ============================================================================
//  1. Interactive HTML deliverable
// ============================================================================

export function buildHtmlReport(d: ReportData): string {
  const p = d.project
  const toc = tocSections(d)
  const branded = d.branded !== false
  const classification = (d.classification || 'CONFIDENTIAL').toUpperCase()

  // Build per-kind counts for the filter bar.
  const kindCounts = d.evidence.reduce((m, e) => { m[e.kind] = (m[e.kind] || 0) + 1; return m }, {} as Record<string, number>)
  const filterBar = d.evidence.length > 1 ? `<div class="ev-toolbar">
    <div class="ev-filters">
      <button class="ev-filter active" data-kind="">All (${d.evidence.length})</button>
      ${Object.entries(kindCounts).map(([k, n]) => `<button class="ev-filter" data-kind="${esc(k)}">${esc(kindLabel[k] ?? k)}s (${n})</button>`).join('')}
    </div>
    <select class="ev-sort" id="evSort" title="Sort exhibits">
      <option value="date-desc">Newest first</option>
      <option value="date-asc">Oldest first</option>
      <option value="title">Name A–Z</option>
    </select>
  </div>` : ''

  const evidenceHtml = d.evidence.length
    ? filterBar + `<div class="evgrid" id="evGrid">${d.evidence
        .map(
          (e, i) => `<figure class="evcard searchable" id="ev-card-${i + 1}" data-kind="${esc(e.kind)}" data-date="${e.capturedAt}" data-title="${esc((e.title || '').toLowerCase())}">
            ${
              e.dataUri
                ? `<button class="evthumb" data-idx="${i}" data-full="${e.dataUri}" data-cap="${esc(`Exhibit ${i + 1} — ${e.title || e.sourceUrl || ''}`)}" aria-label="Enlarge"><img src="${e.dataUri}" alt=""/></button>`
                : '<div class="evfile">FILE</div>'
            }
            <figcaption>
              <div class="evtitle"><span class="exno">Exhibit ${i + 1}</span>${e.title || e.sourceUrl ? ' ' + esc(e.title || e.sourceUrl) : ''}</div>
              <div class="muted">${esc(fmt(e.capturedAt))}</div>
              ${e.sourceUrl ? `<a class="evsrc" href="${esc(e.sourceUrl)}" target="_blank" rel="noreferrer">${esc(e.sourceUrl)}</a>` : ''}
              ${evidenceCamera(e)}
              ${evidenceLocation(e)}
              ${e.note ? `<div class="evnote">${esc(e.note)}</div>` : ''}
              ${e.ocr ? `<details class="ocr"><summary>Extracted text (OCR)</summary><pre>${esc(e.ocr)}</pre></details>` : ''}
              ${e.sha256 ? `<div class="hashrow"><span class="hbadge" title="Integrity hash recorded at capture">✓ SHA-256</span></div>` : ''}
              <a href="#appx-${i + 1}" class="techlink">Technical details ↓</a>
            </figcaption>
          </figure>`
        )
        .join('')}</div>`
    : '<p class="muted">No evidence captured.</p>'

  const graphsHtml = d.graphs.length
    ? d.graphs
        .map(
          (g, gi) => `<h3>${esc(g.board.name)} <span class="muted">· ${g.entities.length} entities, ${g.edges.length} links</span></h3>
            <div class="chartwrap">${graphSvg(g.entities, g.edges, gi)}</div>`
        )
        .join('')
    : '<p class="muted">No link charts in this investigation.</p>'

  const notesHtml = d.notes.length
    ? d.notes.map((n) => `<div class="note searchable"><h3>${esc(n.title)}</h3><pre>${esc(n.body)}</pre></div>`).join('')
    : '<p class="muted">No notes linked to this investigation.</p>'

  const timelineHtml = d.activity.length
    ? `<ul class="timeline">${d.activity
        .map((a) => `<li class="searchable"><span class="when">${esc(fmt(a.at))}</span><span class="tag">${esc(a.type)}</span>${esc(a.message)}</li>`)
        .join('')}</ul>`
    : '<p class="muted">No recorded activity.</p>'

  const personasHtml = d.personas.length
    ? `<ul class="plist">${d.personas
        .map((pa) => `<li class="searchable"><b>${esc(pa.name)}</b> <span class="muted">@${esc(pa.handle)} · ${esc(pa.status)}</span></li>`)
        .join('')}</ul>`
    : '<p class="muted">No personas linked.</p>'

  // Appendix: full technical details (hashes, EXIF, artifacts) moved out of evidence cards.
  const appendixHtml = d.evidence.length ? d.evidence.map((e, i) => {
    const hasExif = e.exif?.all && Object.keys(e.exif.all).length > 0
    const hasArts = (e.artifacts ?? []).length > 0
    const hasTech = e.sha256 || hasExif || hasArts
    if (!hasTech) return `<div class="appx-item" id="appx-${i + 1}"><div class="appx-head"><span class="exno">Exhibit ${i + 1}</span><span class="appx-title">${esc(e.title || e.sourceUrl || 'Untitled')}</span><a href="#ev-card-${i + 1}" class="techlink">↑ Back</a></div><p class="muted" style="font-size:12px">No hash, EXIF or forensic artifacts recorded for this exhibit.</p></div>`
    return `<div class="appx-item" id="appx-${i + 1}">
      <div class="appx-head">
        <span class="exno">Exhibit ${i + 1}</span>
        <span class="appx-title">${esc(e.title || e.sourceUrl || 'Untitled')}</span>
        <a href="#ev-card-${i + 1}" class="techlink">↑ Back to exhibit</a>
      </div>
      ${e.sourceUrl ? `<div class="muted" style="font-size:12px;word-break:break-all;margin-bottom:6px">Source: <a href="${esc(e.sourceUrl)}" target="_blank" rel="noreferrer">${esc(e.sourceUrl)}</a></div>` : ''}
      ${e.sha256 ? `<div class="appx-sha"><span class="hbadge">✓ SHA-256</span><code>${esc(e.sha256)}</code><button class="cphash" data-hash="${esc(e.sha256)}">copy</button></div>` : ''}
      ${(e.artifacts ?? []).map((x) => `<div class="appx-sha"><span class="hbadge" style="background:color-mix(in srgb,var(--accent2) 14%,transparent);color:var(--accent2)">${esc(x.name)}</span><code>${esc(x.sha256)}</code><button class="cphash" data-hash="${esc(x.sha256)}">copy</button></div>`).join('')}
      ${hasExif ? `<details class="ocr" style="margin-top:8px"><summary>All EXIF / metadata (${Object.keys(e.exif!.all!).length} fields)</summary><table class="metatbl">${Object.entries(e.exif!.all!).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table></details>` : ''}
      ${hasArts ? `<div class="arts" style="margin-top:8px"><div class="artlabel">Forensic sidecar files</div>${e.artifacts!.map((x) => `<div class="art"><span>${esc(x.name)}</span> <span class="muted">${(x.bytes / 1024).toFixed(1)} KB · ${esc(x.kind)}</span><br><code class="mono">${esc(x.sha256)}</code></div>`).join('')}</div>` : ''}
    </div>`
  }).join('') : ''

  const stats = [
    { n: d.evidence.length, l: 'Exhibits' },
    { n: d.graphs.reduce((s, g) => s + g.entities.length, 0), l: 'Entities' },
    { n: d.notes.length, l: 'Notes' },
    { n: d.personas.length, l: 'Personas' }
  ]

  const nav = toc
    .map((s) => `<a href="#${s.id}" data-target="${s.id}">${esc(s.title)}${s.count != null ? `<span class="navc">${s.count}</span>` : ''}</a>`)
    .join('')

  // Geolocated exhibits → map markers.
  const geoPoints = d.evidence
    .map((e, i) => {
      const g = evidenceGeo(e)
      return g ? { lat: g.lat, lng: g.lng, label: `Exhibit ${i + 1} — ${g.label}` } : null
    })
    .filter((g): g is { lat: number; lng: number; label: string } => g !== null)

  const section = (id: string, title: string, count: number | undefined, body: string): string =>
    `<section id="${id}"><h2>${esc(title)}${count != null ? ` <span class="muted">(${count})</span>` : ''}</h2>${body}</section>`

  const body = [
    section('overview', 'Overview', undefined, `
      <div class="statbar">${stats.map((s) => `<div class="stat"><b>${s.n}</b><span>${esc(s.l)}</span></div>`).join('')}</div>
      <div class="meta">
        ${coverRows(d).map(([k, v]) => `<div><b>${esc(k)}</b>${esc(v)}</div>`).join('')}
      </div>`),
    section('summary', 'Executive summary', undefined, `<p class="prose">${esc(execSummaryText(d))}</p>`),
    p.objectives ? section('objectives', 'Objectives', undefined, `<pre class="prose">${esc(p.objectives)}</pre>`) : '',
    section('scope', 'Scope & methodology', undefined, `<p class="prose">${esc(SCOPE_TEXT)}</p>`),
    p.known ? section('background', 'Background', undefined, `<pre class="prose">${esc(p.known)}</pre>`) : '',
    p.dataPoints?.length ? section('known', 'Known information', p.dataPoints.length, dataPointsTable(d)) : '',
    d.graphs.length ? section('links', 'Link analysis', d.graphs.length, graphsHtml) : '',
    geoPoints.length
      ? section(
          'map',
          'Location map',
          geoPoints.length,
          '<div id="reportmap" class="repmap"></div><p class="muted">Pins mark each exhibit\'s pinned or EXIF location. Needs an internet connection to load map tiles.</p>'
        )
      : '',
    section('evidence', 'Evidence', d.evidence.length, evidenceHtml),
    d.notes.length ? section('notes', 'Notes', d.notes.length, notesHtml) : '',
    d.personas.length ? section('personas', 'Personas', d.personas.length, personasHtml) : '',
    d.activity.length ? section('timeline', 'Activity timeline', d.activity.length, timelineHtml) : '',
    section('custody', 'Chain of custody', d.evidence.length, `
      <p class="muted">Each exhibit's SHA-256 was recorded when it was captured. Re-hashing a file and matching this value proves it has not been altered since.</p>
      ${custodyTable(d)}`),
    section('disclaimer', 'Limitations & disclaimer', undefined, `<p class="prose">${esc(DISCLAIMER_TEXT)}</p>`),
    d.evidence.length ? section('appendix', 'Appendix: Technical evidence details', d.evidence.length, `
      <p class="muted">SHA-256 integrity hashes, EXIF / metadata and forensic sidecar artifacts for each exhibit. These details have been moved here to keep the main Evidence section clean and readable.</p>
      ${appendixHtml}`) : ''
  ].join('\n')

  return `<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(p.name)} — Investigation report</title>
${geoPoints.length ? '<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>' : ''}
<style>
  :root{
    --bg:#f4f6fb; --panel:#ffffff; --ink:#0f172a; --muted:#64748b; --line:#e2e8f0;
    --accent:#2563eb; --accent2:#0ea5e9; --ok:#059669; --shadow:0 1px 3px rgba(15,23,42,.08),0 8px 24px rgba(15,23,42,.06);
  }
  html[data-theme="dark"]{
    --bg:#0b1120; --panel:#111a2e; --ink:#e2e8f0; --muted:#94a3b8; --line:#1e293b;
    --accent:#60a5fa; --accent2:#38bdf8; --ok:#34d399; --shadow:0 1px 3px rgba(0,0,0,.4),0 8px 24px rgba(0,0,0,.3);
  }
  *{ box-sizing:border-box; }
  body{ font:14px/1.6 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif; color:var(--ink); background:var(--bg); margin:0; }
  a{ color:var(--accent); }
  .layout{ display:grid; grid-template-columns:240px 1fr; gap:0; max-width:1180px; margin:0 auto; }
  /* Sidebar / TOC */
  aside{ position:sticky; top:0; align-self:start; height:100vh; padding:26px 16px; border-right:1px solid var(--line); overflow:auto; }
  aside .brandrow{ display:flex; align-items:center; gap:8px; margin-bottom:4px; }
  aside .logo{ width:22px; height:22px; border-radius:5px; }
  aside .brand{ font-weight:700; font-size:13px; letter-spacing:.4px; color:var(--accent); }
  aside .casen{ font-size:12px; color:var(--muted); margin-bottom:14px; word-break:break-word; }
  .searchbox{ margin-bottom:14px; }
  .searchbox input{ width:100%; background:var(--bg); border:1px solid var(--line); color:var(--ink); border-radius:8px; padding:7px 10px; font-size:13px; outline:none; }
  .searchbox input:focus{ border-color:var(--accent); }
  #searchcount{ margin-top:4px; min-height:14px; }
  .coverrow{ display:flex; align-items:center; gap:14px; }
  .coverlogo{ width:46px; height:46px; border-radius:10px; box-shadow:var(--shadow); }
  nav a{ display:flex; align-items:center; justify-content:space-between; gap:8px; text-decoration:none; color:var(--muted);
    padding:7px 10px; border-radius:8px; font-size:13px; font-weight:500; margin-bottom:2px; transition:.15s; }
  nav a:hover{ background:var(--line); color:var(--ink); }
  nav a.active{ background:var(--accent); color:#fff; }
  nav a.active .navc{ background:rgba(255,255,255,.25); color:#fff; }
  .navc{ background:var(--line); color:var(--muted); border-radius:20px; font-size:11px; padding:0 7px; line-height:18px; }
  .toolbtns{ margin-top:18px; display:flex; gap:8px; }
  .toolbtns button{ flex:1; cursor:pointer; border:1px solid var(--line); background:var(--panel); color:var(--muted);
    border-radius:8px; padding:7px 0; font-size:12px; }
  .toolbtns button:hover{ color:var(--ink); border-color:var(--accent); }
  /* Main */
  main{ padding:34px 40px 80px; min-width:0; }
  .classbar{ text-align:center; font-weight:700; font-size:11px; letter-spacing:2px; color:#b91c1c; border:1px solid color-mix(in srgb,#b91c1c 40%,transparent); background:color-mix(in srgb,#b91c1c 10%,transparent); border-radius:8px; padding:5px; margin-bottom:14px; }
  header.hd{ margin-bottom:8px; }
  header.hd h1{ font-size:28px; margin:0 0 4px; letter-spacing:-.3px; }
  header.hd .sub{ color:var(--muted); margin:0 0 6px; }
  section{ background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:20px 24px; margin:18px 0; box-shadow:var(--shadow); scroll-margin-top:18px; }
  h2{ font-size:17px; margin:0 0 14px; }
  h3{ font-size:14px; margin:16px 0 8px; }
  .muted{ color:var(--muted); font-size:12px; font-weight:400; }
  .prose{ white-space:pre-wrap; font:14px/1.6 inherit; margin:0; }
  table{ border-collapse:collapse; width:100%; font-size:13px; }
  th,td{ border:1px solid var(--line); padding:7px 10px; text-align:left; vertical-align:top; }
  th{ background:var(--bg); font-weight:600; }
  td.mono,.mono{ font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:11.5px; }
  td.break,.break{ word-break:break-all; }
  .repmap{ height:420px; border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  .exif{ font-size:11px; color:var(--muted); margin-top:4px; }
  .evgeo{ font-size:11.5px; color:var(--ok); margin-top:4px; }
  .metatbl{ font-size:11px; margin-top:6px; } .metatbl td{ padding:3px 6px; } .metatbl td:first-child{ color:var(--muted); width:40%; }
  .statbar{ display:flex; gap:12px; flex-wrap:wrap; margin-bottom:16px; }
  .stat{ background:var(--bg); border:1px solid var(--line); border-radius:10px; padding:10px 16px; min-width:90px; }
  .stat b{ display:block; font-size:22px; line-height:1; }
  .stat span{ font-size:11px; color:var(--muted); text-transform:uppercase; letter-spacing:.5px; }
  .meta{ display:grid; grid-template-columns:repeat(2,1fr); gap:6px 24px; }
  .meta div{ font-size:13px; }
  .meta b{ color:var(--muted); font-weight:600; margin-right:8px; }
  .chartwrap{ border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  .graphwrap{ position:relative; background:var(--bg); user-select:none; }
  .graph-ctrls{ position:absolute; top:8px; right:8px; z-index:5; display:flex; gap:4px; }
  .gc-btn{ width:28px; height:28px; display:grid; place-items:center; background:var(--panel); border:1px solid var(--line); border-radius:6px; cursor:pointer; font-size:15px; font-weight:700; color:var(--ink); }
  .gc-btn:hover{ border-color:var(--accent); color:var(--accent); }
  svg.chart{ display:block; cursor:grab; }
  /* Evidence */
  .evgrid{ display:grid; grid-template-columns:repeat(auto-fill,minmax(230px,1fr)); gap:14px; }
  .evcard{ margin:0; border:1px solid var(--line); border-radius:12px; overflow:hidden; background:var(--bg); display:flex; flex-direction:column; }
  .evthumb{ border:0; padding:0; cursor:zoom-in; background:#0b1120; display:block; }
  .evthumb img{ width:100%; height:170px; object-fit:cover; display:block; }
  .evfile{ height:170px; display:flex; align-items:center; justify-content:center; background:var(--line); color:var(--muted); font-size:12px; letter-spacing:1px; }
  figcaption{ padding:10px 12px; }
  .evtitle{ font-weight:600; margin-bottom:2px; }
  .exno{ display:inline-block; background:var(--accent); color:#fff; font-size:10px; font-weight:700; padding:1px 7px; border-radius:20px; margin-right:6px; vertical-align:middle; }
  .evsrc{ display:block; font-size:11px; word-break:break-all; margin-top:4px; }
  .evnote{ margin-top:6px; font-size:13px; }
  .ocr{ margin-top:6px; font-size:12px; } .ocr pre{ white-space:pre-wrap; margin:6px 0 0; font:12px/1.5 ui-monospace,monospace; color:var(--muted); }
  .hashrow{ display:flex; align-items:center; gap:6px; margin-top:8px; flex-wrap:wrap; }
  .hbadge{ background:color-mix(in srgb,var(--ok) 16%,transparent); color:var(--ok); font-size:10px; font-weight:700; padding:2px 7px; border-radius:20px; }
  .hashrow code{ color:var(--muted); }
  .arts{ margin-top:8px; border-top:1px dashed var(--line); padding-top:6px; }
  .artlabel{ font-size:10px; text-transform:uppercase; letter-spacing:.5px; color:var(--muted); margin-bottom:3px; }
  .art{ font-size:11px; margin-bottom:4px; } .art code{ font-size:10px; color:var(--muted); word-break:break-all; }
  .cphash{ cursor:pointer; border:1px solid var(--line); background:transparent; color:var(--muted); border-radius:6px; font-size:10px; padding:1px 7px; }
  .cphash:hover{ color:var(--ink); }
  /* Notes / timeline / personas */
  .note{ border:1px solid var(--line); border-radius:10px; padding:10px 14px; margin:10px 0; }
  .note pre{ white-space:pre-wrap; font:13px/1.55 inherit; margin:0; }
  .timeline{ list-style:none; padding:0; margin:0; }
  .timeline li{ padding:6px 0; border-bottom:1px solid var(--line); font-size:13px; }
  .timeline .when{ color:var(--muted); margin-right:10px; font-variant-numeric:tabular-nums; }
  .tag{ display:inline-block; background:color-mix(in srgb,var(--accent) 14%,transparent); color:var(--accent); border-radius:5px; padding:0 6px; margin-right:8px; font-size:11px; text-transform:uppercase; }
  .plist{ list-style:none; padding:0; margin:0; } .plist li{ padding:4px 0; }
  /* Evidence filter toolbar */
  .ev-toolbar{ display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:12px; flex-wrap:wrap; }
  .ev-filters{ display:flex; gap:6px; flex-wrap:wrap; }
  .ev-filter{ cursor:pointer; border:1px solid var(--line); background:var(--bg); color:var(--muted); border-radius:20px; padding:4px 13px; font-size:12px; font-weight:500; transition:.15s; }
  .ev-filter:hover{ color:var(--ink); border-color:var(--accent); }
  .ev-filter.active{ background:var(--accent); color:#fff; border-color:var(--accent); }
  .ev-sort{ background:var(--bg); border:1px solid var(--line); color:var(--ink); border-radius:8px; padding:5px 10px; font-size:12px; outline:none; cursor:pointer; }
  .ev-sort:focus{ border-color:var(--accent); }
  .techlink{ display:inline-flex; align-items:center; gap:4px; font-size:11px; color:var(--accent); text-decoration:none; margin-top:8px; }
  .techlink:hover{ text-decoration:underline; }
  /* Appendix */
  .appx-item{ border:1px solid var(--line); border-radius:10px; padding:14px 16px; margin:12px 0; scroll-margin-top:18px; }
  .appx-head{ display:flex; align-items:center; gap:10px; margin-bottom:10px; flex-wrap:wrap; }
  .appx-title{ font-weight:600; font-size:13px; flex:1; min-width:0; word-break:break-word; }
  .appx-sha{ display:flex; align-items:center; gap:8px; flex-wrap:wrap; background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:6px 10px; margin:4px 0; }
  .appx-sha code{ flex:1; font:11px ui-monospace,SFMono-Regular,Menlo,monospace; word-break:break-all; color:var(--muted); }
  /* Lightbox */
  .lb{ position:fixed; inset:0; background:rgba(2,6,23,.93); display:none; align-items:center; justify-content:center; flex-direction:column; z-index:99; padding:30px; }
  .lb.open{ display:flex; }
  .lb img{ max-width:88vw; max-height:80vh; border-radius:8px; box-shadow:0 20px 60px rgba(0,0,0,.6); }
  .lb .cap{ color:#cbd5e1; margin-top:12px; font-size:13px; text-align:center; }
  .lb-count{ color:#64748b; font-size:12px; margin-top:4px; }
  .lb .x{ position:absolute; top:18px; right:24px; color:#fff; font-size:30px; cursor:pointer; line-height:1; background:none; border:0; padding:0; }
  .lb-nav{ position:absolute; top:50%; transform:translateY(-50%); background:rgba(255,255,255,.12); border:0; color:#fff; font-size:22px; width:44px; height:44px; border-radius:50%; cursor:pointer; display:flex; align-items:center; justify-content:center; transition:.15s; }
  .lb-nav:hover{ background:rgba(255,255,255,.28); }
  #lbprev{ left:18px; }
  #lbnext{ right:18px; }
  footer{ color:var(--muted); font-size:12px; margin-top:20px; }
  @media (max-width:820px){ .layout{ grid-template-columns:1fr; } aside{ position:static; height:auto; border-right:0; border-bottom:1px solid var(--line); } }
  @media print{
    aside,.toolbtns,.cphash,.lb,.ev-toolbar,.techlink{ display:none !important; }
    .layout{ grid-template-columns:1fr; max-width:none; }
    body{ background:#fff; } section{ box-shadow:none; break-inside:avoid; }
    .evcard,.note,.appx-item{ break-inside:avoid; }
  }
</style></head>
<body>
  <div class="layout">
    <aside>
      ${
        branded
          ? `<div class="brandrow">
        ${d.logo ? `<img class="logo" src="${d.logo}" alt="GhostWire"/>` : ''}
        <div class="brand">GHOSTWIRE</div>
      </div>`
          : ''
      }
      <div class="casen">${esc(p.name)}</div>
      <div class="searchbox">
        <input id="search" type="search" placeholder="Search report…" autocomplete="off"/>
        <div id="searchcount" class="muted"></div>
      </div>
      <nav>${nav}</nav>
      <div class="toolbtns">
        <button id="themeBtn" title="Toggle dark mode">◐ Theme</button>
        <button id="printBtn" title="Print or save as PDF">⎙ Print</button>
      </div>
    </aside>
    <main>
      <div class="classbar">${esc(classification)}</div>
      <header class="hd">
        <div class="coverrow">
          ${branded && d.logo ? `<img class="coverlogo" src="${d.logo}" alt=""/>` : ''}
          <div>
            <h1>${esc(p.name)}</h1>
            <p class="sub">OSINT investigation report · ${esc(reportRef(p))} · generated ${esc(fmt(new Date()))}</p>
          </div>
        </div>
      </header>
      ${body}
      <footer>${
        branded ? 'Generated by GhostWire — OSINT Workbench. ' : ''
      }Evidence hashes are SHA-256 of the stored file at capture time. Images and data are embedded in this file; the location map needs an internet connection to load tiles. Classification: ${esc(classification)}.</footer>
    </main>
  </div>
  <div class="lb" id="lb">
    <button class="x" id="lbx" aria-label="Close">&times;</button>
    <button class="lb-nav" id="lbprev" aria-label="Previous">&#8249;</button>
    <img id="lbimg" alt=""/>
    <button class="lb-nav" id="lbnext" aria-label="Next">&#8250;</button>
    <div class="cap" id="lbcap"></div>
    <div class="lb-count" id="lbcount"></div>
  </div>
<script>
(function(){
  // ── Scrollspy: highlight the nav link of the section currently in view ──
  var links = [].slice.call(document.querySelectorAll('nav a'));
  var navMap = {}; links.forEach(function(a){ navMap[a.dataset.target] = a; });
  var obs = new IntersectionObserver(function(entries){
    entries.forEach(function(en){
      if(en.isIntersecting){
        links.forEach(function(l){ l.classList.remove('active'); });
        var a = navMap[en.target.id]; if(a) a.classList.add('active');
      }
    });
  }, { rootMargin:'-10% 0px -80% 0px' });
  document.querySelectorAll('section[id]').forEach(function(s){ obs.observe(s); });
  // Smooth-scroll nav links; also handle .techlink anchors inside the page.
  links.forEach(function(a){
    a.addEventListener('click', function(e){
      e.preventDefault();
      var t = document.getElementById(a.dataset.target); if(t) t.scrollIntoView({behavior:'smooth'});
    });
  });
  document.querySelectorAll('.techlink[href^="#"]').forEach(function(a){
    a.addEventListener('click', function(e){
      e.preventDefault();
      var t = document.getElementById(a.getAttribute('href').slice(1)); if(t) t.scrollIntoView({behavior:'smooth'});
    });
  });

  // ── Lightbox with prev / next navigation ──
  var lb = document.getElementById('lb');
  var lbi = document.getElementById('lbimg');
  var lbc = document.getElementById('lbcap');
  var lbcount = document.getElementById('lbcount');
  var exhibits = [].slice.call(document.querySelectorAll('.evthumb'));
  var curIdx = 0;
  function openLb(idx){
    if (!exhibits.length) return;
    curIdx = ((idx % exhibits.length) + exhibits.length) % exhibits.length;
    var b = exhibits[curIdx];
    lbi.src = b.dataset.full;
    lbc.textContent = b.dataset.cap || '';
    if (lbcount) lbcount.textContent = (curIdx + 1) + ' / ' + exhibits.length;
    lb.classList.add('open');
  }
  function closeLb(){ lb.classList.remove('open'); lbi.src = ''; }
  exhibits.forEach(function(b, i){ b.addEventListener('click', function(){ openLb(i); }); });
  document.getElementById('lbprev').addEventListener('click', function(){ openLb(curIdx - 1); });
  document.getElementById('lbnext').addEventListener('click', function(){ openLb(curIdx + 1); });
  document.getElementById('lbx').addEventListener('click', closeLb);
  lb.addEventListener('click', function(e){ if(e.target === lb) closeLb(); });
  document.addEventListener('keydown', function(e){
    if (!lb.classList.contains('open')) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); openLb(curIdx - 1); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); openLb(curIdx + 1); }
    else if (e.key === 'Escape') closeLb();
  });

  // ── Evidence filter buttons ──
  var evGrid = document.getElementById('evGrid');
  var activeKind = '';
  var filterBtns = [].slice.call(document.querySelectorAll('.ev-filter'));
  function applyKindFilter(){
    if (!evGrid) return;
    [].slice.call(evGrid.querySelectorAll('.evcard')).forEach(function(c){
      c.dataset.kindhidden = (activeKind && c.dataset.kind !== activeKind) ? '1' : '';
      if (!c.dataset.searchhidden || c.dataset.searchhidden === '') {
        c.style.display = (activeKind && c.dataset.kind !== activeKind) ? 'none' : '';
      }
    });
  }
  filterBtns.forEach(function(btn){
    btn.addEventListener('click', function(){
      filterBtns.forEach(function(b){ b.classList.remove('active'); });
      btn.classList.add('active');
      activeKind = btn.dataset.kind || '';
      applyKindFilter();
    });
  });

  // ── Evidence sort ──
  var evSort = document.getElementById('evSort');
  if (evSort && evGrid) {
    evSort.addEventListener('change', function(){
      var cards = [].slice.call(evGrid.querySelectorAll('.evcard'));
      var val = evSort.value;
      cards.sort(function(a, b){
        if (val === 'date-asc')  return Number(a.dataset.date||0) - Number(b.dataset.date||0);
        if (val === 'date-desc') return Number(b.dataset.date||0) - Number(a.dataset.date||0);
        return (a.dataset.title||'').localeCompare(b.dataset.title||'');
      });
      cards.forEach(function(c){ evGrid.appendChild(c); });
    });
  }

  // ── Copy hash / SHA-256 buttons ──
  document.querySelectorAll('.cphash').forEach(function(b){
    b.addEventListener('click', function(){
      navigator.clipboard && navigator.clipboard.writeText(b.dataset.hash);
      var t = b.textContent; b.textContent = 'copied';
      setTimeout(function(){ b.textContent = t; }, 1200);
    });
  });

  // ── Live search (respects kind filter) ──
  var sb = document.getElementById('search'), sc = document.getElementById('searchcount');
  if (sb) sb.addEventListener('input', function(){
    var q = sb.value.trim().toLowerCase();
    var items = document.querySelectorAll('.searchable');
    var shown = 0;
    items.forEach(function(el){
      // Don't un-hide items that are kind-filtered out.
      if (el.dataset.kindhidden === '1') { el.style.display = 'none'; el.dataset.searchhidden = ''; return; }
      var ok = !q || (el.textContent||'').toLowerCase().indexOf(q) >= 0;
      el.style.display = ok ? '' : 'none';
      el.dataset.searchhidden = ok ? '' : '1';
      if (ok) shown++;
    });
    if (sc) sc.textContent = q ? (shown + ' match' + (shown===1?'':'es')) : '';
    document.querySelectorAll('section[id]').forEach(function(s){
      var sa = s.querySelectorAll('.searchable');
      if (!q || sa.length === 0) { s.style.display=''; return; }
      var any = false; sa.forEach(function(el){ if(el.style.display !== 'none') any = true; });
      s.style.display = any ? '' : 'none';
    });
  });

  // ── Theme toggle ──
  document.getElementById('themeBtn').addEventListener('click', function(){
    var h = document.documentElement;
    h.dataset.theme = h.dataset.theme === 'dark' ? '' : 'dark';
  });
  // ── Print ──
  document.getElementById('printBtn').addEventListener('click', function(){ window.print(); });

  // ── Graph pan / zoom ──
  (function(){
    var gws = [].slice.call(document.querySelectorAll('.graphwrap'));
    gws.forEach(function(wrap){
      var svg = wrap.querySelector('svg.chart');
      var gvp = wrap.querySelector('.gvp');
      if (!svg || !gvp) return;
      var cw = parseFloat(wrap.dataset.cw), ch = parseFloat(wrap.dataset.ch);
      var tx = 0, ty = 0, sc = 1;
      function apply(){ gvp.setAttribute('transform','translate('+tx.toFixed(1)+','+ty.toFixed(1)+') scale('+sc.toFixed(4)+')'); }
      function fitView(){
        var sw = svg.clientWidth || 800, sh = svg.clientHeight || 520;
        if (!sw || !cw || !ch) return;
        var s = Math.min(sw / cw, sh / ch) * 0.94;
        tx = (sw - cw * s) / 2; ty = (sh - ch * s) / 2; sc = s;
        apply();
      }
      fitView();
      // Retry if layout hasn't painted yet (e.g. section hidden on load)
      if (!svg.clientWidth) {
        var ri = setInterval(function(){ if (svg.clientWidth){ clearInterval(ri); fitView(); } }, 60);
      }
      // Pan via mouse drag
      var drag = null;
      svg.addEventListener('mousedown', function(e){
        if (e.button) return; e.preventDefault();
        drag = { sx: e.clientX, sy: e.clientY, tx0: tx, ty0: ty };
        svg.style.cursor = 'grabbing';
      });
      window.addEventListener('mousemove', function(e){
        if (!drag) return;
        tx = drag.tx0 + (e.clientX - drag.sx);
        ty = drag.ty0 + (e.clientY - drag.sy);
        apply();
      });
      window.addEventListener('mouseup', function(){ drag = null; svg.style.cursor = ''; });
      // Zoom via scroll wheel, centred on cursor
      svg.addEventListener('wheel', function(e){
        e.preventDefault();
        var f = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        var r = svg.getBoundingClientRect();
        var mx = e.clientX - r.left, my = e.clientY - r.top;
        tx = mx + (tx - mx) * f; ty = my + (ty - my) * f;
        sc = Math.max(0.05, Math.min(8, sc * f));
        apply();
      }, { passive: false });
      // Expose fit/zoom on the wrapper for button onclick handlers
      wrap._fit = fitView;
      wrap._zoom = function(f){
        var cx = svg.clientWidth / 2, cy = svg.clientHeight / 2;
        tx = cx + (tx - cx) * f; ty = cy + (ty - cy) * f;
        sc = Math.max(0.05, Math.min(8, sc * f)); apply();
      };
    });
    window.graphZoom = function(id, f){ var w = document.getElementById(id); if (w && w._zoom) w._zoom(f); };
    window.graphReset = function(id){ var w = document.getElementById(id); if (w && w._fit) w._fit(); };
  })();
})();
</script>
${
  geoPoints.length
    ? `<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
(function(){
  var PTS = ${JSON.stringify(geoPoints)};
  var el = document.getElementById('reportmap');
  if (!el || !window.L || !PTS.length) { if(el){ el.innerHTML = '<p class="muted" style="padding:12px">Map tiles need an internet connection.</p>'; } return; }
  try {
    var m = L.map(el, { scrollWheelZoom:false }).setView([PTS[0].lat, PTS[0].lng], 4);
    // Carto basemap tiles — unlike OSM's servers they don't require a Referer, so
    // they load when the report is opened from a file:// path. Dark to match the report.
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png', { subdomains:'abcd', maxZoom:19, attribution:'© OpenStreetMap, © CARTO' }).addTo(m);
    var b = [];
    PTS.forEach(function(p){ L.marker([p.lat,p.lng]).addTo(m).bindPopup(p.label); b.push([p.lat,p.lng]); });
    if (b.length > 1) m.fitBounds(b, { padding:[40,40], maxZoom:12 }); else m.setView(b[0], 13);
    setTimeout(function(){ m.invalidateSize(); }, 100);
  } catch(e){}
})();
</script>`
    : ''
}
</body></html>`
}

// ============================================================================
//  2. Print HTML (used for PDF export — static, expanded, no scripts)
// ============================================================================

export function buildPrintReport(d: ReportData): string {
  const p = d.project
  const dp = d.project.dataPoints ?? []
  const branded = d.branded !== false
  const classification = (d.classification || 'CONFIDENTIAL').toUpperCase()

  const graphsHtml = d.graphs.length
    ? d.graphs
        .map(
          (g) => `<h3>${esc(g.board.name)} <span class="muted">· ${g.entities.length} entities, ${g.edges.length} links</span></h3>
            <div class="chartwrap">${graphSvg(g.entities, g.edges)}</div>`
        )
        .join('')
    : '<p class="muted">No link charts.</p>'

  const evidenceHtml = d.evidence.length
    ? d.evidence
        .map(
          (e, i) => `<div class="ev">
            ${e.dataUri ? `<img src="${e.dataUri}" alt=""/>` : '<div class="evfile">File</div>'}
            <div class="evmeta">
              <div class="evtitle">Exhibit ${i + 1} — ${esc(e.title || e.sourceUrl || 'Evidence')}</div>
              <div class="muted">Captured ${esc(fmtFull(e.capturedAt))}</div>
              ${e.sourceUrl ? `<div class="muted">Source: ${esc(e.sourceUrl)}</div>` : ''}
              ${evidenceCamera(e)}
              ${evidenceLocation(e)}
              ${e.sha256 ? `<div class="hash">SHA-256: ${esc(e.sha256)}</div>` : ''}
              ${(e.artifacts ?? []).map((x) => `<div class="hash">${esc(x.name)} (${(x.bytes / 1024).toFixed(1)} KB) SHA-256: ${esc(x.sha256)}</div>`).join('')}
              ${e.note ? `<div class="evnote">${esc(e.note)}</div>` : ''}
              ${e.ocr ? `<div class="evnote"><b>OCR:</b> ${esc(e.ocr)}</div>` : ''}
            </div>
          </div>`
        )
        .join('')
    : '<p class="muted">No evidence captured.</p>'

  const notesHtml = d.notes.length
    ? d.notes.map((n) => `<div class="note"><h3>${esc(n.title)}</h3><pre>${esc(n.body)}</pre></div>`).join('')
    : '<p class="muted">No notes.</p>'

  const timelineHtml = d.activity.length
    ? `<ul class="timeline">${d.activity
        .map((a) => `<li><span class="when">${esc(fmt(a.at))}</span><span class="tag">${esc(a.type)}</span>${esc(a.message)}</li>`)
        .join('')}</ul>`
    : '<p class="muted">No recorded activity.</p>'

  const personasHtml = d.personas.length
    ? `<ul class="plist">${d.personas
        .map((pa) => `<li><b>${esc(pa.name)}</b> <span class="muted">@${esc(pa.handle)} · ${esc(pa.status)}</span></li>`)
        .join('')}</ul>`
    : '<p class="muted">No personas linked.</p>'

  return `<!doctype html><html><head><meta charset="utf-8"/>
<title>${esc(p.name)} — Investigation report</title>
<style>
  :root{ --ink:#111827; --muted:#6b7280; --line:#e5e7eb; }
  *{ box-sizing:border-box; }
  body{ font:14px/1.55 -apple-system,Segoe UI,Roboto,sans-serif; color:var(--ink); margin:0 auto; padding:40px; max-width:900px; }
  h1{ font-size:26px; margin:0 0 4px; }
  h2{ font-size:18px; margin:30px 0 10px; padding-bottom:6px; border-bottom:2px solid var(--line); }
  h3{ font-size:14px; margin:16px 0 8px; }
  .muted{ color:var(--muted); font-size:12px; }
  .sub{ color:var(--muted); margin:0 0 18px; }
  table{ border-collapse:collapse; width:100%; font-size:12.5px; }
  th,td{ border:1px solid var(--line); padding:6px 9px; text-align:left; vertical-align:top; }
  th{ background:#f9fafb; }
  .mono{ font-family:ui-monospace,monospace; font-size:11px; }
  .break{ word-break:break-all; }
  .meta{ display:grid; grid-template-columns:repeat(2,1fr); gap:6px 24px; margin:10px 0 4px; }
  .meta b{ color:var(--muted); font-weight:600; margin-right:6px; }
  .chartwrap{ border:1px solid var(--line); border-radius:8px; padding:8px; background:#fafafa; overflow:hidden; }
  svg.chart{ width:100%; height:auto; max-height:520px; }
  .ev{ display:flex; gap:12px; border:1px solid var(--line); border-radius:8px; padding:10px; margin:10px 0; page-break-inside:avoid; }
  .ev img{ width:160px; height:160px; object-fit:cover; border-radius:6px; flex:none; }
  .evfile{ width:160px; height:160px; display:flex; align-items:center; justify-content:center; background:#f3f4f6; border-radius:6px; color:var(--muted); }
  .evtitle{ font-weight:600; margin-bottom:2px; }
  .hash{ font:11px ui-monospace,monospace; color:var(--muted); word-break:break-all; margin-top:4px; }
  .evnote{ margin-top:6px; }
  .note{ border:1px solid var(--line); border-radius:8px; padding:10px 12px; margin:10px 0; page-break-inside:avoid; }
  .note pre{ white-space:pre-wrap; font:13px/1.5 inherit; margin:0; }
  .timeline{ list-style:none; padding:0; margin:0; }
  .timeline li{ padding:5px 0; border-bottom:1px solid var(--line); font-size:13px; }
  .timeline .when{ color:var(--muted); margin-right:10px; }
  .tag{ display:inline-block; background:#eef2ff; color:#4338ca; border-radius:4px; padding:0 6px; margin-right:8px; font-size:11px; text-transform:uppercase; }
  .plist{ list-style:none; padding:0; } .plist li{ padding:3px 0; }
  .classbar{ text-align:center; font-weight:700; font-size:10px; letter-spacing:2px; color:#b91c1c; border:1px solid #f1c0c0; background:#fdecec; border-radius:6px; padding:5px; margin-bottom:16px; }
  .coverrow{ display:flex; align-items:center; gap:14px; margin-bottom:4px; }
  .coverlogo{ width:42px; height:42px; border-radius:9px; }
  .prose{ white-space:pre-wrap; font:inherit; margin:0; }
  footer{ margin-top:36px; padding-top:12px; border-top:1px solid var(--line); color:var(--muted); font-size:12px; }
  @media print{ body{ padding:0; } h2{ page-break-after:avoid; } }
</style></head>
<body>
  <div class="classbar">${esc(classification)}</div>
  <div class="coverrow">
    ${branded && d.logo ? `<img class="coverlogo" src="${d.logo}" alt=""/>` : ''}
    <h1>${esc(p.name)}</h1>
  </div>
  <p class="sub">OSINT investigation report · ${esc(reportRef(p))} · generated ${esc(fmt(new Date()))}</p>
  <div class="meta">
    ${coverRows(d).map(([k, v]) => `<div><b>${esc(k)}</b>${esc(v)}</div>`).join('')}
  </div>
  <h2>Executive summary</h2><p class="prose">${esc(execSummaryText(d))}</p>
  ${p.objectives ? `<h2>Objectives</h2><pre class="prose">${esc(p.objectives)}</pre>` : ''}
  <h2>Scope &amp; methodology</h2><p class="prose">${esc(SCOPE_TEXT)}</p>
  ${p.known ? `<h2>Background &amp; notes</h2><pre class="prose">${esc(p.known)}</pre>` : ''}
  ${dp.length ? `<h2>Known information</h2>${dataPointsTable(d)}` : ''}
  <h2>Link analysis</h2>${graphsHtml}
  <h2>Evidence <span class="muted">(${d.evidence.length})</span></h2>${evidenceHtml}
  ${d.notes.length ? `<h2>Notes</h2>${notesHtml}` : ''}
  ${d.personas.length ? `<h2>Personas</h2>${personasHtml}` : ''}
  ${d.activity.length ? `<h2>Activity timeline</h2>${timelineHtml}` : ''}
  <h2>Chain of custody</h2>
  <p class="muted">Each exhibit's SHA-256 was recorded at capture time. Re-hashing a file and matching this value proves it is unaltered.</p>
  ${custodyTable(d)}
  <h2>Limitations &amp; disclaimer</h2><p class="prose">${esc(DISCLAIMER_TEXT)}</p>
  <footer>${branded ? 'Generated by GhostWire — OSINT Workbench. ' : ''}Classification: ${esc(classification)}.</footer>
</body></html>`
}

// ============================================================================
//  3. DOCX-friendly HTML (minimal semantic markup for html-to-docx)
// ============================================================================

export function buildDocxHtml(d: ReportData): string {
  const p = d.project
  const dp = d.project.dataPoints ?? []
  const branded = d.branded !== false
  const classification = (d.classification || 'CONFIDENTIAL').toUpperCase()
  const H: string[] = []
  H.push(`<p style="text-align:center;color:#b91c1c;font-weight:bold;letter-spacing:2px;font-size:9pt">${esc(classification)}</p>`)
  H.push(`<h1>${esc(p.name)}</h1>`)
  H.push(`<p><i>OSINT investigation report — ${esc(reportRef(p))} — generated ${esc(fmtFull(new Date()))}</i></p>`)
  H.push('<table>' + coverRows(d).map(([k, v]) => `<tr><td><b>${esc(k)}</b></td><td>${esc(v)}</td></tr>`).join('') + '</table>')

  H.push('<h2>Executive summary</h2>'); H.push(`<p>${esc(execSummaryText(d))}</p>`)
  if (p.objectives) { H.push('<h2>Objectives</h2>'); H.push(`<p>${esc(p.objectives).replace(/\n/g, '<br/>')}</p>`) }
  H.push('<h2>Scope &amp; methodology</h2>'); H.push(`<p>${esc(SCOPE_TEXT)}</p>`)
  if (p.known) { H.push('<h2>Background &amp; notes</h2>'); H.push(`<p>${esc(p.known).replace(/\n/g, '<br/>')}</p>`) }

  if (dp.length) {
    H.push('<h2>Known information</h2>')
    H.push('<table><tr><td><b>Type</b></td><td><b>Value</b></td><td><b>Note</b></td></tr>' +
      dp.map((x) => `<tr><td>${esc(x.type)}</td><td>${esc(x.value)}</td><td>${esc(x.note ?? '')}</td></tr>`).join('') + '</table>')
  }

  if (d.graphs.length) {
    H.push('<h2>Link analysis</h2>')
    for (const g of d.graphs) {
      H.push(`<h3>${esc(g.board.name)} (${g.entities.length} entities, ${g.edges.length} links)</h3>`)
      if (g.entities.length) {
        H.push('<table><tr><td><b>Entity</b></td><td><b>Type</b></td></tr>' +
          g.entities.map((e) => `<tr><td>${esc(e.label)}</td><td>${esc(e.type)}</td></tr>`).join('') + '</table>')
      }
      if (g.edges.length) {
        const nm = new Map(g.entities.map((e) => [e.id, e.label]))
        H.push('<p><b>Links</b></p><ul>' +
          g.edges.map((ed) => `<li>${esc(nm.get(ed.source) ?? '?')} → ${esc(nm.get(ed.target) ?? '?')}${ed.label ? ' (' + esc(ed.label) + ')' : ''}</li>`).join('') + '</ul>')
      }
    }
  }

  H.push(`<h2>Evidence (${d.evidence.length})</h2>`)
  if (d.evidence.length) {
    d.evidence.forEach((e, i) => {
      H.push(`<h3>Exhibit ${i + 1} — ${esc(e.title || e.sourceUrl || 'Evidence')}</h3>`)
      if (e.dataUri) H.push(`<p><i>[Image — see PDF or HTML export for embedded screenshot]</i></p>`)
      H.push(`<p><i>Captured ${esc(fmtFull(e.capturedAt))}</i></p>`)
      if (e.sourceUrl) H.push(`<p>Source: ${esc(e.sourceUrl)}</p>`)
      const cam = [e.exif?.make, e.exif?.model].filter(Boolean).join(' ').trim()
      if (cam) H.push(`<p>Camera: ${esc(cam)}</p>`)
      if (e.exif?.dateTime) H.push(`<p>Taken: ${esc(e.exif.dateTime)}</p>`)
      const g = evidenceGeo(e)
      if (g) H.push(`<p>Location: ${esc(g.label)} (${g.lat.toFixed(5)}, ${g.lng.toFixed(5)})</p>`)
      if (e.sha256) H.push(`<p style="font-size:9pt">SHA-256: ${esc(e.sha256)}</p>`)
      for (const x of e.artifacts ?? [])
        H.push(`<p style="font-size:9pt">${esc(x.name)} (${(x.bytes / 1024).toFixed(1)} KB) — SHA-256: ${esc(x.sha256)}</p>`)
      if (e.note) H.push(`<p>${esc(e.note).replace(/\n/g, '<br/>')}</p>`)
      if (e.ocr) H.push(`<p><b>OCR:</b> ${esc(e.ocr).replace(/\n/g, '<br/>')}</p>`)
    })
  } else H.push('<p>No evidence captured.</p>')

  if (d.notes.length) {
    H.push('<h2>Notes</h2>')
    for (const n of d.notes) { H.push(`<h3>${esc(n.title)}</h3>`); H.push(`<p>${esc(n.body).replace(/\n/g, '<br/>')}</p>`) }
  }

  if (d.personas.length) {
    H.push('<h2>Personas</h2><ul>' +
      d.personas.map((pa) => `<li><b>${esc(pa.name)}</b> — @${esc(pa.handle)} (${esc(pa.status)})</li>`).join('') + '</ul>')
  }

  if (d.activity.length) {
    H.push('<h2>Activity timeline</h2>')
    H.push('<table><tr><td><b>When</b></td><td><b>Type</b></td><td><b>Event</b></td></tr>' +
      d.activity.map((a) => `<tr><td>${esc(fmt(a.at))}</td><td>${esc(a.type)}</td><td>${esc(a.message)}</td></tr>`).join('') + '</table>')
  }

  H.push('<h2>Chain of custody</h2>')
  H.push('<p>Each exhibit’s SHA-256 was recorded at capture time. Re-hashing a file and matching this value proves it is unaltered.</p>')
  if (d.evidence.length) {
    H.push('<table><tr><td><b>#</b></td><td><b>Exhibit</b></td><td><b>Captured</b></td><td><b>SHA-256</b></td></tr>' +
      d.evidence.map((e, i) => `<tr><td>${i + 1}</td><td>${esc(e.title || 'Untitled')}</td><td>${esc(fmtFull(e.capturedAt))}</td><td style="font-size:8pt">${e.sha256 ? esc(e.sha256) : 'not hashed'}</td></tr>`).join('') + '</table>')
  } else H.push('<p>No evidence captured.</p>')

  H.push('<h2>Limitations &amp; disclaimer</h2>')
  H.push(`<p>${esc(DISCLAIMER_TEXT)}</p>`)
  H.push(`<p style="font-size:8pt;color:#6b7280">${branded ? 'Generated by GhostWire — OSINT Workbench. ' : ''}Classification: ${esc(classification)}.</p>`)

  return `<!doctype html><html><head><meta charset="utf-8"/></head><body>${H.join('\n')}</body></html>`
}

// ============================================================================
//  4. Persona export HTML
// ============================================================================

export type PersonaExportRow = Persona & { avatarDataUri?: string | null }

const PERSONA_COLORS_RPT = [
  '#f43f5e','#3b82f6','#22c55e','#eab308','#a855f7',
  '#ec4899','#06b6d4','#f97316','#14b8a6','#8b5cf6'
]

function personaColorRpt(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return PERSONA_COLORS_RPT[h % PERSONA_COLORS_RPT.length]
}

const STATUS_COLOR: Record<string, string> = {
  active: '#34d399', draft: '#94a3b8', burned: '#f87171'
}

export function buildPersonaHtmlReport(
  personas: PersonaExportRow[],
  opts?: { logo?: string; branded?: boolean }
): string {
  const branded = opts?.branded !== false
  const generated = fmtFull(new Date())

  const statusBadge = (s: string): string => {
    const c = STATUS_COLOR[s] ?? '#94a3b8'
    return `<span class="sbadge" style="background:color-mix(in srgb,${c} 18%,transparent);color:${c}">${esc(s)}</span>`
  }

  const fieldRow = (label: string, value: string | undefined | null): string =>
    value ? `<div class="frow"><span class="flabel">${esc(label)}</span><span class="fval">${esc(value)}</span></div>` : ''

  const accountsHtml = (accounts: PersonaAccount[]): string => {
    const filled = accounts.filter((a) => a.username || a.password)
    if (!filled.length) return ''
    return `<div class="accs"><div class="slabel">Accounts</div>${filled.map((a) => `
      <div class="acc">
        <div class="acc-plat">${esc(a.platform)}${a.status === 'created' ? ' <span class="created">&#10003; created</span>' : ''}</div>
        ${a.url ? `<div class="acc-url"><a href="${esc(a.url)}" target="_blank" rel="noreferrer">${esc(a.url)}</a></div>` : ''}
        ${a.username ? `<div class="acc-row"><span class="flabel">Username</span><code>${esc(a.username)}</code></div>` : ''}
        ${a.password ? `<div class="acc-row"><span class="flabel">Password</span><code>${esc(a.password)}</code></div>` : ''}
        ${a.notes ? `<div class="acc-notes">${esc(a.notes)}</div>` : ''}
      </div>`).join('')}</div>`
  }

  const cards = personas.map((p) => {
    const c = personaColorRpt(p.id)
    const avatar = p.avatarDataUri
      ? `<img class="avatar" src="${p.avatarDataUri}" alt=""/>`
      : `<div class="avatar-ph">${esc(p.name.slice(0, 2).toUpperCase())}</div>`

    const fields = [
      fieldRow('Gender', p.gender),
      fieldRow('Birthdate', p.birthdate),
      fieldRow('Location', p.location),
      fieldRow('Nationality', p.nationality),
      fieldRow('Occupation', p.occupation),
      fieldRow('Email', p.email),
      fieldRow('Phone', p.phone),
      p.mailbox ? fieldRow('Mailbox', p.mailbox.address) : ''
    ].filter(Boolean).join('')

    const tags = (p.tags ?? []).length
      ? `<div class="tags">${(p.tags ?? []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>`
      : ''

    return `<div class="card searchable" data-status="${esc(p.status)}">
      <div class="card-hd" style="border-bottom-color:${c}33">
        <div class="av-wrap" style="border-color:${c}88">${avatar}</div>
        <div class="card-name">
          <div class="pname">${esc(p.name)}</div>
          <div class="phandle">@${esc(p.handle)}</div>
        </div>
        ${statusBadge(p.status)}
      </div>
      ${p.bio ? `<div class="bio">${esc(p.bio)}</div>` : ''}
      ${tags}
      ${fields ? `<div class="fields">${fields}</div>` : ''}
      ${accountsHtml(p.accounts ?? [])}
      ${p.backstory ? `<div class="backstory"><div class="slabel">Backstory</div><pre class="prose">${esc(p.backstory)}</pre></div>` : ''}
    </div>`
  }).join('\n')

  const statuses = ['active', 'draft', 'burned']
  const counts = statuses.reduce((m, s) => { m[s] = personas.filter((p) => p.status === s).length; return m }, {} as Record<string, number>)
  const filterBar = personas.length > 1 ? `<div class="filterbar">
    <button class="filt active" data-status="">All (${personas.length})</button>
    ${statuses.filter((s) => counts[s] > 0).map((s) => `<button class="filt" data-status="${esc(s)}">${esc(s[0].toUpperCase() + s.slice(1))} (${counts[s]})</button>`).join('')}
  </div>` : ''

  return `<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Sock Puppet Export</title>
<style>
  :root{ --bg:#f4f6fb; --panel:#ffffff; --ink:#0f172a; --muted:#64748b; --line:#e2e8f0; --accent:#2563eb; --ok:#059669; --shadow:0 1px 3px rgba(15,23,42,.08),0 8px 24px rgba(15,23,42,.06); }
  html[data-theme="dark"]{ --bg:#0b1120; --panel:#111a2e; --ink:#e2e8f0; --muted:#94a3b8; --line:#1e293b; --accent:#60a5fa; --ok:#34d399; --shadow:0 1px 3px rgba(0,0,0,.4),0 8px 24px rgba(0,0,0,.3); }
  *{ box-sizing:border-box; }
  body{ font:14px/1.6 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif; color:var(--ink); background:var(--bg); margin:0; }
  a{ color:var(--accent); }
  .topbar{ display:flex; align-items:center; gap:12px; padding:14px 24px; border-bottom:1px solid var(--line); background:var(--panel); }
  .logo{ width:22px; height:22px; border-radius:5px; }
  .brand{ font-weight:700; font-size:14px; letter-spacing:.4px; color:var(--accent); }
  .sub{ font-size:12px; color:var(--muted); }
  .spacer{ flex:1; }
  .toolbtns{ display:flex; gap:8px; }
  .toolbtns button{ cursor:pointer; border:1px solid var(--line); background:var(--panel); color:var(--muted); border-radius:8px; padding:6px 12px; font-size:12px; }
  .toolbtns button:hover{ color:var(--ink); border-color:var(--accent); }
  .toolbar{ display:flex; align-items:center; gap:12px; padding:10px 24px; border-bottom:1px solid var(--line); background:var(--panel); flex-wrap:wrap; }
  .searchbox{ flex:1; min-width:180px; }
  .searchbox input{ width:100%; background:var(--bg); border:1px solid var(--line); color:var(--ink); border-radius:8px; padding:7px 12px; font-size:13px; outline:none; }
  .searchbox input:focus{ border-color:var(--accent); }
  .filterbar{ display:flex; gap:6px; flex-wrap:wrap; }
  .filt{ cursor:pointer; border:1px solid var(--line); background:var(--bg); color:var(--muted); border-radius:20px; padding:4px 13px; font-size:12px; font-weight:500; }
  .filt:hover{ color:var(--ink); border-color:var(--accent); }
  .filt.active{ background:var(--accent); color:#fff; border-color:var(--accent); }
  .grid{ display:grid; grid-template-columns:repeat(auto-fill,minmax(290px,1fr)); gap:16px; padding:24px; }
  .card{ background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:16px; display:flex; flex-direction:column; gap:10px; box-shadow:var(--shadow); }
  .card-hd{ display:flex; align-items:center; gap:12px; padding-bottom:12px; border-bottom:1px solid; }
  .av-wrap{ width:50px; height:50px; border-radius:12px; overflow:hidden; border:2px solid; flex-shrink:0; }
  .avatar{ width:100%; height:100%; object-fit:cover; display:block; }
  .avatar-ph{ width:100%; height:100%; display:flex; align-items:center; justify-content:center; background:var(--bg); font-weight:700; font-size:16px; color:var(--muted); }
  .card-name{ flex:1; min-width:0; }
  .pname{ font-weight:700; font-size:14px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .phandle{ font-size:12px; color:var(--muted); }
  .sbadge{ font-size:10px; font-weight:700; padding:2px 9px; border-radius:20px; white-space:nowrap; text-transform:uppercase; letter-spacing:.3px; flex-shrink:0; }
  .bio{ font-size:13px; color:var(--muted); font-style:italic; }
  .tags{ display:flex; gap:5px; flex-wrap:wrap; }
  .tag{ font-size:10px; font-weight:600; text-transform:uppercase; letter-spacing:.4px; padding:2px 8px; border-radius:20px; background:color-mix(in srgb,var(--accent) 14%,transparent); color:var(--accent); }
  .fields{ border:1px solid var(--line); border-radius:10px; padding:10px 12px; display:flex; flex-direction:column; gap:4px; }
  .frow{ display:flex; justify-content:space-between; gap:8px; font-size:12px; }
  .flabel{ color:var(--muted); flex-shrink:0; }
  .fval{ font-weight:500; text-align:right; word-break:break-all; }
  .slabel{ font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; color:var(--muted); margin-bottom:6px; }
  .accs{ border:1px solid var(--line); border-radius:10px; padding:10px 12px; }
  .acc{ padding:7px 0; border-bottom:1px solid var(--line); }
  .acc:last-child{ border-bottom:0; padding-bottom:0; }
  .acc:first-of-type{ padding-top:0; }
  .acc-plat{ font-weight:600; font-size:13px; margin-bottom:3px; }
  .acc-url{ font-size:11px; word-break:break-all; margin-bottom:2px; }
  .acc-row{ display:flex; justify-content:space-between; gap:8px; font-size:12px; margin-bottom:1px; }
  .acc-row code{ font:11px ui-monospace,Menlo,monospace; word-break:break-all; color:var(--muted); }
  .acc-notes{ color:var(--muted); font-size:11px; margin-top:3px; }
  .created{ font-size:10px; font-weight:700; color:var(--ok); text-transform:uppercase; }
  .backstory .prose{ white-space:pre-wrap; font:13px/1.55 inherit; margin:0; color:var(--muted); }
  footer{ padding:14px 24px; border-top:1px solid var(--line); color:var(--muted); font-size:12px; }
  .hidden{ display:none !important; }
  @media print{
    .topbar .toolbtns,.filterbar,.searchbox{ display:none !important; }
    .card{ break-inside:avoid; box-shadow:none; }
  }
</style></head>
<body>
<div class="topbar">
  ${branded && opts?.logo ? `<img class="logo" src="${opts.logo}" alt=""/>` : ''}
  <div>
    ${branded ? '<div class="brand">GHOSTWIRE</div>' : ''}
    <div class="sub">Sock Puppet Export &middot; ${personas.length} persona${personas.length === 1 ? '' : 's'} &middot; ${esc(generated)}</div>
  </div>
  <div class="spacer"></div>
  <div class="toolbtns">
    <button id="themeBtn">&#9680; Theme</button>
    <button onclick="window.print()">&#9113; Print</button>
  </div>
</div>
<div class="toolbar">
  <div class="searchbox"><input id="search" type="search" placeholder="Search personas&hellip;" autocomplete="off"/></div>
  ${filterBar}
</div>
<div class="grid" id="grid">${cards}</div>
<footer>${branded ? 'Generated by GhostWire &mdash; OSINT Workbench. ' : ''}This document contains sensitive operational security information. Handle appropriately.</footer>
<script>
(function(){
  document.getElementById('themeBtn').addEventListener('click',function(){
    document.documentElement.setAttribute('data-theme',document.documentElement.getAttribute('data-theme')==='dark'?'light':'dark');
  });
  var cards=[].slice.call(document.querySelectorAll('.card.searchable'));
  var activeStatus='';
  function apply(){
    var q=document.getElementById('search').value.toLowerCase();
    cards.forEach(function(c){
      var ok=(!q||c.textContent.toLowerCase().includes(q))&&(!activeStatus||c.dataset.status===activeStatus);
      c.classList.toggle('hidden',!ok);
    });
  }
  document.getElementById('search').addEventListener('input',apply);
  document.querySelectorAll('.filt').forEach(function(b){
    b.addEventListener('click',function(){
      document.querySelectorAll('.filt').forEach(function(x){x.classList.remove('active');});
      b.classList.add('active');
      activeStatus=b.dataset.status;
      apply();
    });
  });
})();
</script>
</body></html>`
}
