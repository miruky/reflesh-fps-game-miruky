// 格納庫は光を焼いてあるので、明かりの計算をしない軽い材質で描く。
// 描く先は8ビットなので、どの材質も画面に出す明るさ(圧縮して sRGB)まで済ませて書く。
// alpha には「ぼかさない度合い」を書き、最後の段がそれを読んで遠くをぼかす。
import * as THREE from 'three';

/** 焼いた絵は 1 を超える明るさを割って sRGB で詰めてある(tools/blender/lobby/pack_lobby.py と同じ値) */
export const PROPS_RANGE = 1.2;
export const LIGHT_RANGE = 6;

export interface LobbyUniforms {
  [name: string]: THREE.IUniform;
  uCold: THREE.IUniform<number>;
  uWarm: THREE.IUniform<number>;
  uTime: THREE.IUniform<number>;
  /** x=ピントの距離、y=ぼけない幅、z=ぼけの強さ */
  uFocus: THREE.IUniform<THREE.Vector3>;
  uReflect: THREE.IUniform<THREE.Texture | null>;
  uReflectMatrix: THREE.IUniform<THREE.Matrix4>;
  uReflectOn: THREE.IUniform<number>;
}

export function createLobbyUniforms(): LobbyUniforms {
  return {
    uCold: { value: 1 },
    uWarm: { value: 1 },
    uTime: { value: 0 },
    uFocus: { value: new THREE.Vector3(4.5, 3, 0) },
    uReflect: { value: null },
    uReflectMatrix: { value: new THREE.Matrix4() },
    uReflectOn: { value: 0 },
  };
}

/** 8ビットに詰めた絵を、計算できる明るさへ戻す。NeutralToneMapping の圧縮の逆 */
const DECODE = /* glsl */ `
vec3 decode(vec3 c) {
  c = mix(c * 0.0773993808, pow(c * 0.9478672986 + 0.0521327014, vec3(2.4)), step(0.04045, c));
  float p = max(c.r, max(c.g, c.b));
  return p < 0.76 ? c : c * ((0.0576 / (1.0 - min(p, 0.985)) + 0.52) / p);
}
`;
const TO_SCREEN = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

const COMMON = /* glsl */ `
uniform float uCold;
uniform float uWarm;
uniform float uTime;
uniform vec3 uFocus;
varying vec3 vWorld;
varying float vDepth;
// 扉から流れ込む冷たいもや。奥ほど濃い
vec3 haze(vec3 c) {
  float f = 1.0 - exp(-max(vDepth - 4.0, 0.0) * 0.021);
  vec3 fog = mix(vec3(0.030, 0.042, 0.058), vec3(0.16, 0.22, 0.31), smoothstep(-6.0, -33.0, vWorld.z) * smoothstep(11.0, 0.0, abs(vWorld.x)));
  return mix(c, fog * uCold, f);
}
float sharpness() {
  return 1.0 - clamp((abs(vDepth - uFocus.x) - uFocus.y) * uFocus.z, 0.0, 1.0);
}
`;

const VERT = /* glsl */ `
varying vec3 vWorld;
varying float vDepth;
varying vec2 vTile;
varying vec2 vBake;
#ifdef USE_BEAM
attribute vec4 cold;
attribute vec4 warm;
varying vec3 vCold;
varying vec3 vWarm;
#endif
void main() {
  vTile = uv;
  vBake = uv1;
  #ifdef USE_BEAM
  // 暗い所の段を減らすため平方根で詰めてある
  vCold = cold.rgb * cold.rgb;
  vWarm = warm.rgb * warm.rgb;
  #endif
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vec4 mv = viewMatrix * w;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

function material(name: string, uniforms: LobbyUniforms, own: Record<string, THREE.IUniform>, frag: string, defines: Record<string, string> = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: `lobby:${name}`,
    // 共通の値は参照のまま渡す。1か所を書き換えれば全部の材質に届く
    uniforms: { ...uniforms, ...own },
    defines: { USE_UV1: '', ...defines },
    vertexShader: VERT,
    fragmentShader: `${COMMON}${frag}`,
  });
}

/** 小物。全部の光で焼いた絵1枚と、そのうち冷たい光の割合 */
export function propsMaterial(u: LobbyUniforms, all: THREE.Texture, ratio: THREE.Texture): THREE.ShaderMaterial {
  return material('props', u, { tAll: { value: all }, tRatio: { value: ratio } }, /* glsl */ `
