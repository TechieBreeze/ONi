import * as THREE from "three"
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js"
import type { worldModel } from "@oni/interface"
import type { CameraMode, ShaderMode } from "../../stores/useWorldStore"
import {
  buildSubChunkGeometry,
  decodeSubChunk,
  type AuraNodeInstance,
  type CustomModelInstance,
  type DecodedSubChunk,
  type DrawerDisplayInstance,
  type ForestryMachineInstance,
  type SignTextInstance,
  type TrophyInstance,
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
  modelRoot: THREE.Group
  flameMesh: THREE.Mesh | null
  modelKey: string
  targetPos: THREE.Vector3
  targetYawRad: number
  entity: worldModel.WorldEntity
}

interface ForestryRenderEntry {
  group: THREE.Group
  digest: string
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
  private forestryGroup = new THREE.Group()
  private trophyGroup = new THREE.Group()
  private customModelGroup = new THREE.Group()
  private signTextGroup = new THREE.Group()
  private drawerDisplayGroup = new THREE.Group()
  private auraNodeGroup = new THREE.Group()
  private playerGroup = new THREE.Group()
  private entityGroup = new THREE.Group()
  private skyDome: ReturnType<typeof createSkyDome>

  private httpBase = ""
  private objLoader = new OBJLoader()
  private texLoader = new THREE.TextureLoader()
  private objTemplateCache = new Map<string, Promise<THREE.Group | null>>()
  private modelMaterialCache = new Map<string, THREE.MeshLambertMaterial>()
  private forestryEntries = new Map<string, ForestryRenderEntry>()
  private trophyEntries = new Map<string, ForestryRenderEntry>()
  private customModelEntries = new Map<string, ForestryRenderEntry>()
  private signTextEntries = new Map<string, { group: THREE.Group; texture: THREE.CanvasTexture; digest: string }>()
  private drawerDisplayEntries = new Map<string, { group: THREE.Group; texture: THREE.CanvasTexture; digest: string }>()
  private auraNodeEntries = new Map<string, { group: THREE.Group; kind: AuraNodeInstance["kind"]; baseScale: number }>()
  private spriteTexCache = new Map<string, THREE.Texture>()
  private itemAtlasImg: HTMLImageElement | null = null
  private itemAtlasTiles: Record<string, [number, number]> = {}
  private itemAtlasTileSize = 16
  private itemAtlasLoaded = false

  private hemiLight: THREE.HemisphereLight
  private sunLight: THREE.DirectionalLight
  private ambientLight: THREE.AmbientLight

  private atlas: TextureAtlasManager
  private opaqueMat: THREE.MeshLambertMaterial
  private cutoutMat: THREE.MeshLambertMaterial
  private cutoutDoubleMat: THREE.MeshLambertMaterial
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

    // Texture Atlas + 4-layer materials (FrontSide-only for solid glass/tanks/cutouts so back faces never bleed through!)
    this.atlas = new TextureAtlasManager()
    this.opaqueMat = new THREE.MeshLambertMaterial({
      map: this.atlas.texture,
      vertexColors: true,
      side: THREE.FrontSide,
    })
    this.cutoutMat = new THREE.MeshLambertMaterial({
      map: this.atlas.texture,
      vertexColors: true,
      alphaTest: 0.45,
      side: THREE.FrontSide,
    })
    this.cutoutDoubleMat = new THREE.MeshLambertMaterial({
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
      side: THREE.FrontSide,
    })

