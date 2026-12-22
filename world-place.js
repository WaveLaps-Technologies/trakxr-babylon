// Copyright 2026 Wavelaps. All rights reserved.
// Proprietary and confidential: use only with a valid TrakXR licence key.
// No copying, reverse-engineering, or use to build or benchmark a competing product. See LICENSE.
// Markerless tap-to-place: look at the floor, a ring shows where the diorama goes, one tap places it, later taps
// move it, pinch scales, two-finger twist rotates, Reset recenters. Engine wiring is the same as demo-world.js.
// URL flags: ?autostart=1 skips the Start screen, ?autoplace=1 places the scene at the ring as soon as it shows,
// ?hud=1 shows the developer status line and raw errors.
const q = new URLSearchParams(location.search)
const REC = null  // samples record nothing
const SHOW_HUD = q.get('hud') === '1'
const AUTOPLACE = q.get('autoplace') === '1'
const $ = id => document.getElementById(id)
const hud = $('hud'), hint = $('hint'), hintText = $('hint-text'), hintIcon = $('hint-icon')
const startScreen = $('start-screen'), startBtn = $('start'), resetBtn = $('reset')
const errorScreen = $('error-screen'), errorText = $('error-text'), retryBtn = $('retry')
const cam = $('cam')
hud.classList.toggle('hidden', !SHOW_HUD)
const devLog = text => { if (SHOW_HUD) hud.textContent = text }
addEventListener('error', e => devLog('ERR ' + e.message))
addEventListener('unhandledrejection', e => devLog('ERR ' + (e.reason && e.reason.message || e.reason)))

// Diorama layout in Kenney kit units (1 = one Nature Kit tile). KIT_SCALE turns it into world units; the engine
// puts the camera 2 units above the floor, so the patch ends up about 0.8 units across.
const KIT_SCALE = 0.28
const PATCH_R = 1.45, PATCH_TOP = 0.08
const PIECES = [ // file, x, z, rotY, scale, contact-shadow radius (0 = none)
  ['tree_pineRoundC', -0.8, -0.5, 0.3, 1.0, 0.32],
  ['tree_oak', 0.7, -0.75, 1.2, 1.1, 0.38],
  ['tree_default', -0.15, -1.1, 2.0, 0.9, 0.34],
  ['stump_round', 1.0, 0.3, 0.0, 1.0, 0.2],
  ['rock_largeA', -1.0, 0.5, 0.8, 0.9, 0.36],
  ['rock_smallC', 0.45, 0.95, 0.4, 1.0, 0.18],
  ['grass_large', -0.45, 1.0, 0.0, 1.0, 0],
  ['grass_large', 1.15, -0.2, 1.5, 0.8, 0],
  ['mushroom_red', 0.0, 0.0, 0.0, 1.2, 0], // the fox walks around it
]
const FOX_LENGTH = 0.85, FOX_PATH_R = 0.5, FOX_SPEED = 0.45 // kit units, rad/s

// ---------- scene content ----------
const view = TrakXRBabylon.createView(), {scene, camera: viewCamera} = view
const V3 = BABYLON.Vector3
const group = (parent = null) => {
  const n = new BABYLON.TransformNode('group', scene)
  n.parent = parent
  return n
}
const hex = h => BABYLON.Color3.FromHexString(h).toLinearSpace() // lit materials work in linear colour

// three.js-style light strengths, converted for Babylon's physically based materials.
const sky = new BABYLON.HemisphericLight('sky', new V3(0, 1, 0), scene)
sky.diffuse = BABYLON.Color3.White(); sky.specular = BABYLON.Color3.Black(); sky.groundColor = hex('#556644')
sky.intensity = 2.2 / Math.PI
const sun = new BABYLON.DirectionalLight('sun', new V3(-1.5, -3, -2).normalize(), scene)
sun.intensity = 1.6

