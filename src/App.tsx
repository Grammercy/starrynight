import {
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from 'react'

import './App.css'
import { SkyDome } from './components/SkyDome'
import { buildSceneLabels } from './lib/labels'
import {
  describeGeolocationError,
  getPreciseLocation,
  watchPreciseLocation,
} from './lib/location'
import { loadOnlineStarCatalog } from './lib/starCatalog'
import { computeVisibleStars } from './lib/sky'
import type { ObserverLocation, StarRecord } from './types'

function App() {
  const [geoStatus, setGeoStatus] = useState<
    'idle' | 'requesting' | 'ready' | 'denied' | 'error'
  >('idle')
  const [geoMessage, setGeoMessage] = useState(
    'Preparing to request your exact location.',
  )
  const [location, setLocation] = useState<ObserverLocation | null>(null)
  const [locationRequestKey, setLocationRequestKey] = useState(0)
  const [catalog, setCatalog] = useState<StarRecord[]>([])
  const [catalogStatus, setCatalogStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  )
  const [now, setNow] = useState(() => new Date())
  const [liveMode, setLiveMode] = useState(true)
  const [timeOffsetMinutes, setTimeOffsetMinutes] = useState(0)

  const targetDate = liveMode
    ? now
    : new Date(now.getTime() + timeOffsetMinutes * 60_000)
  const deferredDate = useDeferredValue(targetDate)
  const visibleStars = useMemo(
    () =>
      location && catalogStatus === 'ready'
        ? computeVisibleStars(location, deferredDate, catalog)
        : [],
    [catalog, catalogStatus, location, deferredDate],
  )
  const sceneLabels = useMemo(() => buildSceneLabels(visibleStars), [visibleStars])

  useEffect(() => {
    const abortController = new AbortController()

    async function loadCatalog() {
      try {
        const payload = await loadOnlineStarCatalog(abortController.signal)
        if (abortController.signal.aborted) {
          return
        }

        setCatalog(payload)
        setCatalogStatus('ready')
      } catch {
        if (abortController.signal.aborted) {
          return
        }

        setCatalogStatus('error')
      }
    }

    loadCatalog()

    return () => {
      abortController.abort()
    }
  }, [])

  useEffect(() => {
    const interval = window.setInterval(() => {
      setNow(new Date())
    }, 10_000)

    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    let cancelled = false
    let stopWatching = () => {}

    async function resolveLocation() {
      setGeoStatus('requesting')
      setGeoMessage('Requesting precise geolocation from your browser.')

      try {
        const initialLocation = await getPreciseLocation()
        if (cancelled) {
          return
        }

        setLocation(initialLocation)
        setGeoStatus('ready')
        setGeoMessage('Precise location locked. Mapping your local sky now.')

        stopWatching = watchPreciseLocation(
          (nextLocation) => {
            if (cancelled) {
              return
            }

            startTransition(() => {
              setLocation(nextLocation)
              setGeoStatus('ready')
              setGeoMessage('Sky refreshed using your latest device position.')
            })
          },
          (error) => {
            if (cancelled) {
              return
            }

            if (error.code === error.PERMISSION_DENIED) {
              setGeoStatus('denied')
            } else {
              setGeoStatus('error')
            }

            setGeoMessage(describeGeolocationError(error))
          },
        )
      } catch (error) {
        if (cancelled) {
          return
        }

        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          typeof error.code === 'number'
        ) {
          const geoError = error as GeolocationPositionError
          setGeoStatus(
            geoError.code === geoError.PERMISSION_DENIED ? 'denied' : 'error',
          )
          setGeoMessage(describeGeolocationError(geoError))
          return
        }

        setGeoStatus('error')
        setGeoMessage(
          error instanceof Error
            ? error.message
            : 'Location could not be resolved.',
        )
      }
    }

    resolveLocation()

    return () => {
      cancelled = true
      stopWatching()
    }
  }, [locationRequestKey])

  const handleRetry = () => {
    setGeoStatus('idle')
    setGeoMessage('Retrying geolocation request.')
    setLocation(null)
    setNow(new Date())
    setLocationRequestKey((value) => value + 1)
  }

  const handleTimeChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = Number(event.target.value)

    startTransition(() => {
      setLiveMode(false)
      setTimeOffsetMinutes(value)
    })
  }

  const handleResetTime = () => {
    startTransition(() => {
      setLiveMode(true)
      setTimeOffsetMinutes(0)
      setNow(new Date())
    })
  }

  const formatter = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'full',
    timeStyle: 'medium',
  })

  const statusLabel = {
    idle: 'Awaiting location',
    requesting: 'Requesting location',
    ready: 'Sky synchronized',
    denied: 'Location blocked',
    error: 'Location unavailable',
  }[geoStatus]

  return (
    <main className="app-shell">
      <section className="sky-stage">
        <SkyDome stars={visibleStars} labels={sceneLabels} />
        <div className="sky-glow" />
        <div className="overlay">
          <header className="masthead">
            <p className="eyebrow">Precise Local Night Sky</p>
            <h1>Look up from exactly where you are.</h1>
            <p className="lede">
              Starry Night uses your current latitude and longitude to draw the
              visible star field above your head right now using the live Yale
              Bright Star Catalog. Coordinates stay in your browser, and the
              Sun is intentionally excluded.
            </p>
          </header>

          <section className="control-panel">
            <div className="status-row">
              <div>
                <p className="panel-label">Geolocation</p>
                <p className={`status status-${geoStatus}`}>{statusLabel}</p>
              </div>
              {(geoStatus === 'denied' || geoStatus === 'error') && (
                <button className="ghost-button" onClick={handleRetry}>
                  Retry location
                </button>
              )}
            </div>

            <p className="supporting-copy">{geoMessage}</p>
            <p className="supporting-copy">
              Drag the sky or use the arrow keys to pan your camera from the
              Earth surface.
            </p>
            <p className="supporting-copy">
              Press <code>+</code> and <code>-</code> to zoom. Individual
              star names appear once you zoom in further.
            </p>

            <div className="telemetry-grid">
              <article>
                <p className="panel-label">Coordinates</p>
                <p className="data-point">
                  {location
                    ? `${location.latitude.toFixed(5)}°, ${location.longitude.toFixed(5)}°`
                    : 'Waiting for GPS'}
                </p>
              </article>
              <article>
                <p className="panel-label">Observer Time</p>
                <p className="data-point">{formatter.format(targetDate)}</p>
              </article>
              <article>
                <p className="panel-label">Visible Stars</p>
                <p className="data-point">
                  {catalogStatus === 'error'
                    ? 'Catalog unavailable'
                    : location && catalogStatus === 'ready'
                      ? visibleStars.length.toLocaleString()
                      : 'Loading'}
                </p>
              </article>
            </div>

            {catalogStatus === 'error' && (
              <p className="supporting-copy">
                The online star catalog could not be loaded, so the sky cannot
                be drawn yet.
              </p>
            )}

            <div className="time-controls">
              <div className="time-header">
                <div>
                  <p className="panel-label">Time Preview</p>
                  <p className="time-description">
                    {liveMode
                      ? 'Live sky. Use the slider to preview a different hour.'
                      : `Previewing ${timeOffsetMinutes > 0 ? '+' : ''}${timeOffsetMinutes} minutes from now.`}
                  </p>
                </div>
                <button
                  className="ghost-button"
                  onClick={handleResetTime}
                  disabled={liveMode}
                >
                  Reset to now
                </button>
              </div>

              <input
                aria-label="Preview time offset in minutes"
                className="time-slider"
                type="range"
                min={-720}
                max={720}
                step={5}
                value={liveMode ? 0 : timeOffsetMinutes}
                onChange={handleTimeChange}
              />

              <div className="slider-scale">
                <span>-12h</span>
                <span>Now</span>
                <span>+12h</span>
              </div>
            </div>
          </section>
        </div>
      </section>
    </main>
  )
}

export default App
