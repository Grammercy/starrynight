import * as THREE from 'three'

import type { SceneLabel, VisibleStar } from '../types'

const MAX_STAR_LABELS = 28
const MAX_CONSTELLATION_LABELS = 32
const STAR_LABEL_MAGNITUDE = 4.4
const CONSTELLATION_STAR_MAGNITUDE = 4.8

function brightnessWeight(magnitude: number) {
  return 10 ** (-0.4 * magnitude)
}

function sortByBrightness(left: VisibleStar, right: VisibleStar) {
  return left.magnitude - right.magnitude
}

export function buildSceneLabels(stars: VisibleStar[]): SceneLabel[] {
  const starLabels = stars
    .filter((star) => star.label && star.magnitude <= STAR_LABEL_MAGNITUDE)
    .sort(sortByBrightness)
    .slice(0, MAX_STAR_LABELS)
    .map(
      (star): SceneLabel => ({
        id: `star-${star.id}`,
        text: star.label!,
        altitude: star.altitude + 1.8,
        azimuth: star.azimuth,
        kind: 'star',
      }),
    )

  const constellationGroups = new Map<string, VisibleStar[]>()

  for (const star of stars) {
    if (
      !star.constellation ||
      !star.constellationName ||
      star.magnitude > CONSTELLATION_STAR_MAGNITUDE
    ) {
      continue
    }

    const group = constellationGroups.get(star.constellation) ?? []
    group.push(star)
    constellationGroups.set(star.constellation, group)
  }

  const constellationLabels = [...constellationGroups.values()]
    .filter((group) => group.length >= 2)
    .map((group): SceneLabel | null => {
      const brightest = [...group].sort(sortByBrightness)[0]

      let x = 0
      let y = 0
      let z = 0
      let totalWeight = 0

      for (const star of group) {
        const weight = brightnessWeight(star.magnitude)
        const altitude = THREE.MathUtils.degToRad(star.altitude)
        const azimuth = THREE.MathUtils.degToRad(star.azimuth)
        const vector = new THREE.Vector3(
          Math.cos(altitude) * Math.sin(azimuth),
          Math.sin(altitude),
          -Math.cos(altitude) * Math.cos(azimuth),
        )

        x += vector.x * weight
        y += vector.y * weight
        z += vector.z * weight
        totalWeight += weight
      }

      if (totalWeight === 0) {
        return null
      }

      const centroid = new THREE.Vector3(x / totalWeight, y / totalWeight, z / totalWeight)
      const horizontalLength = Math.hypot(centroid.x, centroid.z)
      const altitude = THREE.MathUtils.radToDeg(Math.atan2(centroid.y, horizontalLength))
      const azimuth =
        (THREE.MathUtils.radToDeg(Math.atan2(centroid.x, -centroid.z)) + 360) % 360

      if (altitude <= 1.5) {
        return null
      }

      return {
        id: `constellation-${brightest.constellation}`,
        text: brightest.constellationName ?? brightest.constellation ?? 'Constellation',
        altitude: altitude + 4,
        azimuth,
        kind: 'constellation',
      }
    })
    .filter((label): label is SceneLabel => label !== null)
    .sort((left, right) => right.altitude - left.altitude)
    .slice(0, MAX_CONSTELLATION_LABELS)

  return [...constellationLabels, ...starLabels]
}
