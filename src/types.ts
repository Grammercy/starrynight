export interface ObserverLocation {
  latitude: number
  longitude: number
  altitudeMeters?: number
}

export interface StarRecord {
  id: string
  label?: string
  raHours: number
  decDegrees: number
  magnitude: number
}

export interface VisibleStar {
  id: string
  label?: string
  altitude: number
  azimuth: number
  magnitude: number
  screenBrightness: number
  size: number
}
