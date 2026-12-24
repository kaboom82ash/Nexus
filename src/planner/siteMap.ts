/**
 * Every website the planner knows about, grouped by site (domain): bookmarks on
 * projects and workstreams, and web links on tasks. Visits are counted on this
 * device whenever you open a web link from inside the planner.
 */
import { store } from './store'

export const VISITS_KEY = 'nexus.planner.siteVisits.v1'
type Visits = Record<string, { n: number; last: string }>

export function siteOf(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    return null
  }
}

export function readVisits(): Visits {
  try {
    const v = JSON.parse(localStorage.getItem(VISITS_KEY) ?? '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

export function recordVisit(url: string) {
  const site = siteOf(url)
  if (!site) return
  const v = readVisits()
  v[site] = { n: (v[site]?.n ?? 0) + 1, last: new Date().toISOString() }
  localStorage.setItem(VISITS_KEY, JSON.stringify(v))
  window.dispatchEvent(new Event('nexus-visits'))
}

/** Counts a visit for any web link clicked in the planner (left, middle or keyboard). */
export function installVisitTracking(): () => void {
  const on = (e: MouseEvent) => {
    if (e.type === 'auxclick' && e.button !== 1) return
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
    if (a && /^https?:/i.test(a.href) && !/mail\.google\.com|calendar\.google\.com/.test(a.href)) recordVisit(a.href)
  }
  document.addEventListener('click', on, true)
  document.addEventListener('auxclick', on, true)
  return () => {
    document.removeEventListener('click', on, true)
    document.removeEventListener('auxclick', on, true)
  }
}

export interface SitePage {
  url: string
  title: string
  projectId: string
  workstreamId: string | null
  taskId: string | null
  kind: 'bookmark' | 'task link'
}

export interface Site {
  site: string
  pages: SitePage[]
  projects: string[]
  visits: number
  lastVisit: string | null
}

export function allSites(projectFilter = ''): Site[] {
  const pages: SitePage[] = []
  for (const b of store.list('bookmarks')) pages.push({ url: b.url, title: b.title, projectId: b.projectId, workstreamId: b.workstreamId ?? null, taskId: null, kind: 'bookmark' })
  for (const l of store.list('links')) {
    if (l.kind !== 'url' || !l.url) continue
    const t = l.taskId ? store.get('tasks', l.taskId) : undefined
    const pid = t?.projectId ?? l.projectId
    if (!pid) continue
    pages.push({ url: l.url, title: l.title, projectId: pid, workstreamId: t?.workstreamId ?? null, taskId: t?.id ?? null, kind: 'task link' })
  }
  const visits = readVisits()
  const by = new Map<string, Site>()
  for (const pg of pages) {
    if (projectFilter && pg.projectId !== projectFilter) continue
    if (!store.get('projects', pg.projectId)) continue
    const s = siteOf(pg.url)
    if (!s) continue
    let site = by.get(s)
    if (!site) {
      site = { site: s, pages: [], projects: [], visits: visits[s]?.n ?? 0, lastVisit: visits[s]?.last ?? null }
      by.set(s, site)
    }
    site.pages.push(pg)
    if (!site.projects.includes(pg.projectId)) site.projects.push(pg.projectId)
  }
  return [...by.values()].sort((a, b) => b.visits - a.visits || b.pages.length - a.pages.length || a.site.localeCompare(b.site))
}

export interface NetNode {
  id: string
  kind: 'project' | 'site'
  label: string
  x: number
  y: number
  r: number
  color: string
}

/** A small force layout: projects on a ring, sites pulled towards the projects that use them. */
export function layoutNetwork(sites: Site[], w: number, h: number): { nodes: NetNode[]; edges: [string, string][] } {
  const pids = [...new Set(sites.flatMap((s) => s.projects))]
  const cx = w / 2
  const cy = h / 2
  const ring = Math.min(w, h) * (pids.length > 1 ? 0.3 : 0)
  const maxV = Math.max(1, ...sites.map((s) => s.visits))
  const nodes: NetNode[] = pids.map((id, i) => {
    const pr = store.get('projects', id)!
    const a = (i / pids.length) * Math.PI * 2 - Math.PI / 2
    return { id: `p:${id}`, kind: 'project', label: `${pr.icon ? `${pr.icon} ` : ''}${pr.name}`, x: cx + Math.cos(a) * ring, y: cy + Math.sin(a) * ring, r: 22, color: pr.color }
  })
  const edges: [string, string][] = []
  sites.forEach((s, i) => {
    const linked = nodes.filter((n) => s.projects.includes(n.id.slice(2)))
    const mx = linked.reduce((t, n) => t + n.x, 0) / linked.length
    const my = linked.reduce((t, n) => t + n.y, 0) / linked.length
    const a = i * 2.39996
    const r = 9 + 25 * Math.sqrt(s.visits / maxV) + Math.min(6, s.pages.length)
    nodes.push({ id: `s:${s.site}`, kind: 'site', label: s.site, x: mx + Math.cos(a) * 60, y: my + Math.sin(a) * 60, r, color: linked[0]?.color ?? '#64748b' })
    for (const p of s.projects) edges.push([`p:${p}`, `s:${s.site}`])
  })
  const idx = new Map(nodes.map((n, i) => [n.id, i]))
  for (let it = 0; it < 220; it++) {
    const k = 1 - it / 220
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i]
      if (a.kind === 'project' && pids.length > 1) continue
      let fx = 0
      let fy = 0
      for (let j = 0; j < nodes.length; j++) {
        if (i === j) continue
        const b = nodes[j]
        let dx = a.x - b.x
        let dy = a.y - b.y
        let d = Math.hypot(dx, dy)
        if (d < 0.01) {
          dx = Math.random() - 0.5
          dy = Math.random() - 0.5
          d = 0.5
        }
        const min = a.r + b.r + 14
        if (d < min * 2.2) {
          const push = ((min * 2.2 - d) / d) * 0.12
          fx += dx * push
          fy += dy * push
        }
      }
      for (const [pa, sb] of edges) {
        if (sb !== a.id) continue
        const p = nodes[idx.get(pa)!]
        const dx = p.x - a.x
        const dy = p.y - a.y
        const d = Math.hypot(dx, dy)
        const want = p.r + a.r + 50
        fx += (dx / (d || 1)) * (d - want) * 0.05
        fy += (dy / (d || 1)) * (d - want) * 0.05
      }
      a.x = Math.max(a.r + 4, Math.min(w - a.r - 4, a.x + fx * k))
      a.y = Math.max(a.r + 4, Math.min(h - a.r - 14, a.y + fy * k))
    }
  }
  return { nodes, edges }
}
