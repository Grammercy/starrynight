import { useEffect, useRef } from 'react'
import * as THREE from 'three'

import type { VisibleStar } from '../types'

interface SkyDomeProps {
  stars: VisibleStar[]
}

const DOME_RADIUS = 92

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
  const seed = star.id
    .split('')
    .reduce((total, character) => total + character.charCodeAt(0), 0)
  const warmBias = (seed % 11) / 10

  const cold = new THREE.Color('#d8ecff')
  const warm = new THREE.Color('#fff1c9')

  return cold.lerp(warm, warmBias * 0.35 + (1 - star.screenBrightness) * 0.18)
}

function buildStarPoints(stars: VisibleStar[]) {
  const geometry = new THREE.BufferGeometry()
  const positions = new Float32Array(stars.length * 3)
  const sizes = new Float32Array(stars.length)
  const alphas = new Float32Array(stars.length)
  const colors = new Float32Array(stars.length * 3)

  stars.forEach((star, index) => {
    const point = horizonToVector(star.altitude, star.azimuth)
    const color = colorForStar(star)

    positions[index * 3] = point.x
    positions[index * 3 + 1] = point.y
    positions[index * 3 + 2] = point.z

    sizes[index] = star.size
    alphas[index] = star.screenBrightness

    colors[index * 3] = color.r
    colors[index * 3 + 1] = color.g
    colors[index * 3 + 2] = color.b
  })

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1))
  geometry.setAttribute('alpha', new THREE.BufferAttribute(alphas, 1))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute float size;
      attribute float alpha;
      attribute vec3 color;

      varying float vAlpha;
      varying vec3 vColor;

      uniform float uPixelRatio;

      void main() {
        vAlpha = alpha;
        vColor = color;

        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = size * uPixelRatio;
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      varying vec3 vColor;

      void main() {
        float distanceToCenter = distance(gl_PointCoord, vec2(0.5));
        float halo = smoothstep(0.0, 0.5, 0.5 - distanceToCenter);
        float core = smoothstep(0.22, 0.0, distanceToCenter);
        float intensity = halo * 0.72 + core * 0.82;

        gl_FragColor = vec4(vColor, intensity * vAlpha);
      }
    `,
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
  })

  return new THREE.Points(geometry, material)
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

export function SkyDome({ stars }: SkyDomeProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null)
  const sceneRef = useRef<THREE.Scene | null>(null)
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const starsRef = useRef<THREE.Points | null>(null)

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

    const starPoints = buildStarPoints(stars)
    scene.add(starPoints)
    starsRef.current = starPoints

    const material = starPoints.material
    if (material instanceof THREE.ShaderMaterial) {
      material.uniforms.uPixelRatio.value = Math.min(
        window.devicePixelRatio || 1,
        2,
      )
    }
  }, [stars])

  return <div className="sky-dome" ref={hostRef} aria-hidden="true" />
}