uniform sampler2D tAll;
uniform sampler2D tRatio;
varying vec2 vTile;
void main() {
  vec3 c = texture2D(tAll, vTile).rgb * ${PROPS_RANGE.toFixed(1)};
  vec3 r = texture2D(tRatio, vTile).rgb;
  c *= r * uCold + (1.0 - r) * uWarm;
  gl_FragColor = vec4(haze(c), sharpness());
${TO_SCREEN}}
`);
}

/** 壁、屋根、扉。並べた絵に焼いた光を掛ける */
export function wallMaterial(u: LobbyUniforms, tile: THREE.Texture, cold: THREE.Texture, warm: THREE.Texture, tint: THREE.Color): THREE.ShaderMaterial {
  return material('wall', u, { tTile: { value: tile }, tCold: { value: cold }, tWarm: { value: warm }, uTint: { value: tint } }, /* glsl */ `
uniform sampler2D tTile;
uniform sampler2D tCold;
uniform sampler2D tWarm;
uniform vec3 uTint;
varying vec2 vTile;
varying vec2 vBake;
void main() {
  vec3 light = (texture2D(tCold, vBake).rgb * uCold + texture2D(tWarm, vBake).rgb * uWarm) * ${LIGHT_RANGE.toFixed(1)};
  vec3 c = texture2D(tTile, vTile).rgb * uTint * light;
  gl_FragColor = vec4(haze(c), sharpness());
${TO_SCREEN}}
`);
}

/** 床。焼いた光に、磨かれた所だけ映り込みを足す */
export function floorMaterial(u: LobbyUniforms, tile: THREE.Texture, cold: THREE.Texture, warm: THREE.Texture, tint: THREE.Color): THREE.ShaderMaterial {
  return material('floor', u, { tTile: { value: tile }, tCold: { value: cold }, tWarm: { value: warm }, uTint: { value: tint } }, /* glsl */ `
${DECODE}
uniform sampler2D tTile;
uniform sampler2D tCold;
uniform sampler2D tWarm;
uniform sampler2D uReflect;
uniform mat4 uReflectMatrix;
uniform float uReflectOn;
uniform vec3 uTint;
varying vec2 vTile;
varying vec2 vBake;
void main() {
  vec4 tile = texture2D(tTile, vTile);
  vec3 light = (texture2D(tCold, vBake).rgb * uCold + texture2D(tWarm, vBake).rgb * uWarm) * ${LIGHT_RANGE.toFixed(1)};
  vec3 c = tile.rgb * uTint * light;
  if (uReflectOn > 0.0) {
    // alpha は粗さ。大きな染みで濡れた所と乾いた所を分ける
    float patchy = texture2D(tTile, vTile * 0.13 + 0.31).a;
    float rough = clamp(tile.a * 0.55 + patchy * 0.6 - 0.12, 0.0, 1.0);
    vec3 toEye = normalize(cameraPosition - vWorld);
    float fres = 0.035 + 0.62 * pow(1.0 - clamp(toEye.y, 0.0, 1.0), 4.0);
    vec4 p = uReflectMatrix * vec4(vWorld, 1.0);
    vec2 s = p.xy / p.w;
    s += (tile.rg - 0.22) * 0.018;
    float lod = 0.6 + rough * 3.4;
    // 床のざらつきは縦に長く伸びて見える
    vec3 r = textureLod(uReflect, s, lod).rgb * 0.4;
    r += textureLod(uReflect, s + vec2(0.0, 0.018 + rough * 0.03), lod + 0.5).rgb * 0.3;
    r += textureLod(uReflect, s - vec2(0.0, 0.014 + rough * 0.03), lod + 0.5).rgb * 0.3;
    c += min(decode(r), vec3(2.0)) * fres * (1.0 - rough * 0.72) * uReflectOn;
  }
  gl_FragColor = vec4(haze(c), sharpness());
${TO_SCREEN}}
`);
}

/** 柱、梁、クレーン。光は頂点に焼いてある */
export function beamMaterial(u: LobbyUniforms): THREE.ShaderMaterial {
  const m = material('beam', u, {}, /* glsl */ `
varying vec3 vCold;
varying vec3 vWarm;
void main() {
  vec3 c = vCold * uCold + vWarm * uWarm;
  gl_FragColor = vec4(haze(c), sharpness());
${TO_SCREEN}}
`, { USE_BEAM: '' });
  return m;
}

/** 扉の外。夜明け前の空と、かすんだ稜線 */
export function skyMaterial(u: LobbyUniforms): THREE.ShaderMaterial {
  return material('sky', u, {}, /* glsl */ `
