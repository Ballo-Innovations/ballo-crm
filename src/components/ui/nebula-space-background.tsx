// Nebula Space Background v3 - a slow-drifting nebula fill: domain-warped noise
// clouds in two tints, sparse twinkling stars, film grain and a vignette.
// Theme-aware: the base is the theme's background, the stars use foreground and
// the clouds use primary (all read through semantic Tailwind utilities), so it
// melts into the page. On a dark background the clouds glow like deep space; on
// a light one they are laid down as soft pigment, so the same component works
// in light and dark themes. Every color can be overridden with a prop.
//
// Motion: "settle" (default) drifts for `settleSeconds` (0-60 s) with an
// ease-out, then stops. After that only the twinkle ticks at a low rate, so
// the GPU stays almost idle. "still" draws a single frame. There is no loop
// mode on purpose: an endless full-screen shader is heavy on the GPU.
// Optional hover glow: a soft light inside the clouds that follows the pointer
// and flickers faintly, like distant lightning inside a cloud.
// Retina-crisp WebGL, no dependencies.
// Author: haim repael azoulay
// Copyright (c) 2026 haim repael azoulay. Released under the MIT License.

"use client"

import { useEffect, useRef } from "react"

type RGBA = { r: number; g: number; b: number; a: number }

export type NebulaSpaceBackgroundProps = {
  className?: string
  motion?: "settle" | "still"
  /** Seconds of drift before the nebula comes to rest. 0-60. */
  settleSeconds?: number
  /** Cloud drift speed, 0-1. */
  cloudSpeed?: number
  /** Cloud scale: lower = bigger, softer structures. */
  scale?: number
  /** 0-1 cloud strength. */
  intensity?: number
  /**
   * "dark" lets the clouds glow, "light" lays them down as pigment. "auto"
   * (default) follows the brightness of `baseTint`.
   */
  surface?: "auto" | "light" | "dark"
  /** Background the clouds sit on, any CSS color. Default: the theme's background. */
  baseTint?: string
  /** Main cloud tint, any CSS color. Default: the theme's primary. */
  cloudTint?: string
  /** Tint of the bright wisps, any CSS color. Default: same as cloudTint. */
  wispTint?: string
  /** Star color, any CSS color. Default: the theme's foreground. */
  starColor?: string
  /** 0-1 star density (0.15 is a few dozen stars on a desktop hero). Keep it low. */
  starDensity?: number
  /** 0-1 twinkle glow strength. 0 disables the twinkle ticks after settling. */
  twinkleStrength?: number
  /** 0-3 twinkle speed. */
  twinkleSpeed?: number
  /** 0-100 % of stars that twinkle. */
  twinklePercent?: number
  /** 0-0.2 film grain. */
  grain?: number
  /** 0-1 edge fade toward the base. */
  vignette?: number
  /** Seed shifts the cloud layout. */
  seed?: number
  /** Soft inner glow inside the clouds that follows the pointer. */
  hoverGlow?: boolean
  /** 0-1 glow brightness (keep it faint). */
  glowStrength?: number
  /** Glow radius as a fraction of the shorter side, 0.1-1. */
  glowRadius?: number
  /** Hover glow color, any CSS color. Default: same as wispTint. */
  glowColor?: string
}

type ColorProp = "baseTint" | "cloudTint" | "wispTint" | "starColor" | "glowColor"

const DEFAULTS = {
  motion: "settle",
  settleSeconds: 8,
  cloudSpeed: 0.15,
  scale: 1.6,
  intensity: 0.6,
  surface: "auto",
  starDensity: 0.15,
  twinkleStrength: 0.6,
  twinkleSpeed: 1,
  twinklePercent: 35,
  grain: 0.03,
  vignette: 0.45,
  seed: 0,
  hoverGlow: true,
  glowStrength: 0.35,
  glowRadius: 0.45,
} satisfies Required<Omit<NebulaSpaceBackgroundProps, "className" | ColorProp>>

const VERT = `
attribute vec2 a_pos;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() { v_uv = a_uv; gl_Position = vec4(a_pos, 0.0, 1.0); }
`

