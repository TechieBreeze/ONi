import * as THREE from "three"
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
import type { worldModel } from "@oni/interface"
import type { CameraMode, ShaderMode } from "../../stores/useWorldStore"
import {
  buildSubChunkGeometry,
  decodeSubChunk,
  type DecodedSubChunk,
} from "./chunkMesher"
import { TextureAtlasManager, type AtlasStatusInfo } from "./textureAtlas"

interface ChunkRenderEntry {
  hash: string
  group: THREE.Group
}

interface MachineRenderEntry {
  group: THREE.Group
  boxMesh: THREE.Mesh
  wireMesh: THREE.LineSegments
  beaconMesh: THREE.Mesh
  machine: worldModel.WorldMachine
}

interface OcScreenRenderEntry {
  group: THREE.Group
  mesh: THREE.Mesh
  canvas: HTMLCanvasElement
  texture: THREE.CanvasTexture
  digest: string
  machineId: string
}

interface PlayerRenderEntry {
  group: THREE.Group
  head: THREE.Mesh
  targetPos: THREE.Vector3
  targetYawRad: number
  targetPitchRad: number
  player: worldModel.WorldPlayer
}

interface EntityRenderEntry {
  group: THREE.Group
  flameMesh: THREE.Mesh | null
  targetPos: THREE.Vector3
  targetYawRad: number
  entity: worldModel.WorldEntity
}

export interface World3DCallbacks {
  onSelectMachine: (machineId: string | null) => void
  onPointerLockChange?: (locked: boolean) => void
  onFlySpeedChange?: (speed: number) => void
  onCameraCoords?: (x: number, y: number, z: number) => void
  onAtlasStatus?: (status: AtlasStatusInfo) => void
}

function coordKey(cx: number, cy: number, cz: number): string {
  return `${cx}:${cy}:${cz}`
}

function parseCoordKey(k: string): [number, number, number] {
  const [cx, cy, cz] = k.split(":").map(Number)
  return [cx, cy, cz]
}

function createNameTagSprite(text: string): THREE.Sprite {
  const canvas = document.createElement("canvas")
  canvas.width = 384
  canvas.height = 64
  const ctx = canvas.getContext("2d")!
  ctx.fillStyle = "rgba(15, 23, 42, 0.82)"
  ctx.beginPath()
  ctx.roundRect(8, 10, 368, 44, 14)
  ctx.fill()
  ctx.strokeStyle = "rgba(56, 189, 248, 0.78)"
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.font = "bold 24px system-ui, -apple-system, sans-serif"
  ctx.fillStyle = "#f8fafc"
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(text.slice(0, 24), 192, 33)

  const tex = new THREE.CanvasTexture(canvas)
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })
  const sprite = new THREE.Sprite(mat)
  sprite.scale.set(3.0, 0.52, 1)
  return sprite
}

function createSkyDome(): {
  mesh: THREE.Mesh
  uniforms: {
    uTopColor: { value: THREE.Color }
    uHorizonColor: { value: THREE.Color }
    uBottomColor: { value: THREE.Color }
    uSunDir: { value: THREE.Vector3 }
    uSunColor: { value: THREE.Color }
    uStarIntensity: { value: number }
  }
} {
  const uniforms = {
    uTopColor: { value: new THREE.Color(0x3b82f6) },
    uHorizonColor: { value: new THREE.Color(0xbfdbfe) },
    uBottomColor: { value: new THREE.Color(0x1e293b) },
    uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.4).normalize() },
    uSunColor: { value: new THREE.Color(0xfffbeb) },
    uStarIntensity: { value: 0.0 },
  }

  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uBottomColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uStarIntensity;
      varying vec3 vWorldDir;

      float hash3(vec3 p) {
        p = fract(p * vec3(443.897, 441.423, 437.195));
        p += dot(p, p.yzx + 19.19);
        return fract((p.x + p.y) * p.z);
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = dir.y;
        vec3 col = h >= 0.0
          ? mix(uHorizonColor, uTopColor, pow(clamp(h, 0.0, 1.0), 0.55))
          : mix(uHorizonColor, uBottomColor, pow(clamp(-h, 0.0, 1.0), 0.45));

        // Sun disc + soft atmospheric halo
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        col += uSunColor * pow(sunDot, 220.0) * 1.15;
        col += uSunColor * pow(sunDot, 16.0) * 0.22;

        // Crisp pixelated starfield for night / Moon / space dimensions
        if (uStarIntensity > 0.01 && h > -0.1) {
          vec3 grid = floor(dir * 180.0);
          float star = hash3(grid);
          if (star > 0.9965) {
            float bright = (star - 0.9965) / 0.0035;
            col += vec3(0.9, 0.95, 1.0) * bright * uStarIntensity * smoothstep(-0.05, 0.2, h);
          }
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(480, 24, 16), mat)
  mesh.frustumCulled = false
  return { mesh, uniforms }
}

export class World3DEngine {
  private container: HTMLElement
  private renderer: THREE.WebGLRenderer
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private orbit: OrbitControls
  private resizeObserver: ResizeObserver

  private worldGroup = new THREE.Group()
  private machineGroup = new THREE.Group()
  private ocScreenGroup = new THREE.Group()
  private playerGroup = new THREE.Group()
  private entityGroup = new THREE.Group()
  private skyDome: ReturnType<typeof createSkyDome>

  private hemiLight: THREE.HemisphereLight
  private sunLight: THREE.DirectionalLight
  private ambientLight: THREE.AmbientLight

  private atlas: TextureAtlasManager
  private opaqueMat: THREE.MeshLambertMaterial
  private cutoutMat: THREE.MeshLambertMaterial
  private transparentMat: THREE.MeshLambertMaterial

  private currentDim = 0
  private decodedChunks = new Map<string, DecodedSubChunk>()
  private chunkEntries = new Map<string, ChunkRenderEntry>()
  private dirtyCoords = new Set<string>()

  private machineEntries = new Map<string, MachineRenderEntry>()
  private ocScreenEntries = new Map<string, OcScreenRenderEntry>()
  private playerEntries = new Map<string, PlayerRenderEntry>()
  private entityEntries = new Map<string, EntityRenderEntry>()

  private raycaster = new THREE.Raycaster()
  private pointer = new THREE.Vector2()
  private callbacks: World3DCallbacks

  private cameraMode: CameraMode = "fly"
  private shaderMode: ShaderMode = "standard"
  private timeOfDay = 11.5
  private selectedMachineId: string | null = null
  private followPlayerName: string | null = null

  // Vanilla Minecraft PointerLock Free-Fly state
  private keys = new Set<string>()
  private isPointerLocked = false
  private isDraggingLook = false
  private pointerDownPos = { x: 0, y: 0 }
  private flyYaw = -Math.PI * 0.25
  private flyPitch = -0.35
  private flySpeed = 16
  private baseFov = 68

  private rafId = 0
  private lastFrameTime = performance.now()
  private lastCoordEmit = 0
  private hasAutoCentered = false
  private lastCenteredDim: number | null = null
  private pendingWarpTeleport: worldModel.WorldWarp | null = null

  constructor(container: HTMLElement, callbacks: World3DCallbacks) {
    this.container = container
    this.callbacks = callbacks

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x0b1120)
    this.scene.fog = new THREE.FogExp2(0x93c5fd, 0.0022)

    const width = Math.max(1, container.clientWidth)
    const height = Math.max(1, container.clientHeight)

    this.camera = new THREE.PerspectiveCamera(this.baseFov, width / height, 0.15, 700)
    this.camera.position.set(36, 86, 38)

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setSize(width, height)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    container.appendChild(this.renderer.domElement)

