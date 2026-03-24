import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'

import type { SceneLabel, VisibleStar } from '../types'

interface SkyDomeProps {
  labels: SceneLabel[]
  stars: VisibleStar[]
}

const DOME_RADIUS = 92
const EARTH_RADIUS = 34
const OBSERVER_HEIGHT = 1.7
const MAX_PITCH = THREE.MathUtils.degToRad(84)
const DRAG_YAW_PER_SCREEN = Math.PI * 0.9
const DRAG_PITCH_PER_SCREEN = Math.PI * 0.75
const KEY_ROTATION_SPEED = 0.022
const MIN_ZOOM_LEVEL = 1
const MAX_ZOOM_LEVEL = 8
const ZOOM_SPEED_PER_SECOND = 1.8
const STAR_LABEL_ZOOM_THRESHOLD = 2

function seededUnit(id: string) {
  let hash = 2166136261

  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }

  return (hash >>> 0) / 4294967295
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function horizonToVector(altitude: number, azimuth: number) {
  const alt = THREE.MathUtils.degToRad(altitude)
  const az = THREE.MathUtils.degToRad(azimuth)

  return new THREE.Vector3(
    DOME_RADIUS * Math.cos(alt) * Math.sin(az),
    DOME_RADIUS * Math.sin(alt),
    -DOME_RADIUS * Math.cos(alt) * Math.cos(az),
  )
}

function colorForStar(star: VisibleStar) {
  const cool = new THREE.Color('#c7ddff')
  const neutral = new THREE.Color('#eef5ff')
  const warm = new THREE.Color('#fff1bf')

  const fallbackTemperature = 3200 + seededUnit(star.id) * 9800
  const normalizedTemperature = clamp(
    ((star.temperatureKelvin ?? fallbackTemperature) - 2500) / (12000 - 2500),
    0,
    1,
  )
  const baseColor =
    normalizedTemperature < 0.5
      ? warm.lerp(neutral, normalizedTemperature / 0.5)
      : neutral.lerp(cool, (normalizedTemperature - 0.5) / 0.5)

  return baseColor.offsetHSL(0, 0.08, 0.06 + star.screenBrightness * 0.08)
}