// A mesh from plain triangle lists.
const shape = (positions, indices, normals) => {
  const m = new BABYLON.Mesh('shape', scene), data = new BABYLON.VertexData()
  Object.assign(data, {positions, indices, normals})
  data.applyToMesh(m)
  return m
}

const blobTexture = (() => {
  const t = new BABYLON.DynamicTexture('blob', {width: 64, height: 64}, scene, true)
  const g = t.getContext(), r = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  r.addColorStop(0, 'rgba(0,0,0,1)'); r.addColorStop(0.55, 'rgba(0,0,0,.55)'); r.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = r; g.fillRect(0, 0, 64, 64)
  t.update()
  t.hasAlpha = true
  return t
})()
const blob = (radius, opacity, parent) => {
  const m = BABYLON.MeshBuilder.CreatePlane('blob', {size: radius * 2}, scene)
  m.material = TrakXRBabylon.flat(scene, {texture: blobTexture, alpha: opacity})
  m.rotation.x = -Math.PI / 2
  m.alphaIndex = 1 // see-through meshes are drawn lowest first
  m.parent = parent
  return m
}

// Ground patch: a low-poly grass disc (14 sides) with a dirt rim, flat shaded.
const groundPatch = parent => {
  const lit = colour => {
    const m = new BABYLON.PBRMaterial('patch', scene)
    m.albedoColor = hex(colour); m.metallic = 0; m.roughness = 1; m.metallicF0Factor = 0
    m.backFaceCulling = false
    return m
  }
  const N = 14, h = PATCH_TOP / 2
  const at = (i, r, y) => { const a = i / N * Math.PI * 2; return [r * Math.sin(a), y, r * Math.cos(a)] }
  const faces = (triangles, colour) => {
    const positions = triangles.flat(2), indices = positions.map((_, i) => i).slice(0, positions.length / 3), normals = []
    for (const [a, b, c] of triangles) {
      const u = V3.FromArray(b).subtract(V3.FromArray(a)), v = V3.FromArray(c).subtract(V3.FromArray(a))
      const n = V3.Cross(u, v).normalize()
      for (let i = 0; i < 3; i++) normals.push(n.x, n.y, n.z)
    }
    const m = shape(positions, indices, normals)
    m.material = lit(colour)
    m.position.y = h
    m.parent = parent
  }
  const sides = [], top = [], bottom = []
  for (let i = 0; i < N; i++) {
    const a = at(i, PATCH_R, h), b = at(i, PATCH_R * 0.94, -h), c = at(i + 1, PATCH_R * 0.94, -h), d = at(i + 1, PATCH_R, h)
    sides.push([a, b, d], [b, c, d])
    top.push([[0, h, 0], a, d])
    bottom.push([[0, -h, 0], c, b])
  }
  faces(sides, '#8a6440'); faces(top, '#79b84a'); faces(bottom, '#6b4c30')
}

const anchor = group()      // world position, tap-placed; scale and rotation from gestures
const pop = group(anchor)   // placement pop-in animation
const diorama = group(pop)  // kit units
anchor.setEnabled(false)
diorama.scaling.setAll(KIT_SCALE)

// On-screen sizing. The page sizes things by the camera-space depth of the point they stand on: at depth d the screen
// is 2 * d / P[0][0] world units wide (P = camera projection, which the engine sets from the camera intrinsics), so
// "a fraction f of the screen width" is depth times a constant.
const SCENE_SCREEN_FRACTION = 0.30          // the forest spans this much of the screen width when placed
const SCENE_SCALE_MIN = 0.15, SCENE_SCALE_MAX = 3 // base scale clamp (1 = patch 0.81 world units across)
const USER_SCALE_MIN = 0.3, USER_SCALE_MAX = 4    // pinch range on top of the base scale
const RING_SCREEN_FRACTION = 0.2            // ring diameter as a fraction of the screen width, at any distance
const RING_R = 0.21
const depthOf = p => -V3.TransformCoordinates(p, camera.getViewMatrix()).z // distance along the view
const screenWidthAt = p => { // world units across the screen at the depth of world point p
  return 2 * Math.max(0.05, depthOf(p)) / camera.getProjectionMatrix().m[0]
}
const sceneDiameter = () => 2 * PATCH_R * KIT_SCALE
let baseScale = 1, userScale = 1
const applyScale = () => anchor.scaling.setAll(baseScale * userScale)

