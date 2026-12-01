// A small WebGL2 renderer: lit/textured meshes, vertex-colour static geometry, planar shadows, lines and fog.
import { identity, type M4 } from './math';

export type RGB = [number, number, number];
export interface Mesh { vao: WebGLVertexArrayObject; count: number; lines: boolean; buffer: WebGLBuffer }
export interface Env { sky: RGB; sun: RGB; sunDir: RGB; ambient: RGB; fog: number; flood: number; shadow: number; wet: number }

const VS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec3 c; layout(location=3) in vec2 uv; layout(location=4) in float ph;
uniform mat4 uVP, uM; uniform float uTime, uCheer; uniform vec3 uShadowDir; uniform int uShadow;
uniform int uSkin; uniform mat4 uBones[16]; uniform vec3 uPal[14];
out vec3 vN, vC, vW; out vec2 vUV;
void main(){
  mat4 m = uM; vec3 col = c;
  if (uSkin == 1) { // c = palette slot, bone A, bone B; uv = weight of bone B, shading
    m = uBones[int(c.y + 0.5)] * (1.0 - uv.x) + uBones[int(c.z + 0.5)] * uv.x; col = uPal[int(c.x + 0.5)] * uv.y;
  }
  vec4 w = m * vec4(p,1.0);
  if (ph > 0.0) w.y += (0.04 + uCheer*0.45) * abs(sin(uTime*(2.0+uCheer*5.0) + ph));
  if (uShadow == 1) { w.xz -= uShadowDir.xz * (w.y / uShadowDir.y); w.y = 0.012; }
  vW = w.xyz; vN = mat3(m) * n; vC = col; vUV = uv; gl_Position = uVP * w;
}`;
const FS = `#version 300 es
precision highp float; precision highp int;
in vec3 vN, vC, vW; in vec2 vUV; out vec4 o;
uniform vec3 uColor, uSun, uSunDir, uAmb, uSky, uEye; uniform float uFog, uFlood, uAlpha, uEmit, uWet; uniform int uShadow, uUseTex; uniform sampler2D uTex; uniform float uSoft;
void main(){
  if (uShadow == 1) { o = vec4(0.0,0.02,0.04,uAlpha); return; }
  vec3 base = uColor * vC; if (uUseTex == 1) base *= texture(uTex, vUV).rgb;
  vec3 N = normalize(vN + vec3(0.0,0.0001,0.0));
  float nl = dot(N, uSunDir);
  vec3 light = uAmb * (0.75 + 0.25*N.y) + uSun * max(mix(nl, (nl + 0.35)/1.35, uSoft), 0.0);
  if (uSoft > 0.0) { vec3 E = normalize(uEye - vW); light += uSoft * pow(1.0 - abs(dot(N, E)), 3.0) * (uSun + vec3(uFlood)) * 0.28; light *= 1.0 - uSoft * 0.14 * (1.0 - smoothstep(0.0, 0.9, vW.y)); }
  if (uFlood > 0.0) { light += uFlood * (max(dot(N,normalize(vec3(.6,.6,.5))),0.0) + max(dot(N,normalize(vec3(-.6,.6,-.5))),0.0)) * vec3(.55,.58,.62); light += uFlood*0.12*max(1.0 - length(vW.xz)/110.0, 0.0); }
  vec3 col = base * mix(light, vec3(1.15), uEmit);
  if (uWet > 0.0) { vec3 V = normalize(uEye - vW); col += uWet * pow(max(dot(reflect(-uSunDir,N),V),0.0), 18.0) * vec3(0.35); }
  float f = 1.0 - exp(-uFog * max(length(uEye - vW) - 25.0, 0.0));
  o = vec4(mix(col, uSky, clamp(f,0.0,0.85)), uAlpha);
}`;

export class Builder {
  data: number[] = [];
  vert(p: number[], n: number[], c: RGB, u = 0, v = 0, ph = 0) { this.data.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], u, v, ph); }
  /** Quad a-b-c-d counter-clockwise seen from the normal side. */
  quad(a: number[], b: number[], c: number[], d: number[], col: RGB, ph = 0, uv = [0, 0, 1, 1]) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(...n) || 1; const nn = n.map((x) => x / l);
    const T = [[uv[0], uv[3]], [uv[2], uv[3]], [uv[2], uv[1]], [uv[0], uv[1]]];
    [[a, 0], [b, 1], [c, 2], [a, 0], [c, 2], [d, 3]].forEach(([p, i]) => this.vert(p as number[], nn, col, T[i as number][0], T[i as number][1], ph));
  }
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, col: RGB, ph = 0) {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], col, ph); this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], col, ph);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], col, ph); this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], col, ph);
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], col, ph); this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], col, ph);
  }
  /** Surface of revolution from [radius, y] pairs, bottom to top. */
  lathe(profile: [number, number][], seg = 10) {
    for (let i = 0; i < profile.length - 1; i++) for (let k = 0; k < seg; k++) {
      const P = (j: number, a: number) => { const [r, y] = profile[j]; const prev = profile[Math.max(0, j - 1)], next = profile[Math.min(profile.length - 1, j + 1)]; const dr = next[0] - prev[0], dy = next[1] - prev[1], l = Math.hypot(dr, dy) || 1; const t = (a / seg) * Math.PI * 2; return { p: [Math.sin(t) * r, y, Math.cos(t) * r], n: [Math.sin(t) * (dy / l), -dr / l, Math.cos(t) * (dy / l)] }; };
      const a = P(i, k), b = P(i, k + 1), c = P(i + 1, k + 1), d = P(i + 1, k);
      for (const v of [a, b, c, a, c, d]) this.vert(v.p, v.n, [1, 1, 1]);
    }
    return this;
  }
}

export class Renderer {
  gl: WebGL2RenderingContext;
  private u: Record<string, WebGLUniformLocation | null> = {};
  env!: Env;
  constructor(public canvas: HTMLCanvasElement, antialias: boolean) {
    const gl = canvas.getContext('webgl2', { antialias, stencil: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This game needs WebGL 2. Please use a current desktop browser with hardware acceleration enabled.');
    this.gl = gl;
    const prog = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]] as const) {
      const sh = gl.createShader(type)!; gl.shaderSource(sh, src); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? 'shader error');
      gl.attachShader(prog, sh);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link error');
    gl.useProgram(prog);
    for (const n of ['uVP', 'uM', 'uTime', 'uCheer', 'uShadowDir', 'uShadow', 'uColor', 'uSun', 'uSunDir', 'uAmb', 'uSky', 'uEye', 'uFog', 'uFlood', 'uAlpha', 'uEmit', 'uWet', 'uUseTex', 'uSoft', 'uSkin', 'uBones[0]', 'uPal[0]']) this.u[n] = gl.getUniformLocation(prog, n);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  mesh(data: number[] | Float32Array, lines = false, reuse?: Mesh): Mesh {
    const gl = this.gl, arr = data instanceof Float32Array ? data : new Float32Array(data);
    if (reuse) { gl.bindBuffer(gl.ARRAY_BUFFER, reuse.buffer); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW); reuse.count = arr.length / 12; return reuse; }
    const vao = gl.createVertexArray()!, buffer = gl.createBuffer()!;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
    [[0, 3, 0], [1, 3, 3], [2, 3, 6], [3, 2, 9], [4, 1, 11]].forEach(([i, n, off]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 48, off * 4); });
    return { vao, count: arr.length / 12, lines, buffer };
  }
  texture(source: HTMLCanvasElement): WebGLTexture {
    const gl = this.gl, t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return t;
  }
  begin(vp: M4, eye: number[], time: number, cheer: number, env: Env) {
    const gl = this.gl, u = this.u; this.env = env;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0); // the sky gradient shows through from CSS
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.uniformMatrix4fv(u.uVP, false, vp); gl.uniform3fv(u.uEye, eye); gl.uniform1f(u.uTime, time); gl.uniform1f(u.uCheer, cheer);
    gl.uniform3fv(u.uSun, env.sun); gl.uniform3fv(u.uSunDir, env.sunDir); gl.uniform3fv(u.uShadowDir, env.sunDir); gl.uniform3fv(u.uAmb, env.ambient); gl.uniform3fv(u.uSky, env.sky);
    gl.uniform1f(u.uFog, env.fog); gl.uniform1f(u.uFlood, env.flood); gl.uniform1i(u.uShadow, 0);
  }
  draw(m: Mesh, model: M4 = IDENT, color: RGB = WHITE, o: { alpha?: number; emit?: number; tex?: WebGLTexture; wet?: number; soft?: number } = {}) {
    const gl = this.gl, u = this.u;
    gl.uniformMatrix4fv(u.uM, false, model); gl.uniform3fv(u.uColor, color); gl.uniform1f(u.uAlpha, o.alpha ?? 1); gl.uniform1f(u.uEmit, o.emit ?? 0); gl.uniform1f(u.uWet, o.wet ?? 0); gl.uniform1f(u.uSoft, o.soft ?? 0);
    gl.uniform1i(u.uUseTex, o.tex ? 1 : 0); if (o.tex) gl.bindTexture(gl.TEXTURE_2D, o.tex);
    gl.bindVertexArray(m.vao); gl.drawArrays(m.lines ? gl.LINES : gl.TRIANGLES, 0, m.count);
  }
  /** Draw a two-bone skinned mesh with its own bone matrices and colour palette. */
  skinned(m: Mesh, bones: Float32Array, palette: Float32Array, wet = 0) {
    const gl = this.gl, u = this.u;
    gl.uniform1i(u.uSkin, 1); gl.uniformMatrix4fv(u['uBones[0]'], false, bones); gl.uniform3fv(u['uPal[0]'], palette);
    this.draw(m, IDENT, WHITE, { soft: 1, wet });
    gl.uniform1i(u.uSkin, 0);
  }
  /** Draw `fn` flattened onto the ground; the stencil stops overlapping limbs darkening twice. */
  shadows(fn: () => void, dir: RGB) {
    const gl = this.gl;
    gl.uniform1i(this.u.uShadow, 1); gl.uniform3fv(this.u.uShadowDir, dir); gl.enable(gl.STENCIL_TEST); gl.stencilFunc(gl.EQUAL, 0, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR); gl.depthMask(false);
    fn();
    gl.uniform1i(this.u.uShadow, 0); gl.disable(gl.STENCIL_TEST); gl.depthMask(true); gl.clear(gl.STENCIL_BUFFER_BIT);
  }
}
const IDENT = identity();
const WHITE: RGB = [1, 1, 1];