float h1(float n) { return fract(sin(n) * 43758.5453); }
float ridge(float x) {
  float i = floor(x);
  float f = fract(x);
  return mix(h1(i), h1(i + 1.0), f * f * (3.0 - 2.0 * f));
}
void main() {
  float y = vWorld.y;
  vec3 c = mix(vec3(0.66, 0.78, 0.92), vec3(0.24, 0.36, 0.55), smoothstep(0.6, 8.5, y));
  float far = 1.25 + ridge(vWorld.x * 0.42 + 3.0) * 1.15 + ridge(vWorld.x * 1.7) * 0.22;
  float near = 0.62 + ridge(vWorld.x * 0.8 + 11.0) * 0.5 + ridge(vWorld.x * 3.1) * 0.14;
  c = mix(c, vec3(0.43, 0.54, 0.69), smoothstep(0.05, -0.05, y - far) * 0.75);
  c = mix(c, vec3(0.25, 0.34, 0.46), smoothstep(0.04, -0.04, y - near) * 0.8);
  c += vec3(0.16, 0.13, 0.08) * exp(-abs(y - 1.2) * 0.8);
  gl_FragColor = vec4(c * uCold * 1.15, sharpness());
${TO_SCREEN}}
`);
}

/** 光の帯と灯のにじみ。詰めた明るさの上に重ねるので、足し算でなくスクリーンで合わせる。alpha(ぼかしの値)は変えない */
const GLOW: Partial<THREE.ShaderMaterialParameters> = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcColorFactor,
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.OneFactor,
};

export function shaftMaterial(u: LobbyUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'lobby:shaft',
    uniforms: u,
    defines: { USE_UV1: '' },
    vertexShader: VERT,
    side: THREE.DoubleSide,
    fragmentShader: /* glsl */ `${COMMON}
varying vec2 vTile;
float n2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec4 h = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7)), dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7)), dot(i + 1.0, vec2(127.1, 311.7)))) * 43758.5453);
  return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
}
void main() {
  float edge = smoothstep(0.0, 0.28, vTile.x) * smoothstep(1.0, 0.72, vTile.x) * smoothstep(1.0, 0.45, vTile.y) * smoothstep(0.0, 0.1, vTile.y);
  float n = n2(vec2(vWorld.x * 0.45 + uTime * 0.05, vWorld.y * 0.6 - uTime * 0.02)) * 0.6 + n2(vec2(vWorld.x * 1.3 - uTime * 0.07, vWorld.y * 1.4)) * 0.4;
  gl_FragColor = vec4(vec3(0.30, 0.42, 0.58) * edge * (0.35 + n * 0.9) * 0.31 * uCold, 1.0);
}
`,
    ...GLOW,
  });
}

/** 灯のにじみと埃。1回の描画で済むよう点で出す */
export function pointMaterial(u: LobbyUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'lobby:points',
    uniforms: { ...u, uScale: { value: 900 } },
    vertexShader: /* glsl */ `
attribute vec4 tone; // rgb=色、a=0は灯 1は埃
attribute float size;
uniform float uTime;
uniform float uScale;
uniform float uWarm;
uniform float uCold;
varying vec4 vTone;
void main() {
  vec3 p = position;
  float dust = tone.a;
  p += dust * vec3(sin(uTime * 0.13 + p.y * 7.0) * 0.35, sin(uTime * 0.09 + p.x * 5.0) * 0.28, cos(uTime * 0.11 + p.x * 3.0) * 0.3);
  vec4 mv = viewMatrix * modelMatrix * vec4(p, 1.0);
  float d = -mv.z;
  vTone = tone;
  // 近すぎる埃と、灯の消えた灯具は出さない
  vTone.rgb *= mix(uWarm, uCold * smoothstep(0.6, 1.6, d) * (0.55 + 0.45 * sin(uTime * 0.7 + p.x * 9.0)), dust);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = min(size * uScale / d, 512.0);
}
`,
    fragmentShader: /* glsl */ `