const reticle = group()
{
  const N = 48, ring = {p: [], i: [], n: []}
  for (let k = 0; k <= N; k++) {
    const a = k / N * Math.PI * 2
    for (const r of [0.17, RING_R]) { ring.p.push(r * Math.cos(a), 0, -r * Math.sin(a)); ring.n.push(0, 1, 0) }
    if (k < N) ring.i.push(2 * k, 2 * k + 1, 2 * k + 3, 2 * k, 2 * k + 3, 2 * k + 2)
  }
  const disc = BABYLON.MeshBuilder.CreateDisc('disc', {radius: 0.17, tessellation: N}, scene)
  disc.rotation.x = -Math.PI / 2
  for (const [m, alpha] of [[shape(ring.p, ring.i, ring.n), 0.95], [disc, 0.18]]) {
    m.material = TrakXRBabylon.flat(scene, {color: BABYLON.Color3.White(), alpha})
    m.alphaIndex = 2
    m.parent = reticle
  }
  reticle.setEnabled(false)
}

let fox = null, foxShadow = null, modelsReady = false
const loadModels = async (onProgress = () => {}) => {
  const names = [...new Set(PIECES.map(p => p[0]))]
  let done = 0
  const load = name => BABYLON.LoadAssetContainerAsync(`./assets/models/${name}.glb`, scene)
    .then(c => { onProgress(++done / (names.length + 1)); return c })
  const [foxModel, ...kit] = await Promise.all([load('fox'), ...names.map(load)])
  const byName = Object.fromEntries(names.map((n, i) => [n, kit[i]]))

  // The patch and one soft contact shadow under it.
  groundPatch(diorama)
  blob(PATCH_R * 1.35, 0.5, diorama).position.y = 0.002

  for (const [name, x, z, rot, s, shadowR] of PIECES) {
    const m = group(diorama)
    for (const root of byName[name].instantiateModelsToScene(n => n, false, {doNotInstantiate: true}).rootNodes) root.parent = m
    m.position.set(x, PATCH_TOP, z); m.rotation.y = rot; m.scaling.setAll(s)
    if (shadowR) blob(shadowR * s, 0.45, diorama).position.set(x, PATCH_TOP + 0.003, z)
  }

  foxModel.addAllToScene()
  // The kit's materials are fully metallic; without this Babylon brightens them well past the colours they should have.
  for (const m of [...foxModel.materials, ...kit.flatMap(k => k.materials)]) m.brdf.useEnergyConservation = false
  const {min, max} = foxModel.meshes[0].getHierarchyBoundingVectors(true)
  fox = group()
  for (const n of foxModel.rootNodes) n.parent = fox
  for (const m of foxModel.meshes) m.alwaysSelectAsActiveMesh = true // the walk moves it outside its resting bounds
  fox.scaling.setAll(FOX_LENGTH / Math.max(max.x - min.x, max.z - min.z))
  fox.position.y = PATCH_TOP
  fox.parent = diorama
  foxShadow = blob(0.32, 0.5, diorama); foxShadow.scaling.set(0.7, 1.4, 1); foxShadow.position.y = PATCH_TOP + 0.004
  for (const g of foxModel.animationGroups) g.stop()
  foxModel.animationGroups.find(g => g.name === 'Walk').start(true)
  modelsReady = true
}

