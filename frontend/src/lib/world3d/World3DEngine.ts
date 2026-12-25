import * as THREE from "three"
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
import type { worldModel } from "@oni/interface"
import type { CameraMode } from "../../stores/useWorldStore"
import { buildSubChunkGeometry } from "./chunkMesher"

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

interface PlayerRenderEntry {
  group: THREE.Group
  head: THREE.Mesh
  targetPos: THREE.Vector3
  targetYawRad: number
  targetPitchRad: number
  player: worldModel.WorldPlayer
}

export interface World3DCallbacks {
  onSelectMachine: (machineId: string | null) => void
}

function createNameTagSprite(text: string): THREE.Sprite {
  const canvas = document.createElement("canvas")
  canvas.width = 256
  canvas.height = 64
  const ctx = canvas.getContext("2d")!
  ctx.fillStyle = "rgba(15, 23, 42, 0.78)"
  ctx.beginPath()
  ctx.roundRect(8, 12, 240, 40, 12)
  ctx.fill()
  ctx.strokeStyle = "rgba(56, 189, 248, 0.7)"
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.font = "bold 24px system-ui, -apple-system, sans-serif"
  ctx.fillStyle = "#f8fafc"
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(text.slice(0, 16), 128, 33)

  const tex = new THREE.CanvasTexture(canvas)
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })
  const sprite = new THREE.Sprite(mat)
  sprite.scale.set(2.4, 0.6, 1)
  return sprite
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
  private playerGroup = new THREE.Group()

  private opaqueMat: THREE.MeshLambertMaterial
  private transparentMat: THREE.MeshLambertMaterial

  private chunkEntries = new Map<string, ChunkRenderEntry>()
  private machineEntries = new Map<string, MachineRenderEntry>()
  private playerEntries = new Map<string, PlayerRenderEntry>()

  private raycaster = new THREE.Raycaster()
  private pointer = new THREE.Vector2()
  private callbacks: World3DCallbacks

  private cameraMode: CameraMode = "orbit"
  private selectedMachineId: string | null = null
  private followPlayerName: string | null = null

  // Free-fly camera state
  private keys = new Set<string>()
  private isRightDragging = false
  private pointerDownPos = { x: 0, y: 0 }
  private flyYaw = 0
  private flyPitch = -0.35
  private flySpeed = 14

  private rafId = 0
  private lastFrameTime = performance.now()
  private hasAutoCentered = false
  private lastCenteredDim: number | null = null

  constructor(container: HTMLElement, callbacks: World3DCallbacks) {
    this.container = container
    this.callbacks = callbacks

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x0b1120)
    this.scene.fog = new THREE.FogExp2(0x0b1120, 0.0045)

    const width = Math.max(1, container.clientWidth)
    const height = Math.max(1, container.clientHeight)

    this.camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 600)
    this.camera.position.set(36, 86, 38)

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setSize(width, height)
    container.appendChild(this.renderer.domElement)

    // Lighting tailored for crisp industrial voxel clarity
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.95)
    this.scene.add(hemi)
    const dir = new THREE.DirectionalLight(0xffffff, 0.75)
    dir.position.set(60, 120, 45)
    this.scene.add(dir)

    this.opaqueMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
    })
    this.transparentMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      side: THREE.DoubleSide,
    })

    this.scene.add(this.worldGroup)
    this.scene.add(this.machineGroup)
    this.scene.add(this.playerGroup)

    // Subtle ground reference grid
    const grid = new THREE.GridHelper(160, 32, 0x1e3a5f, 0x17253b)
    grid.position.set(16, 63.95, 16)
    this.scene.add(grid)

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement)
    this.orbit.enableDamping = true
    this.orbit.dampingFactor = 0.08
    this.orbit.target.set(16, 66, 16)
    this.orbit.maxDistance = 260
    this.orbit.update()

    this.bindEvents()

    this.resizeObserver = new ResizeObserver(() => this.handleResize())
    this.resizeObserver.observe(container)

    this.loop()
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
  }

  private onContextMenu = (e: MouseEvent) => {
    if (this.cameraMode === "fly") {
      e.preventDefault()
    }
  }

  private onPointerDown = (e: PointerEvent) => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY }
    if (this.cameraMode === "fly" && (e.button === 2 || e.button === 0)) {
      this.isRightDragging = true
    }
  }

  private onPointerMove = (e: PointerEvent) => {
    if (this.cameraMode === "fly" && this.isRightDragging) {
      const sensitivity = 0.004
      this.flyYaw -= e.movementX * sensitivity
      this.flyPitch = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, this.flyPitch - e.movementY * sensitivity))
      this.applyFlyRotation()
    }
  }

  private onPointerUp = (e: PointerEvent) => {
    if (this.isRightDragging) {
      this.isRightDragging = false
    }
    // Treat tiny drag (< 5px) on left-click as machine selection raycast
    const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y)
    if (e.button === 0 && dist < 5) {
      this.pickMachineAt(e.clientX, e.clientY)
    }
  }

  private onWheel = (e: WheelEvent) => {
    if (this.cameraMode === "fly") {
      this.flySpeed = Math.max(3, Math.min(80, this.flySpeed * (e.deltaY < 0 ? 1.15 : 0.87)))
    }
  }

  private onKeyDown = (e: KeyboardEvent) => {
    // Ignore typing inside input elements
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === "INPUT" || tag === "TEXTAREA") return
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
    if (mode === "fly") {
      const euler = new THREE.Euler().setFromQuaternion(this.camera.quaternion, "YXZ")
      this.flyYaw = euler.y
      this.flyPitch = euler.x
    } else {
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion)
      this.orbit.target.copy(this.camera.position).addScaledVector(forward, 12)
      this.orbit.update()
    }
  }

  public setSelectedMachine(id: string | null) {
    this.selectedMachineId = id
  }

  public setFollowPlayer(name: string | null) {
    this.followPlayerName = name
  }

  public focusPoint(x: number, y: number, z: number, distance = 14) {
    this.orbit.target.set(x + 0.5, y + 0.5, z + 0.5)
    this.camera.position.set(x + distance * 0.75, y + distance * 0.65, z + distance * 0.75)
    this.camera.lookAt(this.orbit.target)
    const euler = new THREE.Euler().setFromQuaternion(this.camera.quaternion, "YXZ")
    this.flyYaw = euler.y
    this.flyPitch = euler.x
    this.orbit.update()
  }

  public recenterOnWorld() {
    if (this.playerEntries.size > 0) {
      const first = this.playerEntries.values().next().value
      if (first) {
        this.focusPoint(first.targetPos.x, first.targetPos.y + 1, first.targetPos.z, 18)
        return
      }
    }
    if (this.machineEntries.size > 0) {
      let sx = 0, sy = 0, sz = 0
      for (const entry of this.machineEntries.values()) {
        sx += entry.machine.x
        sy += entry.machine.y
        sz += entry.machine.z
      }
      const n = this.machineEntries.size
      this.focusPoint(sx / n, sy / n, sz / n, 24)
      return
    }
    if (this.chunkEntries.size > 0) {
      const box = new THREE.Box3().setFromObject(this.worldGroup)
      const center = new THREE.Vector3()
      box.getCenter(center)
      this.focusPoint(center.x, center.y, center.z, 26)
      return
    }
    this.focusPoint(16, 66, 16, 26)
  }

  private pickMachineAt(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect()
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
      return
    }
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
    this.raycaster.setFromCamera(this.pointer, this.camera)

    const pickables: THREE.Object3D[] = []
    for (const entry of this.machineEntries.values()) {
      pickables.push(entry.boxMesh, entry.beaconMesh)
    }

    const hits = this.raycaster.intersectObjects(pickables, false)
    if (hits.length > 0) {
      const machineId = hits[0].object.userData.machineId as string | undefined
      if (machineId) {
        this.callbacks.onSelectMachine(machineId)
        return
      }
    }
  }

  public syncState(
    selectedDim: number,
    subChunks: Record<string, worldModel.WorldSubChunk>,
    machines: Record<string, worldModel.WorldMachine>,
    players: Record<string, worldModel.WorldPlayer>
  ) {
    // 1. Sync SubChunks for current dimension (hash diff avoids rebuilding unchanged chunks)
    const activeChunkKeys = new Set<string>()
    for (const [key, sc] of Object.entries(subChunks)) {
      if (sc.dim !== selectedDim) continue
      activeChunkKeys.add(key)
      const existing = this.chunkEntries.get(key)
      if (!existing || existing.hash !== sc.hash) {
        if (existing) {
          this.disposeGroup(existing.group)
          this.worldGroup.remove(existing.group)
        }
        const built = buildSubChunkGeometry(sc)
        const group = new THREE.Group()
        if (built.opaque) {
          group.add(new THREE.Mesh(built.opaque, this.opaqueMat))
        }
        if (built.transparent) {
          group.add(new THREE.Mesh(built.transparent, this.transparentMat))
        }
        this.worldGroup.add(group)
        this.chunkEntries.set(key, { hash: sc.hash, group })
      }
    }

    for (const [key, entry] of this.chunkEntries.entries()) {
      if (!activeChunkKeys.has(key)) {
        this.disposeGroup(entry.group)
        this.worldGroup.remove(entry.group)
        this.chunkEntries.delete(key)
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
          opacity: 0.22,
          depthWrite: false,
        })
        const boxMesh = new THREE.Mesh(boxGeo, boxMat)
        boxMesh.userData.machineId = m.id
        group.add(boxMesh)

        const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.08, 1.08, 1.08))
        const wireMat = new THREE.LineBasicMaterial({ color: statusColor })
        const wireMesh = new THREE.LineSegments(edges, wireMat)
        group.add(wireMesh)

        const beaconGeo = new THREE.OctahedronGeometry(0.28, 0)
        const beaconMat = new THREE.MeshBasicMaterial({ color: statusColor })
        const beaconMesh = new THREE.Mesh(beaconGeo, beaconMat)
        beaconMesh.position.set(0, 1.2, 0)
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

    // 3. Sync Online Players
    const activePlayers = new Set<string>()
    for (const p of Object.values(players)) {
      if (p.dim !== selectedDim) continue
      activePlayers.add(p.name)
      let entry = this.playerEntries.get(p.name)
      // MC yaw: 0=+Z (south), 90=-X (west), 180=-Z (north), -90=+X (east)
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
        group.add(body)

        const head = new THREE.Mesh(
          new THREE.BoxGeometry(0.48, 0.48, 0.48),
          new THREE.MeshLambertMaterial({ color: 0xfde68a })
        )
        head.position.set(0, 1.38, 0)

        // Subtle view frustum cone showing where the player is looking
        const coneGeo = new THREE.ConeGeometry(0.32, 1.6, 12, 1, true)
        coneGeo.rotateX(-Math.PI / 2)
        coneGeo.translate(0, 0, 0.95)
        const cone = new THREE.Mesh(
          coneGeo,
          new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.26,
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

    if (this.lastCenteredDim !== selectedDim) {
      this.hasAutoCentered = false
      this.lastCenteredDim = selectedDim
    }
    if (this.chunkEntries.size === 0 && this.machineEntries.size === 0 && this.playerEntries.size === 0) {
      this.hasAutoCentered = false
    }
    if (!this.hasAutoCentered && (this.chunkEntries.size > 0 || this.machineEntries.size > 0 || this.playerEntries.size > 0)) {
      this.hasAutoCentered = true
      this.recenterOnWorld()
    }
  }

  private disposeGroup(group: THREE.Group) {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry?.dispose()
        if (obj.material && obj.material !== this.opaqueMat && obj.material !== this.transparentMat) {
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

    // 1. Free-fly WASD camera movement
    if (this.cameraMode === "fly" && this.keys.size > 0) {
      const move = new THREE.Vector3()
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion)
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion)
      const up = new THREE.Vector3(0, 1, 0)

      if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) move.add(forward)
      if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) move.sub(forward)
      if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) move.add(right)
      if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) move.sub(right)
      if (this.keys.has("Space") || this.keys.has("KeyE")) move.add(up)
      if (this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") || this.keys.has("KeyQ")) move.sub(up)

      if (move.lengthSq() > 0) {
        move.normalize().multiplyScalar(this.flySpeed * dt)
        this.camera.position.add(move)
      }
    } else if (this.cameraMode === "orbit") {
      this.orbit.update()
    }

    // 2. Smooth player interpolation + optional camera follow
    for (const [name, entry] of this.playerEntries.entries()) {
      entry.group.position.lerp(entry.targetPos, Math.min(1, dt * 6))
      entry.head.rotation.set(entry.targetPitchRad, entry.targetYawRad, 0, "YXZ")
      if (this.followPlayerName === name && this.cameraMode === "orbit") {
        const target = new THREE.Vector3(entry.group.position.x, entry.group.position.y + 1.4, entry.group.position.z)
        this.orbit.target.lerp(target, Math.min(1, dt * 5))
      }
    }

    // 3. Animate machine status beacons & highlight selected machine
    for (const [id, entry] of this.machineEntries.entries()) {
      const isSelected = id === this.selectedMachineId
      entry.beaconMesh.rotation.y = t * (entry.machine.active ? 2.4 : 0.8)
      entry.beaconMesh.position.y = 1.2 + Math.sin(t * 3 + entry.machine.x) * 0.1
      const scale = isSelected ? 1.45 : 1.0
      entry.beaconMesh.scale.setScalar(scale)
      const boxMat = entry.boxMesh.material as THREE.MeshBasicMaterial
      if (entry.machine.hasError) {
        boxMat.opacity = 0.25 + Math.abs(Math.sin(t * 5)) * 0.35
      } else {
        boxMat.opacity = isSelected ? 0.45 : entry.machine.active ? 0.22 : 0.14
      }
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

    this.orbit.dispose()
    for (const entry of this.chunkEntries.values()) this.disposeGroup(entry.group)
    for (const entry of this.machineEntries.values()) this.disposeGroup(entry.group)
    for (const entry of this.playerEntries.values()) this.disposeGroup(entry.group)
    this.opaqueMat.dispose()
    this.transparentMat.dispose()
    this.renderer.dispose()
    dom.remove()
  }
}
