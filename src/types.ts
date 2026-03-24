export interface ObserverLocation {
  latitude: number
  longitude: number
  altitudeMeters?: number
}

export interface StarRecord {
  id: string
  label?: string
  constellation?: string
  constellationName?: string
  raHours: number
  decDegrees: number
  magnitude: number
  temperatureKelvin?: number
}

export interface VisibleStar {
  id: string
  label?: string
  constellation?: string
  constellationName?: string
  altitude: number
  azimuth: number
  magnitude: number
  temperatureKelvin?: number
  screenBrightness: number
  size: number
}

export interface SceneLabel {
  id: string
  text: string
  altitude: number
  azimuth: number
  kind: 'star' | 'constellation'
}
