// PSX-style rendering: low-res render target, nearest upscale, ordered dithering, 15-bit colour, vertex snapping.
import * as THREE from 'three';

export const SNAP = { value: new THREE.Vector2(160, 120) };
export const CLIP = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1000); // used by house cutaway

export class PSXRenderer {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.renderer.localClippingEnabled = true;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.baseH = 240;
    this.rt = new THREE.WebGLRenderTarget(320, 240, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: THREE.HalfFloatType });
    this.postScene = new THREE.Scene();
    this.postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.postMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: this.rt.texture }, uRes: { value: new THREE.Vector2(320, 240) }, uRed: { value: 0 }, uFade: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
      fragmentShader: `
        uniform sampler2D tDiffuse; uniform vec2 uRes; uniform float uRed; uniform float uFade; varying vec2 vUv;
        float bayer(vec2 p){ int x=int(mod(p.x,4.)); int y=int(mod(p.y,4.)); int i=x+y*4;
          float m[16]; m[0]=0.;m[1]=8.;m[2]=2.;m[3]=10.;m[4]=12.;m[5]=4.;m[6]=14.;m[7]=6.;m[8]=3.;m[9]=11.;m[10]=1.;m[11]=9.;m[12]=15.;m[13]=7.;m[14]=13.;m[15]=5.;
          for(int k=0;k<16;k++){ if(k==i) return m[k]/16.; } return 0.; }
        void main(){
          vec3 c = texture2D(tDiffuse, vUv).rgb;
          c = pow(max(c, 0.), vec3(1.0/2.2));
          float l = dot(c, vec3(0.299,0.587,0.114));
          c = mix(c, vec3(l*1.1, l*0.1, l*0.12), uRed);
          vec2 p = floor(vUv * uRes);
          c += (bayer(p) - 0.5) / 28.0;
          c = floor(c * 31.0 + 0.5) / 31.0;
          c *= (1.0 - uFade);
          gl_FragColor = vec4(c, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    this.postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.postMat));
    this.resize();
    addEventListener('resize', () => this.resize());
  }
  // lines of the low-res picture (240 normally; the AR mode wants the camera image sharper)
  setBaseHeight(h) { if (this.baseH !== h) { this.baseH = h; this.resize(); } }
  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    const rh = this.baseH, rw = Math.round(rh * w / h);
    this.rt.setSize(rw, rh);
    this.postMat.uniforms.uRes.value.set(rw, rh);
    SNAP.value.set(rw / 2, rh / 2);
    this.aspect = w / h;
  }
  render(scene, camera) {
    if (camera.aspect !== this.aspect) { camera.aspect = this.aspect; camera.updateProjectionMatrix(); }
    this.renderer.setRenderTarget(this.rt);
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCam);
  }
}

// Patch any material for PSX vertex wobble (+ optional snow tint for grass etc.)
export function psxify(mat, opts = {}) {
  if (mat.userData.psx) return mat;
  mat.userData.psx = true;
  const snow = !!opts.snow;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSnap = SNAP;
    if (!opts.stable) shader.vertexShader = 'uniform vec2 uSnap;\n' + shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      { vec4 sp = gl_Position; sp.xyz /= sp.w; sp.xy = floor(sp.xy * uSnap + 0.5) / uSnap; sp.xyz *= sp.w; gl_Position = sp; }`);
    // Cutaway caps: while the house is sliced open, the inside (back faces) of cut walls/objects is
    // painted a flat dark colour so walls read as solid instead of hollow shells.
    shader.fragmentShader = shader.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      #if NUM_CLIPPING_PLANES > 0
        if (!gl_FrontFacing) { gl_FragColor = vec4(0.04, 0.035, 0.032, 1.0); return; }
      #endif`);
    if (snow) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        { float l = dot(diffuseColor.rgb, vec3(0.3,0.59,0.11)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72,0.76,0.86) * (0.75 + l*0.6), 0.85); }`);
    }
  };
  mat.customProgramCacheKey = () => (snow ? 'psx-snow' : 'psx') + (opts.stable ? '-stable' : '');
  return mat;
}