// ---------- friendly messages ----------
const ICONS = {
  phone: '<svg class="sway" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/></svg>',
  tap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="8"/></svg>',
  pinch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 5l5 5M19 19l-5-5M5 5v4M5 5h4M19 19v-4M19 19h-4"/></svg>',
}
const HINTS = {
  scan: ['phone', 'Move your phone slowly to scan the floor'],
  tap: ['tap', 'Tap to place'],
  gestures: ['pinch', 'Pinch to resize · twist to rotate'],
  lost: ['phone', 'Move slowly to find the floor again'],
}
let hintState = null
const setHint = state => {
  if (state === hintState) return
  hintState = state
  if (!state) return hint.classList.add('off')
  const [icon, text] = HINTS[state]
  hintIcon.innerHTML = ICONS[icon]; hintText.textContent = text
  hint.classList.remove('off')
}

const ERRORS = {
  denied: 'Camera access is blocked. Allow the camera for this page, then tap Retry.',
  nocamera: 'No camera was found on this device.',
  camera: 'The camera could not start. Close other apps that use it, then tap Retry.',
  motion: 'Motion access is needed to track the floor. Allow it, then tap Retry.',
  unsupported: 'This demo needs a phone or tablet. Open this link on your phone.',
  scene: 'The scene could not load. Check your connection, then tap Retry.',
  other: 'Something went wrong starting the camera. Tap Retry.',
}
let failed = null
const showError = (kind, raw, text) => {
  if (raw) console.warn('[world-place]', kind, raw)
  devLog('ERR ' + kind + (raw ? ': ' + (raw.message || raw) : ''))
  failed = kind
  if (REC) REC.event('error', kind + (raw ? ': ' + (raw.message || raw) : ''))
  setHint(null)
  L.hide()
  startScreen.classList.add('hidden')
  errorText.textContent = ERRORS[kind] || text || ERRORS.other
  errorScreen.classList.remove('hidden')
}
const errorKind = e => {
  const m = String(e && (e.message || e)) + ' ' + String(e && e.cause && (e.cause.message || e.cause))
  if (/phone or tablet|compatib|unsupported|not supported|browser/i.test(m)) return 'unsupported'
  if (/NotAllowed|denied|DENY_CAMERA/i.test(m)) return 'denied'
  if (/orientation|motion/i.test(m)) return 'motion'
  if (/NotFound|NO_CAMERA/i.test(m)) return 'nocamera'
  return 'other'
}

// One loader (loader.js) for the engine and the models: Start goes live when both are in, and a status pill stays up
// after the tap until the first tracked frame. The SDK's errors (download, licence, camera) come to showError too.
const SDK_KIND = {'camera-denied': 'denied', 'no-camera': 'nocamera', 'motion-denied': 'motion', assets: 'scene'}
const L = DemoLoader({start: startBtn, onError: (reason, text, raw) => showError(SDK_KIND[reason] || reason, raw, text)})
const models = L.task('models', 2)
const modelsLoaded = loadModels(f => models.progress(f)).then(() => models.done(), e => models.fail(e))
L.track('engine', window.trakxrReady.then(t => t.slam()), 3, 'engine')

// Licence: the SDK (TrakXR.init in world-place.html) attaches the tracker Wasm to its session token and sets
// window.SLAM once the tracking Wasm is loaded.

let foxAngle = 0, popT
const animate = dt => {
  if (fox && anchor.isEnabled()) {
    foxAngle += dt * FOX_SPEED
    const x = Math.cos(foxAngle) * FOX_PATH_R, z = -Math.sin(foxAngle) * FOX_PATH_R
    fox.position.x = foxShadow.position.x = x
    fox.position.z = foxShadow.position.z = z
    fox.rotation.y = foxShadow.rotation.z = foxAngle + Math.PI // fox faces +z; walk counter-clockwise seen from above
  }
  if (popT !== undefined) {
    const t = Math.min(1, (popT += dt) / 0.35)
    const k = 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2) // ease-out with a small overshoot
    pop.scaling.setAll(Math.max(0.001, k))
    if (t === 1) popT = undefined
  }
  if (reticle.isEnabled()) { // constant on-screen size, with a gentle pulse
    const k = RING_SCREEN_FRACTION * screenWidthAt(reticle.position) / (2 * RING_R)
    reticle.scaling.setAll(k * (1 + 0.06 * Math.sin(performance.now() / 250)))
  }
}