function buildStarPoints(stars: VisibleStar[]) {
  const geometry = new THREE.BufferGeometry()
  const positions = new Float32Array(stars.length * 3)
  const sizes = new Float32Array(stars.length)
  const alphas = new Float32Array(stars.length)
  const colors = new Float32Array(stars.length * 3)
  const seeds = new Float32Array(stars.length)

  stars.forEach((star, index) => {
    const point = horizonToVector(star.altitude, star.azimuth)
    const color = colorForStar(star)
    const seed = seededUnit(star.id)
    const isConstellationStar = Boolean(star.constellation)
    const sizeVariance = 0.82 + seed * 0.85
    const alphaVariance = 0.88 + seed * 0.2
    const constellationBoost = isConstellationStar ? 1.14 : 1

    positions[index * 3] = point.x
    positions[index * 3 + 1] = point.y
    positions[index * 3 + 2] = point.z

    sizes[index] = star.size * sizeVariance * constellationBoost
    alphas[index] = Math.min(
      1,
      (0.24 + star.screenBrightness * 0.88) * alphaVariance * (isConstellationStar ? 1.12 : 1),
    )
    seeds[index] = seed

    colors[index * 3] = Math.min(1, color.r * (isConstellationStar ? 1.04 : 1))
    colors[index * 3 + 1] = Math.min(1, color.g * (isConstellationStar ? 1.07 : 1))
    colors[index * 3 + 2] = Math.min(1, color.b * (isConstellationStar ? 1.12 : 1))
  })

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1))
  geometry.setAttribute('alpha', new THREE.BufferAttribute(alphas, 1))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 1))

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute float size;
      attribute float alpha;
      attribute vec3 color;
      attribute float seed;

      varying float vAlpha;
      varying vec3 vColor;
      varying float vSeed;

      uniform float uPixelRatio;

      void main() {
        vAlpha = alpha;
        vColor = color;
        vSeed = seed;

        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float perspectiveScale = 210.0 / max(18.0, -mvPosition.z);
        gl_PointSize = size * uPixelRatio * perspectiveScale;
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      varying vec3 vColor;
      varying float vSeed;

      uniform float uTime;

      void main() {
        float distanceToCenter = distance(gl_PointCoord, vec2(0.5));
        float halo = smoothstep(0.54, 0.08, distanceToCenter);
        float core = smoothstep(0.24, 0.0, distanceToCenter);
        float sparkle = smoothstep(0.08, 0.0, distanceToCenter);
        float twinkleStrength = (1.0 - vAlpha) * 0.18 + 0.05;
        float twinkle =
          1.0 +
          sin(uTime * (0.7 + vSeed * 1.1) + vSeed * 21.0) * twinkleStrength +
          sin(uTime * (1.6 + vSeed * 1.8) + vSeed * 47.0) * twinkleStrength * 0.45;
        float intensity = halo * 0.68 + core * 1.18 + sparkle * 0.55;

        gl_FragColor = vec4(vColor, intensity * vAlpha * twinkle);
      }
    `,
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uTime: { value: 0 },
    },
  })

  return new THREE.Points(geometry, material)
}

function buildConstellationLines(stars: VisibleStar[]) {
  const constellationGroups = new Map<string, VisibleStar[]>()

  for (const star of stars) {
    if (!star.constellation) {
      continue
    }

    const group = constellationGroups.get(star.constellation) ?? []
    group.push(star)
    constellationGroups.set(star.constellation, group)
  }

  const positions: number[] = []
  const colors: number[] = []
  const lineColor = new THREE.Color('#8ed8ff')
  const maxSegmentLength = 26

  for (const group of constellationGroups.values()) {
    const visibleMembers = [...group]
      .sort((left, right) => left.magnitude - right.magnitude)
      .slice(0, 7)

    if (visibleMembers.length < 2) {
      continue
    }

    const remaining = visibleMembers.slice(1)
    const ordered = [visibleMembers[0]]
    let current = visibleMembers[0]

    while (remaining.length > 0) {
      let closestIndex = 0
      let closestDistance = Number.POSITIVE_INFINITY
      const currentPoint = horizonToVector(current.altitude, current.azimuth)

      remaining.forEach((candidate, index) => {
        const candidatePoint = horizonToVector(candidate.altitude, candidate.azimuth)
        const distance = currentPoint.distanceTo(candidatePoint)

        if (distance < closestDistance) {
          closestDistance = distance
          closestIndex = index
        }
      })

      const [next] = remaining.splice(closestIndex, 1)
      ordered.push(next)
      current = next
    }

    for (let index = 1; index < ordered.length; index += 1) {
      const start = horizonToVector(ordered[index - 1].altitude, ordered[index - 1].azimuth)
      const end = horizonToVector(ordered[index].altitude, ordered[index].azimuth)

      if (start.distanceTo(end) > maxSegmentLength) {
        continue
      }

      positions.push(start.x, start.y, start.z, end.x, end.y, end.z)

      const segmentOpacity =
        0.18 +
        ((ordered[index - 1].screenBrightness + ordered[index].screenBrightness) * 0.5) * 0.16

      for (let segmentVertex = 0; segmentVertex < 2; segmentVertex += 1) {
        colors.push(
          lineColor.r * segmentOpacity,
          lineColor.g * segmentOpacity,
          lineColor.b * segmentOpacity,
        )
      }
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))

  return new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({
      transparent: true,
      opacity: 0.9,
      vertexColors: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  )
}

function createLabelTexture(text: string, kind: SceneLabel['kind']) {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')

  if (!context) {
    return null
  }

  const textureScale = kind === 'constellation' ? 4 : 2
  const fontSize = kind === 'constellation' ? 72 : 28
  const horizontalPadding = kind === 'constellation' ? 38 : 16
  const verticalPadding = kind === 'constellation' ? 24 : 10
  const fontFamily = 'system-ui, sans-serif'

  context.font = `${kind === 'constellation' ? 700 : 600} ${fontSize}px ${fontFamily}`
  const metrics = context.measureText(text)
  const width = Math.ceil(metrics.width + horizontalPadding * 2)
  const height = Math.ceil(fontSize + verticalPadding * 2)

  canvas.width = width * textureScale
  canvas.height = height * textureScale

  context.scale(textureScale, textureScale)
  context.font = `${kind === 'constellation' ? 700 : 600} ${fontSize}px ${fontFamily}`
  context.textAlign = 'center'
  context.textBaseline = 'middle'

  if (kind === 'constellation') {
    context.fillStyle = 'rgba(7, 16, 30, 0.76)'
    context.beginPath()
    context.roundRect(0, 0, width, height, 999)
    context.fill()
    context.strokeStyle = 'rgba(180, 228, 248, 0.45)'
    context.lineWidth = 2.5
    context.stroke()
  }

  context.shadowColor = kind === 'constellation' ? 'rgba(122, 193, 233, 0.55)' : 'rgba(255, 255, 255, 0.45)'
  context.shadowBlur = kind === 'constellation' ? 10 : 10
  context.fillStyle = kind === 'constellation' ? '#d4f1ff' : '#f6fbff'
  context.fillText(text, width / 2, height / 2)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.generateMipmaps = false
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  return {
    texture,
    width,
    height,
  }
}

function buildLabelSprites(labels: SceneLabel[]) {
  const group = new THREE.Group()

  for (const label of labels) {
    const labelTexture = createLabelTexture(label.text, label.kind)
    if (!labelTexture) {
      continue
    }

    const { texture, width, height } = labelTexture
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        depthTest: false,
      }),
    )

    const labelRadius = DOME_RADIUS * (label.kind === 'constellation' ? 1.045 : 1.005)
    const point = horizonToVector(label.altitude, label.azimuth)
      .normalize()
      .multiplyScalar(labelRadius)

    sprite.position.copy(point)
    const scale = label.kind === 'constellation' ? 0.5 : 0.12
    sprite.scale.set((width / 28) * scale, (height / 28) * scale, 1)
    sprite.renderOrder = label.kind === 'constellation' ? 14 : 10
    group.add(sprite)
  }

  return group
}

function buildAtmosphere() {
  return new THREE.Mesh(
    new THREE.SphereGeometry(120, 48, 48),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        zenithColor: { value: new THREE.Color('#06111d') },
        horizonColor: { value: new THREE.Color('#163550') },
        nadirColor: { value: new THREE.Color('#010207') },
      },
      vertexShader: `
        varying vec3 vWorldPosition;

        void main() {
          vec4 worldPosition = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPosition.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vWorldPosition;

        uniform vec3 zenithColor;
        uniform vec3 horizonColor;
        uniform vec3 nadirColor;

        void main() {
          float heightMix = normalize(vWorldPosition).y * 0.5 + 0.5;
          vec3 color = mix(nadirColor, horizonColor, smoothstep(0.0, 0.48, heightMix));
          color = mix(color, zenithColor, smoothstep(0.48, 1.0, heightMix));
          gl_FragColor = vec4(color, 1.0);
        }
      `,
    }),
  )
}

function buildHorizonRing() {
  const positions: number[] = []

  for (let segment = 0; segment <= 360; segment += 2) {
    const theta = THREE.MathUtils.degToRad(segment)
    positions.push(
      Math.sin(theta) * DOME_RADIUS,
      0,
      -Math.cos(theta) * DOME_RADIUS,
    )
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3),
  )

  return new THREE.Line(
    geometry,
    new THREE.LineBasicMaterial({
      color: '#5da9d6',
      transparent: true,
      opacity: 0.4,
    }),
  )
}

function buildEarth() {
  const geometry = new THREE.SphereGeometry(EARTH_RADIUS, 64, 64)
  const material = new THREE.MeshStandardMaterial({
    color: '#11263c',
    roughness: 0.98,
    metalness: 0,
    flatShading: false,
  })

  const earth = new THREE.Mesh(geometry, material)
  earth.receiveShadow = false
  return earth
}

function disposeObject(object: THREE.Object3D) {
  if ('geometry' in object) {
    const geometry = object.geometry
    if (geometry instanceof THREE.BufferGeometry) {
      geometry.dispose()
    }
  }

  if ('material' in object) {
    const material = object.material
    if (Array.isArray(material)) {
      material.forEach((entry) => {
        const texturedMaterial = entry as THREE.Material & { map?: THREE.Texture | null }
        texturedMaterial.map?.dispose()
        entry.dispose()
      })
    } else if (material instanceof THREE.Material) {
      const texturedMaterial = material as THREE.Material & { map?: THREE.Texture | null }
      texturedMaterial.map?.dispose()
      material.dispose()
    }
  }
}

export function SkyDome({ stars, labels }: SkyDomeProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null)
  const sceneRef = useRef<THREE.Scene | null>(null)
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const skyGroupRef = useRef<THREE.Group | null>(null)
  const starsRef = useRef<THREE.Points | null>(null)
  const constellationLinesRef = useRef<THREE.LineSegments | null>(null)
  const labelsRef = useRef<THREE.Group | null>(null)
  const [zoomLevel, setZoomLevel] = useState(1)
  const showStarLabels = zoomLevel > STAR_LABEL_ZOOM_THRESHOLD

  useEffect(() => {
    const host = hostRef.current
    if (!host) {
      return
    }

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(host.clientWidth, host.clientHeight, false)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.domElement.className = 'sky-canvas'
    host.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    scene.add(new THREE.HemisphereLight('#6184a2', '#07111b', 0.52))

    const keyLight = new THREE.DirectionalLight('#dbe8f7', 1.55)
    keyLight.position.set(-28, 18, 30)
    scene.add(keyLight)

    const rimLight = new THREE.DirectionalLight('#5f89b1', 0.45)
    rimLight.position.set(18, -10, -26)
    scene.add(rimLight)

    const earth = buildEarth()
    scene.add(earth)

    const observerRig = new THREE.Group()
    observerRig.position.set(0, EARTH_RADIUS + OBSERVER_HEIGHT, 0)
    scene.add(observerRig)

    const skyGroup = new THREE.Group()
    skyGroup.add(buildAtmosphere())
    skyGroup.add(buildHorizonRing())
    observerRig.add(skyGroup)

    const camera = new THREE.PerspectiveCamera(64, 1, 0.1, 300)
    observerRig.add(camera)

    rendererRef.current = renderer
    sceneRef.current = scene
    cameraRef.current = camera
    skyGroupRef.current = skyGroup

    let yaw = 0.35
    let pitch = 0.2
    let targetYaw = yaw
    let targetPitch = pitch
    let frameId = 0
    let activePointerId: number | null = null
    let dragX = 0
    let dragY = 0
    const pressedKeys = new Set<string>()
    const zoomKeys = new Set<'in' | 'out'>()
    let lastFrameTime = 0

    const resize = () => {
      const width = host.clientWidth || 1
      const height = host.clientHeight || 1

      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()

      const material = starsRef.current?.material
      if (material instanceof THREE.ShaderMaterial) {
        material.uniforms.uPixelRatio.value = Math.min(
          window.devicePixelRatio || 1,
          2,
        )
      }
    }

    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(host)

    const handlePointerDown = (event: PointerEvent) => {
      activePointerId = event.pointerId
      dragX = event.clientX
      dragY = event.clientY
      host.classList.add('is-dragging')
      host.setPointerCapture(event.pointerId)
    }

    const handlePointerMove = (event: PointerEvent) => {
      if (activePointerId !== event.pointerId) {
        return
      }

      const deltaX = event.clientX - dragX
      const deltaY = event.clientY - dragY
      dragX = event.clientX
      dragY = event.clientY

      const width = Math.max(1, host.clientWidth)
      const height = Math.max(1, host.clientHeight)
      targetYaw += deltaX * (DRAG_YAW_PER_SCREEN / width)
      targetPitch = clamp(
        targetPitch - deltaY * (DRAG_PITCH_PER_SCREEN / height),
        -MAX_PITCH,
        MAX_PITCH,
      )
    }

    const clearDrag = (pointerId?: number) => {
      if (pointerId !== undefined && activePointerId !== pointerId) {
        return
      }

      if (activePointerId !== null && host.hasPointerCapture(activePointerId)) {
        host.releasePointerCapture(activePointerId)
      }

      activePointerId = null
      host.classList.remove('is-dragging')
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('input, textarea, select, button')
      ) {
        return
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        return
      }

      if (
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight' ||
        event.key === 'ArrowUp' ||
        event.key === 'ArrowDown'
      ) {
        event.preventDefault()
        pressedKeys.add(event.key)
        return
      }

      if (
        event.key === '+' ||
        event.key === '=' ||
        event.code === 'NumpadAdd'
      ) {
        event.preventDefault()
        zoomKeys.add('in')
        return
      }

      if (
        event.key === '-' ||
        event.key === '_' ||
        event.code === 'NumpadSubtract'
      ) {
        event.preventDefault()
        zoomKeys.add('out')
      }
    }

    const handleKeyUp = (event: KeyboardEvent) => {
      if (
        event.key === '+' ||
        event.key === '=' ||
        event.code === 'NumpadAdd'
      ) {
        zoomKeys.delete('in')
      }

      if (
        event.key === '-' ||
        event.key === '_' ||
        event.code === 'NumpadSubtract'
      ) {
        zoomKeys.delete('out')
      }

      pressedKeys.delete(event.key)
    }

    const handleWindowBlur = () => {
      pressedKeys.clear()
      zoomKeys.clear()
      clearDrag()
    }

    const handlePointerUp = (event: PointerEvent) => {
      clearDrag(event.pointerId)
    }

    host.addEventListener('pointerdown', handlePointerDown)
    host.addEventListener('pointermove', handlePointerMove)
    host.addEventListener('pointerup', handlePointerUp)
    host.addEventListener('pointercancel', handlePointerUp)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', handleWindowBlur)
    resize()

    const animate = (time: number) => {
      const deltaSeconds = lastFrameTime === 0 ? 0 : (time - lastFrameTime) / 1000
      lastFrameTime = time
      const keyRotationSpeed = KEY_ROTATION_SPEED / Math.max(1, camera.zoom)

      if (pressedKeys.has('ArrowLeft')) {
        targetYaw -= keyRotationSpeed
      }
      if (pressedKeys.has('ArrowRight')) {
        targetYaw += keyRotationSpeed
      }
      if (pressedKeys.has('ArrowUp')) {
        targetPitch = clamp(targetPitch + keyRotationSpeed * 0.9, -MAX_PITCH, MAX_PITCH)
      }
      if (pressedKeys.has('ArrowDown')) {
        targetPitch = clamp(targetPitch - keyRotationSpeed * 0.9, -MAX_PITCH, MAX_PITCH)
      }

      const zoomDirection = (zoomKeys.has('in') ? 1 : 0) - (zoomKeys.has('out') ? 1 : 0)
      if (zoomDirection !== 0 && deltaSeconds > 0) {
        setZoomLevel((current) =>
          clamp(
            current + zoomDirection * deltaSeconds * ZOOM_SPEED_PER_SECOND,
            MIN_ZOOM_LEVEL,
            MAX_ZOOM_LEVEL,
          ),
        )
      }

      yaw += (targetYaw - yaw) * 0.12
      pitch += (targetPitch - pitch) * 0.12

      const lookDirection = new THREE.Vector3(
        Math.sin(yaw) * Math.cos(pitch),
        Math.sin(pitch),
        -Math.cos(yaw) * Math.cos(pitch),
      )
      const lookTarget = observerRig.localToWorld(lookDirection.clone())
      camera.lookAt(lookTarget)

      const material = starsRef.current?.material
      if (material instanceof THREE.ShaderMaterial) {
        material.uniforms.uTime.value = time * 0.001
      }

      renderer.render(scene, camera)
      frameId = window.requestAnimationFrame(animate)
    }

    frameId = window.requestAnimationFrame(animate)

    return () => {
      window.cancelAnimationFrame(frameId)
      resizeObserver.disconnect()
      pressedKeys.clear()
      zoomKeys.clear()
      clearDrag()
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', handleWindowBlur)
      host.removeEventListener('pointerdown', handlePointerDown)
      host.removeEventListener('pointermove', handlePointerMove)
      host.removeEventListener('pointerup', handlePointerUp)
      host.removeEventListener('pointercancel', handlePointerUp)

      if (starsRef.current && skyGroupRef.current) {
        skyGroupRef.current.remove(starsRef.current)
        disposeObject(starsRef.current)
        starsRef.current = null
      }

      if (constellationLinesRef.current && skyGroupRef.current) {
        skyGroupRef.current.remove(constellationLinesRef.current)
        disposeObject(constellationLinesRef.current)
        constellationLinesRef.current = null
      }

      if (labelsRef.current && skyGroupRef.current) {
        skyGroupRef.current.remove(labelsRef.current)
        labelsRef.current.traverse(disposeObject)
        labelsRef.current = null
      }

      scene.traverse(disposeObject)
      renderer.dispose()
      rendererRef.current = null
      sceneRef.current = null
      cameraRef.current = null
      skyGroupRef.current = null

      if (host.contains(renderer.domElement)) {
        host.removeChild(renderer.domElement)
      }
    }
  }, [])

  useEffect(() => {
    const camera = cameraRef.current
    if (!camera) {
      return
    }

    camera.zoom = zoomLevel
    camera.updateProjectionMatrix()
  }, [zoomLevel])

  useEffect(() => {
    const skyGroup = skyGroupRef.current
    if (!skyGroup) {
      return
    }

    if (starsRef.current) {
      skyGroup.remove(starsRef.current)
      disposeObject(starsRef.current)
      starsRef.current = null
    }

    if (constellationLinesRef.current) {
      skyGroup.remove(constellationLinesRef.current)
      disposeObject(constellationLinesRef.current)
      constellationLinesRef.current = null
    }

    if (labelsRef.current) {
      skyGroup.remove(labelsRef.current)
      labelsRef.current.traverse(disposeObject)
      labelsRef.current = null
    }

    const starPoints = buildStarPoints(stars)
    skyGroup.add(starPoints)
    starsRef.current = starPoints

    const constellationLines = buildConstellationLines(stars)
    skyGroup.add(constellationLines)
    constellationLinesRef.current = constellationLines

    const material = starPoints.material
    if (material instanceof THREE.ShaderMaterial) {
      material.uniforms.uPixelRatio.value = Math.min(
        window.devicePixelRatio || 1,
        2,
      )
    }
  }, [stars])

  useEffect(() => {
    const skyGroup = skyGroupRef.current
    if (!skyGroup) {
      return
    }

    if (labelsRef.current) {
      skyGroup.remove(labelsRef.current)
      labelsRef.current.traverse(disposeObject)
      labelsRef.current = null
    }

    const visibleLabels = showStarLabels
      ? labels
      : labels.filter((label) => label.kind !== 'star')

    const labelSprites = buildLabelSprites(visibleLabels)
    skyGroup.add(labelSprites)
    labelsRef.current = labelSprites
  }, [labels, showStarLabels])

  return <div className="sky-dome" ref={hostRef} aria-hidden="true" />
}
