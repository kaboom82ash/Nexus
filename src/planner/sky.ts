/**
 * The day's sky, worked out in the browser (no service needed): the Moon's
 * phase and sign, where the Sun and the bright planets stand in the zodiac,
 * which ones sit close together, which look retrograde, and whether each is
 * an evening or morning sight. Planet positions use JPL's approximate
 * orbital elements (good to a fraction of a degree, 1800–2050); the Moon
 * uses a short series (about a degree). Plenty for a daily note, not for
 * navigation.
 */

const RAD = Math.PI / 180
const norm360 = (x: number) => ((x % 360) + 360) % 360

export const SIGNS = ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces']
export const SIGN_GLYPH = ['♈', '♉', '♊', '♋', '♌', '♍', '♎', '♏', '♐', '♑', '♒', '♓']
export const signOf = (lon: number) => SIGNS[Math.floor(norm360(lon) / 30)]

// a, e, I, L, long. perihelion, long. node; then rates per century.
const ELEMENTS: Record<string, [number[], number[]]> = {
  Mercury: [[0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593], [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081]],
  Venus: [[0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255], [0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418]],
  Earth: [[1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0], [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0]],
  Mars: [[1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891], [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]],
  Jupiter: [[5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909], [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]],
  Saturn: [[9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448], [-0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]],
}

const jd = (d: Date) => d.getTime() / 86400000 + 2440587.5

function helio(name: string, T: number): [number, number, number] {
  const [base, rate] = ELEMENTS[name]
  const [a, e, I, L, wbar, node] = base.map((v, i) => v + rate[i] * T)
  const w = wbar - node
  const M = norm360(L - wbar) * RAD
  let E = M + e * Math.sin(M)
  for (let i = 0; i < 8; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E))
  const xp = a * (Math.cos(E) - e)
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E)
  const [cw, sw, cO, sO, cI, sI] = [Math.cos(w * RAD), Math.sin(w * RAD), Math.cos(node * RAD), Math.sin(node * RAD), Math.cos(I * RAD), Math.sin(I * RAD)]
  return [
    (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp,
    (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp,
    sw * sI * xp + cw * sI * yp,
  ]
}

/** Geocentric ecliptic longitude (degrees) of a planet, the Sun or the Moon. */
export function longitude(body: string, d: Date): number {
  const J = jd(d)
  const T = (J - 2451545) / 36525
  if (body === 'Moon') {
    const n = J - 2451545
    const L = 218.316 + 13.176396 * n
    const M = (134.963 + 13.064993 * n) * RAD
    const Ms = (357.529 + 0.98560028 * n) * RAD
    const D = (297.85 + 12.190749 * n) * RAD
    return norm360(L + 6.289 * Math.sin(M) + 1.274 * Math.sin(2 * D - M) + 0.658 * Math.sin(2 * D) - 0.186 * Math.sin(Ms) + 0.214 * Math.sin(2 * M))
  }
  const earth = helio('Earth', T)
  if (body === 'Sun') return norm360(Math.atan2(-earth[1], -earth[0]) / RAD)
  const p = helio(body, T)
  return norm360(Math.atan2(p[1] - earth[1], p[0] - earth[0]) / RAD)
}

const SYNODIC = 29.530588853
const NEW_MOON_2000 = Date.UTC(2000, 0, 6, 18, 14) // a known new moon

export interface MoonInfo {
  /** Days since new moon. */
  age: number
  /** 0–1 lit. */
  lit: number
  name: string
  emoji: string
  sign: string
  /** Days to the next full and new moons. */
  toFull: number
  toNew: number
}

export function moon(d: Date): MoonInfo {
  const age = (((d.getTime() - NEW_MOON_2000) / 86400000) % SYNODIC + SYNODIC) % SYNODIC
  const lit = (1 - Math.cos((2 * Math.PI * age) / SYNODIC)) / 2
  const f = age / SYNODIC
  const phases: [number, string, string][] = [
    [0.0339, 'New moon', '🌑'],
    [0.216, 'Waxing crescent', '🌒'],
    [0.284, 'First quarter', '🌓'],
    [0.466, 'Waxing gibbous', '🌔'],
    [0.534, 'Full moon', '🌕'],
    [0.716, 'Waning gibbous', '🌖'],
    [0.784, 'Last quarter', '🌗'],
    [0.966, 'Waning crescent', '🌘'],
    [1.01, 'New moon', '🌑'],
  ]
  const [, name, emoji] = phases.find(([lim]) => f < lim)!
  const toFull = (SYNODIC / 2 - age + SYNODIC) % SYNODIC
  return { age, lit, name, emoji, sign: signOf(longitude('Moon', d)), toFull, toNew: SYNODIC - age }
}

export interface PlanetInfo {
  name: string
  lon: number
  sign: string
  glyph: string
  retrograde: boolean
  /** Degrees east (+) or west (−) of the Sun. */
  elongation: number
  when: 'evening' | 'morning' | 'hidden'
}

const PLANETS = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn']

export function planets(d: Date): PlanetInfo[] {
  const sun = longitude('Sun', d)
  const next = new Date(d.getTime() + 86400000)
  return PLANETS.map((name) => {
    const lon = longitude(name, d)
    const step = ((longitude(name, next) - lon + 540) % 360) - 180
    const elong = ((lon - sun + 540) % 360) - 180
    return {
      name,
      lon,
      sign: signOf(lon),
      glyph: SIGN_GLYPH[Math.floor(lon / 30)],
      retrograde: step < 0,
      elongation: elong,
      when: Math.abs(elong) < 15 ? 'hidden' : elong > 0 ? 'evening' : 'morning',
    }
  })
}

const sep = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)