// ---------- tracking state and placement ----------
const SETTLE_S = 1.5 // tracking must be NORMAL this long before the ring shows
let camera = null, placed = false, running = false, lastHit = '-', ringHit = null
let tracking = '-', normalSince = null, lostSince = 0, everNormal = false, gestureHintUntil = 0
let sessionStart = 0, modelsReadyAt = 0 // recording clocks: session start and when the diorama models finished loading

const setTracking = status => {
  if (status === tracking) return
  tracking = status
  if (REC) REC.event('tracking', status)
  if (status === 'NORMAL') { normalSince = performance.now() / 1000; everNormal = true } else { normalSince = null; lostSince = performance.now() / 1000 }
}
const settled = () => normalSince !== null && performance.now() / 1000 - normalSince >= SETTLE_S
const lost = () => everNormal && tracking !== 'NORMAL' && performance.now() / 1000 - lostSince > 0.7 // ignore short blips

const floorHit = (nx, ny) => { // normalized 0..1 screen coordinates; the engine's floor is y = 0
  const inv = BABYLON.Matrix.Invert(camera.getViewMatrix().multiply(camera.getProjectionMatrix()))
  const far = V3.TransformCoordinates(new V3(nx * 2 - 1, -(ny * 2) + 1, 1), inv)
  const dir = far.subtract(camera.position).normalize()
  const t = dir.y ? -camera.position.y / dir.y : -1
  return t >= 0 && t < 12 ? camera.position.add(dir.scale(t)) : null
}

// What the finger is on: the engine's hit test (the real floor, table, bed or other flat surface its map shows, else
// its ground plane y = 0, same as floorHit). The type only goes to the log.
const hitAt = (nx, ny) => {
  const xr = window.SLAM && SLAM.XrController
  const hit = xr && xr.hitTest ? xr.hitTest(nx, ny) : null
  if (!hit) {
    const p = floorHit(nx, ny)
    return p && {p, type: 'ground'}
  }
  const p = new V3(hit.position.x, hit.position.y, hit.position.z)
  return V3.Distance(p, camera.position) < 12 ? {p, type: hit.type, distance: hit.distance} : null
}

// Where a world point lands on the view, 0..1, for the recording's screen field.
const screenOf = p => {
  if (!p || !camera) return null
  const n = V3.TransformCoordinates(p, camera.getViewMatrix().multiply(camera.getProjectionMatrix()))
  return [(n.x + 1) / 2, (1 - n.y) / 2]
}

const placeAt = p => { // first placement and every move: size from the distance, pinch factor kept on top
  anchor.position.copyFrom(p)
  baseScale = BABYLON.Scalar.Clamp(SCENE_SCREEN_FRACTION * screenWidthAt(anchor.position) / sceneDiameter(),
    SCENE_SCALE_MIN, SCENE_SCALE_MAX)
  applyScale()
  if (!placed) {
    placed = true; anchor.setEnabled(true); reticle.setEnabled(false)
    popT = 0; pop.scaling.setAll(0.001)
    gestureHintUntil = performance.now() + 4000
    resetBtn.classList.remove('hidden')
  }
}

