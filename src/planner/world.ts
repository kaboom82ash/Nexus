/**
 * The outside world for the daily digest: the weather (Open-Meteo, free, no
 * key) for a place you pick, kept in this browser only; and Wikipedia's
 * featured feed for the day (picture of the day, in the news, on this day).
 * Both are read straight from the browser.
 */
import { googleMock } from './google'

const PLACE_KEY = 'nexus.planner.digestPlace'
const UNIT_KEY = 'nexus.planner.digestUnits'

export interface Place {
  name: string
  lat: number
  lon: number
}

export const getPlace = (): Place | null => {
  try {
    return JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null')
  } catch {
    return null
  }
}
export const setPlace = (p: Place | null) => (p ? localStorage.setItem(PLACE_KEY, JSON.stringify(p)) : localStorage.removeItem(PLACE_KEY))
export const getUnits = (): 'F' | 'C' => (localStorage.getItem(UNIT_KEY) as 'F' | 'C') || (/^en-(US|LR|MM)$/i.test(navigator.language) ? 'F' : 'C')
export const setUnits = (u: 'F' | 'C') => localStorage.setItem(UNIT_KEY, u)

export async function findPlaces(q: string): Promise<Place[]> {
  if (googleMock()) return [{ name: `${q}, Sample`, lat: 40.71, lon: -74.01 }]
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&name=${encodeURIComponent(q)}`)
  const d = (await r.json()) as { results?: { name: string; admin1?: string; country?: string; latitude: number; longitude: number }[] }
  return (d.results ?? []).map((x) => ({ name: [x.name, x.admin1, x.country].filter(Boolean).join(', '), lat: x.latitude, lon: x.longitude }))
}

export function hereNow(): Promise<Place> {
  return new Promise((ok, fail) =>
    navigator.geolocation
      ? navigator.geolocation.getCurrentPosition(
          (p) => ok({ name: 'My location', lat: Math.round(p.coords.latitude * 100) / 100, lon: Math.round(p.coords.longitude * 100) / 100 }),
          () => fail(new Error('Location was not shared.')),
          { timeout: 10000 },
        )
      : fail(new Error('This browser cannot share a location.')),
  )
}

const WMO: Record<number, [string, string]> = {
  0: ['Clear', '☀️'],
  1: ['Mostly clear', '🌤'],
  2: ['Partly cloudy', '⛅'],
  3: ['Overcast', '☁️'],
  45: ['Fog', '🌫'],
  48: ['Freezing fog', '🌫'],
  51: ['Light drizzle', '🌦'],
  53: ['Drizzle', '🌦'],
  55: ['Heavy drizzle', '🌧'],
  61: ['Light rain', '🌦'],
  63: ['Rain', '🌧'],
  65: ['Heavy rain', '🌧'],
  66: ['Freezing rain', '🌧'],
  67: ['Freezing rain', '🌧'],
  71: ['Light snow', '🌨'],
  73: ['Snow', '🌨'],
  75: ['Heavy snow', '❄️'],
  77: ['Snow grains', '🌨'],
  80: ['Showers', '🌦'],
  81: ['Showers', '🌧'],
  82: ['Heavy showers', '⛈'],
  85: ['Snow showers', '🌨'],
  86: ['Snow showers', '❄️'],
  95: ['Thunderstorms', '⛈'],
  96: ['Thunderstorms with hail', '⛈'],
  99: ['Thunderstorms with hail', '⛈'],
}

export interface Weather {
  place: string
  icon: string
  text: string
  hi: number
  lo: number
  now?: number
  rain: number
  sunrise: string
  sunset: string
  unit: 'F' | 'C'
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export async function weatherFor(place: Place, day: Date): Promise<Weather> {
  const unit = getUnits()
  if (googleMock()) return { place: place.name, icon: '⛅', text: 'Partly cloudy', hi: unit === 'F' ? 48 : 9, lo: unit === 'F' ? 36 : 2, now: unit === 'F' ? 44 : 7, rain: 20, sunrise: '07:20', sunset: '16:38', unit }
  const u = new URL('https://api.open-meteo.com/v1/forecast')
  u.searchParams.set('latitude', String(place.lat))
  u.searchParams.set('longitude', String(place.lon))
  u.searchParams.set('daily', 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset')
  u.searchParams.set('timezone', 'auto')
  u.searchParams.set('start_date', ymd(day))
  u.searchParams.set('end_date', ymd(day))
  if (ymd(day) === ymd(new Date())) u.searchParams.set('current', 'temperature_2m')
  if (unit === 'F') u.searchParams.set('temperature_unit', 'fahrenheit')
  const r = await fetch(u.toString())
  if (!r.ok) throw new Error(`The weather service answered ${r.status}.`)
  const d = (await r.json()) as {
    current?: { temperature_2m: number }
    daily: { weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: (number | null)[]; sunrise: string[]; sunset: string[] }
  }
  const [text, icon] = WMO[d.daily.weather_code[0]] ?? ['—', '🌡']
  const hm = (iso: string) => (iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '')
  return {
    place: place.name,
    icon,
    text,
    hi: Math.round(d.daily.temperature_2m_max[0]),
    lo: Math.round(d.daily.temperature_2m_min[0]),
    now: d.current ? Math.round(d.current.temperature_2m) : undefined,
    rain: d.daily.precipitation_probability_max[0] ?? 0,
    sunrise: hm(d.daily.sunrise[0]),
    sunset: hm(d.daily.sunset[0]),
    unit,
  }
}

export const weatherLine = (w: Weather) =>
  `${w.icon} ${w.text}, ${w.hi}°/${w.lo}°${w.unit}${w.rain ? `, ${w.rain}% chance of rain` : ''} in ${w.place}. Sunrise ${w.sunrise}, sunset ${w.sunset}.`

export interface WorldItem {
  title: string
  text: string
  url?: string
  image?: string
}

export interface WorldDay {
  picture?: WorldItem
  news: WorldItem[]
  onThisDay: WorldItem[]
}

const strip = (h: string) => h.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

interface WikiPage {
  normalizedtitle?: string
  titles?: { normalized?: string }
  thumbnail?: { source: string }
  content_urls?: { desktop?: { page?: string } }
  extract?: string
}

/** Wikipedia's featured feed for a day (English). */
export async function worldFor(day: Date): Promise<WorldDay> {
  if (googleMock())
    return {
      picture: { title: 'Picture of the day', text: 'A sample photograph of a lighthouse at dusk.' },
      news: [{ title: 'In the news', text: 'A sample news line for testing.' }],
      onThisDay: [{ title: '1999', text: 'A sample event that happened on this day.' }],
    }
  const p = (n: number) => String(n).padStart(2, '0')
  const r = await fetch(`https://en.wikipedia.org/api/rest_v1/feed/featured/${day.getFullYear()}/${p(day.getMonth() + 1)}/${p(day.getDate())}`, { headers: { Accept: 'application/json' } })
  if (!r.ok) throw new Error(`Wikipedia answered ${r.status}.`)
  const d = (await r.json()) as {
    image?: { title?: string; thumbnail?: { source: string }; description?: { text?: string }; file_page?: string }
    news?: { story: string; links?: WikiPage[] }[]
    onthisday?: { text: string; year: number; pages?: WikiPage[] }[]
  }
  const pageUrl = (pg?: WikiPage) => pg?.content_urls?.desktop?.page
  return {
    picture: d.image
      ? { title: 'Picture of the day', text: strip(d.image.description?.text ?? d.image.title ?? '').slice(0, 300), image: d.image.thumbnail?.source, url: d.image.file_page }
      : undefined,
    news: (d.news ?? []).slice(0, 4).map((n) => ({ title: 'In the news', text: strip(n.story), url: pageUrl(n.links?.[0]), image: n.links?.find((l) => l.thumbnail)?.thumbnail?.source })),
    onThisDay: (d.onthisday ?? [])
      .sort((a, b) => b.year - a.year)
      .slice(0, 5)
      .map((o) => ({ title: String(o.year), text: strip(o.text), url: pageUrl(o.pages?.[0]), image: o.pages?.find((pg) => pg.thumbnail)?.thumbnail?.source })),
  }
}