    // Procedural Sky Dome (follows camera)
    this.skyDome = createSkyDome()
    this.scene.add(this.skyDome.mesh)

    // Lights
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.35)
    this.scene.add(this.ambientLight)

    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x334155, 0.72)
    this.scene.add(this.hemiLight)

    this.sunLight = new THREE.DirectionalLight(0xfffbeb, 0.95)
    this.sunLight.position.set(60, 110, 45)
    this.sunLight.castShadow = true
    this.sunLight.shadow.mapSize.set(1024, 1024)
    this.sunLight.shadow.camera.near = 10
    this.sunLight.shadow.camera.far = 340
    const d = 88
    this.sunLight.shadow.camera.left = -d
    this.sunLight.shadow.camera.right = d
    this.sunLight.shadow.camera.top = d
    this.sunLight.shadow.camera.bottom = -d
    this.sunLight.shadow.bias = -0.0006
    this.sunLight.shadow.normalBias = 0.035
    this.scene.add(this.sunLight)
    this.scene.add(this.sunLight.target)

    // Texture Atlas + 3-layer materials
    this.atlas = new TextureAtlasManager()
    this.opaqueMat = new THREE.MeshLambertMaterial({
      map: this.atlas.texture,
      vertexColors: true,
    })
    this.cutoutMat = new THREE.MeshLambertMaterial({
      map: this.atlas.texture,
      vertexColors: true,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    })
    this.transparentMat = new THREE.MeshLambertMaterial({
      map: this.atlas.texture,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    })

    this.scene.add(this.worldGroup)
    this.scene.add(this.machineGroup)
    this.scene.add(this.ocScreenGroup)
    this.scene.add(this.playerGroup)
    this.scene.add(this.entityGroup)

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement)
    this.orbit.enableDamping = true
    this.orbit.dampingFactor = 0.08
    this.orbit.target.set(16, 66, 16)
    this.orbit.maxDistance = 320
    this.orbit.enabled = false
    this.orbit.update()

    this.applyAtmosphere()
    this.bindEvents()

    this.resizeObserver = new ResizeObserver(() => this.handleResize())
    this.resizeObserver.observe(container)

    this.callbacks.onAtlasStatus?.(this.atlas.status)
    this.callbacks.onFlySpeedChange?.(this.flySpeed)
    this.loop()
  }

  public async loadRealAtlas(httpBase: string): Promise<boolean> {
    const ok = await this.atlas.loadRemoteAtlas(httpBase)
    if (ok) {
      this.opaqueMat.map = this.atlas.texture
      this.cutoutMat.map = this.atlas.texture
      this.transparentMat.map = this.atlas.texture
      this.opaqueMat.needsUpdate = true
      this.cutoutMat.needsUpdate = true
      this.transparentMat.needsUpdate = true

      // Re-decode all cached subchunks with real texture UVs and re-mesh
      for (const [k, dec] of this.decodedChunks.entries()) {
        this.decodedChunks.set(k, decodeSubChunk(dec.subChunk, this.atlas))
        this.dirtyCoords.add(k)
      }
    }
    this.callbacks.onAtlasStatus?.(this.atlas.status)
    return ok
  }

  private bindEvents() {
    const dom = this.renderer.domElement
    dom.addEventListener("contextmenu", this.onContextMenu)
    dom.addEventListener("pointerdown", this.onPointerDown)
    window.addEventListener("pointermove", this.onPointerMove)
    window.addEventListener("pointerup", this.onPointerUp)
    dom.addEventListener("wheel", this.onWheel, { passive: true })
    window.addEventListener("keydown", this.onKeyDown)
    window.addEventListener("keyup", this.onKeyUp)
    window.addEventListener("blur", this.onWindowBlur)
    document.addEventListener("pointerlockchange", this.onPointerLockChange)
  }

  private onPointerLockChange = () => {
    const locked = document.pointerLockElement === this.renderer.domElement
    this.isPointerLocked = locked
    if (!locked) {
      this.keys.clear()
      this.isDraggingLook = false
    }
    this.callbacks.onPointerLockChange?.(locked)
  }

  private onWindowBlur = () => {
    this.keys.clear()
    this.isDraggingLook = false
  }

  private onContextMenu = (e: MouseEvent) => {
    if (this.cameraMode === "fly") {
      e.preventDefault()
    }
  }

  private onPointerDown = (e: PointerEvent) => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY }
    if (this.cameraMode === "fly") {
      if (this.isPointerLocked) {
        // Crosshair machine picking while in MC PointerLock mode
        if (e.button === 0 || e.button === 2) {
          this.pickMachineAtCenter()
        }
        return
      }
      if (e.button === 0) {
        // Click canvas in MC mode -> enter PointerLock (with drag fallback if blocked)
        try {
          const req = this.renderer.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined
          if (req && typeof req.catch === "function") req.catch(() => {})
        } catch {
          // fallback to drag look
        }
        this.isDraggingLook = true
      } else if (e.button === 2) {
        this.isDraggingLook = true
      }
    }
  }

  private onPointerMove = (e: PointerEvent) => {
    if (this.cameraMode === "fly" && (this.isPointerLocked || this.isDraggingLook)) {
      const sensitivity = this.isPointerLocked ? 0.0022 : 0.0038
      this.flyYaw -= e.movementX * sensitivity
      this.flyPitch = Math.max(
        -Math.PI / 2 + 0.02,
        Math.min(Math.PI / 2 - 0.02, this.flyPitch - e.movementY * sensitivity)
      )
      this.applyFlyRotation()
    }
  }

  private onPointerUp = (e: PointerEvent) => {
    if (this.isDraggingLook) {
      this.isDraggingLook = false
    }
    if (this.isPointerLocked) return
    const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y)
    if (e.button === 0 && dist < 5 && this.cameraMode === "orbit") {
      this.pickMachineAt(e.clientX, e.clientY)
    }
  }

  private onWheel = (e: WheelEvent) => {
    if (this.cameraMode === "fly") {
      this.flySpeed = Math.round(
        Math.max(4, Math.min(80, this.flySpeed * (e.deltaY < 0 ? 1.16 : 0.86))) * 10
      ) / 10
      this.callbacks.onFlySpeedChange?.(this.flySpeed)
    }
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return
    if (this.cameraMode === "fly" && (e.code === "Space" || e.code === "ArrowUp" || e.code === "ArrowDown")) {
      e.preventDefault()
    }
    this.keys.add(e.code)
  }

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code)
  }

  private applyFlyRotation() {
    const euler = new THREE.Euler(this.flyPitch, this.flyYaw, 0, "YXZ")
    this.camera.quaternion.setFromEuler(euler)
  }

  public setCameraMode(mode: CameraMode) {
    this.cameraMode = mode
    this.orbit.enabled = mode === "orbit"
    if (mode === "orbit") {
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock?.()
      }
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion)
      this.orbit.target.copy(this.camera.position).addScaledVector(forward, 14)
      this.orbit.update()
    } else {
      const euler = new THREE.Euler().setFromQuaternion(this.camera.quaternion, "YXZ")
      this.flyYaw = euler.y
      this.flyPitch = euler.x
    }
  }

  public setShaderMode(mode: ShaderMode) {
    if (this.shaderMode === mode) return
    const prevAo = this.shaderMode !== "off"
    const nextAo = mode !== "off"
    this.shaderMode = mode

    const shadowsOn = mode !== "off"
    this.renderer.shadowMap.enabled = shadowsOn
    this.sunLight.castShadow = shadowsOn

    const mapSize = mode === "high" ? 2048 : 1024
    if (this.sunLight.shadow.mapSize.width !== mapSize) {
      this.sunLight.shadow.mapSize.set(mapSize, mapSize)
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose()
        this.sunLight.shadow.map = null
      }
    }

    this.renderer.toneMapping =
      mode === "high" ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping
    this.renderer.toneMappingExposure = mode === "high" ? 1.08 : 1.0

    // Toggle castShadow/receiveShadow on existing meshes
    this.worldGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material !== this.transparentMat) {
        obj.castShadow = shadowsOn
        obj.receiveShadow = shadowsOn
      }
    })

    this.applyAtmosphere()

    // Rebuild AO shading only when crossing off <-> on
    if (prevAo !== nextAo) {
      for (const k of this.decodedChunks.keys()) {
        this.dirtyCoords.add(k)
      }
    }
  }

  public setTimeOfDay(hour: number) {
    this.timeOfDay = hour
    this.applyAtmosphere()
  }

  public setShowMachineOverlays(show: boolean) {
    this.machineGroup.visible = show
  }

  private applyAtmosphere() {
    const dim = this.currentDim
    const isSpace = dim === 28 || dim === 29 || dim === 30 || dim === 31 || dim === 32 || dim === 33 || dim === 35 // Galacticraft Moon/Mars/Asteroids/Space
    const isNether = dim === -1
    const isEnd = dim === 1

    // Compute sun elevation from timeOfDay (6 = sunrise, 12 = noon, 18 = sunset, 0 = midnight)
    const angle = ((this.timeOfDay - 6) / 24) * Math.PI * 2
    const sunY = Math.sin(angle)
    const sunX = Math.cos(angle) * 0.82
    const sunZ = 0.42
    const sunDir = new THREE.Vector3(sunX, isSpace ? Math.max(0.32, sunY) : sunY, sunZ).normalize()
    this.skyDome.uniforms.uSunDir.value.copy(sunDir)

    const daylight = Math.max(0, Math.min(1, (sunY + 0.18) / 0.72))
    const sunsetWeight = Math.max(0, 1 - Math.abs(sunY) / 0.32)

    if (this.shaderMode === "off") {
      this.skyDome.mesh.visible = false
      const bg = isSpace ? 0x050814 : isNether ? 0x2a1010 : isEnd ? 0x0f0a1f : 0x16243b
      this.scene.background = new THREE.Color(bg)
      this.scene.fog = new THREE.FogExp2(bg, 0.0014)
      this.ambientLight.intensity = 0.78
      this.hemiLight.intensity = 0.55
      this.sunLight.intensity = 0.42
      this.sunLight.color.setHex(0xffffff)
      return
    }

    this.skyDome.mesh.visible = true

    if (isSpace) {
      this.skyDome.uniforms.uTopColor.value.setHex(0x02040a)
      this.skyDome.uniforms.uHorizonColor.value.setHex(0x090f1f)
      this.skyDome.uniforms.uBottomColor.value.setHex(0x020308)
      this.skyDome.uniforms.uSunColor.value.setHex(0xf8fafc)
      this.skyDome.uniforms.uStarIntensity.value = 1.0
      this.scene.fog = new THREE.FogExp2(0x070c18, 0.0014)
      this.ambientLight.intensity = this.shaderMode === "high" ? 0.3 : 0.4
      this.hemiLight.color.setHex(0xcbd5e1)
      this.hemiLight.groundColor.setHex(0x1e293b)
      this.hemiLight.intensity = 0.52
      this.sunLight.color.setHex(0xf8fafc)
      this.sunLight.intensity = this.shaderMode === "high" ? 1.3 : 1.05
    } else if (isNether) {
      this.skyDome.uniforms.uTopColor.value.setHex(0x280909)
      this.skyDome.uniforms.uHorizonColor.value.setHex(0x4c1614)
      this.skyDome.uniforms.uBottomColor.value.setHex(0x1b0505)
      this.skyDome.uniforms.uSunColor.value.setHex(0xf97316)
      this.skyDome.uniforms.uStarIntensity.value = 0.0
      this.scene.fog = new THREE.FogExp2(0x3a1110, 0.0045)
      this.ambientLight.intensity = 0.52
      this.hemiLight.color.setHex(0xfda4af)
      this.hemiLight.groundColor.setHex(0x450a0a)
      this.hemiLight.intensity = 0.55
      this.sunLight.color.setHex(0xfb923c)
      this.sunLight.intensity = 0.65
    } else if (isEnd) {
      this.skyDome.uniforms.uTopColor.value.setHex(0x090616)
      this.skyDome.uniforms.uHorizonColor.value.setHex(0x1c1236)
      this.skyDome.uniforms.uBottomColor.value.setHex(0x05030d)
      this.skyDome.uniforms.uSunColor.value.setHex(0xc084fc)
      this.skyDome.uniforms.uStarIntensity.value = 0.7
      this.scene.fog = new THREE.FogExp2(0x140d28, 0.0024)
      this.ambientLight.intensity = 0.5
      this.hemiLight.color.setHex(0xd8b4fe)
      this.hemiLight.groundColor.setHex(0x1e1b4b)
      this.hemiLight.intensity = 0.58
      this.sunLight.color.setHex(0xe9d5ff)
      this.sunLight.intensity = 0.72
    } else {
      // Overworld / Personal World / Twilight / Normal sky
      const topDay = new THREE.Color(this.shaderMode === "high" ? 0x2563eb : 0x3b82f6)
      const topNight = new THREE.Color(0x050b18)
      const horDay = new THREE.Color(0xc7e2ff)
      const horSunset = new THREE.Color(0xfb923c)
      const horNight = new THREE.Color(0x0f172a)

      const topCol = topNight.clone().lerp(topDay, daylight)
      const horCol = horNight.clone().lerp(horDay, daylight).lerp(horSunset, sunsetWeight * 0.62)
      const botCol = new THREE.Color(0x0f172a).lerp(new THREE.Color(0x475569), daylight)

      this.skyDome.uniforms.uTopColor.value.copy(topCol)
      this.skyDome.uniforms.uHorizonColor.value.copy(horCol)
      this.skyDome.uniforms.uBottomColor.value.copy(botCol)
      this.skyDome.uniforms.uSunColor.value
        .setHex(0xfffbeb)
        .lerp(new THREE.Color(0xff9a44), sunsetWeight * 0.85)
      this.skyDome.uniforms.uStarIntensity.value = Math.max(0, 1 - daylight * 1.6)

      this.scene.fog = new THREE.FogExp2(horCol.getHex(), this.shaderMode === "high" ? 0.002 : 0.0016)
      this.ambientLight.intensity = 0.24 + daylight * 0.24
      this.hemiLight.color.copy(horCol)
      this.hemiLight.groundColor.setHex(daylight > 0.3 ? 0x334155 : 0x0f172a)
      this.hemiLight.intensity = 0.35 + daylight * 0.45
      this.sunLight.color.copy(this.skyDome.uniforms.uSunColor.value)
      this.sunLight.intensity = (this.shaderMode === "high" ? 1.25 : 0.98) * (0.18 + daylight * 0.88)
    }
  }

  public setSelectedMachine(id: string | null) {
    this.selectedMachineId = id
  }

  public setFollowPlayer(name: string | null) {
    this.followPlayerName = name
  }

  public focusPoint(x: number, y: number, z: number, distance = 16) {
    this.orbit.target.set(x + 0.5, y + 0.5, z + 0.5)
    this.camera.position.set(x + distance * 0.72, y + distance * 0.58, z + distance * 0.72)
    this.camera.lookAt(this.orbit.target)
    const euler = new THREE.Euler().setFromQuaternion(this.camera.quaternion, "YXZ")
    this.flyYaw = euler.y
    this.flyPitch = euler.x
    this.orbit.update()
  }

  public teleportToWarp(warp: worldModel.WorldWarp) {
    if (warp.dim !== this.currentDim) {
      // Queue teleport until dimension switch completes in syncState
      this.pendingWarpTeleport = warp
      return
    }
    this.applyWarpPosition(warp)
  }

  private applyWarpPosition(warp: worldModel.WorldWarp) {
    this.pendingWarpTeleport = null
    this.hasAutoCentered = true
    const eyeY = warp.y + 2.6
    this.camera.position.set(warp.x + 0.5, eyeY, warp.z + 0.5)
    if (typeof warp.yaw === "number" && Number.isFinite(warp.yaw)) {
      // MC yaw: 0=+Z (south), 90=-X (west), 180=-Z (north), -90=+X (east)
      // Three.js camera looks down -Z when yaw=0
      this.flyYaw = ((-warp.yaw * Math.PI) / 180) + Math.PI
      this.flyPitch =
        typeof warp.pitch === "number" && Number.isFinite(warp.pitch)
          ? Math.max(-1.4, Math.min(1.4, (-warp.pitch * Math.PI) / 180))
          : -0.18
      this.applyFlyRotation()
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion)
      this.orbit.target.copy(this.camera.position).addScaledVector(forward, 12)
      this.orbit.update()
    } else {
      this.focusPoint(warp.x, warp.y + 1, warp.z, 12)
    }
  }

  /**
   * Smart default camera placement:
   * 1. Highest-density cluster of Force-Loaded chunks (true surface Y)
   * 2. Highest-density cluster of machines (if no forceLoaded tag yet)
   * 3. Online player in current dimension
   * 4. Highest-density cluster of all loaded chunks
   */
  public recenterOnWorld() {
    // Build column map (cx, cz) -> { forceLoaded, maxSurfaceY, hasMachine }
    interface ColInfo {
      cx: number
      cz: number
      forceLoaded: boolean
      maxSurfaceY: number
      machineCount: number
    }
    const cols = new Map<string, ColInfo>()

    for (const dec of this.decodedChunks.values()) {
      const sc = dec.subChunk
      const ck = `${sc.cx}:${sc.cz}`
      const surfaceY = dec.highestNonAirY >= 0 ? sc.cy * 16 + dec.highestNonAirY + 1 : sc.cy * 16
      let col = cols.get(ck)
      if (!col) {
        col = {
          cx: sc.cx,
          cz: sc.cz,
          forceLoaded: Boolean(sc.forceLoaded),
          maxSurfaceY: surfaceY,
          machineCount: 0,
        }
        cols.set(ck, col)
      } else {
        if (sc.forceLoaded) col.forceLoaded = true
        if (surfaceY > col.maxSurfaceY) col.maxSurfaceY = surfaceY
      }
    }

    for (const entry of this.machineEntries.values()) {
      const m = entry.machine
      const cx = Math.floor(m.x / 16)
      const cz = Math.floor(m.z / 16)
      const ck = `${cx}:${cz}`
      let col = cols.get(ck)
      if (!col) {
        col = { cx, cz, forceLoaded: false, maxSurfaceY: m.y + 2, machineCount: 1 }
        cols.set(ck, col)
      } else {
        col.machineCount++
        if (m.y + 2 > col.maxSurfaceY) col.maxSurfaceY = m.y + 2
      }
    }

    const allCols = Array.from(cols.values())
    const forceCols = allCols.filter((c) => c.forceLoaded)
    const machineCols = allCols.filter((c) => c.machineCount > 0)

    const pickDensestCluster = (pool: ColInfo[]): { x: number; y: number; z: number } | null => {
      if (pool.length === 0) return null
      let bestCol = pool[0]
      let bestScore = -1
      for (const a of pool) {
        let score = 0
        for (const b of pool) {
          const dist = Math.max(Math.abs(a.cx - b.cx), Math.abs(a.cz - b.cz))
          if (dist <= 4) {
            score += (5 - dist) + (b.forceLoaded ? 4 : 0) + Math.min(8, b.machineCount * 2)
          }
        }
        if (score > bestScore) {
          bestScore = score
          bestCol = a
        }
      }
      // Compute average XZ and 75th-percentile surface Y within the winning cluster
      let sx = 0, sz = 0, wSum = 0
      const ys: number[] = []
      for (const b of pool) {
        const dist = Math.max(Math.abs(bestCol.cx - b.cx), Math.abs(bestCol.cz - b.cz))
        if (dist <= 3) {
          const w = 1 + b.machineCount * 0.5
          sx += (b.cx * 16 + 8) * w
          sz += (b.cz * 16 + 8) * w
          wSum += w
          ys.push(b.maxSurfaceY)
        }
      }
      ys.sort((a, b) => a - b)
      const surfaceY = ys[Math.min(ys.length - 1, Math.floor(ys.length * 0.7))] ?? 66
      return { x: sx / Math.max(1, wSum), y: surfaceY, z: sz / Math.max(1, wSum) }
    }

    const target =
      pickDensestCluster(forceCols) ||
      pickDensestCluster(machineCols) ||
      (this.playerEntries.size > 0
        ? (() => {
            const p = this.playerEntries.values().next().value
            return p ? { x: p.targetPos.x, y: p.targetPos.y + 1, z: p.targetPos.z } : null
          })()
        : null) ||
      pickDensestCluster(allCols)

    if (target) {
      this.focusPoint(target.x, target.y + 2, target.z, 24)
      return
    }
    this.focusPoint(16, 68, 16, 26)
  }

  private pickMachineAtCenter() {
    this.pointer.set(0, 0)
    this.raycastMachine()
  }

  private pickMachineAt(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect()
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
      return
    }
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
    this.raycastMachine()
  }

  private raycastMachine() {
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const pickables: THREE.Object3D[] = []
    if (this.machineGroup.visible) {
      for (const entry of this.machineEntries.values()) {
        pickables.push(entry.boxMesh, entry.beaconMesh)
      }
    }
    for (const sEntry of this.ocScreenEntries.values()) {
      pickables.push(sEntry.mesh)
    }
    if (pickables.length === 0) return
    const hits = this.raycaster.intersectObjects(pickables, false)
    if (hits.length > 0) {
      const machineId = hits[0].object.userData.machineId as string | undefined
      if (machineId) {
        this.callbacks.onSelectMachine(machineId)
      }
    }
  }

  private renderOcScreenToCanvas(canvas: HTMLCanvasElement, scr: worldModel.WorldOcScreen) {
    const cols = Math.max(1, scr.cols || 50)
    const rows = Math.max(1, scr.rows || 16)
    const aspect = Math.max(0.25, (scr.widthBlocks || 1) / Math.max(1, scr.heightBlocks || 1))
    const cw = Math.min(1024, Math.max(256, Math.round(cols * 10)))
    const ch = Math.min(1024, Math.max(128, Math.round(cw / aspect)))
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw
      canvas.height = ch
    }
    const ctx = canvas.getContext("2d")!
    // Dark CRT screen backing
    ctx.fillStyle = scr.powered ? "#070a0f" : "#11161f"
    ctx.fillRect(0, 0, cw, ch)

    if (!scr.powered) {
      // Subtle standby indicator dot
      ctx.fillStyle = "rgba(148, 163, 184, 0.25)"
      ctx.font = `600 ${Math.max(14, Math.floor(ch * 0.08))}px monospace`
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      ctx.fillText("OC SCREEN (OFF)", cw / 2, ch / 2)
      return
    }

    const padX = Math.max(4, Math.round(cw * 0.02))
    const padY = Math.max(4, Math.round(ch * 0.02))
    const innerW = cw - padX * 2
    const innerH = ch - padY * 2
    const cellW = innerW / cols
    const cellH = innerH / rows

    const fontPx = Math.max(6, Math.floor(Math.min(cellH * 0.88, cellW * 1.62)))
    ctx.font = `600 ${fontPx}px Consolas, "JetBrains Mono", "Cascadia Mono", monospace`
    ctx.textAlign = "left"
    ctx.textBaseline = "top"

    const hexStr = (rgb: number) => `#${(rgb & 0xffffff).toString(16).padStart(6, "0")}`
    const defaultFg = scr.tier === 0 ? "#33ff66" : "#f8fafc"

    const lines = scr.lines || []
    const colors = scr.colors || []

    for (let y = 0; y < rows; y++) {
      const line = lines[y] || ""
      const rowCols = colors[y]
      const py = padY + y * cellH

      if (rowCols && rowCols.length >= 3) {
        let x = 0
        for (let i = 0; i + 2 < rowCols.length && x < cols; i += 3) {
          const cnt = Math.max(0, rowCols[i])
          const fg = rowCols[i + 1]
          const bg = rowCols[i + 2]
          const endX = Math.min(cols, x + cnt)
          const runW = endX - x
          if (runW > 0) {
            if ((bg & 0xffffff) !== 0) {
              ctx.fillStyle = hexStr(bg)
              ctx.fillRect(padX + x * cellW, py, runW * cellW + 0.6, cellH + 0.6)
            }
            const seg = line.slice(x, endX)
            if (seg.trim().length > 0) {
              ctx.fillStyle = hexStr(fg)
              for (let k = 0; k < seg.length; k++) {
                const chChar = seg[k]
                if (chChar !== " ") {
                  ctx.fillText(chChar, padX + (x + k) * cellW, py + (cellH - fontPx) * 0.45)
                }
              }
            }
          }
          x = endX
        }
      } else if (line.trim().length > 0) {
        ctx.fillStyle = defaultFg
        for (let x = 0; x < Math.min(cols, line.length); x++) {
          const chChar = line[x]
          if (chChar !== " ") {
            ctx.fillText(chChar, padX + x * cellW, py + (cellH - fontPx) * 0.45)
          }
        }
      }
    }
  }

  private syncOcScreens(selectedDim: number, machines: Record<string, worldModel.WorldMachine>) {
    const activeScreenIds = new Set<string>()
    for (const m of Object.values(machines)) {
      if (m.dim !== selectedDim || !m.ocScreen) continue
      const scr = m.ocScreen
      activeScreenIds.add(m.id)
      const digest = JSON.stringify(scr)
      let entry = this.ocScreenEntries.get(m.id)

      const wBlocks = Math.max(1, scr.widthBlocks || 1)
      const hBlocks = Math.max(1, scr.heightBlocks || 1)
      const yawDeg = scr.yaw === 4 ? -90 : scr.yaw === 2 ? 180 : scr.yaw === 5 ? 90 : 0
      const pitchDeg = scr.pitch === 0 ? 90 : scr.pitch === 1 ? -90 : 0

      if (!entry) {
        const group = new THREE.Group()
        group.position.set(m.x + 0.5, m.y + 0.5, m.z + 0.5)
        group.rotation.order = "YXZ"
        group.rotation.y = (yawDeg * Math.PI) / 180
        group.rotation.x = (pitchDeg * Math.PI) / 180

        const canvas = document.createElement("canvas")
        this.renderOcScreenToCanvas(canvas, scr)
        const texture = new THREE.CanvasTexture(canvas)
        texture.minFilter = THREE.LinearFilter
        texture.magFilter = THREE.NearestFilter
        texture.generateMipmaps = false
        texture.colorSpace = THREE.SRGBColorSpace

        const geo = new THREE.PlaneGeometry(Math.max(0.2, wBlocks - 0.14), Math.max(0.2, hBlocks - 0.14))
        const mat = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false })
        const mesh = new THREE.Mesh(geo, mat)
        mesh.position.set((wBlocks - 1) * 0.5, (hBlocks - 1) * 0.5, 0.509)
        mesh.userData.machineId = m.id
        group.add(mesh)

        this.ocScreenGroup.add(group)
        entry = { group, mesh, canvas, texture, digest, machineId: m.id }
        this.ocScreenEntries.set(m.id, entry)
      } else if (entry.digest !== digest) {
        entry.digest = digest
        entry.group.position.set(m.x + 0.5, m.y + 0.5, m.z + 0.5)
        entry.group.rotation.y = (yawDeg * Math.PI) / 180
        entry.group.rotation.x = (pitchDeg * Math.PI) / 180
        entry.mesh.geometry.dispose()
        entry.mesh.geometry = new THREE.PlaneGeometry(Math.max(0.2, wBlocks - 0.14), Math.max(0.2, hBlocks - 0.14))
        entry.mesh.position.set((wBlocks - 1) * 0.5, (hBlocks - 1) * 0.5, 0.509)
        this.renderOcScreenToCanvas(entry.canvas, scr)
        entry.texture.needsUpdate = true
      }
    }

    for (const [id, entry] of this.ocScreenEntries.entries()) {
      if (!activeScreenIds.has(id)) {
        entry.texture.dispose()
        this.disposeGroup(entry.group)
        this.ocScreenGroup.remove(entry.group)
        this.ocScreenEntries.delete(id)
      }
    }
  }

  private markChunkAndNeighborsDirty(cx: number, cy: number, cz: number) {
    this.dirtyCoords.add(coordKey(cx, cy, cz))
    const dirs = [
      [1, 0, 0], [-1, 0, 0],
      [0, 1, 0], [0, -1, 0],
      [0, 0, 1], [0, 0, -1],
    ]
    for (const [dx, dy, dz] of dirs) {
      const nk = coordKey(cx + dx, cy + dy, cz + dz)
      if (this.decodedChunks.has(nk)) {
        this.dirtyCoords.add(nk)
      }
    }
  }

  public syncState(
    selectedDim: number,
    subChunks: Record<string, worldModel.WorldSubChunk>,
    machines: Record<string, worldModel.WorldMachine>,
    players: Record<string, worldModel.WorldPlayer>,
    entities: Record<string, worldModel.WorldEntity> = {}
  ) {
    const dimChanged = this.currentDim !== selectedDim
    if (dimChanged) {
      this.currentDim = selectedDim
      this.decodedChunks.clear()
      this.dirtyCoords.clear()
      for (const entry of this.chunkEntries.values()) {
        this.disposeGroup(entry.group)
        this.worldGroup.remove(entry.group)
      }
      this.chunkEntries.clear()
      this.applyAtmosphere()
    }

    // 1. Sync SubChunks for current dimension (decode once, mark dirty + neighbors)
    const activeCoords = new Set<string>()
    for (const sc of Object.values(subChunks)) {
      if (sc.dim !== selectedDim) continue
      const ck = coordKey(sc.cx, sc.cy, sc.cz)
      activeCoords.add(ck)
      const existing = this.decodedChunks.get(ck)
      if (!existing || existing.subChunk.hash !== sc.hash) {
        this.decodedChunks.set(ck, decodeSubChunk(sc, this.atlas))
        this.markChunkAndNeighborsDirty(sc.cx, sc.cy, sc.cz)
      } else if (Boolean(existing.subChunk.forceLoaded) !== Boolean(sc.forceLoaded)) {
        existing.subChunk = sc
      }
    }

    for (const ck of Array.from(this.decodedChunks.keys())) {
      if (!activeCoords.has(ck)) {
        const [cx, cy, cz] = parseCoordKey(ck)
        this.decodedChunks.delete(ck)
        this.dirtyCoords.delete(ck)
        const entry = this.chunkEntries.get(ck)
        if (entry) {
          this.disposeGroup(entry.group)
          this.worldGroup.remove(entry.group)
          this.chunkEntries.delete(ck)
        }
        this.markChunkAndNeighborsDirty(cx, cy, cz)
      }
    }

    // 2. Sync GT / AE2 Machines
    const activeMachineIds = new Set<string>()
    for (const m of Object.values(machines)) {
      if (m.dim !== selectedDim) continue
      activeMachineIds.add(m.id)
      let entry = this.machineEntries.get(m.id)
      const statusColor = m.hasError ? 0xef4444 : m.active ? 0x22c55e : 0xf59e0b

      if (!entry) {
        const group = new THREE.Group()
        group.position.set(m.x + 0.5, m.y + 0.5, m.z + 0.5)

        const boxGeo = new THREE.BoxGeometry(1.06, 1.06, 1.06)
        const boxMat = new THREE.MeshBasicMaterial({
          color: statusColor,
          transparent: true,
          opacity: 0.2,
          depthWrite: false,
        })
        const boxMesh = new THREE.Mesh(boxGeo, boxMat)
        boxMesh.userData.machineId = m.id
        group.add(boxMesh)

        const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.08, 1.08, 1.08))
        const wireMat = new THREE.LineBasicMaterial({ color: statusColor })
        const wireMesh = new THREE.LineSegments(edges, wireMat)
        group.add(wireMesh)

        const beaconGeo = new THREE.OctahedronGeometry(0.24, 0)
        const beaconMat = new THREE.MeshBasicMaterial({ color: statusColor })
        const beaconMesh = new THREE.Mesh(beaconGeo, beaconMat)
        beaconMesh.position.set(0, 1.15, 0)
        beaconMesh.userData.machineId = m.id
        group.add(beaconMesh)

        this.machineGroup.add(group)
        entry = { group, boxMesh, wireMesh, beaconMesh, machine: m }
        this.machineEntries.set(m.id, entry)
      } else {
        entry.machine = m
        ;(entry.boxMesh.material as THREE.MeshBasicMaterial).color.setHex(statusColor)
        ;(entry.wireMesh.material as THREE.LineBasicMaterial).color.setHex(statusColor)
        ;(entry.beaconMesh.material as THREE.MeshBasicMaterial).color.setHex(statusColor)
      }
    }

    for (const [id, entry] of this.machineEntries.entries()) {
      if (!activeMachineIds.has(id)) {
        this.disposeGroup(entry.group)
        this.machineGroup.remove(entry.group)
        this.machineEntries.delete(id)
      }
    }

    // 2b. Sync Live OpenComputers Multi-Block Screens (always visible even when machine wireframes are toggled off!)
    this.syncOcScreens(selectedDim, machines)

    // 3. Sync Online Players
    const activePlayers = new Set<string>()
    for (const p of Object.values(players)) {
      if (p.dim !== selectedDim) continue
      activePlayers.add(p.name)
      let entry = this.playerEntries.get(p.name)
      const yawRad = (-p.yaw * Math.PI) / 180
      const pitchRad = (p.pitch * Math.PI) / 180

      if (!entry) {
        const group = new THREE.Group()
        group.position.set(p.x, p.y, p.z)

        const body = new THREE.Mesh(
          new THREE.BoxGeometry(0.55, 1.1, 0.32),
          new THREE.MeshLambertMaterial({ color: 0x38bdf8 })
        )
        body.position.set(0, 0.55, 0)
        body.castShadow = true
        group.add(body)

        const head = new THREE.Mesh(
          new THREE.BoxGeometry(0.48, 0.48, 0.48),
          new THREE.MeshLambertMaterial({ color: 0xfde68a })
        )
        head.position.set(0, 1.38, 0)
        head.castShadow = true

        const coneGeo = new THREE.ConeGeometry(0.32, 1.6, 12, 1, true)
        coneGeo.rotateX(-Math.PI / 2)
        coneGeo.translate(0, 0, 0.95)
        const cone = new THREE.Mesh(
          coneGeo,
          new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.24,
            side: THREE.DoubleSide,
            depthWrite: false,
          })
        )
        head.add(cone)
        group.add(head)

        const tag = createNameTagSprite(p.name)
        tag.position.set(0, 2.25, 0)
        group.add(tag)

        this.playerGroup.add(group)
        entry = {
          group,
          head,
          targetPos: new THREE.Vector3(p.x, p.y, p.z),
          targetYawRad: yawRad,
          targetPitchRad: pitchRad,
          player: p,
        }
        this.playerEntries.set(p.name, entry)
      } else {
        entry.player = p
        entry.targetPos.set(p.x, p.y, p.z)
        entry.targetYawRad = yawRad
        entry.targetPitchRad = pitchRad
      }
    }

    for (const [name, entry] of this.playerEntries.entries()) {
      if (!activePlayers.has(name)) {
        this.disposeGroup(entry.group)
        this.playerGroup.remove(entry.group)
        this.playerEntries.delete(name)
      }
    }

    // 3b. Sync Galacticraft / GalaxySpace Rocket, Lander, and Buggy Entities
    this.syncEntities(selectedDim, entities)

    // 4. Pending Warp Teleport or Smart Auto-Center on Force-Loaded Chunks
    if (this.pendingWarpTeleport && this.pendingWarpTeleport.dim === selectedDim) {
      this.applyWarpPosition(this.pendingWarpTeleport)
    } else {
      if (this.lastCenteredDim !== selectedDim) {
        this.hasAutoCentered = false
        this.lastCenteredDim = selectedDim
      }
      if (this.decodedChunks.size === 0 && this.machineEntries.size === 0 && this.playerEntries.size === 0) {
        this.hasAutoCentered = false
      }
      if (
        !this.hasAutoCentered &&
        (this.decodedChunks.size > 0 || this.machineEntries.size > 0 || this.playerEntries.size > 0)
      ) {
        this.hasAutoCentered = true
        this.recenterOnWorld()
      }
    }
  }

  private buildRocketEntityMesh(e: worldModel.WorldEntity): { group: THREE.Group; flameMesh: THREE.Mesh | null } {
    const group = new THREE.Group()
    const tier = Math.max(1, Math.min(8, e.tier ?? 1))
    const tierColors = [
      0xdc2626, // T1 red
      0xea580c, // T2 orange
      0x2563eb, // T3 blue
      0x9333ea, // T4 purple
      0x0891b2, // T5 cyan
      0x16a34a, // T6 emerald
      0xd97706, // T7 gold
      0xe11d48, // T8 crimson
    ]
    const accentColor = tierColors[(tier - 1) % tierColors.length]

    if (e.kind === "buggy") {
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 0.6, 2.2),
        new THREE.MeshLambertMaterial({ color: 0xe2e8f0 })
      )
      body.position.set(0, 0.55, 0)
      body.castShadow = true
      group.add(body)
      const wheelMat = new THREE.MeshLambertMaterial({ color: 0x1e293b })
      for (const [wx, wz] of [[-0.9, -0.7], [0.9, -0.7], [-0.9, 0.7], [0.9, 0.7]]) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.25, 10), wheelMat)
        w.rotation.z = Math.PI / 2
        w.position.set(wx, 0.32, wz)
        group.add(w)
      }
      const tag = createNameTagSprite(e.name)
      tag.position.set(0, 1.8, 0)
      group.add(tag)
      return { group, flameMesh: null }
    }

    if (e.kind === "lander") {
      const pod = new THREE.Mesh(
        new THREE.SphereGeometry(0.95, 12, 10),
        new THREE.MeshLambertMaterial({ color: 0xf1f5f9 })
      )
      pod.position.set(0, 1.25, 0)
      pod.castShadow = true
      group.add(pod)
      const legMat = new THREE.MeshLambertMaterial({ color: 0x64748b })
      for (let i = 0; i < 4; i++) {
        const ang = (i * Math.PI) / 2 + Math.PI / 4
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.0, 0.14), legMat)
        leg.position.set(Math.cos(ang) * 0.9, 0.45, Math.sin(ang) * 0.9)
        leg.rotation.z = Math.cos(ang) * 0.35
        leg.rotation.x = -Math.sin(ang) * 0.35
        group.add(leg)
      }
      const tag = createNameTagSprite(e.name)
      tag.position.set(0, 2.8, 0)
      group.add(tag)
      return { group, flameMesh: null }
    }

    const heightScale = 1 + (tier - 1) * 0.12
    const bodyH = 2.6 * heightScale
    const radius = 0.56 + Math.min(0.18, (tier - 1) * 0.025)

    const hullMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0 })
    const darkMat = new THREE.MeshLambertMaterial({ color: 0x334155 })
    const accentMat = new THREE.MeshLambertMaterial({ color: accentColor })
    const glassMat = new THREE.MeshLambertMaterial({ color: 0x38bdf8, emissive: 0x0c4a6e })

    const body = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.04, bodyH, 12), hullMat)
    body.position.set(0, 0.65 + bodyH * 0.5, 0)
    body.castShadow = true
    group.add(body)

    const ring1 = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.03, radius * 1.03, 0.24, 12), accentMat)
    ring1.position.set(0, 0.95, 0)
    group.add(ring1)
    const ring2 = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.03, radius * 1.03, 0.2, 12), accentMat)
    ring2.position.set(0, 0.65 + bodyH - 0.3, 0)
    group.add(ring2)

    const coneH = 1.25 * heightScale
    const cone = new THREE.Mesh(new THREE.ConeGeometry(radius, coneH, 12), accentMat)
    cone.position.set(0, 0.65 + bodyH + coneH * 0.5, 0)
    cone.castShadow = true
    group.add(cone)

    const porthole = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.14, 12), glassMat)
    porthole.rotation.x = Math.PI / 2
    porthole.position.set(0, 0.65 + bodyH * 0.66, radius * 0.92)
    group.add(porthole)

    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.05, 0.62), accentMat)
      fin.position.set(Math.sin(ang) * (radius + 0.26), 0.72, Math.cos(ang) * (radius + 0.26))
      fin.rotation.y = ang
      fin.castShadow = true
      group.add(fin)

      if (tier >= 2 && (i === 0 || i === 2)) {
        const booster = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, bodyH * 0.62, 8), hullMat)
        booster.position.set(Math.sin(ang) * (radius + 0.22), 0.65 + bodyH * 0.32, Math.cos(ang) * (radius + 0.22))
        group.add(booster)
      }
    }

    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.52, radius * 0.76, 0.48, 12), darkMat)
    nozzle.position.set(0, 0.42, 0)
    group.add(nozzle)

    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(radius * 0.65, 2.2, 10),
      new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.88 })
    )
    flame.rotation.x = Math.PI
    flame.position.set(0, -0.75, 0)
    flame.visible = (e.launchPhase ?? 0) >= 1
    group.add(flame)

    const fuelPct = e.maxFuel && e.maxFuel > 0 ? ` · ${Math.round(((e.fuel ?? 0) / e.maxFuel) * 100)}%` : ""
    const tag = createNameTagSprite(`T${tier} 火箭${fuelPct}`)
    tag.position.set(0, 0.65 + bodyH + coneH + 0.65, 0)
    group.add(tag)

    return { group, flameMesh: flame }
  }

  private syncEntities(selectedDim: number, entities: Record<string, worldModel.WorldEntity>) {
    const activeIds = new Set<string>()
    for (const e of Object.values(entities)) {
      if (e.dim !== selectedDim) continue
      activeIds.add(e.id)
      const yawRad = (-e.yaw * Math.PI) / 180
      let entry = this.entityEntries.get(e.id)
      if (!entry) {
        const built = this.buildRocketEntityMesh(e)
        built.group.position.set(e.x, e.y, e.z)
        built.group.rotation.y = yawRad
        this.entityGroup.add(built.group)
        entry = {
          group: built.group,
          flameMesh: built.flameMesh,
          targetPos: new THREE.Vector3(e.x, e.y, e.z),
          targetYawRad: yawRad,
          entity: e,
        }
        this.entityEntries.set(e.id, entry)
      } else {
        entry.entity = e
        entry.targetPos.set(e.x, e.y, e.z)
        entry.targetYawRad = yawRad
        if (entry.flameMesh) {
          entry.flameMesh.visible = (e.launchPhase ?? 0) >= 1
        }
      }
    }
    for (const [id, entry] of this.entityEntries.entries()) {
      if (!activeIds.has(id)) {
        this.disposeGroup(entry.group)
        this.entityGroup.remove(entry.group)
        this.entityEntries.delete(id)
      }
    }
  }

  /**
   * Processes dirty chunks closest-to-camera first within a frame time budget (10ms)
   * so massive worlds stream in seamlessly without stalling the UI thread.
   */
  private processDirtyChunks(budgetMs = 10) {
    if (this.dirtyCoords.size === 0) return

    const camCx = this.camera.position.x / 16
    const camCy = this.camera.position.y / 16
    const camCz = this.camera.position.z / 16

    const sorted = Array.from(this.dirtyCoords).sort((a, b) => {
      const [ax, ay, az] = parseCoordKey(a)
      const [bx, by, bz] = parseCoordKey(b)
      const da = (ax - camCx) ** 2 + (ay - camCy) ** 2 + (az - camCz) ** 2
      const db = (bx - camCx) ** 2 + (by - camCy) ** 2 + (bz - camCz) ** 2
      return da - db
    })

    const getNeighbor = (cx: number, cy: number, cz: number) =>
      this.decodedChunks.get(coordKey(cx, cy, cz))

    const shadowsOn = this.shaderMode !== "off"
    const enableAO = this.shaderMode !== "off"
    const start = performance.now()

    for (const ck of sorted) {
      this.dirtyCoords.delete(ck)
      const decoded = this.decodedChunks.get(ck)
      const prev = this.chunkEntries.get(ck)
      if (prev) {
        this.disposeGroup(prev.group)
        this.worldGroup.remove(prev.group)
        this.chunkEntries.delete(ck)
      }
      if (!decoded) continue

      const built = buildSubChunkGeometry(decoded, getNeighbor, enableAO)
      const group = new THREE.Group()
      if (built.opaque) {
        const mesh = new THREE.Mesh(built.opaque, this.opaqueMat)
        mesh.castShadow = shadowsOn
        mesh.receiveShadow = shadowsOn
        group.add(mesh)
      }
      if (built.cutout) {
        const mesh = new THREE.Mesh(built.cutout, this.cutoutMat)
        mesh.castShadow = shadowsOn
        mesh.receiveShadow = shadowsOn
        group.add(mesh)
      }
      if (built.transparent) {
        const mesh = new THREE.Mesh(built.transparent, this.transparentMat)
        mesh.renderOrder = 2
        group.add(mesh)
      }

      if (group.children.length > 0) {
        this.worldGroup.add(group)
        this.chunkEntries.set(ck, { hash: decoded.subChunk.hash, group })
      }

      if (performance.now() - start >= budgetMs) {
        break
      }
    }
  }

  private disposeGroup(group: THREE.Group) {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry?.dispose()
        if (
          obj.material &&
          obj.material !== this.opaqueMat &&
          obj.material !== this.cutoutMat &&
          obj.material !== this.transparentMat
        ) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose())
          else obj.material.dispose()
        }
      } else if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose()
        obj.material.dispose()
      }
    })
  }

  private handleResize() {
    const width = Math.max(1, this.container.clientWidth)
    const height = Math.max(1, this.container.clientHeight)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height)
  }

  private loop = () => {
    this.rafId = requestAnimationFrame(this.loop)
    const now = performance.now()
    const dt = Math.min(0.1, (now - this.lastFrameTime) / 1000)
    this.lastFrameTime = now
    const t = now * 0.001

    // 0. Incrementally mesh dirty subchunks closest to camera
    this.processDirtyChunks(10)

    // 1. Vanilla Minecraft-style Creative/Spectator Flight in "fly" mode
    if (this.cameraMode === "fly") {
      const horizMove = new THREE.Vector3()
      // Horizontal XZ basis strictly from camera yaw (just like Minecraft!)
      const forwardXZ = new THREE.Vector3(-Math.sin(this.flyYaw), 0, -Math.cos(this.flyYaw))
      const rightXZ = new THREE.Vector3(Math.cos(this.flyYaw), 0, -Math.sin(this.flyYaw))

      if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) horizMove.add(forwardXZ)
      if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) horizMove.sub(forwardXZ)
      if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) horizMove.add(rightXZ)
      if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) horizMove.sub(rightXZ)

      let vert = 0
      if (this.keys.has("Space")) vert += 1
      if (this.keys.has("ShiftLeft") || this.keys.has("ShiftRight")) vert -= 1

      const sprinting = this.keys.has("ControlLeft") || this.keys.has("ControlRight")
      const mult = sprinting ? 2.25 : 1.0

      if (horizMove.lengthSq() > 0) {
        horizMove.normalize().multiplyScalar(this.flySpeed * mult * dt)
        this.camera.position.add(horizMove)
      }
      if (vert !== 0) {
        this.camera.position.y += vert * this.flySpeed * (sprinting ? 1.65 : 1.0) * dt
      }

      // Smooth MC sprint FOV widen
      const targetFov = sprinting && horizMove.lengthSq() > 0 ? this.baseFov + 8 : this.baseFov
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 10)
        this.camera.updateProjectionMatrix()
      }
    } else {
      this.orbit.update()
    }

    // Keep Sky Dome and Shadow Camera centered near camera (snapped to 4-block grid to prevent shadow swimming)
    this.skyDome.mesh.position.copy(this.camera.position)
    if (this.shaderMode !== "off") {
      const snapX = Math.round(this.camera.position.x / 4) * 4
      const snapY = Math.round(this.camera.position.y / 4) * 4
      const snapZ = Math.round(this.camera.position.z / 4) * 4
      this.sunLight.target.position.set(snapX, snapY, snapZ)
      const sunDir = this.skyDome.uniforms.uSunDir.value
      const lightDir = sunDir.y > 0.15 ? sunDir : new THREE.Vector3(0.35, 0.85, 0.38).normalize()
      this.sunLight.position.set(
        snapX + lightDir.x * 130,
        snapY + lightDir.y * 130,
        snapZ + lightDir.z * 130
      )
      this.sunLight.target.updateMatrixWorld()
    }

    // Subtle water shimmer in high shader mode
    if (this.shaderMode === "high") {
      this.transparentMat.opacity = 0.68 + Math.sin(t * 2.2) * 0.04
    } else {
      this.transparentMat.opacity = 0.72
    }

    // 2. Smooth player interpolation + optional camera follow
    for (const [name, entry] of this.playerEntries.entries()) {
      entry.group.position.lerp(entry.targetPos, Math.min(1, dt * 6))
      entry.head.rotation.set(entry.targetPitchRad, entry.targetYawRad, 0, "YXZ")
      if (this.followPlayerName === name && this.cameraMode === "orbit") {
        const target = new THREE.Vector3(
          entry.group.position.x,
          entry.group.position.y + 1.4,
          entry.group.position.z
        )
        this.orbit.target.lerp(target, Math.min(1, dt * 5))
      }
    }

    // 2b. Smooth Galacticraft rocket / lander / buggy interpolation + launch flame animation
    for (const entry of this.entityEntries.values()) {
      entry.group.position.lerp(entry.targetPos, Math.min(1, dt * 8))
      entry.group.rotation.y = entry.targetYawRad
      if (entry.flameMesh && entry.flameMesh.visible) {
        const pulse = 0.85 + Math.sin(t * 25) * 0.25
        entry.flameMesh.scale.set(1, pulse, 1)
      }
    }

    // 3. Animate machine status beacons & highlight selected machine
    if (this.machineGroup.visible) {
      for (const [id, entry] of this.machineEntries.entries()) {
        const isSelected = id === this.selectedMachineId
        entry.beaconMesh.rotation.y = t * (entry.machine.active ? 2.4 : 0.8)
        entry.beaconMesh.position.y = 1.15 + Math.sin(t * 3 + entry.machine.x) * 0.09
        entry.beaconMesh.scale.setScalar(isSelected ? 1.45 : 1.0)
        const boxMat = entry.boxMesh.material as THREE.MeshBasicMaterial
        if (entry.machine.hasError) {
          boxMat.opacity = 0.24 + Math.abs(Math.sin(t * 5)) * 0.34
        } else {
          boxMat.opacity = isSelected ? 0.44 : entry.machine.active ? 0.2 : 0.13
        }
      }
    }

    // 4. Emit throttled XYZ coords for HUD
    if (now - this.lastCoordEmit > 120) {
      this.lastCoordEmit = now
      this.callbacks.onCameraCoords?.(
        Math.round(this.camera.position.x),
        Math.round(this.camera.position.y),
        Math.round(this.camera.position.z)
      )
    }

    this.renderer.render(this.scene, this.camera)
  }

  public dispose() {
    cancelAnimationFrame(this.rafId)
    this.resizeObserver.disconnect()
    const dom = this.renderer.domElement
    dom.removeEventListener("contextmenu", this.onContextMenu)
    dom.removeEventListener("pointerdown", this.onPointerDown)
    window.removeEventListener("pointermove", this.onPointerMove)
    window.removeEventListener("pointerup", this.onPointerUp)
    dom.removeEventListener("wheel", this.onWheel)
    window.removeEventListener("keydown", this.onKeyDown)
    window.removeEventListener("keyup", this.onKeyUp)
    window.removeEventListener("blur", this.onWindowBlur)
    document.removeEventListener("pointerlockchange", this.onPointerLockChange)
    if (document.pointerLockElement === dom) {
      document.exitPointerLock?.()
    }

    this.orbit.dispose()
    for (const entry of this.chunkEntries.values()) this.disposeGroup(entry.group)
    for (const entry of this.machineEntries.values()) this.disposeGroup(entry.group)
    for (const entry of this.ocScreenEntries.values()) {
      entry.texture.dispose()
      this.disposeGroup(entry.group)
    }
    for (const entry of this.playerEntries.values()) this.disposeGroup(entry.group)
    for (const entry of this.entityEntries.values()) this.disposeGroup(entry.group)
    this.skyDome.mesh.geometry.dispose()
    ;(this.skyDome.mesh.material as THREE.Material).dispose()
    this.opaqueMat.dispose()
    this.cutoutMat.dispose()
    this.transparentMat.dispose()
    this.atlas.dispose()
    this.renderer.dispose()
    dom.remove()
  }
}
