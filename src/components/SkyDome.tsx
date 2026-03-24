import { useEffect, useRef } from 'react'
import * as THREE from 'three'

import type { SceneLabel, VisibleStar } from '../types'

interface SkyDomeProps {
  labels: SceneLabel[]
  stars: VisibleStar[]
}

const DOME_RADIUS = 92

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
      material.forEach((entry) => entry.dispose())
    } else if (material instanceof THREE.Material) {
      material.dispose()
    }
  }
}

export function SkyDome({ stars, labels }: SkyDomeProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null)
  const sceneRef = useRef<THREE.Scene | null>(null)
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const starsRef = useRef<THREE.Points | null>(null)
  const constellationLinesRef = useRef<THREE.LineSegments | null>(null)
  const labelsRef = useRef<THREE.Group | null>(null)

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
    scene.add(buildAtmosphere())
    scene.add(buildHorizonRing())

    const camera = new THREE.PerspectiveCamera(64, 1, 0.1, 300)
    camera.position.set(0, 0.35, 0)

    rendererRef.current = renderer
    sceneRef.current = scene
    cameraRef.current = camera

    let pointerX = 0
    let pointerY = 0
    let yaw = 0
    let pitch = 0
    let frameId = 0

    const handlePointerMove = (event: PointerEvent) => {
      const bounds = host.getBoundingClientRect()
      pointerX = ((event.clientX - bounds.left) / bounds.width - 0.5) * 2
      pointerY = ((event.clientY - bounds.top) / bounds.height - 0.5) * 2
    }

    const handlePointerLeave = () => {
      pointerX = 0
      pointerY = 0
    }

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
    host.addEventListener('pointermove', handlePointerMove)
    host.addEventListener('pointerleave', handlePointerLeave)
    resize()

    const animate = (time: number) => {
      const driftYaw = Math.sin(time * 0.00012) * 0.03
      const driftPitch = Math.cos(time * 0.00009) * 0.02

      yaw += ((pointerX * 0.28 + driftYaw) - yaw) * 0.05
      pitch += ((pointerY * -0.18 + driftPitch) - pitch) * 0.05

      camera.lookAt(
        Math.sin(yaw) * 16,
        95 + pitch * 14,
        -Math.cos(yaw) * 16,
      )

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
      host.removeEventListener('pointermove', handlePointerMove)
      host.removeEventListener('pointerleave', handlePointerLeave)

      if (starsRef.current) {
        scene.remove(starsRef.current)
        disposeObject(starsRef.current)
        starsRef.current = null
      }

      if (constellationLinesRef.current) {
        scene.remove(constellationLinesRef.current)
        disposeObject(constellationLinesRef.current)
        constellationLinesRef.current = null
      }

      if (labelsRef.current) {
        scene.remove(labelsRef.current)
        labelsRef.current.traverse(disposeObject)
        labelsRef.current = null
      }

      scene.traverse(disposeObject)
      renderer.dispose()
      rendererRef.current = null
      sceneRef.current = null
      cameraRef.current = null

      if (host.contains(renderer.domElement)) {
        host.removeChild(renderer.domElement)
      }
    }
  }, [])

  useEffect(() => {
    const scene = sceneRef.current
    if (!scene) {
      return
    }

    if (starsRef.current) {
      scene.remove(starsRef.current)
      disposeObject(starsRef.current)
      starsRef.current = null
    }

    if (constellationLinesRef.current) {
      scene.remove(constellationLinesRef.current)
      disposeObject(constellationLinesRef.current)
      constellationLinesRef.current = null
    }

    if (labelsRef.current) {
      scene.remove(labelsRef.current)
      labelsRef.current.traverse(disposeObject)
      labelsRef.current = null
    }

    const starPoints = buildStarPoints(stars)
    scene.add(starPoints)
    starsRef.current = starPoints

    const constellationLines = buildConstellationLines(stars)
    scene.add(constellationLines)
    constellationLinesRef.current = constellationLines

    const labelSprites = buildLabelSprites(labels)
    scene.add(labelSprites)
    labelsRef.current = labelSprites

    const material = starPoints.material
    if (material instanceof THREE.ShaderMaterial) {
      material.uniforms.uPixelRatio.value = Math.min(
        window.devicePixelRatio || 1,
        2,
      )
    }
  }, [labels, stars])

  return <div className="sky-dome" ref={hostRef} aria-hidden="true" />
}