varying vec4 vTone;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float core = smoothstep(0.16, 0.05, r) * (1.0 - vTone.a);
  float soft = pow(max(1.0 - r, 0.0), mix(2.6, 1.4, vTone.a));
  gl_FragColor = vec4(1.0 - exp(-vTone.rgb * (soft * mix(2.4, 1.1, vTone.a) + core * 3.0)), 1.0);
}
`,
    ...GLOW,
  });
}

const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** 主役だけを画面と同じ細かさで描いた絵を、背景へ重ねる。重ねた所を返す */
const HERO = /* glsl */ `
uniform sampler2D tHero;
uniform vec4 uHero;
uniform vec2 uHeroUsed;
uniform float uHeroOn;
vec4 heroAt(vec2 uv) {
  if (uHeroOn < 0.5) return vec4(0.0);
  vec2 u = (uv - uHero.xy) / uHero.zw;
  return texture2D(tHero, u) * step(0.0, u.x) * step(0.0, u.y) * step(u.x, uHeroUsed.x) * step(u.y, uHeroUsed.y);
}
`;

/** 出力とぼかしの両方が同じ値を見る */
const heroUniforms = {
  tHero: { value: null as THREE.Texture | null },
  uHero: { value: new THREE.Vector4(0, 0, 1, 1) },
  uHeroUsed: { value: new THREE.Vector2(1, 1) },
  uHeroOn: { value: 0 },
};

/**
 * 縮めながら広げるぼかし。FIRST は元の絵を一気に1/4へ縮める段(4点で16画素ぶん)。
 * ピントの合った画素は重みを落とし、手前の銃や兵士の色が背景のぼけへにじまないようにする。alpha は重み
 */
export function blurMaterial(first: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'lobby:blur',
    uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uBlur: { value: 0 }, ...(first ? heroUniforms : {}) },
    defines: first ? { FIRST: '' } : {},
    vertexShader: QUAD_VERT,
    fragmentShader: /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uBlur;
varying vec2 vUv;
${DECODE}
${first ? HERO : ''}
vec4 weighed(vec2 uv) {
  vec4 t = texture2D(tSrc, uv);
  #ifdef FIRST
  vec4 hero = heroAt(uv);
  t = vec4(t.rgb * (1.0 - hero.a) + hero.rgb, mix(t.a, 1.0, hero.a));
  #endif
  vec3 c = decode(t.rgb);
  // 灯だけは、ピントが合っていてもにじませる
  float w = max(max(1.0 - t.a, 0.03), max(smoothstep(1.4, 2.2, max(c.r, c.g)), smoothstep(0.0, 0.3, uBlur)));
  return vec4(c * w, w);
}
void main() {
  vec2 d = uTexel;
  #ifdef FIRST
  gl_FragColor = 0.25 * (weighed(vUv + d) + weighed(vUv - d) + weighed(vUv + vec2(d.x, -d.y)) + weighed(vUv + vec2(-d.x, d.y)));
  #else
  vec4 c = texture2D(tSrc, vUv) * 4.0;
  c += texture2D(tSrc, vUv + d) + texture2D(tSrc, vUv - d);
  c += texture2D(tSrc, vUv + vec2(d.x, -d.y)) + texture2D(tSrc, vUv + vec2(-d.x, d.y));
  gl_FragColor = c * 0.125;
  #endif
}
`,
    depthTest: false,
    depthWrite: false,
  });
}

export function outputMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'lobby:output',
    uniforms: {
      tMain: { value: null },
      tSoft: { value: null },
      tWide: { value: null },
      ...heroUniforms,
      uBlur: { value: 0 },
      uAspect: { value: 1.78 },
      uTime: { value: 0 },
    },
    vertexShader: QUAD_VERT,
    fragmentShader: /* glsl */ `
uniform sampler2D tMain;
uniform sampler2D tSoft;
uniform sampler2D tWide;
uniform float uBlur;
uniform float uAspect;
uniform float uTime;
varying vec2 vUv;
${DECODE}
${HERO}
void main() {
  vec4 s = texture2D(tMain, vUv);
  vec4 soft = texture2D(tSoft, vUv);
  vec4 wide = texture2D(tWide, vUv);
  float b = max(1.0 - s.a, uBlur);
  // 兵士と銃は、画面と同じ細かさで別に描いてある
  vec4 hero = heroAt(vUv);
  s.rgb = s.rgb * (1.0 - hero.a) + hero.rgb;
  b *= 1.0 - hero.a;
  vec3 c = mix(decode(s.rgb), soft.rgb / max(soft.a, 1e-3), smoothstep(0.0, 0.45, b));
  c = mix(c, wide.rgb / max(wide.a, 1e-3), smoothstep(0.45, 1.0, b));
  // 色ごとに引くと、金の照り返しが赤だけ残る。明るさで引いて色味を保つ
  float glow = max(wide.r, max(wide.g, wide.b));
  // 明るい扉の前に立つ兵士まで白くかすまないよう、主役の上では弱める
  c += wide.rgb * max(glow - 0.16, 0.0) / max(glow, 1e-3) * 0.34 * (1.0 - 0.72 * hero.a);
  vec2 v = (vUv - 0.5) * vec2(min(uAspect, 2.0) / 1.9, 1.0);
  c *= 1.0 - smoothstep(0.22, 0.95, length(v)) * 0.62;
  // 明るい所だけを詰め直す。暗い所は材質の側で済んでいる
  float p = max(c.r, max(c.g, c.b));
  if (p > 0.76) c *= (1.0 - 0.0576 / (p - 0.52)) / p;
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
  // 暗い所の階調の段を散らす
  float n = fract(sin(dot(gl_FragCoord.xy + uTime, vec2(12.9898, 78.233))) * 43758.5453);
  gl_FragColor.rgb += (n - 0.5) / 200.0;
}
`,
    depthTest: false,
    depthWrite: false,
  });
}
