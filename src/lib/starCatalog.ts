import type { StarRecord } from '../types'

const YALE_BRIGHT_STAR_CATALOG_URL =
  'https://brettonw.github.io/YaleBrightStarCatalog/bsc5-short.json'
const CACHE_KEY = 'starrynight.online-star-catalog.v1'
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const MAX_VISIBLE_MAGNITUDE = 6.5

interface YaleBrightStarRecord {
  B?: string
  C?: string
  Dec?: string
  F?: string
  HR?: string
  K?: string
  N?: string
  RA?: string
  V?: string
}

const CONSTELLATION_NAMES: Record<string, string> = {
  And: 'Andromeda',
  Ant: 'Antlia',
  Aps: 'Apus',
  Aqr: 'Aquarius',
  Aql: 'Aquila',
  Ara: 'Ara',
  Ari: 'Aries',
  Aur: 'Auriga',
  Boo: 'Bootes',
  Cae: 'Caelum',
  Cam: 'Camelopardus',
  Cap: 'Capricornus',
  Car: 'Carina',
  Cas: 'Cassiopeia',
  Cen: 'Centaurus',
  Cep: 'Cepheus',
  Cet: 'Cetus',
  Cha: 'Chamaeleon',
  Cir: 'Circinus',
  CMa: 'Canis Major',
  CMi: 'Canis Minor',
  Cnc: 'Cancer',
  Col: 'Columba',
  Com: 'Coma Berenices',
  CrA: 'Corona Australis',
  CrB: 'Corona Borealis',
  Crt: 'Crater',
  Cru: 'Crux',
  Crv: 'Corvus',
  CVn: 'Canes Venatici',
  Cyg: 'Cygnus',
  Del: 'Delphinus',
  Dor: 'Dorado',
  Dra: 'Draco',
  Equ: 'Equuleus',
  Eri: 'Eridanus',
  For: 'Fornax',
  Gem: 'Gemini',
  Gru: 'Grus',
  Her: 'Hercules',
  Hor: 'Horologium',
  Hya: 'Hydra',
  Hyi: 'Hydrus',
  Ind: 'Indus',
  Lac: 'Lacerta',
  Leo: 'Leo',
  Lep: 'Lepus',
  Lib: 'Libra',
  LMi: 'Leo Minor',
  Lup: 'Lupus',
  Lyn: 'Lynx',
  Lyr: 'Lyra',
  Men: 'Mensa',
  Mic: 'Microscopium',
  Mon: 'Monoceros',
  Mus: 'Musca',
  Nor: 'Norma',
  Oct: 'Octans',
  Oph: 'Ophiuchus',
  Ori: 'Orion',
  Pav: 'Pavo',
  Peg: 'Pegasus',
  Per: 'Perseus',
  Phe: 'Phoenix',
  Pic: 'Pictor',
  PsA: 'Piscis Austrinus',
  Psc: 'Pisces',
  Pup: 'Puppis',
  Pyx: 'Pyxis',
  Ret: 'Reticulum',
  Sco: 'Scorpius',
  Scl: 'Sculptor',
  Sct: 'Scutum',
  Ser: 'Serpens',
  Sex: 'Sextans',
  Sge: 'Sagitta',
  Sgr: 'Sagittarius',
  Tau: 'Taurus',
  Tel: 'Telescopium',
  TrA: 'Triangulum Australe',
  Tri: 'Triangulum',
  Tuc: 'Tucana',
  UMa: 'Ursa Major',
  UMi: 'Ursa Minor',
  Vel: 'Vela',
  Vir: 'Virgo',
  Vol: 'Volans',
  Vul: 'Vulpecula',
}

interface CachedCatalogPayload {
  cachedAt: number
  catalog: StarRecord[]
}

function parseRightAscensionHours(value: string) {
  const match =
    /^\s*(\d{1,2})h\s+(\d{1,2})m\s+(\d{1,2}(?:\.\d+)?)s\s*$/u.exec(value)

  if (!match) {
    throw new Error(`Unable to parse right ascension: ${value}`)
  }

  const [, hours, minutes, seconds] = match
  return Number(hours) + Number(minutes) / 60 + Number(seconds) / 3600
}

function parseDeclinationDegrees(value: string) {
  const match =
    /^\s*([+-])(\d{1,2})°\s+(\d{1,2})′\s+(\d{1,2}(?:\.\d+)?)″\s*$/u.exec(value)

  if (!match) {
    throw new Error(`Unable to parse declination: ${value}`)
  }

  const [, sign, degrees, minutes, seconds] = match
  const absoluteDegrees =
    Number(degrees) + Number(minutes) / 60 + Number(seconds) / 3600

  return sign === '-' ? -absoluteDegrees : absoluteDegrees
}

function toNumber(value?: string) {
  if (!value) {
    return undefined
  }

  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function buildStarLabel(record: YaleBrightStarRecord) {
  if (record.N) {
    return record.N
  }

  if (record.B && record.C) {
    return `${record.B} ${record.C}`
  }

  if (record.F && record.C) {
    return `${record.F} ${record.C}`
  }

  return undefined
}

function normalizeRecord(record: YaleBrightStarRecord): StarRecord | null {
  if (!record.HR || !record.RA || !record.Dec) {
    return null
  }

  const magnitude = toNumber(record.V)
  if (magnitude === undefined || magnitude > MAX_VISIBLE_MAGNITUDE) {
    return null
  }

  const normalizedRecord: StarRecord = {
    id: `hr-${record.HR}`,
    raHours: parseRightAscensionHours(record.RA),
    decDegrees: parseDeclinationDegrees(record.Dec),
    magnitude,
  }

  const label = buildStarLabel(record)
  if (label) {
    normalizedRecord.label = label
  }

  if (record.C) {
    normalizedRecord.constellation = record.C
    normalizedRecord.constellationName = CONSTELLATION_NAMES[record.C] ?? record.C
  }

  const temperatureKelvin = toNumber(record.K)
  if (temperatureKelvin !== undefined) {
    normalizedRecord.temperatureKelvin = temperatureKelvin
  }

  return normalizedRecord
}

function readCachedCatalog() {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    const raw = window.localStorage.getItem(CACHE_KEY)
    if (!raw) {
      return null
    }

    const payload = JSON.parse(raw) as CachedCatalogPayload
    const age = Date.now() - payload.cachedAt

    if (!Array.isArray(payload.catalog) || age > CACHE_TTL_MS) {
      return null
    }

    return payload.catalog
  } catch {
    return null
  }
}

function writeCachedCatalog(catalog: StarRecord[]) {
  if (typeof window === 'undefined') {
    return
  }

  try {
    const payload: CachedCatalogPayload = {
      cachedAt: Date.now(),
      catalog,
    }

    window.localStorage.setItem(CACHE_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage failures so the live catalog can still be used.
  }
}

export async function loadOnlineStarCatalog(signal?: AbortSignal) {
  try {
    const response = await fetch(YALE_BRIGHT_STAR_CATALOG_URL, {
      signal,
      mode: 'cors',
    })

    if (!response.ok) {
      throw new Error(`Catalog request failed with ${response.status}`)
    }

    const payload = (await response.json()) as YaleBrightStarRecord[]
    const catalog = payload
      .map((record) => normalizeRecord(record))
      .filter((record): record is StarRecord => record !== null)

    writeCachedCatalog(catalog)
    return catalog
  } catch (error) {
    const cachedCatalog = readCachedCatalog()
    if (cachedCatalog) {
      return cachedCatalog
    }

    throw error
  }
}
