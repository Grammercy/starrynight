import type { ObserverLocation } from '../types'

const GEO_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 0,
  timeout: 15000,
}

function toObserverLocation(
  coords: GeolocationCoordinates,
): ObserverLocation {
  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
    altitudeMeters: coords.altitude ?? 0,
  }
}

export function describeGeolocationError(error: GeolocationPositionError) {
  switch (error.code) {
    case error.PERMISSION_DENIED:
      return 'Location permission was denied. Starry Night needs your exact device location to map the sky above you.'
    case error.POSITION_UNAVAILABLE:
      return 'Your device could not determine a precise location. Try moving to a spot with a clearer signal and retry.'
    case error.TIMEOUT:
      return 'Location took too long to resolve. Retry when your device has a stronger GPS or network signal.'
    default:
      return 'Location could not be resolved right now. Please try again in a moment.'
  }
}

export function getPreciseLocation(): Promise<ObserverLocation> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation is not supported in this browser.'))
      return
    }

    navigator.geolocation.getCurrentPosition(
      (position) => resolve(toObserverLocation(position.coords)),
      reject,
      GEO_OPTIONS,
    )
  })
}

export function watchPreciseLocation(
  onChange: (location: ObserverLocation) => void,
  onError?: (error: GeolocationPositionError) => void,
) {
  if (!navigator.geolocation) {
    return () => {}
  }

  const watchId = navigator.geolocation.watchPosition(
    (position) => onChange(toObserverLocation(position.coords)),
    (error) => onError?.(error),
    GEO_OPTIONS,
  )

  return () => navigator.geolocation.clearWatch(watchId)
}