const onTap = (nx, ny, touchMs = 0) => {
  if (!camera || failed) return
  // The first placement puts the scene exactly where the ring is shown, wherever the finger lands. No ring yet means
  // the tap does nothing and nothing is queued, so the scan hint stays. Later taps move the scene to the finger.
  if (!placed) {
    if (!reticle.isEnabled()) return
    const p = reticle.position.clone()
    const type = ringHit ? ringHit.type : 'ring'
    const distance = ringHit && ringHit.distance !== undefined ? ringHit.distance : V3.Distance(p, camera.position)
    if (REC) REC.tap(nx, ny, {p, type, distance}, camera,
      {touchMs: +touchMs.toFixed(1), queued: false, modelsReadyMs: modelsReadyAt || null,
       placed: p.asArray(), placedType: type, placedScreen: screenOf(p)})
    console.log(`[world-place] first tap -> ring ${type} y ${p.y.toFixed(3)}` + (distance ? ` at ${distance.toFixed(2)}` : ''))
    lastHit = type
    placeAt(p)
    return
  }
  const hit = hitAt(nx, ny)
  if (REC) REC.tap(nx, ny, hit, camera,
    {touchMs: +touchMs.toFixed(1), queued: false, modelsReadyMs: modelsReadyAt || null,
     placed: hit ? hit.p.asArray() : null, placedType: hit ? hit.type : null, placedScreen: hit ? screenOf(hit.p) : null})
  if (!hit) return
  console.log(`[world-place] tap ${nx.toFixed(3)} ${ny.toFixed(3)} -> ${hit.type} y ${hit.p.y.toFixed(3)}` +
    (hit.distance ? ` at ${hit.distance.toFixed(2)}` : ''))
  lastHit = hit.type
  placeAt(hit.p)
}
modelsLoaded.then(() => {
  modelsReadyAt = performance.now() - sessionStart
  if (REC) REC.event('models', {readyMs: +modelsReadyAt.toFixed(1)})
})

// Called every frame: the ring, the hint sequence and the developer status line.
const updateUi = () => {
  if (!placed && camera) {
    const hit = modelsReady && settled() ? hitAt(0.5, 0.5) : null
    const p = hit && hit.p
    reticle.setEnabled(!!p)
    ringHit = hit
    if (p) {
      reticle.position.copyFrom(p)
      if (AUTOPLACE) placeAt(p)
    }
  }
  if (failed || !running) setHint(null)
  else if (lost()) setHint('lost')
  else if (placed) setHint(performance.now() < gestureHintUntil ? 'gestures' : null)
  else setHint(reticle.isEnabled() ? 'tap' : 'scan')
  if (SHOW_HUD) {
    const w = placed ? sceneDiameter() * anchor.scaling.x / screenWidthAt(anchor.position) : 0
    devLog(`tracking ${tracking}` +
      (placed ? `\nbase ${baseScale.toFixed(2)} × pinch ${userScale.toFixed(2)} · forest ${(w * 100).toFixed(0)}% of screen width · on ${lastHit}` : ''))
  }
}

// ---------- gestures ----------
const pointers = new Map()
let tapStart = null, twoStart = null
const twoFingers = () => {
  const [a, b] = [...pointers.values()]
  return {dist: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x)}
}
cam.addEventListener('pointerdown', e => {
  pointers.set(e.pointerId, {x: e.clientX, y: e.clientY})
  if (pointers.size === 1) tapStart = {id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now()}
  else {
    tapStart = null
    if (pointers.size === 2) twoStart = {...twoFingers(), scale: userScale, rot: anchor.rotation.y}
  }
})
cam.addEventListener('pointermove', e => {
  if (!pointers.has(e.pointerId)) return
  pointers.set(e.pointerId, {x: e.clientX, y: e.clientY})
  if (tapStart && Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y) > 14) tapStart = null
  if (twoStart && pointers.size === 2 && placed) {
    const {dist, angle} = twoFingers()
    userScale = BABYLON.Scalar.Clamp(twoStart.scale * dist / twoStart.dist, USER_SCALE_MIN, USER_SCALE_MAX); applyScale()
    anchor.rotation.y = twoStart.rot - (angle - twoStart.angle) // clockwise twist on screen turns the scene clockwise
  }
})
const pointerEnd = e => {
  if (tapStart && tapStart.id === e.pointerId && performance.now() - tapStart.t < 500) {
    const touchMs = sessionStart ? tapStart.t - sessionStart : performance.now()
    onTap(e.clientX / innerWidth, e.clientY / innerHeight, touchMs)
  }
  tapStart = null
  pointers.delete(e.pointerId)
  if (pointers.size < 2) twoStart = null
}
cam.addEventListener('pointerup', pointerEnd)
cam.addEventListener('pointercancel', e => { tapStart = null; pointerEnd(e) })
cam.addEventListener('wheel', e => { // desktop: wheel scales, shift+wheel rotates
  if (!placed) return
  e.preventDefault()
  if (e.shiftKey) anchor.rotation.y += e.deltaY * 0.003
  else { userScale = BABYLON.Scalar.Clamp(userScale * Math.exp(-e.deltaY * 0.0015), USER_SCALE_MIN, USER_SCALE_MAX); applyScale() }
}, {passive: false})