/** Plain-language lines about the day's sky. */
export function skyNotes(d: Date): string[] {
  const noon = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12)
  const m = moon(noon)
  const sun = longitude('Sun', noon)
  const ps = planets(noon)
  const out: string[] = []
  out.push(
    `${m.emoji} ${m.name}, ${Math.round(m.lit * 100)}% lit, in ${m.sign}. ${m.toFull < 1 ? 'Full tonight.' : m.toNew < 1 ? 'New tonight.' : m.toFull < m.toNew ? `Full in ${Math.round(m.toFull)} day${Math.round(m.toFull) === 1 ? '' : 's'}.` : `New in ${Math.round(m.toNew)} day${Math.round(m.toNew) === 1 ? '' : 's'}.`}`,
  )
  out.push(`☉ The Sun is in ${signOf(sun)}.`)
  const moonLon = longitude('Moon', noon)
  const bodies = [{ name: 'the Moon', lon: moonLon }, ...ps.map((p) => ({ name: p.name, lon: p.lon }))]
  for (let i = 0; i < bodies.length; i++)
    for (let j = i + 1; j < bodies.length; j++) {
      const s = sep(bodies[i].lon, bodies[j].lon)
      if (s < (i === 0 ? 6 : 4)) out.push(`✨ ${cap(bodies[i].name)} and ${bodies[j].name} line up in ${signOf(bodies[j].lon)}, ${s.toFixed(1)}° apart.`)
    }
  const retro = ps.filter((p) => p.retrograde)
  if (retro.length) out.push(`↺ Retrograde: ${retro.map((p) => p.name).join(', ')}.`)
  const eve = ps.filter((p) => p.when === 'evening').map((p) => p.name)
  const morn = ps.filter((p) => p.when === 'morning').map((p) => p.name)
  if (eve.length) out.push(`🌆 Evening sky: ${eve.join(', ')}.`)
  if (morn.length) out.push(`🌅 Before dawn: ${morn.join(', ')}.`)
  out.push(`Planets: ${ps.map((p) => `${p.name} ${p.glyph} ${p.sign}`).join(' · ')}.`)
  return out
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