const FRAG = `
precision highp float;
uniform vec2 u_res;        // CSS px
uniform float u_time;      // seconds of drift (eased)
uniform float u_clock;     // wall clock seconds (twinkle, flicker)
uniform vec4 u_look;       // scale, intensity, grain, vignette
uniform vec4 u_stars;      // density, twinkleStrength, twinkleSpeed, twinklePercent(0-1)
uniform vec4 u_glow;       // mouseX, mouseY (CSS px), radius(px), strength (already faded)
uniform float u_seed;
uniform float u_emit;      // 1 = dark base (clouds glow), 0 = light base (clouds are pigment)
uniform vec3 u_base;
uniform vec3 u_a1;
uniform vec3 u_a2;
uniform vec3 u_gcol;
uniform vec3 u_star;
varying vec2 v_uv;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i), b = hash(i + vec2(1.0, 0.0)), c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, amp = 0.5;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 6; i++) {
    v += amp * noise(p);
    p = m * p * 2.03 + vec2(1.7, 9.2);
    amp *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * u_look.x + vec2(u_seed * 17.3, u_seed * 7.1);
  float t = u_time * 0.08;
  float emit = u_emit;
  float amount = u_look.y;

  // domain-warped clouds: two drifting layers
  vec2 q = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(5.2, 1.3) - vec2(t * 0.7, 0.0)));
  vec2 r = vec2(fbm(p + 2.5 * q + vec2(1.7, 9.2) + t * 0.35), fbm(p + 2.5 * q + vec2(8.3, 2.8) - t * 0.25));
  float f = fbm(p + 2.0 * r);

  float cloud = smoothstep(0.25, 0.85, f);
  float wisp = smoothstep(0.55, 0.95, length(r)) * 0.6;
  float core = smoothstep(0.6, 1.0, f);

  // on a dark base the tints are light (deep, then added); on a light base they are
  // pigment, kept thin so the page stays bright
  vec3 base = u_base;
  vec3 col = base;
  col = mix(col, u_a1, cloud * amount * mix(0.42, 0.9, emit));
  col = mix(col, u_a2, wisp * cloud * amount * mix(0.7, 1.0, emit));
  col += u_a2 * core * amount * 0.6 * emit;
  col = mix(col, u_a2, core * amount * 0.35 * (1.0 - emit));

  // hover glow: light born inside the cloud, following the pointer, with a faint flicker
  vec2 px = uv * u_res;
  float gd = length(px - u_glow.xy) / max(u_glow.z, 1.0);
  float flicker = 0.75 + 0.25 * noise(vec2(u_clock * 6.0, u_seed)) * (0.6 + 0.4 * noise(vec2(u_clock * 23.0, 3.1)));
  float glow = exp(-gd * gd * 2.2) * u_glow.w * flicker * (0.25 + 0.75 * cloud);   // brighter where there is cloud to light up
  col += (u_gcol * 0.8 + u_a2 * cloud * 0.35) * glow * emit;
  col = mix(col, mix(base, u_gcol, 0.55), glow * 0.9 * (1.0 - emit));

  // stars: sparse, jittered inside 4 px cells, soft discs; a share of them twinkles
  vec2 sp = uv * u_res / 4.0;
  vec2 cell = floor(sp);
  float h = hash(cell + u_seed);
  vec2 off = vec2(hash(cell * 1.7 + 0.3), hash(cell * 2.3 + 0.7));
  float sdist = length(fract(sp) - off);
  float isStar = step(1.0 - 0.004 * u_stars.x, h);     // density -> fraction of cells that hold a star
  float size = 0.35 + 0.65 * hash(cell * 3.1);
  float star = isStar * smoothstep(0.55 * size, 0.02, sdist) * (0.4 + 0.6 * size);
  float twinkles = step(1.0 - u_stars.w, hash(cell * 5.7 + 1.3));
  float phase = hash(cell * 9.1) * 6.2832;
  float tw = 0.5 + 0.5 * sin(u_clock * (1.2 + 1.6 * hash(cell * 4.4)) * u_stars.z + phase);
  float bright = mix(1.0, 0.35 + 1.25 * tw, twinkles * u_stars.y);
  float halo = isStar * twinkles * u_stars.y * tw * smoothstep(1.6 * size, 0.1, sdist) * 0.25;
  col = mix(col, u_star, clamp(star * bright + halo, 0.0, 1.0) * mix(0.3, 1.0, emit));

  // grain (static per pixel, shimmering slightly while moving)
  col += (hash(uv * u_res + fract(u_time) * 11.0) - 0.5) * u_look.z;

  // vignette: the edges fade back toward the base (and a touch deeper on dark)
  vec2 d = (uv - 0.5) * vec2(aspect, 1.0);
  float vig = smoothstep(0.35, 1.05, length(d)) * u_look.w;
  col = mix(col, base * mix(1.0, 0.45, emit), vig);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`

function compile(gl: WebGLRenderingContext, type: number, src: string) {
  const s = gl.createShader(type)
  if (!s) throw new Error("Unable to create shader")
  gl.shaderSource(s, src)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(s)
    gl.deleteShader(s)
    throw new Error(info || "Shader compile failed")
  }
  return s
}