const unplace = () => {
  placed = false; anchor.setEnabled(false)
  userScale = 1; anchor.rotation.y = 0 // the next placement sets the distance-based size again
  resetBtn.classList.add('hidden')
}

// Small read-only hook so headless checks can see where the scene actually landed.
window.__worldPlace = {
  get placed() { return placed },
  get anchorPos() { return anchor.position.asArray() },
  get reticleVisible() { return reticle.isEnabled() },
  get reticlePos() { return reticle.position.asArray() },
}

// ---------- engine path (same calls as demo-world.js) ----------
const sceneModule = () => {
  let last = 0
  return {
    name: 'diorama',
    onStart: () => {
      camera = viewCamera
      camera.position.set(0, 2, 0)
      SLAM.XrController.updateCameraProjectionMatrix({origin: {x: 0, y: 2, z: 0}, facing: {w: 1, x: 0, y: 0, z: 0}})
      if (REC) REC.start({engine: 'SLAM ' + (SLAM.version ? SLAM.version() : '?')})
      sessionStart = performance.now()
    },
    onCameraStatusChange: ({status, reason}) => {
      devLog('camera ' + status + (reason ? ' ' + reason : ''))
      if (status !== 'failed') return
      showError(reason === 'DENY_CAMERA' ? 'denied' : reason === 'NO_CAMERA' ? 'nocamera' : 'camera', reason)
    },
    onException: e => showError(errorKind(e), e),
    onUpdate: ({processCpuResult}) => {
      const r = processCpuResult && processCpuResult.reality
      if (r && r.trackingStatus) setTracking(r.trackingStatus)
      if (REC) REC.frame(tracking, camera)
      const now = performance.now() / 1000, dt = last ? Math.min(0.1, now - last) : 0
      last = now
      animate(dt)
      updateUi()
    },
  }
}

const startEngine = async () => {
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return showError('unsupported')
  if (!window.SLAM) return void window.addEventListener('slamloaded', startEngine, {once: true})
  try {
    // Nothing awaited before run (the loader made sure the engine is in): the camera is asked for inside the tap.
    SLAM.addCameraPipelineModules([
      SLAM.FullWindowCanvas.pipelineModule(),
      SLAM.GlTextureRenderer.pipelineModule(),
      TrakXRBabylon.pipelineModule(view),
      SLAM.XrController.pipelineModule(),
      sceneModule(),
    ])
    SLAM.run({canvas: cam})
  } catch (e) { showError(errorKind(e), e) }
}

// ---------- start, retry, reset ----------
const go = () => {
  running = true
  startScreen.classList.add('fade')
  setTimeout(() => startScreen.classList.add('hidden'), 400)
  L.started()
  startEngine()
}
retryBtn.onclick = () => {
  // Camera trouble: run again in this tap. Anything that failed to load: a fresh page.
  if (!['denied', 'camera', 'motion', 'other'].includes(failed) || !window.SLAM) return location.reload()
  failed = null
  errorScreen.classList.add('hidden')
  try { SLAM.stop(); SLAM.clearCameraPipelineModules() } catch (e) { console.warn('[world-place] stop', e) }
  L.reset(); L.started()
  startEngine()
}
resetBtn.onclick = () => {
  SLAM.XrController.recenter()
  if (REC) REC.event('reset')
  unplace()
}
startBtn.onclick = go
if (q.get('autostart') === '1') L.ready.then(go)
