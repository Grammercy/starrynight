import { Horizon, Observer } from 'astronomy-engine'

import type { ObserverLocation, StarRecord, VisibleStar } from '../types'

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function magnitudeToBrightness(magnitude: number) {
  const normalized = 1 - (magnitude + 1.5) / 8
  return clamp(normalized, 0.12, 1)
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

    visibleStars.push({
      id: star.id,
      label: star.label,
      altitude: horizontal.altitude,
      azimuth: horizontal.azimuth,
      magnitude: star.magnitude,
      screenBrightness,
      size: 1.2 + screenBrightness * 5.6,
    })
  }

  return visibleStars.sort((left, right) => left.magnitude - right.magnitude)
}
