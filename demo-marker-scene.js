// Copyright 2026 Wavelaps. All rights reserved.
// Proprietary and confidential: use only with a valid TrakXR licence key.
// No copying, reverse-engineering, or use to build or benchmark a competing product. See LICENSE.
// Marker business card demo: an AR business card lies flat on the tracked poster, facing the viewer.
// First find: the card scales and fades in, then three round buttons (Call, Email, Website) pop out above it; after
// that the card floats gently just off the poster. Tap a button: tel:, mailto: or the website (new tab).
// Lost: it hides at once (as the outline on ../ours.html clears). Found again: it shows at once as it was.
// The tracker is the same Rust/Wasm marker tracker as ../ours.html. Its pose is the marker in the camera frame,
// row major, camera axes x right, y up, z forward; marker frame x right, y up, one marker height per unit.
// On screen: a start screen, one hint line and a camera error with Retry. The tracker HUD and notes show only with ?debug=1.
// URL options (plus common.js's): ?m=<target> (default skylark), ?name= ?title= ?phone= ?email= ?site= ?company=
// ?tagline= (the card's text; defaults in CARD below), ?debug=1.
//
// Where the poster is, for any target and with no per-target numbers (as on the video page, demo-marker.js): the
// .mkt is given to the tracker with the target picture's true shape (MarkerAlign.unstretch), so in the pose frame the
// poster is mkt width / mkt height wide and 1 high; a target whose .json says isRotated is turned -90 degrees about
// the poster's normal to stand upright. The card and buttons are laid out in that upright poster rectangle, sized
// from it (about 80 percent), lying in its plane with +z towards the viewer.
(() => {
  // The card's content. Sample data only; every field can be replaced by the URL option of the same name.
  const CARD = {
    company: 'TrakXR',
    name: 'Alex Morgan',
    title: 'Head of Experiences',
    tagline: 'Web AR that tracks the real world',
    phone: '+1 555 0100',
    email: 'alex@example.com',
    site: 'example.com',
  }
  const M = window.Marker
  const q = M.q
  for (const k of Object.keys(CARD)) if (q.get(k)) CARD[k] = q.get(k).slice(0, 80)
  window.__slamRec = true
  window.__slamRecChunks = []

  // The tracker Wasm loads with the page so its licence check (lib/licence.js) runs before Start.
  const mkReady = window.trakxrReady.then(t => t.loadMarker())  // the SDK attaches it to the licence
  mkReady.catch(() => {})

  let mk = null, align = null, lastShown = false, tracked = false, target = null
  let anchor = null, card = null, cardMesh = null, shadow = null, buttons = [], layout = null
  let introT = -1, introDone = false, idleT = 0
  const view = TrakXRBabylon.createView(), {scene, camera} = view
  let last = 0
  const delta = () => { const now = performance.now() / 1000, dt = last ? now - last : 0; last = now; return dt }
  // The marker pose is relative to the camera, which never moves, so it is the anchor's pose in the scene.
  const makeAnchor = () => {
    const node = new BABYLON.TransformNode('anchor', scene)
    node.rotationQuaternion = BABYLON.Quaternion.Identity()
    node.setEnabled(false)
    return node
  }
  // Where a point of a node lands on the view, in css pixels.
  const toScreen = (node, x, y, canvas) => {
    const p = BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(x, y, 0), node.computeWorldMatrix(true))
    const n = BABYLON.Vector3.TransformCoordinates(p, camera.getViewMatrix().multiply(camera.getProjectionMatrix()))
    return [+((n.x + 1) / 2 * canvas.clientWidth).toFixed(1), +((1 - n.y) / 2 * canvas.clientHeight).toFixed(1)]
  }
  const $ = id => document.getElementById(id)
  const hint = text => { if (text) $('hint').textContent = text; $('hint').classList.toggle('on', !!text) }
  const showError = text => { hint(''); $('error-text').textContent = text; $('error').style.display = 'flex' }
  const cameraError = {DENY_CAMERA: 'Camera access is blocked. Allow it and retry.', NO_CAMERA: 'No camera was found.'}
  const FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif'
  const ACTIONS = [
    {id: 'call', label: 'Call', color: ['#34d399', '#059669'], href: () => 'tel:' + CARD.phone.replace(/[^+\d]/g, '')},
    {id: 'email', label: 'Email', color: ['#60a5fa', '#2563eb'], href: () => 'mailto:' + CARD.email},
    {id: 'site', label: 'Website', color: ['#a78bfa', '#7c3aed'], href: () => (/^https?:\/\//i.test(CARD.site) ? CARD.site : 'https://' + CARD.site)},
  ]

  // Tracker pose to the scene: flip z on the camera side (the camera looks down -z) and, if that leaves a mirror, on the
  // marker side too, so the marker's local +z points out of the poster towards the viewer. The tracker's matrix is row
  // major and Babylon's multiply reads left to right, hence the transpose and the order.
  const flipZ = BABYLON.Matrix.Scaling(1, 1, -1)
  const setAnchor = pose => {
    let m = BABYLON.Matrix.FromArray(pose).transpose().multiply(flipZ)
    if (m.determinant() < 0) m = flipZ.multiply(m)
    m.decompose(anchor.scaling, anchor.rotationQuaternion, anchor.position)
  }

  // Layout in the upright poster (W x H, centre at 0): a row of buttons above the card, the whole block inside about
  // 84 percent of the poster. The card takes the rest, its shape kept between 1.4:1 and 2.2:1 (a business card is 1.75:1).
  const makeLayout = () => {
    const W = target.rotated ? target.h : target.w, H = target.rotated ? target.w : target.h
    const bw = 0.84 * W, bh = 0.84 * H
    const rowK = 0.34  // button row (gap + button) per card height
    let ch = bh / (1 + rowK), cw = Math.min(bw, ch * 2.2)
    if (cw / ch < 1.4) ch = cw / 1.4
    const d = 0.26 * ch, gap = rowK * ch - d
    const blockH = ch + gap + d, cardY = -blockH / 2 + ch / 2
    const rowY = cardY + ch / 2 + gap + d / 2, step = Math.min(1.45 * d, cw / 3)
    return {W, H, cw, ch, cardY, d, rowY, step}
  }

  const texture = (canvas, invertY = true) => { // discs want the picture the other way up from planes
    const t = new BABYLON.DynamicTexture('canvas', canvas, scene, true)
    t.update(invertY)
    t.hasAlpha = true
    t.wrapU = t.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE
    t.anisotropicFilteringLevel = view.engine.getCaps().maxAnisotropy || 1
    return t
  }
  const roundRect = (g, x, y, w, h, r) => {
    g.beginPath()
    g.moveTo(x + r, y)
    g.arcTo(x + w, y, x + w, y + h, r)
    g.arcTo(x + w, y + h, x, y + h, r)
    g.arcTo(x, y + h, x, y, r)
    g.arcTo(x, y, x + w, y, r)
    g.closePath()
  }
  // Largest font size up to max at which text fits in width.
  const fit = (g, text, weight, max, width) => {
    let size = max
    for (; size > 8; size *= 0.94) {
      g.font = `${weight} ${Math.round(size)}px ${FONT}`
      if (g.measureText(text).width <= width) break
    }
    return Math.round(size)
  }

  // The card face, drawn at about 2048 px across for crisp text on the phone.
  const drawCard = (cw, ch) => {
    const PW = 2048, PH = Math.round(PW * ch / cw)
    const c = document.createElement('canvas')
    c.width = PW
    c.height = PH
    const g = c.getContext('2d')
    const r = PH * 0.07
    // Card: white with a deep indigo brand panel on the left.
    roundRect(g, 0, 0, PW, PH, r)
    g.save()
    g.clip()
    const bg = g.createLinearGradient(0, 0, PW, PH)
    bg.addColorStop(0, '#ffffff')
    bg.addColorStop(1, '#eef0f7')
    g.fillStyle = bg
    g.fillRect(0, 0, PW, PH)
    const panelW = Math.min(PW * 0.34, PH * 0.78)
    const pg = g.createLinearGradient(0, 0, panelW, PH)
    pg.addColorStop(0, '#312e81')
    pg.addColorStop(1, '#1e1b4b')
    g.fillStyle = pg
    g.fillRect(0, 0, panelW, PH)
    // Soft rings in the panel.
    g.strokeStyle = 'rgba(255,255,255,0.07)'
    g.lineWidth = PH * 0.02
    for (let i = 1; i <= 3; i++) { g.beginPath(); g.arc(panelW * 0.1, PH * 1.02, PH * 0.28 * i, 0, Math.PI * 2); g.stroke() }
    // Gold accent bar along the panel edge.
    g.fillStyle = '#f0b43a'
    g.fillRect(panelW - PH * 0.018, 0, PH * 0.018, PH)
    g.restore()
    // Logo: a gold rounded mark with a white T, the company name under it.
    const lm = Math.min(panelW * 0.42, PH * 0.3), lx = panelW / 2 - lm / 2, ly = PH * 0.3 - lm / 2
    const lg = g.createLinearGradient(lx, ly, lx + lm, ly + lm)
    lg.addColorStop(0, '#ffd977')
    lg.addColorStop(1, '#f0b43a')
    g.fillStyle = lg
    roundRect(g, lx, ly, lm, lm, lm * 0.26)
    g.fill()
    g.fillStyle = '#1e1b4b'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.font = `800 ${Math.round(lm * 0.62)}px ${FONT}`
    g.fillText(CARD.company.trim().charAt(0).toUpperCase() || 'T', panelW / 2, ly + lm * 0.53)
    g.fillStyle = '#ffffff'
    fit(g, CARD.company, 800, PH * 0.12, panelW * 0.8)
    g.fillText(CARD.company, panelW / 2, PH * 0.62)
    g.fillStyle = 'rgba(255,255,255,0.6)'
    fit(g, 'AR CARD', 600, PH * 0.05, panelW * 0.7)
    g.fillText('AR CARD', panelW / 2, PH * 0.74)
    // Person: name, title, tagline, then the contact lines.
    const tx = panelW + PH * 0.12, tw = PW - tx - PH * 0.1
    g.textAlign = 'left'
    g.textBaseline = 'alphabetic'
    g.fillStyle = '#111827'
    fit(g, CARD.name, 800, PH * 0.15, tw)
    g.fillText(CARD.name, tx, PH * 0.28)
    g.fillStyle = '#4f46e5'
    fit(g, CARD.title, 600, PH * 0.075, tw)
    g.fillText(CARD.title, tx, PH * 0.39)
    g.fillStyle = '#f0b43a'
    g.fillRect(tx, PH * 0.45, PH * 0.16, PH * 0.012)
    g.fillStyle = '#6b7280'
    fit(g, CARD.tagline, 400, PH * 0.06, tw)
    g.fillText(CARD.tagline, tx, PH * 0.55)
    const lines = [CARD.phone, CARD.email, CARD.site]
    const ls = Math.min(...lines.map(t => fit(g, t, 500, PH * 0.062, tw - PH * 0.09)))
    g.font = `500 ${ls}px ${FONT}`
    lines.forEach((t, i) => {
      const y = PH * (0.69 + i * 0.105)
      g.fillStyle = ACTIONS[i].color[1]
      g.beginPath()
      g.arc(tx + PH * 0.025, y - ls * 0.34, PH * 0.022, 0, Math.PI * 2)
      g.fill()
      g.fillStyle = '#1f2937'
      g.fillText(t, tx + PH * 0.08, y)
    })
    return texture(c)
  }

  // Soft shadow under the card: a blurred dark rounded rectangle.
  const drawShadow = (cw, ch) => {
    const PW = 512, PH = Math.round(PW * ch / cw), pad = 48
    const c = document.createElement('canvas')
    c.width = PW + pad * 2
    c.height = PH + pad * 2
    const g = c.getContext('2d')
    g.filter = 'blur(18px)'
    g.fillStyle = 'rgba(0,0,0,0.55)'
    roundRect(g, pad, pad, PW, PH, PH * 0.08)
    g.fill()
    return {tex: texture(c), sx: (PW + pad * 2) / PW, sy: (PH + pad * 2) / PH}
  }

  // A round button: coloured disc, white ring, icon and label.
  const drawButton = action => {
    const S = 512, c = document.createElement('canvas')
    c.width = c.height = S
    const g = c.getContext('2d')
    g.fillStyle = 'rgba(0,0,0,0.28)'
    g.beginPath(); g.arc(S / 2, S / 2 + 10, S * 0.47, 0, Math.PI * 2); g.fill()
    const bg = g.createLinearGradient(0, 0, 0, S)
    bg.addColorStop(0, action.color[0])
    bg.addColorStop(1, action.color[1])
    g.fillStyle = bg
    g.beginPath(); g.arc(S / 2, S / 2, S * 0.45, 0, Math.PI * 2); g.fill()
    g.strokeStyle = 'rgba(255,255,255,0.9)'
    g.lineWidth = S * 0.025
    g.stroke()
    g.strokeStyle = g.fillStyle = '#ffffff'
    g.lineWidth = S * 0.035
    g.lineCap = g.lineJoin = 'round'
    const cx = S / 2, cy = S * 0.42, u = S * 0.14
    if (action.id === 'call') {
      // Handset: a thick arc bulging to the lower left, with ear and mouth pieces at its ends.
      const ox = cx + u * 0.6, oy = cy - u * 0.6, rr = u * 1.4, a0 = Math.PI * 0.56, a1 = Math.PI * 0.94
      g.lineWidth = u * 0.4
      g.beginPath(); g.arc(ox, oy, rr, a0, a1); g.stroke()
      for (const a of [a0, a1]) {
        g.save(); g.translate(ox + Math.cos(a) * rr, oy + Math.sin(a) * rr); g.rotate(a + Math.PI / 2)
        roundRect(g, -u * 0.42, -u * 0.27, u * 0.84, u * 0.54, u * 0.2); g.fill()
        g.restore()
      }
    } else if (action.id === 'email') {
      roundRect(g, cx - u * 1.15, cy - u * 0.78, u * 2.3, u * 1.56, u * 0.2); g.stroke()
      g.beginPath(); g.moveTo(cx - u * 1.05, cy - u * 0.62); g.lineTo(cx, cy + u * 0.12); g.lineTo(cx + u * 1.05, cy - u * 0.62); g.stroke()
    } else {
      g.beginPath(); g.arc(cx, cy, u * 1.05, 0, Math.PI * 2); g.stroke()
      g.beginPath(); g.ellipse(cx, cy, u * 0.45, u * 1.05, 0, 0, Math.PI * 2); g.stroke()
      g.beginPath(); g.moveTo(cx - u * 1.05, cy); g.lineTo(cx + u * 1.05, cy); g.stroke()
      g.beginPath(); g.moveTo(cx - u * 0.9, cy - u * 0.5); g.lineTo(cx + u * 0.9, cy - u * 0.5); g.stroke()
      g.beginPath(); g.moveTo(cx - u * 0.9, cy + u * 0.5); g.lineTo(cx + u * 0.9, cy + u * 0.5); g.stroke()
    }
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.font = `700 ${Math.round(S * 0.13)}px ${FONT}`
    g.fillText(action.label, S / 2, S * 0.74)
    return texture(c, false)
  }

  const material = map => TrakXRBabylon.flat(scene, {texture: map, alpha: 0})
  const node = (name, parent) => {
    const n = new BABYLON.TransformNode(name, scene)
    n.parent = parent
    return n
  }
  // alphaIndex: see-through meshes are drawn lowest first.
  const place = (mesh, map, parent, order) => {
    mesh.material = material(map)
    mesh.parent = parent
    mesh.alphaIndex = order
    return mesh
  }

  // The card group lies in the upright poster plane: z = 0 is the poster, +z towards the viewer.
  const buildCard = () => {
    layout = makeLayout()
    const {cw, ch, cardY, d, rowY, step} = layout
    const root = node('poster', anchor)
    if (target.rotated) root.rotation.z = -Math.PI / 2
    card = node('card', root)
    card.position.y = cardY
    const sh = drawShadow(cw, ch)
    shadow = place(BABYLON.MeshBuilder.CreatePlane('shadow', {width: cw * sh.sx, height: ch * sh.sy}, scene), sh.tex, card, 1)
    shadow.position.set(0, -ch * 0.03, 0.001)
    cardMesh = place(BABYLON.MeshBuilder.CreatePlane('face', {width: cw, height: ch}, scene), drawCard(cw, ch), card, 2)
    buttons = ACTIONS.map((a, i) => {
      const mesh = place(BABYLON.MeshBuilder.CreateDisc(a.id, {radius: d / 2, tessellation: 48}, scene), drawButton(a), root, 3)
      mesh.metadata = {action: a, home: new BABYLON.Vector3((i - 1) * step, rowY, 0.02), from: new BABYLON.Vector3(0, cardY + ch * 0.2, 0.005),
        pop: 0, delay: 0.45 + i * 0.12, press: 0}
      mesh.setEnabled(false)
      return mesh
    })
  }

  const easeOutBack = t => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2) }
  const smooth = t => t * t * (3 - 2 * t)

  // Once per frame: show or hide with the tracker (a miss hides at once; the intro runs on the first find only),
  // then the intro and the idle float. Only scale, opacity and a small z off the poster change.
  const tick = () => {
    const dt = Math.min(delta(), 0.1)
    if (!anchor) return
    if (lastShown !== tracked) {
      tracked = lastShown
      hint(tracked ? '' : 'Find the poster again')
    }
    if (tracked && !introDone) { introDone = true; introT = 0 }
    anchor.setEnabled(tracked)
    if (!tracked) return
    if (introT >= 0) introT += dt
    const t = introT >= 0 ? introT : 99
    // Card: scale from 0.6 with a little overshoot and fade in over 0.45 s.
    const k = Math.min(t / 0.45, 1)
    card.scaling.setAll(0.6 + 0.4 * easeOutBack(k))
    cardMesh.material.alpha = smooth(k)
    shadow.material.alpha = smooth(k) * 0.9
    // Idle float: the card rises a little off the poster and sways; the shadow stays on the poster.
    idleT += dt
    const f = Math.min(Math.max((t - 0.5) / 0.6, 0), 1)
    cardMesh.position.z = 0.012 * f + 0.006 * f * Math.sin(idleT * 1.6)
    // Buttons pop out from the card one after another, move out to their places and bob gently.
    for (const b of buttons) {
      const u = b.metadata, p = Math.min(Math.max((t - u.delay) / 0.5, 0), 1)
      b.setEnabled(p > 0)
      if (p <= 0) continue
      const e = easeOutBack(p), m = smooth(p)
      BABYLON.Vector3.LerpToRef(u.from, u.home, m, b.position)
      b.position.z = u.home.z * m + 0.008 * f * Math.sin(idleT * 2 + u.delay * 9)
      u.press = Math.max(0, u.press - dt / 0.25)
      b.scaling.setAll(Math.max(e, 0.001) * (1 - 0.15 * Math.sin(u.press * Math.PI)))
      b.material.alpha = Math.min(p * 2, 1)
    }
    if (introT > 3) introT = -1
  }

  // Tap: a ray from the tap point into the scene; a button hit opens its link (tel: and mailto: in place, the website
  // in a new tab).
  const rayAt = (x, y) => { // x, y in normalized device coordinates
    const inv = BABYLON.Matrix.Invert(camera.getViewMatrix().multiply(camera.getProjectionMatrix()))
    const far = BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(x, y, 1), inv)
    return new BABYLON.Ray(camera.position.clone(), far.subtract(camera.position).normalize())
  }
  const onTap = e => {
    if (!tracked) return
    const r = e.currentTarget.getBoundingClientRect()
    const ray = rayAt((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    for (const b of buttons) b.computeWorldMatrix(true)
    const hit = scene.pickWithRay(ray, m => buttons.includes(m) && m.isEnabled() && m.material.alpha > 0.5)
    if (!hit || !hit.pickedMesh) return
    const {action} = hit.pickedMesh.metadata
    hit.pickedMesh.metadata.press = 1
    const href = action.href()
    M.note('tap ' + action.id)
    if (action.id === 'site') window.open(href, '_blank', 'noopener')
    else location.href = href
  }

  const quat = m => {
    const t = m[0] + m[5] + m[10]
    if (t > 0) { const s = Math.sqrt(t + 1) * 2; return [s / 4, (m[9] - m[6]) / s, (m[2] - m[8]) / s, (m[4] - m[1]) / s] }
    if (m[0] > m[5] && m[0] > m[10]) { const s = Math.sqrt(1 + m[0] - m[5] - m[10]) * 2; return [(m[9] - m[6]) / s, s / 4, (m[1] + m[4]) / s, (m[2] + m[8]) / s] }
    if (m[5] > m[10]) { const s = Math.sqrt(1 + m[5] - m[0] - m[10]) * 2; return [(m[2] - m[8]) / s, (m[1] + m[4]) / s, s / 4, (m[6] + m[9]) / s] }
    const s = Math.sqrt(1 + m[10] - m[0] - m[5]) * 2; return [(m[4] - m[1]) / s, (m[2] + m[8]) / s, (m[6] + m[9]) / s, s / 4]
  }

  // Live log extra columns, after common.js's [ms, state, x, y, z, qw, qx, qy, qz, scale, fps, trackerMs].
  const EXTRA = ['status', 'localInliers', 'globalInliers', 'set (1 orb, 2 gorb, 0 none)', 'keypoints',
    'alignment (0 not tried, 1 from tracker pose, 2 from last aligned picture, 3 kept by alignment alone, -1 rejected)', 'alignment score (zncc)',
    'grabMs', 'alignMs', 'phone rotation of the feature record qw', 'qx', 'qy', 'qz',
    'screen turn of the feature record (0, 90, -90, 180 degrees; the pose is in the frame of the picture on screen)']
  const sha256 = async bytes => {
    try { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('') } catch (e) { return null }
  }
  // The tracker's files as loaded: .mkt name and sha256, wasm sha256 (filled in by run() before the camera starts).
  const files = {mkt: '', mktSha256: null, wasmSha256: null}

  const markerModule = targetName => ({
    name: 'marker',
    onStart: ({videoWidth, videoHeight}) => {
      align.setVideo(videoWidth, videoHeight)
      M.start({engine: 'SLAM ' + SLAM.version() + ' loader+detector, marker_core.wasm tracker', target: `image-targets/${files.mkt}`,
        mktSha256: files.mktSha256, wasmSha256: files.wasmSha256, extra: EXTRA})
      M.setState('SCANNING')
    },
    onVideoSizeChange: ({videoWidth, videoHeight}) => align.setVideo(videoWidth, videoHeight),
    onUpdate: args => {
      const chunks = window.__slamRecChunks
      if (!chunks.length) return
      const record = chunks[chunks.length - 1]
      window.__slamRecChunks = []
      const t0 = M.now()
      const hits = align.locate(record, args)  // tracker plus image alignment, as on ours.html
      const ms = M.now() - t0
      const hit = hits.find(h => h.shown) || null
      if (hit && !lastShown) { M.setState('FOUND'); M.event('imagefound', hit.name) }
      if (!hit && lastShown) { M.setState('LOST'); M.event('imagelost') }
      lastShown = !!hit
      if (hit && anchor) setAnchor(hit.pose)
      const best = hit || hits[0]
      M.stats.extra = align.stats() + (best ? ` ${best.name.split('/')[1]} st ${best.status} inl ${best.localInliers}/${best.globalInliers}` : '')
      const rv = new DataView(record.buffer, record.byteOffset), r5 = v => +v.toFixed(5)
      M.frame(!!hit, hit && [hit.pose[3], hit.pose[7], hit.pose[11]], hit ? quat(hit.pose) : null, hit ? hit.height : 0, ms,
        [...(best ? [best.status, best.localInliers, best.globalInliers, best.name.endsWith('/orb') ? 1 : 2] : [0, 0, 0, 0]), mk.keypoints(),
          mk.refined || 0, r5(mk.refineScore()), +mk.lastGrabMs.toFixed(2), +mk.lastAlignMs.toFixed(2), ...[16, 20, 24, 28].map(o => r5(rv.getFloat32(o, true))), align.turn])
    },
    onCameraStatusChange: ({status, reason}) => {
      M.note('camera ' + status + (reason ? ' ' + reason : ''))
      if (status === 'failed') { L.hide(); showError(cameraError[reason] || 'The camera could not start.') }
    },
    onException: e => M.note('EXC ' + (e && e.message || e)),
  })

  const sceneModule = () => ({
    name: 'demo-card',
    onStart: ({canvas}) => {
      anchor = makeAnchor()
      buildCard()
      canvas.addEventListener('click', onTap)
      // For headless checks: what is on screen now, and the card's / buttons' corners on screen (css pixels).
      window.__demoCard = {anchor, target, layout, card: CARD,
        now: () => ({tracked, intro: introT, opacity: +cardMesh.material.alpha.toFixed(2),
          buttons: buttons.map(b => [b.metadata.action.id, b.isEnabled(false), +b.material.alpha.toFixed(2)])}),
        screen: () => {
          const {cw, ch, d} = layout
          return {card: [[-cw / 2, ch / 2], [cw / 2, ch / 2], [cw / 2, -ch / 2], [-cw / 2, -ch / 2]].map(([x, y]) => toScreen(cardMesh, x, y, canvas)),
            buttons: buttons.map(b => [b.metadata.action.id, toScreen(b, 0, 0, canvas)]), d}
        }}
    },
    onUpdate: tick,
  })

  // Everything before the camera loads with the page (loader.js shows it on Start), so the Start tap goes straight to
  // SLAM.run: the camera is asked for inside the tap, and Start never waits silently.
  const L = DemoLoader({start: $('start'), onError: (reason, text) => showError(text)})
  let targetName = ''
  const prepare = async () => {
    mk = await mkReady
    targetName = (q.get('m') || 'skylark').replace(/[^a-zA-Z0-9_-]/g, '')
    const picture = await new Promise(resolve => {
      const img = new Image()
      img.onload = () => resolve([img.naturalWidth, img.naturalHeight])
      img.onerror = () => resolve([0, 0])
      img.src = `./image-targets/${targetName}_luminance.jpg`
    })
    // ?mkt=old tracks the previous build of the target, ./image-targets/<name>.mkt.stretched-old.
    files.mkt = `${targetName}.mkt${q.get('mkt') === 'old' ? '.stretched-old' : ''}`
    const {MarkerAlign} = await window.trakxrReady
    const wasmHash = window.trakxrReady.then(t => t.wasm('marker_core.wasm')).then(sha256, () => null)
    const mktRes = await fetch(`./image-targets/${files.mkt}`)
    if (!mktRes.ok) throw Object.assign(new Error(`${files.mkt}: http ${mktRes.status}`), {trakxrReason: 'no-target'})
    const raw = new Uint8Array(await mktRes.arrayBuffer())
    files.mktSha256 = await sha256(raw)
    files.wasmSha256 = await wasmHash
    const mkt = MarkerAlign.unstretch(raw, picture[0], picture[1])
    const sets = mk.addTarget(targetName, mkt.bytes)
    if (sets <= 0) throw Object.assign(new Error('target load failed'), {trakxrReason: 'no-target'})
    align = MarkerAlign.create(mk, targetName, './image-targets/')
    await align.loadTemplate()
    const info = await fetch(`./image-targets/${targetName}.json`).then(r => (r.ok ? r.json() : {}), () => ({}))
    target = {rotated: !!(info.properties && info.properties.isRotated), w: mkt.w / mkt.h, h: 1}
    M.note('poster ' + JSON.stringify(target))
    if (document.fonts && document.fonts.ready) await document.fonts.ready
    await (await window.trakxrReady).slam()
    await SLAM.loadChunk('slam')
  }
  const run = () => {
    $('intro').style.display = 'none'
    hint('Point at the poster')
    L.started()
    SLAM.addCameraPipelineModules([
      SLAM.FullWindowCanvas.pipelineModule(),
      SLAM.GlTextureRenderer.pipelineModule(),
      TrakXRBabylon.pipelineModule(view, {followPose: false}),
      SLAM.XrController.pipelineModule(),
      markerModule(targetName),
      sceneModule(),
    ])
    SLAM.run({canvas: $('cam')})
  }
  const engine = L.task('engine', 3)
  mkReady.then(() => engine.progress(0.5), () => {})
  const ready = prepare().then(() => engine.done())
  ready.catch(e => { M.note('load failed: ' + (e && e.message || e)); engine.fail(e, (e && e.trakxrReason) || 'engine') })
  const go = () => {
    try { run() } catch (e) { M.note('start failed: ' + (e && e.message || e)); showError('The demo could not start. Tap Retry.') }
  }
  $('start').onclick = go
  $('retry').onclick = () => {
    const u = new URL(location.href)
    u.searchParams.set('autostart', '1')
    location.replace(u)
  }
  if (M.autostart) L.ready.then(go)
})()
