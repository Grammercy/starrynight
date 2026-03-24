import { Horizon, Observer } from 'astronomy-engine'

import type { ObserverLocation, StarRecord, VisibleStar } from '../types'

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function magnitudeToBrightness(magnitude: number) {
  const brightestVisible = -1.46
  const dimmestVisible = 6.5
  const minFlux = 10 ** (-0.4 * (dimmestVisible - brightestVisible))
  const relativeFlux = 10 ** (-0.4 * (magnitude - brightestVisible))
  const normalizedFlux = (relativeFlux - minFlux) / (1 - minFlux)

  return clamp(normalizedFlux ** 0.38, 0.16, 1)
}

export function computeVisibleStars(
  location: ObserverLocation,
  date: Date,
  catalog: StarRecord[],
) {
  const observer = new Observer(
    location.latitude,
    location.longitude,
    location.altitudeMeters ?? 0,
  )

  const visibleStars: VisibleStar[] = []

  for (const star of catalog) {
    const horizontal = Horizon(
      date,
      observer,
      star.raHours,
      star.decDegrees,
      'normal',
    )

    if (horizontal.altitude <= 0) {
      continue
    }

    const screenBrightness = magnitudeToBrightness(star.magnitude)
    const size = 1.4 + screenBrightness ** 0.9 * 7.4

    visibleStars.push({
      id: star.id,
      label: star.label,
      constellation: star.constellation,
      constellationName: star.constellationName,
      altitude: horizontal.altitude,
      azimuth: horizontal.azimuth,
      magnitude: star.magnitude,
      temperatureKelvin: star.temperatureKelvin,
      screenBrightness,
      size,
    })
  }

  return visibleStars.sort((left, right) => left.magnitude - right.magnitude)
}
