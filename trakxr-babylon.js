// Puts a Babylon.js scene on top of the TrakXR camera. TrakXR draws the camera picture on its own canvas; Babylon draws
// on a transparent canvas above it, once per camera picture, so the two never drift apart.
// TrakXRBabylon.pipelineModule(view, {followPose}) takes the place of SLAM.Threejs.pipelineModule() in the list:
//   followPose true  - world tracking: the Babylon camera moves with the phone.
//   followPose false - marker tracking: the camera stays at the origin and the marker pose is relative to it.
// The scene is right handed, like TrakXR: x right, y up, the camera looks down -z.
window.TrakXRBabylon = (() => {
  // A transparent canvas over the whole window, with an engine, a scene and a camera. There is no render loop.
  const createView = () => {
    const canvas = document.createElement('canvas')
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:1;pointer-events:none'
    document.body.appendChild(canvas)
    const engine = new BABYLON.Engine(canvas, true, {}, true)
    const scene = new BABYLON.Scene(engine)
    scene.useRightHandedSystem = true
    scene.clearColor = new BABYLON.Color4(0, 0, 0, 0)
    const camera = new BABYLON.FreeCamera('trakxr', BABYLON.Vector3.Zero(), scene)
    // In a right-handed scene this camera looks down -z, so TrakXR's rotations go on it as they are.
    camera.rotationQuaternion = BABYLON.Quaternion.Identity()
    camera.updateUpVectorFromRotation = true // so the phone's roll turns the picture
    return {canvas, engine, scene, camera}
  }

  const pipelineModule = ({canvas, engine, scene, camera}, {followPose = true} = {}) => {
    let size = ''
    return {
      name: 'trakxr-babylon',
      onUpdate: ({processCpuResult}) => {
        const r = processCpuResult && processCpuResult.reality
        if (!r) return
        // intrinsics is a column-major 4x4 projection matrix, which is how Matrix.FromArray reads it.
        if (r.intrinsics) camera.freezeProjectionMatrix(BABYLON.Matrix.FromArray(r.intrinsics))
        const q = r.rotation, p = r.position
        if (followPose && q) camera.rotationQuaternion.set(q.x, q.y, q.z, q.w)
        if (followPose && p) camera.position.set(p.x, p.y, p.z)
      },
      onRender: () => {
        const now = `${canvas.clientWidth}x${canvas.clientHeight}`
        if (now !== size) { size = now; engine.resize() }
        engine.beginFrame()
        scene.render()
        engine.endFrame()
      },
    }
  }

  // A material without lighting: a picture (with its own transparency) or a flat colour.
  const flat = (scene, {texture, color, alpha = 1}) => {
    const m = new BABYLON.StandardMaterial('flat', scene)
    m.disableLighting = true
    m.diffuseColor = BABYLON.Color3.Black()
    m.specularColor = BABYLON.Color3.Black()
    if (texture) m.emissiveTexture = texture
    if (texture && texture.hasAlpha) m.opacityTexture = texture
    if (color) m.emissiveColor = color
    m.alpha = alpha
    m.transparencyMode = BABYLON.Material.MATERIAL_ALPHABLEND
    m.backFaceCulling = false // seen from both sides
    m.disableDepthWrite = true
    return m
  }

  return {createView, pipelineModule, flat}
})()