function createProgram(gl: WebGLRenderingContext) {
  const prog = gl.createProgram()
  if (!prog) throw new Error("Unable to create program")
  const vs = compile(gl, gl.VERTEX_SHADER, VERT)
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG)
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog)
    gl.deleteProgram(prog)
    throw new Error(info || "Program link failed")
  }
  return prog
}

/** Turns a computed CSS color (rgb, oklch, color(), ...) into 0-1 RGBA for the shader. */
function createColorParser() {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })
  if (ctx) ctx.canvas.width = ctx.canvas.height = 1
  return (computed: string): RGBA => {
    if (!ctx) return { r: 0.5, g: 0.5, b: 0.5, a: 1 }
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = computed
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    return { r: r / 255, g: g / 255, b: b / 255, a: a / 255 }
  }
}

/** Calls back when the theme may have changed (class / data-theme toggle, OS scheme). */
function watchTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  const options = { attributes: true, attributeFilter: ["class", "style", "data-theme"] }
  observer.observe(document.documentElement, options)
  observer.observe(document.body, options)
  const scheme = window.matchMedia("(prefers-color-scheme: dark)")
  scheme.addEventListener("change", onChange)
  return () => {
    observer.disconnect()
    scheme.removeEventListener("change", onChange)
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const luminance = (c: RGBA) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b

type Controls = { restart: () => void; redraw: () => void }

export default function NebulaSpaceBackground(props: NebulaSpaceBackgroundProps) {
  const { className } = props
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const tokensRef = useRef<HTMLSpanElement>(null)
  const settings = { ...DEFAULTS, ...props }
  const ref = useRef(settings)
  ref.current = settings
  const controls = useRef<Controls | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const tokens = tokensRef.current
    if (!canvas || !tokens) return
    const gl = canvas.getContext("webgl", { alpha: false, antialias: false, preserveDrawingBuffer: true })
    if (!gl) return
    const program = createProgram(gl)
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 0, 1, 1, -1, 1, 1, -1, 1, 0, 0, -1, 1, 0, 0, 1, -1, 1, 1, 1, 1, 1, 0]),
      gl.STATIC_DRAW
    )
    const aPos = gl.getAttribLocation(program, "a_pos")
    const aUv = gl.getAttribLocation(program, "a_uv")
    const U = (n: string) => gl.getUniformLocation(program, n)
    const uRes = U("u_res"), uTime = U("u_time"), uClock = U("u_clock"), uLook = U("u_look"), uStars = U("u_stars")
    const uGlow = U("u_glow"), uSeed = U("u_seed"), uEmit = U("u_emit")
    const uBase = U("u_base"), uA1 = U("u_a1"), uA2 = U("u_a2"), uGcol = U("u_gcol"), uStar = U("u_star")
    gl.useProgram(program)
    gl.enableVertexAttribArray(aPos)
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0)
    gl.enableVertexAttribArray(aUv)
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8)

    // --- colors: the theme is read from hidden elements that carry semantic
    // utilities, so it works with any theme and any token format
    const parseColor = createColorParser()
    const [backgroundEl, foregroundEl, primaryEl, customEl] = Array.from(tokens.children) as HTMLElement[]
    const themeColor = (el: HTMLElement) => parseColor(getComputedStyle(el).color)
    const customColor = (value: string | undefined, fallback: RGBA) => {
      if (!value) return fallback
      customEl.style.color = ""
      customEl.style.color = value
      return customEl.style.color ? themeColor(customEl) : fallback
    }
    let colorsDirty = true
    let emissive = 1
    let cBase = themeColor(backgroundEl)
    let cCloud = cBase, cWisp = cBase, cGlow = cBase, cStar = cBase
    const resolveColors = () => {
      const s = ref.current
      cBase = customColor(s.baseTint, themeColor(backgroundEl))
      emissive = s.surface === "auto" ? (luminance(cBase) > 0.5 ? 0 : 1) : s.surface === "dark" ? 1 : 0
      cCloud = customColor(s.cloudTint, themeColor(primaryEl))
      cWisp = customColor(s.wispTint, cCloud)
      cGlow = customColor(s.glowColor, cWisp)
      cStar = customColor(s.starColor, themeColor(foregroundEl))
    }

    let cssW = 1, cssH = 1
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3)
      cssW = Math.max(1, canvas.clientWidth)
      cssH = Math.max(1, canvas.clientHeight)
      const W = Math.round(cssW * dpr), H = Math.round(cssH * dpr)
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H }
      gl.viewport(0, 0, canvas.width, canvas.height)
    }

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
    let raf = 0
    let tick: ReturnType<typeof setTimeout> | 0 = 0
    let started = performance.now()
    let settled = false
    let mx = -1e4, my = -1e4, hover = 0, chover = 0, lastFrame = performance.now()

    const driftTime = (now: number) => {
      const s = ref.current
      const dur = clamp(s.settleSeconds, 0.001, 60)
      // "still" and reduced motion jump straight to the resting frame
      const u = s.motion === "still" || reducedMotion.matches ? 1 : Math.min(1, Math.max(0, (now - started) * 0.001) / dur)
      if (u >= 1) settled = true
      const eased = 1 - Math.pow(1 - u, 3) // ease-out: fast start, gentle stop
      return eased * dur * s.cloudSpeed * 4
    }

    const draw = (now: number) => {
      resize()
      if (colorsDirty) { colorsDirty = false; resolveColors() }
      const s = ref.current
      const dt = Math.min(0.1, (now - lastFrame) * 0.001)
      lastFrame = now
      chover += (hover - chover) * (1 - Math.exp(-dt / 0.35))
      gl.uniform2f(uRes, cssW, cssH)
      gl.uniform1f(uTime, driftTime(now))
      gl.uniform1f(uClock, reducedMotion.matches ? 0 : now * 0.001)
      gl.uniform4f(uLook, s.scale, s.intensity, s.grain, s.vignette)
      gl.uniform4f(uStars, clamp(s.starDensity, 0, 1), s.twinkleStrength, s.twinkleSpeed, clamp(s.twinklePercent, 0, 100) / 100)
      gl.uniform4f(uGlow, mx, my, Math.min(cssW, cssH) * s.glowRadius, s.hoverGlow ? chover * s.glowStrength : 0)
      gl.uniform1f(uSeed, s.seed)
      gl.uniform1f(uEmit, emissive)
      gl.uniform3f(uBase, cBase.r, cBase.g, cBase.b)
      gl.uniform3f(uA1, cCloud.r, cCloud.g, cCloud.b)
      gl.uniform3f(uA2, cWisp.r, cWisp.g, cWisp.b)
      gl.uniform3f(uGcol, cGlow.r, cGlow.g, cGlow.b)
      gl.uniform3f(uStar, cStar.r, cStar.g, cStar.b)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
    }

    const frame = (now: number) => {
      draw(now)
      const s = ref.current
      const glowActive = s.hoverGlow && (hover > 0 || chover > 0.01)
      if (!settled || glowActive) {
        raf = requestAnimationFrame(frame)
        return
      }
      raf = 0
      // settled: only the twinkle keeps ticking, at ~12 fps, so the GPU stays near idle
      if (s.twinkleStrength > 0 && s.twinklePercent > 0 && !reducedMotion.matches && !tick) {
        const next = () => {
          tick = 0
          if (raf) return
          draw(performance.now())
          tick = setTimeout(next, 85)
        }
        tick = setTimeout(next, 85)
      }
    }
    const wake = () => {
      if (tick) { clearTimeout(tick); tick = 0 }
      if (!raf) raf = requestAnimationFrame(frame)
    }
    controls.current = {
      restart: () => { started = performance.now(); settled = false; wake() },
      redraw: () => { colorsDirty = true; wake() },
    }

    const onMove = (e: PointerEvent) => {
      const b = canvas.getBoundingClientRect()
      mx = e.clientX - b.left
      my = e.clientY - b.top
      hover = 1
      if (ref.current.hoverGlow) wake()
    }
    const onLeave = () => { hover = 0; if (ref.current.hoverGlow) wake() }
    canvas.addEventListener("pointermove", onMove)
    canvas.addEventListener("pointerleave", onLeave)

    const unwatchTheme = watchTheme(() => controls.current?.redraw())
    const ro = new ResizeObserver(wake)
    ro.observe(canvas)
    wake()
    return () => {
      controls.current = null
      cancelAnimationFrame(raf)
      if (tick) clearTimeout(tick)
      ro.disconnect()
      unwatchTheme()
      canvas.removeEventListener("pointermove", onMove)
      canvas.removeEventListener("pointerleave", onLeave)
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
    }
  }, [])

  // the drift starts over when the motion itself changes
  useEffect(() => {
    controls.current?.restart()
  }, [settings.motion, settings.settleSeconds, settings.cloudSpeed, settings.seed])

  // any other prop change only needs a fresh frame
  useEffect(() => { controls.current?.redraw() })

  return (
    <div className={["h-full w-full", className].filter(Boolean).join(" ")} aria-hidden>
      <canvas ref={canvasRef} style={{ display: "block", width: "100%", height: "100%" }} />
      {/* The shader reads the theme through these hidden elements. The last one resolves color props. */}
      <span ref={tokensRef} hidden>
        <span className="text-background" />
        <span className="text-foreground" />
        <span className="text-primary" />
        <span />
      </span>
    </div>
  )
}