    this.scene.add(this.worldGroup)
    this.scene.add(this.machineGroup)
    this.scene.add(this.ocScreenGroup)
    this.scene.add(this.forestryGroup)
    this.scene.add(this.trophyGroup)
    this.scene.add(this.customModelGroup)
    this.scene.add(this.signTextGroup)
    this.scene.add(this.drawerDisplayGroup)
    this.scene.add(this.auraNodeGroup)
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
    this.httpBase = httpBase.replace(/\/+$/, "")
    this.loadItemAtlasAsync(this.httpBase)
    const ok = await this.atlas.loadRemoteAtlas(this.httpBase)
    if (ok) {
      this.opaqueMat.map = this.atlas.texture
      this.cutoutMat.map = this.atlas.texture
      this.cutoutDoubleMat.map = this.atlas.texture
      this.transparentMat.map = this.atlas.texture
      this.opaqueMat.needsUpdate = true
      this.cutoutMat.needsUpdate = true
      this.cutoutDoubleMat.needsUpdate = true
      this.transparentMat.needsUpdate = true

      // Re-decode all cached subchunks with real texture UVs and re-mesh
      for (const [k, dec] of this.decodedChunks.entries()) {
        this.decodedChunks.set(k, decodeSubChunk(dec.subChunk, this.atlas))
        this.dirtyCoords.add(k)
      }
      this.syncForestryMachines()
      this.syncTrophies()
      this.syncCustomModels()
      this.syncDrawerDisplays()
      this.syncAuraNodes()
      for (const entry of this.entityEntries.values()) {
        this.attachRealEntityModel(entry)
      }
    }
    this.callbacks.onAtlasStatus?.(this.atlas.status)
    return ok
  }

  private getModelMaterial(pngFile: string, alphaTest = 0): THREE.MeshLambertMaterial {
    const key = `${pngFile}|${alphaTest}`
    let mat = this.modelMaterialCache.get(key)
    if (mat) return mat
    const tex = this.texLoader.load(`${this.httpBase}/api/world/models/${encodeURIComponent(pngFile)}`)
    tex.magFilter = THREE.NearestFilter
    tex.minFilter = THREE.NearestFilter
    tex.generateMipmaps = false
    tex.colorSpace = THREE.SRGBColorSpace
    mat = new THREE.MeshLambertMaterial({
      map: tex,
      side: THREE.DoubleSide,
      ...(alphaTest > 0 ? { alphaTest } : {}),
    })
    this.modelMaterialCache.set(key, mat)
    return mat
  }

  private loadObjTemplate(objFile: string): Promise<THREE.Group | null> {
    if (!this.httpBase) return Promise.resolve(null)
    let p = this.objTemplateCache.get(objFile)
    if (p) return p
    p = new Promise<THREE.Group | null>((resolve) => {
      this.objLoader.load(
        `${this.httpBase}/api/world/models/${encodeURIComponent(objFile)}`,
        (group) => {
          group.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.geometry.computeVertexNormals()
            }
          })
          resolve(group)
        },
        undefined,
        () => resolve(null)
      )
    })
    this.objTemplateCache.set(objFile, p)
    return p
  }

  private syncForestryMachines() {
    const active = new Map<string, ForestryMachineInstance>()
    for (const dec of this.decodedChunks.values()) {
      for (const inst of dec.forestryMachines) {
        active.set(`${inst.x}:${inst.y}:${inst.z}`, inst)
      }
    }

    for (const [k, entry] of this.forestryEntries.entries()) {
      if (!active.has(k)) {
        this.disposeGroup(entry.group)
        this.forestryGroup.remove(entry.group)
        this.forestryEntries.delete(k)
      }
    }

    if (!this.httpBase) return

    // Exact Forestry RenderMachine.render() ForgeDirection Euler rotations (order = "ZYX")
    const rotForFacing = (facing: number): [number, number, number] => {
      switch (facing) {
        case 5: return [0, Math.PI, -Math.PI / 2]           // EAST
        case 4: return [0, 0, Math.PI / 2]                  // WEST
        case 1: return [0, 0, 0]                            // UP
        case 0: return [0, 0, Math.PI]                      // DOWN
        case 3: return [Math.PI / 2, 0, Math.PI / 2]        // SOUTH
        case 2:
        default: return [-Math.PI / 2, 0, Math.PI / 2]      // NORTH
      }
    }

    for (const [k, inst] of active.entries()) {
      const digest = `${inst.kind}:${inst.facing}`
      const existing = this.forestryEntries.get(k)
      if (existing && existing.digest === digest) continue
      if (existing) {
        this.disposeGroup(existing.group)
        this.forestryGroup.remove(existing.group)
        this.forestryEntries.delete(k)
      }

      const group = new THREE.Group()
      group.position.set(inst.x + 0.5, inst.y + 0.5, inst.z + 0.5)
      const [rx, ry, rz] = rotForFacing(inst.facing)
      group.rotation.order = "ZYX"
      group.rotation.set(rx, ry, rz)
      this.forestryGroup.add(group)
      const entry: ForestryRenderEntry = { group, digest }
      this.forestryEntries.set(k, entry)

      const kind = inst.kind || "carpenter"
      const shadowsOn = this.shaderMode !== "off"
      Promise.all([
        this.loadObjTemplate("forestry_machine_base.obj"),
        this.loadObjTemplate("forestry_machine_rtank.obj"),
        this.loadObjTemplate("forestry_machine_ptank.obj"),
      ]).then(([baseTpl, rTpl, pTpl]) => {
        if (this.forestryEntries.get(k) !== entry) return
        const mountPart = (tpl: THREE.Group | null, mat: THREE.MeshLambertMaterial) => {
          if (!tpl) return
          const clone = tpl.clone(true)
          clone.traverse((c) => {
            if (c instanceof THREE.Mesh) {
              c.material = mat
              c.castShadow = shadowsOn
              c.receiveShadow = shadowsOn
              c.userData.sharedGeometry = true
            }
          })
          group.add(clone)
        }
        mountPart(baseTpl, this.getModelMaterial(`forestry_${kind}_base.png`, 0))
        mountPart(rTpl, this.getModelMaterial(`forestry_${kind}_rtank.png`, 0.45))
        mountPart(pTpl, this.getModelMaterial(`forestry_${kind}_ptank.png`, 0.45))
      })
    }
  }

  private syncTrophies() {
    const active = new Map<string, TrophyInstance>()
    for (const dec of this.decodedChunks.values()) {
      for (const inst of dec.trophies) {
        active.set(`${inst.x}:${inst.y}:${inst.z}`, inst)
      }
    }

    for (const [k, entry] of this.trophyEntries.entries()) {
      if (!active.has(k)) {
        this.disposeGroup(entry.group)
        this.trophyGroup.remove(entry.group)
        this.trophyEntries.delete(k)
      }
    }

    if (!this.httpBase) return

    const shadowsOn = this.shaderMode !== "off"
    for (const [k, inst] of active.entries()) {
      const digest = `${inst.kind}:${inst.meta}:${inst.trophyType}:${inst.trophyRot}:${inst.trophyId || ""}`
      const existing = this.trophyEntries.get(k)
      if (existing && existing.digest === digest) continue
      if (existing) {
        this.disposeGroup(existing.group)
        this.trophyGroup.remove(existing.group)
        this.trophyEntries.delete(k)
      }

      const group = new THREE.Group()
      group.position.set(inst.x + 0.5, inst.y + 0.5, inst.z + 0.5)
      this.trophyGroup.add(group)
      const entry: ForestryRenderEntry = { group, digest }
      this.trophyEntries.set(k, entry)

      if (inst.kind === "amazing") {
        // Real AmazingTrophies trophy_pedestal.obj + trophy_pedestal.png!
        group.rotation.y = (-inst.trophyRot * 22.5 * Math.PI) / 180
        this.loadObjTemplate("trophy_pedestal.obj").then((tpl) => {
          if (this.trophyEntries.get(k) !== entry || !tpl) return
          const mat = this.getModelMaterial("trophy_pedestal.png", 0.1)
          const clone = tpl.clone(true)
          clone.traverse((c) => {
            if (c instanceof THREE.Mesh) {
              c.material = mat
              c.castShadow = shadowsOn
              c.receiveShadow = shadowsOn
              c.userData.sharedGeometry = true
            }
          })
          group.add(clone)
        })
      } else {
        // Real TwilightForest Boss Head Trophy (.obj + .png)!
        // meta: 1=floor (rot by trophyRot * 22.5°), 2=north wall (-Z), 3=south wall (+Z), 4=west wall (-X), 5=east wall (+X)
        // Techne mob heads face -Z locally; rotate so wall-mounted trophies look outward from their wall!
        const dir = inst.meta & 7
        if (dir === 2) {
          group.position.z += 0.24
          group.rotation.y = 0
        } else if (dir === 3) {
          group.position.z -= 0.24
          group.rotation.y = Math.PI
        } else if (dir === 4) {
          group.position.x += 0.24
          group.rotation.y = Math.PI / 2
        } else if (dir === 5) {
          group.position.x -= 0.24
          group.rotation.y = -Math.PI / 2
        } else {
          group.position.y -= 0.45
          group.rotation.y = (-inst.trophyRot * 22.5 * Math.PI) / 180
        }
        const tType = Math.max(0, Math.min(8, inst.trophyType ?? 0))
        const objFile = `tf_trophy_${tType}.obj`
        const pngFile = `tf_trophy_${tType}.png`
        this.loadObjTemplate(objFile).then((tpl) => {
          if (this.trophyEntries.get(k) !== entry || !tpl) return
          const mat = this.getModelMaterial(pngFile, 0.1)
          const clone = tpl.clone(true)
          clone.traverse((c) => {
            if (c instanceof THREE.Mesh) {
              c.material = mat
              c.castShadow = shadowsOn
              c.receiveShadow = shadowsOn
              c.userData.sharedGeometry = true
            }
          })
          // Normalize boss head size nicely into ~0.72 blocks so Hydra/Naga/Lich/Ur-Ghast fit their block cleanly
          const box = new THREE.Box3().setFromObject(clone)
          const size = new THREE.Vector3()
          box.getSize(size)
          const maxDim = Math.max(0.01, size.x, size.y, size.z)
          const targetSize = 0.72
          const sc = Math.min(1.0, targetSize / maxDim)
          clone.scale.setScalar(sc)
          clone.updateMatrixWorld(true)
          const box2 = new THREE.Box3().setFromObject(clone)
          const center2 = new THREE.Vector3()
          box2.getCenter(center2)
          clone.position.sub(center2)
          if (dir === 1) clone.position.y += (box2.max.y - box2.min.y) * 0.5
          group.add(clone)
        })
      }
    }
  }

  private async loadItemAtlasAsync(httpBase: string) {
    if (this.itemAtlasLoaded) return
    try {
      const mapRes = await fetch(`${httpBase}/api/world/item-atlas-map.json`)
      if (!mapRes.ok) return
      const mapJson = (await mapRes.json()) as { tileSize?: number; tiles?: Record<string, [number, number]> }
      if (!mapJson || !mapJson.tiles) return
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image()
        el.crossOrigin = "anonymous"
        el.onload = () => resolve(el)
        el.onerror = () => reject(new Error("item-atlas.png failed"))
        el.src = `${httpBase}/api/world/item-atlas.png`
      })
      this.itemAtlasImg = img
      this.itemAtlasTiles = mapJson.tiles
      this.itemAtlasTileSize = mapJson.tileSize || 16
      this.itemAtlasLoaded = true
      // Force re-render any drawers that were drawn before the item atlas arrived
      for (const entry of this.drawerDisplayEntries.values()) {
        entry.digest = ""
      }
      this.syncDrawerDisplays()
    } catch {
      // Optional item atlas; drawers gracefully fall back to block atlas + name badges
    }
  }

  private renderSignLinesToCanvas(lines: string[], isClipboard = false, states?: number[]): HTMLCanvasElement {
    const canvas = document.createElement("canvas")
    canvas.width = isClipboard ? 256 : 512
    canvas.height = isClipboard ? 306 : 256
    const ctx = canvas.getContext("2d")!
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = "#18120c"
    ctx.textBaseline = "middle"
    if (isClipboard) {
      // Exact BiblioCraft clipboard.obj paper face mapping:
      // Paper spans y in [0.1143, 0.8457] (H=0.7314), z in [-0.3061, +0.3061] (W=0.6122).
      // Canvas (0..256, 0..306) maps linearly onto this exact paper quad:
      //   px(z) = ((0.3061 - z) / 0.6122) * 256
      //   py(y) = ((0.8457 - y) / 0.7314) * 306
      // Exact TileEntityClipboardRenderer constants:
      //   titletext:   y = 0.825 (above top rule line)
      //   button{i}:   y = 0.760 - i * 0.0658, z = 0.222 (px = 35.2)
      //   checkbox{i}: y in [0.7124, 0.7865] - i * 0.0658, z in [0.2237, 0.2978] (px in [3.5, 34.5])
      // Note: clipboard.png ALREADY paints the 9 gray checkbox squares & horizontal ruled lines!
      const pxOfZ = (z: number) => ((0.3061 - z) / 0.6122) * canvas.width
      const pyOfY = (y: number) => ((0.8457 - y) / 0.7314) * canvas.height

      const title = (lines[0] || "").replace(/§./g, "").trim()
      if (title) {
        ctx.textAlign = "center"
        ctx.font = `700 17px system-ui, "Microsoft YaHei", "PingFang SC", sans-serif`
        ctx.fillStyle = "#1a1410"
        ctx.fillText(title.slice(0, 18), canvas.width * 0.52, pyOfY(0.812), canvas.width - 42)
      }

      ctx.textAlign = "left"
      ctx.font = `600 13px system-ui, "Microsoft YaHei", "PingFang SC", sans-serif`
      const textX = pxOfZ(0.214) // just right of the real paper checkbox
      const boxL = pxOfZ(0.292)
      const boxR = pxOfZ(0.230)
      const maxItems = Math.min(9, Math.max(0, lines.length - 1))
      for (let i = 0; i < maxItems; i++) {
        const txt = (lines[i + 1] || "").replace(/§./g, "").trim()
        const st = states && i < states.length ? states[i] : 0
        if (!txt && st === 0) continue

        const rowY = 0.7495 - i * 0.0658
        const boxTop = pyOfY(0.779 - i * 0.0658)
        const boxBot = pyOfY(0.720 - i * 0.0658)
        const cy = pyOfY(rowY)

        if (st === 1) {
          // Green checkmark centered inside the REAL paper checkbox!
          ctx.strokeStyle = "#15803d"
          ctx.lineWidth = 3.2
          ctx.lineCap = "round"
          ctx.lineJoin = "round"
          ctx.beginPath()
          ctx.moveTo(boxL + 3, (boxTop + boxBot) * 0.52)
          ctx.lineTo(boxL + (boxR - boxL) * 0.4, boxBot - 3)
          ctx.lineTo(boxR - 2, boxTop + 3)
          ctx.stroke()
        } else if (st === 2) {
          // Red X centered inside the REAL paper checkbox!
          ctx.strokeStyle = "#dc2626"
          ctx.lineWidth = 2.8
          ctx.lineCap = "round"
          ctx.beginPath()
          ctx.moveTo(boxL + 4, boxTop + 4)
          ctx.lineTo(boxR - 4, boxBot - 4)
          ctx.moveTo(boxR - 4, boxTop + 4)
          ctx.lineTo(boxL + 4, boxBot - 4)
          ctx.stroke()
        }
        if (txt) {
          ctx.fillStyle = st === 1 ? "#3a4d3a" : "#1c1612"
          ctx.fillText(txt.slice(0, 20), textX, cy + 1, canvas.width - textX - 14)
        }
      }
    } else {
      ctx.textAlign = "center"
      const fontSize = 42
      ctx.font = `700 ${fontSize}px system-ui, "Microsoft YaHei", "PingFang SC", sans-serif`
      const rowH = canvas.height / 4
      for (let i = 0; i < Math.min(4, lines.length); i++) {
        const txt = (lines[i] || "").replace(/§./g, "").trim()
        if (!txt) continue
        // Subtle light halo so dark sign text stays crisp even on dark Spruce signs
        ctx.strokeStyle = "rgba(255, 245, 225, 0.25)"
        ctx.lineWidth = 3
        ctx.strokeText(txt, canvas.width / 2, rowH * (i + 0.5), canvas.width - 24)
        ctx.fillText(txt, canvas.width / 2, rowH * (i + 0.5), canvas.width - 24)
      }
    }
    return canvas
  }

  private formatDrawerCount(n: number): string {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
    if (n >= 10_000) return `${Math.round(n / 1000)}k`
    if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
    return String(n)
  }

  private lookupItemIconCoord(slot: worldModel.WorldDrawerSlot): { coord: [number, number]; tintOverride?: string } | null {
    if (!this.itemAtlasLoaded) return null
    const tiles = this.itemAtlasTiles
    const hit = (k: string, tintOverride?: string) => (tiles[k] ? { coord: tiles[k], tintOverride } : null)

    const idLow = (slot.id || "").toLowerCase()
    const parts = idLow.split(":")
    const dmg = parts.length >= 3 ? Number(parts[2]) || 0 : 0

    // 1. Exact GregTech 5u MetaGeneratedItem prefix resolution by damage / 1000
    const hitGtPref = (pref: string) =>
      hit(`gregtech:materialicons/metallic/${pref}`) ||
      hit(`gregtech:materialicons/dull/${pref}`) ||
      hit(`gregtech:materialicons/none/${pref}`) ||
      hit(`gregtech:materialicons/gem_vertical/${pref}`)

    if (idLow.startsWith("gregtech:gt.metaitem.01:") && dmg < 32000) {
      const pIdx = Math.floor(dmg / 1000)
      const gt01Map: Record<number, string> = {
        0: "dusttiny", 1: "dustsmall", 2: "dust", 3: "dustimpure", 4: "dustpure",
        5: "crushed", 6: "crushedpurified", 7: "crushedcentrifuged", 8: "gem", 9: "nugget",
        11: "ingot", 12: "ingothot", 13: "ingot", 14: "ingot", 15: "ingot", 16: "ingot",
        17: "plate", 18: "plate", 19: "plate", 20: "plate", 21: "plate", 22: "plate",
        23: "stick", 24: "lens", 25: "round", 26: "bolt", 27: "screw", 28: "ring", 29: "foil",
        30: "cell", 31: "cellplasma",
      }
      const pref = gt01Map[pIdx] || "dust"
      const h = hitGtPref(pref)
      if (h) return h
    }
    if (idLow.startsWith("gregtech:gt.metaitem.02:") && dmg < 32000) {
      const pIdx = Math.floor(dmg / 1000)
      const gt02Map: Record<number, string> = {
        2: "geargtsmall", 3: "geargt", 16: "spring", 17: "springsmall", 18: "wirefine",
        19: "wirefine", 20: "rotor", 21: "rotor", 22: "sticklong", 23: "sticklong",
        24: "gemchipped", 25: "gemflawed", 26: "gemflawless", 27: "gemexquisite",
      }
      const h = hitGtPref(gt02Map[pIdx] || "geargt")
      if (h) return h
    }
    if (idLow.startsWith("gregtech:gt.metaitem.03:") && dmg < 32000) {
      const pIdx = Math.floor(dmg / 1000)
      const pref = pIdx === 5 ? "oreraw" : pIdx === 4 ? "nanites" : "oreraw"
      const h = hitGtPref(pref)
      if (h) return h
    }

    // 2. High-frequency GTNH mod items whose icon path differs from registry name
    if (idLow.startsWith("forestry:beedronege:")) return hit("forestry:analyzer/drone")
    if (idLow.startsWith("forestry:beeprincessge:")) return hit("forestry:analyzer/princess")
    if (idLow.startsWith("forestry:beequeenge:")) return hit("forestry:analyzer/queen")
    if (idLow.startsWith("forestry:beecombs:")) return hit("forestry:beecombs.0", "#e6b84c")
    if (idLow.startsWith("forestry:pollen:")) return hit("forestry:pollen.0", "#facc15")
    if (idLow.startsWith("thaumcraft:itemshard:")) {
      const shardColors = ["#ffff7e", "#ff5a01", "#00a0ff", "#00c000", "#eeccff", "#555577", "#cc88ff"]
      if (dmg === 6) return hit("thaumcraft:shard_balanced")
      return hit("thaumcraft:shard", shardColors[dmg] || "#cc88ff")
    }
    if (idLow.startsWith("thaumcraft:itemzombiebrain:")) return hit("thaumcraft:brain")
    if (idLow.startsWith("thaumcraft:itemresource:6")) return hit("thaumcraft:amber")
    if (idLow.startsWith("ic2:itemcellempty:")) return hit("gregtech:materialicons/metallic/cell")
    if (idLow.startsWith("natura:barleyfood:3")) return hit("natura:cotton_plant")
    if (idLow.startsWith("minecraft:skull:")) {
      const sk = ["skeleton", "wither", "zombie", "steve", "creeper"][dmg] || "zombie"
      return hit(`minecraft:skull_${sk}`)
    }
    if (idLow.startsWith("cropsnh:materialleaf:")) {
      const slug = (slot.name || "").toLowerCase().replace(/[^a-z0-9]/g, "")
      const h = hit(`cropsnh:materialleaf/${slug}`) || hit(`cropsnh:materialleaf/${slug}.0`)
      if (h) return h
    }
    if (idLow.startsWith("cropsnh:")) {
      const rawName = parts[1] || ""
      const h = hit(`cropsnh:${rawName}`)
      if (h) return h
    }

    const icon = (slot.icon || "").toLowerCase()
    if (icon) {
      const exact = hit(icon)
      if (exact) return exact
      if (icon.startsWith("gregtech:materialicons/metallic/")) {
        const pref = icon.slice("gregtech:materialicons/metallic/".length)
        const c1 = hit(`gregtech:materialicons/dull/${pref}`) || hit(`gregtech:materialicons/gem_vertical/${pref}`)
        if (c1) return c1
        if (pref.includes("dust")) return hit("gregtech:materialicons/metallic/dust")
        if (pref.includes("ingot")) return hit("gregtech:materialicons/metallic/ingot")
        if (pref.includes("plate")) return hit("gregtech:materialicons/metallic/plate")
        if (pref.includes("gem")) return hit("gregtech:materialicons/metallic/gem")
        if (pref.includes("cell")) return hit("gregtech:materialicons/metallic/cell")
      }
      const [dom, rawPath] = icon.split(":")
      if (dom && rawPath) {
        const cleaned = rawPath.replace(/^item\./, "").replace(/^tile\./, "")
        for (const c of [`${dom}:${cleaned}`, `${dom}:${cleaned}_dust`, `${dom}:${cleaned}_ingot`, `${dom}:${cleaned}_gem`]) {
          const h = hit(c)
          if (h) return h
        }
      }
    }
    return null
  }

  private drawTintedSprite(
    ctx: CanvasRenderingContext2D,
    srcImg: CanvasImageSource,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    tintHex?: string
  ) {
    ctx.imageSmoothingEnabled = false
    if (!tintHex || tintHex === "#ffffff") {
      ctx.drawImage(srcImg, sx, sy, sw, sh, dx, dy, dw, dh)
      return
    }
    const tmp = document.createElement("canvas")
    tmp.width = sw
    tmp.height = sh
    const tctx = tmp.getContext("2d")!
    tctx.imageSmoothingEnabled = false
    tctx.drawImage(srcImg, sx, sy, sw, sh, 0, 0, sw, sh)
    const imgData = tctx.getImageData(0, 0, sw, sh)
    const d = imgData.data
    const tr = parseInt(tintHex.slice(1, 3), 16) / 255
    const tg = parseInt(tintHex.slice(3, 5), 16) / 255
    const tb = parseInt(tintHex.slice(5, 7), 16) / 255
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue
      d[i] = Math.round(d[i] * tr)
      d[i + 1] = Math.round(d[i + 1] * tg)
      d[i + 2] = Math.round(d[i + 2] * tb)
    }
    tctx.putImageData(imgData, 0, 0)
    ctx.drawImage(tmp, 0, 0, sw, sh, dx, dy, dw, dh)
  }

  private renderDrawerDisplayCanvas(inst: DrawerDisplayInstance): HTMLCanvasElement {
    const canvas = document.createElement("canvas")
    canvas.width = 128
    canvas.height = 128
    const ctx = canvas.getContext("2d")!
    ctx.clearRect(0, 0, 128, 128)
    ctx.imageSmoothingEnabled = false

    const count = inst.drawerCount <= 1 ? 1 : inst.drawerCount === 2 ? 2 : 4
    const layout: Array<{ cx: number; cy: number; iconSz: number; fontPx: number; countY: number }> =
      count === 1
        ? [{ cx: 64, cy: 52, iconSz: 54, fontPx: 20, countY: 102 }]
        : count === 2
        ? [
            { cx: 64, cy: 26, iconSz: 32, fontPx: 14, countY: 54 },
            { cx: 64, cy: 88, iconSz: 32, fontPx: 14, countY: 116 },
          ]
        : [
            { cx: 34, cy: 26, iconSz: 30, fontPx: 13, countY: 54 },
            { cx: 34, cy: 88, iconSz: 30, fontPx: 13, countY: 116 },
            { cx: 94, cy: 26, iconSz: 30, fontPx: 13, countY: 54 },
            { cx: 94, cy: 88, iconSz: 30, fontPx: 13, countY: 116 },
          ]

    const blockAtlas = this.atlas.getCanvas()
    // For framed custom drawers (e.g. White Concrete framed drawers), render REAL StorageDrawers shading_trim overlay
    // so the drawer border, recessed cavity shadow, and 1x2 / 2x2 dividers always remain crisp & unmistakable!
    if (inst.isCustomFrame) {
      const trimKey =
        count === 4
          ? "storagedrawers:overlay/shading_trim_4"
          : count === 2
          ? "storagedrawers:overlay/shading_trim_2"
          : "storagedrawers:overlay/shading_trim_1"
      const trimRect = this.atlas.getTilePixelRect(trimKey)
      if (trimRect) {
        ctx.drawImage(blockAtlas, trimRect.x, trimRect.y, trimRect.w, trimRect.h, 0, 0, 128, 128)
      } else {
        // Fallback crisp recessed frame + dividers
        ctx.strokeStyle = "rgba(15, 23, 42, 0.55)"
        ctx.lineWidth = 6
        ctx.strokeRect(8, 8, 112, 112)
        if (count >= 2) {
          ctx.beginPath()
          ctx.moveTo(8, 64)
          ctx.lineTo(120, 64)
          ctx.stroke()
        }
        if (count === 4) {
          ctx.beginPath()
          ctx.moveTo(64, 8)
          ctx.lineTo(64, 120)
          ctx.stroke()
        }
      }
    }

    for (const s of inst.slots) {
      const box = layout[s.slot] || layout[0]
      const ix = Math.round(box.cx - box.iconSz / 2)
      const iy = Math.round(box.cy - box.iconSz / 2)
      let drewIcon = false

      if (s.isBlock) {
        const topRect = this.atlas.getBlockFacePixelRect(s.id, 0)
        const sideRect = this.atlas.getBlockFacePixelRect(s.id, 4)
        if (sideRect) {
          const toHex = (t: [number, number, number]) =>
            t[0] < 0.99 || t[1] < 0.99 || t[2] < 0.99
              ? `#${Math.round(t[0] * 255).toString(16).padStart(2, "0")}${Math.round(t[1] * 255).toString(16).padStart(2, "0")}${Math.round(t[2] * 255).toString(16).padStart(2, "0")}`
              : s.tint
          // Crisp 2.5D isometric mini-block cube (top + left + right faces from real atlas.png)
          const half = box.iconSz * 0.44
          const isoH = box.iconSz * 0.24
          const cy = box.cy + 2
          const drawFaceQuad = (
            rect: { x: number; y: number; w: number; h: number; tint: [number, number, number] },
            a: number, b: number, c: number, d: number, e: number, f: number,
            shadeMul: number
          ) => {
            ctx.save()
            ctx.transform(a, b, c, d, e, f)
            const tHex = toHex([rect.tint[0] * shadeMul, rect.tint[1] * shadeMul, rect.tint[2] * shadeMul])
            this.drawTintedSprite(ctx, blockAtlas, rect.x, rect.y, rect.w, rect.h, 0, 0, 1, 1, tHex)
            ctx.restore()
          }
          drawFaceQuad(topRect || sideRect, half, isoH, -half, isoH, box.cx, cy - isoH * 2, 1.0)
          drawFaceQuad(sideRect, half, isoH, 0, half * 1.05, box.cx - half, cy - isoH, 0.84)
          drawFaceQuad(sideRect, half, -isoH, 0, half * 1.05, box.cx, cy, 0.68)
          drewIcon = true
        }
      } else {
        const found = this.lookupItemIconCoord(s)
        if (found && this.itemAtlasImg) {
          this.drawTintedSprite(
            ctx,
            this.itemAtlasImg,
            found.coord[0],
            found.coord[1],
            this.itemAtlasTileSize,
            this.itemAtlasTileSize,
            ix,
            iy,
            box.iconSz,
            box.iconSz,
            s.tint || found.tintOverride
          )
          drewIcon = true
        }
      }

      if (!drewIcon) {
        // Never draw fake homemade badges: show clean crisp item text label only if icon truly absent
        const shortName = (s.name || s.id).replace(/§./g, "").trim().slice(0, 8)
        ctx.font = `700 ${Math.max(10, Math.floor(box.iconSz * 0.26))}px system-ui, "Microsoft YaHei", sans-serif`
        ctx.textAlign = "center"
        ctx.textBaseline = "middle"
        ctx.strokeStyle = "rgba(0, 0, 0, 0.85)"
        ctx.lineWidth = 3
        ctx.strokeText(shortName, box.cx, box.cy, box.iconSz + 10)
        ctx.fillStyle = "#f8fafc"
        ctx.fillText(shortName, box.cx, box.cy, box.iconSz + 10)
      }

      // Draw crisp item count badge
      const cntStr = this.formatDrawerCount(s.count)
      ctx.font = `700 ${box.fontPx}px Consolas, system-ui, monospace`
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      ctx.strokeStyle = "rgba(0, 0, 0, 0.88)"
      ctx.lineWidth = 3.5
      ctx.strokeText(cntStr, box.cx, box.countY)
      ctx.fillStyle = "#f8fafc"
      ctx.fillText(cntStr, box.cx, box.countY)
    }

    return canvas
  }

  private syncDrawerDisplays() {
    const active = new Map<string, DrawerDisplayInstance>()
    for (const dec of this.decodedChunks.values()) {
      for (const inst of dec.drawerDisplays) {
        active.set(`${inst.x}:${inst.y}:${inst.z}`, inst)
      }
    }
    for (const [k, entry] of this.drawerDisplayEntries.entries()) {
      if (!active.has(k)) {
        entry.texture.dispose()
        this.disposeGroup(entry.group)
        this.drawerDisplayGroup.remove(entry.group)
        this.drawerDisplayEntries.delete(k)
      }
    }
    for (const [k, inst] of active.entries()) {
      const digest = `${inst.facing}:${inst.drawerCount}:${inst.isCustomFrame ? 1 : 0}:${this.atlas.status.isRealAtlas ? 1 : 0}:${this.itemAtlasLoaded ? 1 : 0}:${inst.slots.map((s) => `${s.slot}:${s.id}:${s.count}:${s.tint || ""}`).join("|")}`
      const existing = this.drawerDisplayEntries.get(k)
      if (existing && existing.digest === digest) continue
      if (existing) {
        existing.texture.dispose()
        this.disposeGroup(existing.group)
        this.drawerDisplayGroup.remove(existing.group)
        this.drawerDisplayEntries.delete(k)
      }

      const canvas = this.renderDrawerDisplayCanvas(inst)
      const texture = new THREE.CanvasTexture(canvas)
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.LinearFilter
      texture.colorSpace = THREE.SRGBColorSpace
      const mat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      })
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(inst.isCustomFrame ? 1.0 : 0.88, inst.isCustomFrame ? 1.0 : 0.88), mat)
      const group = new THREE.Group()
      group.position.set(inst.x + 0.5, inst.y + 0.5, inst.z + 0.5)
      // Mount flush on front face: ForgeDirection 2=-Z(N), 3=+Z(S), 4=-X(W), 5=+X(E)
      if (inst.facing === 2) {
        mesh.position.set(0, 0, -0.506)
        mesh.rotation.y = Math.PI
      } else if (inst.facing === 4) {
        mesh.position.set(-0.506, 0, 0)
        mesh.rotation.y = -Math.PI / 2
      } else if (inst.facing === 5) {
        mesh.position.set(0.506, 0, 0)
        mesh.rotation.y = Math.PI / 2
      } else {
        mesh.position.set(0, 0, 0.506)
      }
      group.add(mesh)
      this.drawerDisplayGroup.add(group)
      this.drawerDisplayEntries.set(k, { group, texture, digest })
    }
  }

  private getSpriteTexture(pngFile: string): THREE.Texture {
    let tex = this.spriteTexCache.get(pngFile)
    if (tex) return tex
    tex = this.texLoader.load(`${this.httpBase}/api/world/models/${encodeURIComponent(pngFile)}`)
    tex.magFilter = THREE.LinearFilter
    tex.minFilter = THREE.LinearFilter
    tex.colorSpace = THREE.SRGBColorSpace
    this.spriteTexCache.set(pngFile, tex)
    return tex
  }

  private syncAuraNodes() {
    const active = new Map<string, AuraNodeInstance>()
    for (const dec of this.decodedChunks.values()) {
      for (const inst of dec.auraNodes) {
        active.set(`${inst.x}:${inst.y}:${inst.z}:${inst.kind}`, inst)
      }
    }
    for (const [k, entry] of this.auraNodeEntries.entries()) {
      if (!active.has(k)) {
        this.disposeGroup(entry.group)
        this.auraNodeGroup.remove(entry.group)
        this.auraNodeEntries.delete(k)
      }
    }
    if (!this.httpBase) return

    const nodeTex = this.getSpriteTexture("tc_node.png")
    const energizedTex = this.getSpriteTexture("tc_node_energized.png")
    const bubbleTex = this.getSpriteTexture("tc_node_bubble.png")

    for (const [k, inst] of active.entries()) {
      if (this.auraNodeEntries.has(k)) continue
      const group = new THREE.Group()
      const cy = inst.kind === "jar" ? inst.y + 0.36 : inst.y + 0.5
      group.position.set(inst.x + 0.5, cy, inst.z + 0.5)

      let baseScale = 1.05
      if (inst.kind === "nitor") {
        baseScale = 0.72
        const core = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: nodeTex,
            color: 0xffd166,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        )
        core.scale.setScalar(baseScale)
        group.add(core)
      } else if (inst.kind === "energized") {
        baseScale = 1.25
        const outer = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: bubbleTex,
            color: 0xc084fc,
            transparent: true,
            opacity: 0.9,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        )
        outer.scale.setScalar(baseScale)
        group.add(outer)

        const core = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: energizedTex,
            color: 0xe0f2fe,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        )
        core.scale.setScalar(baseScale * 0.85)
        group.add(core)
      } else if (inst.kind === "jar") {
        baseScale = 0.48
        const halo = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: bubbleTex,
            color: 0x7dd3fc,
            transparent: true,
            opacity: 0.72,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        )
        halo.scale.setScalar(baseScale * 1.05)
        group.add(halo)

        const core = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: nodeTex,
            color: 0xffffff,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        )
        core.scale.setScalar(baseScale)
        group.add(core)
      } else {
        // Normal Thaumcraft Aura Node
        baseScale = 1.1
        const halo = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: bubbleTex,
            color: 0x93c5fd,
            transparent: true,
            opacity: 0.65,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        )
        halo.scale.setScalar(baseScale * 1.12)
        group.add(halo)

        const core = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: nodeTex,
            color: 0xf8fafc,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        )
        core.scale.setScalar(baseScale)
        group.add(core)
      }

      this.auraNodeGroup.add(group)
      this.auraNodeEntries.set(k, { group, kind: inst.kind, baseScale })
    }
  }

  private syncSigns() {
    const active = new Map<string, SignTextInstance>()
    for (const dec of this.decodedChunks.values()) {
      for (const inst of dec.signs) {
        active.set(`${inst.x}:${inst.y}:${inst.z}`, inst)
      }
    }
    for (const [k, entry] of this.signTextEntries.entries()) {
      if (!active.has(k)) {
        entry.texture.dispose()
        this.disposeGroup(entry.group)
        this.signTextGroup.remove(entry.group)
        this.signTextEntries.delete(k)
      }
    }
    for (const [k, inst] of active.entries()) {
      const digest = `${inst.isWall ? 1 : 0}:${inst.meta}:${inst.lines.join("|")}`
      const existing = this.signTextEntries.get(k)
      if (existing && existing.digest === digest) continue
      if (existing) {
        existing.texture.dispose()
        this.disposeGroup(existing.group)
        this.signTextGroup.remove(existing.group)
        this.signTextEntries.delete(k)
      }

      const canvas = this.renderSignLinesToCanvas(inst.lines, false)
      const texture = new THREE.CanvasTexture(canvas)
      texture.colorSpace = THREE.SRGBColorSpace
      const mat = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 })
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.44), mat)
      const group = new THREE.Group()
      if (inst.isWall) {
        const m = inst.meta & 7
        group.position.set(inst.x + 0.5, inst.y + 0.53, inst.z + 0.5)
        if (m === 2) {
          mesh.position.set(0, 0, 0.412)
          mesh.rotation.y = Math.PI
        } else if (m === 3) {
          mesh.position.set(0, 0, -0.412)
          mesh.rotation.y = 0
        } else if (m === 4) {
          mesh.position.set(0.412, 0, 0)
          mesh.rotation.y = -Math.PI / 2
        } else {
          mesh.position.set(-0.412, 0, 0)
          mesh.rotation.y = Math.PI / 2
        }
      } else {
        // Standing sign: center at (x+0.5, y+0.80, z+0.5), yaw = -meta * 22.5°
        group.position.set(inst.x + 0.5, inst.y + 0.8, inst.z + 0.5)
        group.rotation.y = -((inst.meta & 15) * Math.PI) / 8
        mesh.position.set(0, 0, 0.048)
      }
      group.add(mesh)
      this.signTextGroup.add(group)
      this.signTextEntries.set(k, { group, texture, digest })
    }
  }

  private syncCustomModels() {
    const active = new Map<string, CustomModelInstance>()
    for (const dec of this.decodedChunks.values()) {
      for (const inst of dec.customModels) {
        active.set(`${inst.x}:${inst.y}:${inst.z}`, inst)
      }
    }
    for (const [k, entry] of this.customModelEntries.entries()) {
      if (!active.has(k)) {
        this.disposeGroup(entry.group)
        this.customModelGroup.remove(entry.group)
        this.customModelEntries.delete(k)
      }
    }
    if (!this.httpBase) return

    const shadowsOn = this.shaderMode !== "off"
    const MODEL_SPEC: Record<string, { obj: string; png: string; alphaTest?: number }> = {
      clipboard: { obj: "clipboard.obj", png: "clipboard.png", alphaTest: 0.1 },
      tt_repairer: { obj: "tt_repairer.obj", png: "tt_repairer.png", alphaTest: 0.1 },
      tc_alembic: { obj: "tc_alembic.obj", png: "tc_alembic.png", alphaTest: 0.1 },
      tc_thaumatorium: { obj: "tc_thaumatorium.obj", png: "tc_thaumatorium.png", alphaTest: 0.1 },
      tc_pillar: { obj: "tc_pillar.obj", png: "tc_pillar.png", alphaTest: 0.1 },
      tc_node_stabilizer: { obj: "tc_node_stabilizer.obj", png: "tc_node_stabilizer.png", alphaTest: 0.1 },
      tc_node_converter: { obj: "tc_node_stabilizer.obj", png: "tc_node_converter.png", alphaTest: 0.1 },
      tc_table: { obj: "tc_table.obj", png: "tc_table.png", alphaTest: 0.1 },
      tc_arcane_workbench: { obj: "tc_arcane_workbench.obj", png: "tc_worktable.png", alphaTest: 0.1 },
      tc_research_table: { obj: "tc_research_table.obj", png: "tc_restable.png", alphaTest: 0.1 },
      bot_pool: { obj: "bot_pool.obj", png: "bot_pool.png", alphaTest: 0.1 },
      bot_spreader: { obj: "bot_spreader.obj", png: "bot_spreader.png", alphaTest: 0.1 },
      bot_altar: { obj: "bot_altar.obj", png: "bot_altar.png", alphaTest: 0.1 },
    }

    for (const [k, inst] of active.entries()) {
      const spec = MODEL_SPEC[inst.model]
      if (!spec) continue
      const digest = `${inst.model}:${inst.meta}:${inst.facing}:${inst.rotX ?? 0}:${inst.rotY ?? 0}:${(inst.signLines || []).join("|")}:${(inst.signStates || []).join(",")}`
      const existing = this.customModelEntries.get(k)
      if (existing && existing.digest === digest) continue
      if (existing) {
        this.disposeGroup(existing.group)
        this.customModelGroup.remove(existing.group)
        this.customModelEntries.delete(k)
      }

      const group = new THREE.Group()
      group.position.set(inst.x + 0.5, inst.y, inst.z + 0.5)

      if (inst.model === "clipboard") {
        // Exact TileEntityClipboardRenderer: rotate by angle (0=180°, 1=90°, 2=0°, 3=-90°), then translate(-0.5, 0, 0)
        const ang = inst.facing & 3
        group.rotation.y = ang === 0 ? Math.PI : ang === 1 ? Math.PI / 2 : ang === 3 ? -Math.PI / 2 : 0
      } else if (inst.model === "tc_thaumatorium" || inst.model === "tc_alembic") {
        const f = inst.facing
        group.rotation.y = f === 2 ? Math.PI : f === 4 ? -Math.PI / 2 : f === 5 ? Math.PI / 2 : 0
      } else if (inst.model === "tc_pillar") {
        const ori = inst.facing
        group.rotation.y = ori === 1 ? Math.PI / 2 : ori === 2 ? -Math.PI / 2 : ori === 3 ? Math.PI : 0
      } else if (inst.model === "tc_research_table") {
        // tc_research_table.obj spans x in [-1.5, +0.5]:
        // meta 4 extends to -X (rotY=0), meta 5 extends to +X (rotY=PI), meta 2 -> -Z (-PI/2), meta 3 -> +Z (+PI/2)
        const m = inst.meta
        group.rotation.y = m === 4 ? 0 : m === 5 ? Math.PI : m === 2 ? -Math.PI / 2 : Math.PI / 2
      } else if (inst.model === "tc_node_converter") {
        // Node Transducer hangs upside down above the node!
        group.position.y = inst.y + 1.0
        group.rotation.x = Math.PI
      } else if (inst.model === "bot_spreader") {
        group.position.y = inst.y + 0.5
        group.rotation.order = "YXZ"
        group.rotation.y = (((inst.rotX ?? 0) + 90) * Math.PI) / 180
        group.rotation.x = ((inst.rotY ?? 0) * Math.PI) / 180
      } else if (inst.model === "tt_repairer") {
        const f = inst.meta & 7
        group.rotation.y = f === 2 ? Math.PI : f === 4 ? -Math.PI / 2 : f === 5 ? Math.PI / 2 : 0
      }

      this.customModelGroup.add(group)
      const entry: ForestryRenderEntry = { group, digest }
      this.customModelEntries.set(k, entry)

      this.loadObjTemplate(spec.obj).then((tpl) => {
        if (this.customModelEntries.get(k) !== entry || !tpl) return
        const mat = this.getModelMaterial(spec.png, spec.alphaTest ?? 0)
        const clone = tpl.clone(true)
        clone.traverse((c) => {
          if (c instanceof THREE.Mesh) {
            c.material = mat
            c.castShadow = shadowsOn
            c.receiveShadow = shadowsOn
            c.userData.sharedGeometry = true
          }
        })
        if (inst.model === "clipboard") {
          clone.position.x = -0.5
          if (inst.signLines && inst.signLines.length > 0) {
            const canvas = this.renderSignLinesToCanvas(inst.signLines, true, inst.signStates)
            const tex = new THREE.CanvasTexture(canvas)
            tex.colorSpace = THREE.SRGBColorSpace
            const tMesh = new THREE.Mesh(
              new THREE.PlaneGeometry(0.6122, 0.7314),
              new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 })
            )
            tMesh.position.set(-0.4625, 0.48, 0)
            tMesh.rotation.y = Math.PI / 2
            group.add(tMesh)
          }
        } else if (inst.model === "tc_alembic") {
          clone.position.y = 0.25
        } else if (inst.model === "bot_spreader") {
          clone.position.y = -0.44
        }
        group.add(clone)
      })
    }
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

    // 2b. Sync Live OpenComputers Multi-Block Screens, Forestry RenderMachine, Trophies, Signs, Drawers & Magic/Biblio Models
    this.syncOcScreens(selectedDim, machines)
    this.syncForestryMachines()
    this.syncTrophies()
    this.syncSigns()
    this.syncCustomModels()
    this.syncDrawerDisplays()
    this.syncAuraNodes()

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

  private resolveEntityAsset(e: worldModel.WorldEntity): {
    objFile: string
    pngFile: string
    scale: number
    tagY: number
    extraParts?: Array<{ objFile: string; pngFile: string }>
  } {
    if (e.kind === "buggy") {
      return {
        objFile: "buggy.obj",
        pngFile: "buggyMain.png",
        scale: 0.72,
        tagY: 2.2,
        extraParts: [
          { objFile: "buggyWheelLeft.obj", pngFile: "buggyWheels.png" },
          { objFile: "buggyWheelRight.obj", pngFile: "buggyWheels.png" },
        ],
      }
    }
    if (e.kind === "lander") {
      return { objFile: "lander.obj", pngFile: "lander.png", scale: 0.75, tagY: 3.4 }
    }
    if (e.kind === "cargo_rocket") {
      return { objFile: "cargoRocket.obj", pngFile: "cargoRocket.png", scale: 0.9, tagY: 6.4 }
    }
    const tier = Math.max(1, Math.min(8, e.tier ?? 1))
    if (tier === 1) return { objFile: "tier1rocket.obj", pngFile: "rocketT1.png", scale: 1.0, tagY: 5.4 }
    if (tier === 2) return { objFile: "tier2rocket.obj", pngFile: "rocketT2.png", scale: 1.0, tagY: 5.8 }
    if (tier === 3) return { objFile: "tier3rocket.obj", pngFile: "tier3rocket.png", scale: 0.9, tagY: 7.4 }
    return {
      objFile: `tier${tier}rocket.obj`,
      pngFile: `tier${tier}rocket.png`,
      scale: 0.88,
      tagY: 8.6,
    }
  }

  private attachRealEntityModel(entry: EntityRenderEntry) {
    if (!this.httpBase) return
    const e = entry.entity
    const spec = this.resolveEntityAsset(e)
    const shadowsOn = this.shaderMode !== "off"
    const expectedKey = entry.modelKey

    const files = [
      { objFile: spec.objFile, pngFile: spec.pngFile },
      ...(spec.extraParts || []),
    ]

    Promise.all(files.map((f) => this.loadObjTemplate(f.objFile))).then((templates) => {
      if (this.entityEntries.get(e.id) !== entry || entry.modelKey !== expectedKey) return
      const mainTpl = templates[0]
      if (!mainTpl) return

      // Clear any previous children in modelRoot
      while (entry.modelRoot.children.length > 0) {
        entry.modelRoot.remove(entry.modelRoot.children[0])
      }

      const container = new THREE.Group()
      for (let i = 0; i < templates.length; i++) {
        const tpl = templates[i]
        if (!tpl) continue
        const mat = this.getModelMaterial(files[i].pngFile, 0.1)
        const clone = tpl.clone(true)
        clone.traverse((c) => {
          if (c instanceof THREE.Mesh) {
            c.material = mat
            c.castShadow = shadowsOn
            c.receiveShadow = shadowsOn
          }
        })
        container.add(clone)
      }

      container.scale.setScalar(spec.scale)
      container.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(container)
      if (Number.isFinite(box.min.y)) {
        // Galacticraft EntitySpaceshipBase posY sits 1.5 blocks above the Launch Pad top surface (e.g. pad y=29 -> top 29.4, rocket y=30.9)
        const padOffset = e.kind === "buggy" || e.kind === "lander" ? 0 : 1.5
        container.position.y -= box.min.y + padOffset
      }
      entry.modelRoot.add(container)
    })
  }

  private buildRocketEntityMesh(e: worldModel.WorldEntity): {
    group: THREE.Group
    modelRoot: THREE.Group
    flameMesh: THREE.Mesh | null
  } {
    const group = new THREE.Group()
    const modelRoot = new THREE.Group()
    group.add(modelRoot)

    const spec = this.resolveEntityAsset(e)
    const isRocket = e.kind !== "buggy" && e.kind !== "lander"
    let flame: THREE.Mesh | null = null
    if (isRocket) {
      flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.45, 2.2, 10),
        new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.88 })
      )
      flame.rotation.x = Math.PI
      flame.position.set(0, -1.1, 0)
      flame.visible = (e.launchPhase ?? 0) >= 1
      group.add(flame)
    }

    const tier = Math.max(1, Math.min(8, e.tier ?? 1))
    const fuelPct = e.maxFuel && e.maxFuel > 0 ? ` · ${Math.round(((e.fuel ?? 0) / e.maxFuel) * 100)}%` : ""
    const label =
      e.kind === "buggy" || e.kind === "lander"
        ? e.name
        : e.kind === "cargo_rocket"
        ? `货运火箭${fuelPct}`
        : `T${tier} 火箭${fuelPct}`
    const tag = createNameTagSprite(label)
    tag.position.set(0, spec.tagY, 0)
    group.add(tag)

    return { group, modelRoot, flameMesh: flame }
  }

  private syncEntities(selectedDim: number, entities: Record<string, worldModel.WorldEntity>) {
    const activeIds = new Set<string>()
    for (const e of Object.values(entities)) {
      if (e.dim !== selectedDim) continue
      activeIds.add(e.id)
      const yawRad = (-e.yaw * Math.PI) / 180
      const modelKey = `${e.kind}:${e.tier ?? 1}`
      let entry = this.entityEntries.get(e.id)
      if (!entry) {
        const built = this.buildRocketEntityMesh(e)
        built.group.position.set(e.x, e.y, e.z)
        built.group.rotation.y = yawRad
        this.entityGroup.add(built.group)
        entry = {
          group: built.group,
          modelRoot: built.modelRoot,
          flameMesh: built.flameMesh,
          modelKey,
          targetPos: new THREE.Vector3(e.x, e.y, e.z),
          targetYawRad: yawRad,
          entity: e,
        }
        this.entityEntries.set(e.id, entry)
        this.attachRealEntityModel(entry)
      } else {
        entry.entity = e
        entry.targetPos.set(e.x, e.y, e.z)
        entry.targetYawRad = yawRad
        if (entry.modelKey !== modelKey) {
          entry.modelKey = modelKey
          this.attachRealEntityModel(entry)
        }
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
      if (built.cutoutDouble) {
        const mesh = new THREE.Mesh(built.cutoutDouble, this.cutoutDoubleMat)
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
    const sharedMats = new Set<THREE.Material>([
      this.opaqueMat,
      this.cutoutMat,
      this.cutoutDoubleMat,
      this.transparentMat,
      ...this.modelMaterialCache.values(),
    ])
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        if (!obj.userData.sharedGeometry) obj.geometry?.dispose()
        if (obj.material) {
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => { if (!sharedMats.has(m)) m.dispose() })
          } else if (!sharedMats.has(obj.material)) {
            obj.material.dispose()
          }
        }
      } else if (obj instanceof THREE.Sprite) {
        if (obj.material.map && !this.spriteTexCache.has(obj.material.map.name)) {
          const isShared = Array.from(this.spriteTexCache.values()).includes(obj.material.map)
          if (!isShared) obj.material.map.dispose()
        }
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

    // 2c. Gentle luminous pulse for Thaumcraft Aura Nodes / Energized Nodes / Node-in-a-Jar
    if (this.auraNodeEntries.size > 0) {
      let idx = 0
      for (const entry of this.auraNodeEntries.values()) {
        const speed = entry.kind === "energized" ? 4.2 : 2.2
        const amp = entry.kind === "energized" ? 0.12 : 0.08
        const s = 1 + Math.sin(t * speed + idx * 1.37) * amp
        entry.group.scale.setScalar(s)
        idx++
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
    for (const entry of this.forestryEntries.values()) this.disposeGroup(entry.group)
    for (const entry of this.trophyEntries.values()) this.disposeGroup(entry.group)
    for (const entry of this.customModelEntries.values()) this.disposeGroup(entry.group)
    for (const entry of this.signTextEntries.values()) {
      entry.texture.dispose()
      this.disposeGroup(entry.group)
    }
    for (const entry of this.drawerDisplayEntries.values()) {
      entry.texture.dispose()
      this.disposeGroup(entry.group)
    }
    for (const entry of this.auraNodeEntries.values()) {
      this.disposeGroup(entry.group)
    }
    for (const tex of this.spriteTexCache.values()) {
      tex.dispose()
    }
    this.spriteTexCache.clear()
    for (const entry of this.playerEntries.values()) this.disposeGroup(entry.group)
    for (const entry of this.entityEntries.values()) this.disposeGroup(entry.group)
    for (const mat of this.modelMaterialCache.values()) {
      mat.map?.dispose()
      mat.dispose()
    }
    this.modelMaterialCache.clear()
    this.skyDome.mesh.geometry.dispose()
    ;(this.skyDome.mesh.material as THREE.Material).dispose()
    this.opaqueMat.dispose()
    this.cutoutMat.dispose()
    this.cutoutDoubleMat.dispose()
    this.transparentMat.dispose()
    this.atlas.dispose()
    this.renderer.dispose()
    dom.remove()
  }
}
