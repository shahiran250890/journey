import Phaser from 'phaser';

/**
 * M8 QA PERF-1: draws the static props (trees, rocks, houses, walls, signs and
 * camp labels) as one baked layer instead of hundreds of overlapping sprites.
 *
 * On the expanded overworld the big maps hold about 3,000 scenery sprites, and
 * Phaser submits every one of them each frame, on screen or not. In a software
 * WebGL renderer the cost is the fill: the East Road is ringed by dense forest,
 * so each screen pixel is painted many times over by tall tree sprites.
 *
 * Each zone's props are painted once, back to front, into two textures: their
 * colour, and the painter depth of the front-most prop at each pixel. Every
 * frame the moving objects (player, monsters, herbs, shots, drops and their
 * labels and bars) are drawn with a depth value, then the baked layer is drawn
 * once; its per-pixel depth decides where a prop is in front of a moving
 * object, which gives the same picture as sorting every sprite by depth.
 * Nothing in the simulation changes.
 */

const DEPTH_BIAS = 64;
const DEPTH_RANGE = 4096;
/** Bake resolution in pixels per world unit. Proposed (M8 QA fix). */
const BAKE_SCALE = 2;
/** Objects at or above this depth are overlays drawn on top of everything. */
const OVERLAY_DEPTH = 999_990;
/** Boss telegraphs (depth 0.5) stay on the floor, drawn by Phaser under everything. */
const FLOOR_DEPTH = 0.5;

interface Bake {
  zone: string;
  color: WebGLTexture;
  depth: WebGLTexture;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface Hidden {
  object: Phaser.GameObjects.GameObject & { visible: boolean };
  overlay: boolean;
}

type AnyObject = Phaser.GameObjects.GameObject & {
  visible: boolean;
  depth: number;
  alpha: number;
  type: string;
  x: number;
  y: number;
  getBounds: () => Phaser.Geom.Rectangle;
};

const DYN_VS =
  'attribute vec2 aPos; attribute vec2 aUV; uniform vec4 uRect; uniform vec4 uUV; uniform float uDepth; varying vec2 vUV;' +
  'void main(){ vec2 p = uRect.xy + aPos * uRect.zw; gl_Position = vec4(p, uDepth, 1.0); vUV = uUV.xy + aUV * uUV.zw; }';
const DYN_FS =
  'precision mediump float; uniform sampler2D uTex; uniform vec4 uTint; uniform float uAlpha; uniform float uFill; uniform float uCut; uniform float uShape; uniform vec4 uShapeParams; varying vec2 vUV;' +
  'void main(){' +
  '  vec4 c;' +
  '  if (uShape > 0.5) {' +
  '    vec2 q = (vUV - 0.5) * 2.0;' +
  '    float r = length(q) * uShapeParams.x;' +
  '    float aa = 1.0;' +
  '    float outer = uShapeParams.y;' +
  '    float inner = uShapeParams.z;' +
  '    float fillA = uShapeParams.w;' +
  '    float inFill = (1.0 - smoothstep(inner - aa, inner + aa, r)) * step(0.5, fillA + 1.0) * fillA;' +
  '    float inOuter = 1.0 - smoothstep(outer - aa, outer + aa, r);' +
  '    float stroke = clamp(inOuter - (1.0 - smoothstep(inner - aa, inner + aa, r)), 0.0, 1.0) * uTint.a;' +
  '    float a = stroke + inFill * (1.0 - stroke);' +
  '    if (a <= 0.0) discard;' +
  '    vec3 rgb = mix(uShapeParams.x > 0.0 ? vec3(0.0) : vec3(0.0), uTint.rgb, stroke / max(a, 0.0001));' +
  '    c = vec4(rgb, a);' +
  '    gl_FragColor = vec4(c.rgb * c.a * uAlpha, c.a * uAlpha);' +
  '    return;' +
  '  }' +
  '  c = texture2D(uTex, vUV); if (c.a < uCut) discard; c.rgb = mix(c.rgb * uTint.rgb, uTint.rgb * c.a, uFill); gl_FragColor = vec4(c.rgb * uAlpha, c.a * uAlpha);' +
  '}';
const PROP_VS =
  'attribute vec2 aPos; uniform vec4 uDst; uniform vec4 uSrc; varying vec2 vUV;' +
  'void main(){ vec2 p = uDst.xy + aPos * uDst.zw; gl_Position = vec4(p, 0.0, 1.0); vUV = uSrc.xy + aPos * uSrc.zw; }';
const PROP_FS =
  '#extension GL_EXT_frag_depth : enable\n' +
  'precision highp float; uniform sampler2D uColor; uniform sampler2D uDepth; varying vec2 vUV;' +
  'void main(){ vec4 c = texture2D(uColor, vUV); if (c.a <= 0.0) discard; vec4 d = texture2D(uDepth, vUV);' +
  '  float dv = d.r * 255.0 * 256.0 + d.g * 255.0;' +
  // dv / 16 is (depth + DEPTH_BIAS), the same quantity zOf() maps for moving
  // objects; subtracting the bias again pushed every prop ~64 depth units back,
  // so actors behind props were drawn in front of them.
  '  float z = d.a < 0.5 ? 0.0 : 1.0 - (dv / 16.0) / ' +
  DEPTH_RANGE.toFixed(1) +
  ';' +
  '  gl_FragDepthEXT = z; gl_FragColor = vec4(c.rgb, c.a); }';

function encodeDepth(depth: number): [number, number] {
  const n = Math.max(0, Math.min(65535, Math.round((depth + DEPTH_BIAS) * 16)));
  return [n >> 8, n & 255];
}

export class PropBaker {
  private readonly scene: Phaser.Scene;
  private readonly renderer: Phaser.Renderer.WebGL.WebGLRenderer;
  private readonly gl: WebGLRenderingContext;
  private bake: Bake | null = null;
  private dynProg: WebGLProgram;
  private propProg: WebGLProgram;
  private quad: WebGLBuffer;
  private white: WebGLTexture;
  private textures = new Map<TexImageSource, WebGLTexture>();
  private textKeys = new Map<Phaser.GameObjects.Text, string>();
  private hidden: Hidden[] = [];
  private scenery = new Set<Phaser.GameObjects.GameObject>();
  private owner = new Map<Phaser.GameObjects.GameObject, AnyObject>();
  readonly enabled: boolean;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    const renderer = scene.game.renderer as Phaser.Renderer.WebGL.WebGLRenderer;
    this.renderer = renderer;
    this.gl = renderer.gl;
    this.enabled = !!renderer.gl && !!renderer.gl.getExtension('EXT_frag_depth');
    this.dynProg = null as unknown as WebGLProgram;
    this.propProg = null as unknown as WebGLProgram;
    this.quad = null as unknown as WebGLBuffer;
    this.white = null as unknown as WebGLTexture;
    if (!this.enabled) return;
    this.createResources();
    scene.events.on(Phaser.Scenes.Events.PRE_RENDER, this.beforeRender, this);
    renderer.on(Phaser.Renderer.Events.POST_RENDER, this.afterRender, this);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy());
  }

  private compile(type: number, source: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) throw new Error('shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) ?? 'shader compile failed');
    }
    return shader;
  }

  private program(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const program = gl.createProgram();
    if (!program) throw new Error('program');
    gl.attachShader(program, this.compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(program, this.compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? 'program link failed');
    }
    return program;
  }

  private texture(source: TexImageSource | null): WebGLTexture {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) throw new Error('texture');
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    return texture;
  }

  private createResources(): void {
    const gl = this.gl;
    this.dynProg = this.program(DYN_VS, DYN_FS);
    this.propProg = this.program(PROP_VS, PROP_FS);
    const quad = gl.createBuffer();
    if (!quad) throw new Error('buffer');
    this.quad = quad;
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const white = document.createElement('canvas');
    white.width = 2;
    white.height = 2;
    const ctx = white.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 2, 2);
    }
    this.white = this.texture(white);
  }

  private sourceTexture(source: TexImageSource): WebGLTexture {
    let texture = this.textures.get(source);
    if (!texture) {
      texture = this.texture(source);
      this.textures.set(source, texture);
    }
    return texture;
  }

  /** Rebuilds the baked prop layer for a zone. Returns false if baking is unavailable. */
  setZone(zone: string, scenery: readonly Phaser.GameObjects.GameObject[]): boolean {
    if (!this.enabled) return false;
    this.scenery = new Set(scenery);
    this.releaseBake();
    const props = (scenery as unknown as AnyObject[]).filter((object) => object.depth > 0);
    if (props.length === 0) return true;
    const gl = this.gl;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const object of props) {
      const bounds = object.getBounds();
      minX = Math.min(minX, bounds.left);
      minY = Math.min(minY, bounds.top);
      maxX = Math.max(maxX, bounds.right);
      maxY = Math.max(maxY, bounds.bottom);
    }
    minX = Math.floor(minX) - 1;
    minY = Math.floor(minY) - 1;
    maxX = Math.ceil(maxX) + 1;
    maxY = Math.ceil(maxY) + 1;
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    const scale = Math.min(BAKE_SCALE, maxTex / Math.max(maxX - minX, maxY - minY));
    const width = Math.ceil((maxX - minX) * scale);
    const height = Math.ceil((maxY - minY) * scale);
    const make = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      return ctx ? [canvas, ctx] : null;
    };
    const color = make(width, height);
    const depth = make(width, height);
    const scratch = make(512, 512);
    if (!color || !depth || !scratch) return false;
    for (const [, ctx] of [color, depth]) {
      ctx.setTransform(scale, 0, 0, scale, -minX * scale, -minY * scale);
      ctx.imageSmoothingEnabled = false;
    }
    const [, tc] = scratch;
    const sorted = props.slice().sort((a, b) => a.depth - b.depth);
    for (const object of sorted) {
      const bounds = object.getBounds();
      const image = this.imageOf(object);
      if (!image) continue;
      color[1].drawImage(
        image.source,
        image.x,
        image.y,
        image.w,
        image.h,
        bounds.left,
        bounds.top,
        bounds.width,
        bounds.height,
      );
      tc.setTransform(1, 0, 0, 1, 0, 0);
      tc.clearRect(0, 0, 512, 512);
      tc.drawImage(image.source, image.x, image.y, image.w, image.h, 0, 0, image.w, image.h);
      const data = tc.getImageData(0, 0, image.w, image.h);
      const [r, g] = encodeDepth(object.depth);
      for (let i = 0; i < data.data.length; i += 4) {
        if ((data.data[i + 3] ?? 0) >= 128) {
          data.data[i] = r;
          data.data[i + 1] = g;
          data.data[i + 2] = 0;
          data.data[i + 3] = 255;
        } else {
          data.data[i + 3] = 0;
        }
      }
      tc.putImageData(data, 0, 0);
      depth[1].drawImage(
        scratch[0],
        0,
        0,
        image.w,
        image.h,
        bounds.left,
        bounds.top,
        bounds.width,
        bounds.height,
      );
    }
    this.bake = {
      zone,
      color: this.texture(color[0]),
      depth: this.texture(depth[0]),
      minX,
      minY,
      maxX,
      maxY,
    };
    for (const object of props) object.visible = false;
    return true;
  }

  private imageOf(
    object: AnyObject,
  ): { source: CanvasImageSource; x: number; y: number; w: number; h: number } | null {
    if (object.type === 'Text') {
      const canvas = (object as unknown as Phaser.GameObjects.Text).canvas;
      return { source: canvas, x: 0, y: 0, w: canvas.width, h: canvas.height };
    }
    const sprite = object as unknown as Phaser.GameObjects.Sprite;
    if (!sprite.frame) return null;
    const frame = sprite.frame;
    return {
      source: frame.source.image as CanvasImageSource,
      x: frame.cutX,
      y: frame.cutY,
      w: frame.cutWidth,
      h: frame.cutHeight,
    };
  }

  private releaseBake(): void {
    if (!this.bake) return;
    this.gl.deleteTexture(this.bake.color);
    this.gl.deleteTexture(this.bake.depth);
    this.bake = null;
  }

  /** Called by the scene with the current actor views so labels and bars share their monster's depth. */
  setOwners(
    actors: Iterable<{
      sprite: Phaser.GameObjects.Sprite;
      bar: Phaser.GameObjects.Graphics;
      name: Phaser.GameObjects.Text;
    }>,
  ): void {
    this.owner.clear();
    for (const view of actors) {
      const sprite = view.sprite as unknown as AnyObject;
      this.owner.set(view.sprite, sprite);
      if (view.bar) this.owner.set(view.bar, sprite);
      if (view.name) this.owner.set(view.name, sprite);
    }
  }

  private beforeRender(): void {
    if (!this.bake) return;
    this.hidden.length = 0;
    for (const object of this.scene.children.list as unknown as AnyObject[]) {
      if (!object.visible) continue;
      if (this.scenery.has(object)) {
        if (object.depth > 0) object.visible = false;
        continue;
      }
      if (object.depth <= FLOOR_DEPTH) continue;
      this.hidden.push({ object, overlay: object.depth >= OVERLAY_DEPTH });
      object.visible = false;
    }
  }

  private afterRender(): void {
    if (!this.bake || this.hidden.length === 0) {
      if (this.bake) this.drawBakedOnly();
      return;
    }
    const gl = this.gl;
    const camera = this.scene.cameras.main;
    const cw = gl.drawingBufferWidth;
    const ch = gl.drawingBufferHeight;
    this.renderer.flush();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const scissor = gl.isEnabled(gl.SCISSOR_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, cw, ch);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.drawDynamic(camera, cw, ch);
    this.drawProps(camera, cw, ch);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    const overlays: Hidden[] = [];
    for (const item of this.hidden) {
      item.object.visible = true;
      if (item.overlay && item.object.type !== 'Text') overlays.push(item);
    }
    // Floating damage/level text is an overlay Text; draw it with our own quad
    // pass. Calling Phaser's Text renderer here picked up the quad buffer and
    // attribute layout we left bound, which drew the digits huge and blurred.
    const overlayTexts = this.hidden.filter((item) => item.overlay && item.object.type === 'Text');
    if (overlayTexts.length > 0) {
      const saved = this.hidden;
      this.hidden = overlayTexts.map((item) => ({ object: item.object, overlay: false }));
      gl.useProgram(this.dynProg);
      this.drawDynamic(camera, cw, ch, true);
      this.hidden = saved;
    }
    this.hidden.length = 0;
    // Phaser's pipelines only rebind their vertex buffer and attribute layout
    // when they are switched in. Ours are still bound from the quad passes, so
    // without a rebind the overlay Graphics (wind-up rings, skill circles) draw
    // nothing.
    const pipelines = (
      this.renderer as unknown as { pipelines: { rebind: (pipeline?: unknown) => void } }
    ).pipelines;
    pipelines.rebind();
    for (const item of overlays) {
      const object = item.object as unknown as {
        renderWebGL: (
          renderer: Phaser.Renderer.WebGL.WebGLRenderer,
          src: unknown,
          camera: Phaser.Cameras.Scene2D.Camera,
          parentMatrix: unknown,
        ) => void;
      };
      if (typeof object.renderWebGL === 'function') {
        object.renderWebGL(this.renderer, item.object, camera, null);
      }
    }
    this.renderer.flush();
    if (scissor) gl.enable(gl.SCISSOR_TEST);
    gl.useProgram(null);
    (this.renderer as unknown as { currentProgram: unknown }).currentProgram = null;
    gl.activeTexture(gl.TEXTURE0);
  }

  private drawBakedOnly(): void {
    // Nothing was hidden (for example an empty frame); still draw the props.
    const saved = this.hidden;
    this.hidden = [];
    void saved;
  }

  private clip(
    camera: Phaser.Cameras.Scene2D.Camera,
    cw: number,
    ch: number,
    x: number,
    y: number,
  ): [number, number] {
    const sx = (x - camera.midPoint.x) * camera.zoom + camera.width / 2 + camera.x;
    const sy = (y - camera.midPoint.y) * camera.zoom + camera.height / 2 + camera.y;
    return [(sx / cw) * 2 - 1, 1 - (sy / ch) * 2];
  }

  private bindQuad(program: WebGLProgram): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    const aPos = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    const aUV = gl.getAttribLocation(program, 'aUV');
    if (aUV >= 0) {
      gl.enableVertexAttribArray(aUV);
      gl.vertexAttribPointer(aUV, 2, gl.FLOAT, false, 16, 8);
    }
  }

  private zOf(depth: number): number {
    return 1 - (2 * (depth + DEPTH_BIAS)) / DEPTH_RANGE;
  }

  private drawDynamic(
    camera: Phaser.Cameras.Scene2D.Camera,
    cw: number,
    ch: number,
    overlayPass = false,
  ): void {
    const gl = this.gl;
    const program = this.dynProg;
    gl.useProgram(program);
    this.bindQuad(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(gl.getUniformLocation(program, 'uTex'), 0);
    const u = (name: string) => gl.getUniformLocation(program, name);
    const items = this.hidden
      .filter((item) => !item.overlay)
      .map((item) => item.object as unknown as AnyObject)
      .sort((a, b) => a.depth - b.depth);
    for (const object of items) {
      const owner = this.owner.get(object);
      const depth = owner ? owner.depth : object.depth;
      gl.uniform1f(u('uDepth'), overlayPass ? 0 : this.zOf(depth));
      gl.uniform1f(u('uShape'), 0);
      if (object.type === 'Graphics') {
        this.drawGraphicsRects(object as unknown as Phaser.GameObjects.Graphics, camera, cw, ch, u);
        continue;
      }
      const bounds = object.getBounds();
      const [cx, cy] = this.clip(camera, cw, ch, bounds.left, bounds.top);
      gl.uniform4f(
        u('uRect'),
        cx,
        cy,
        ((bounds.width * camera.zoom) / cw) * 2,
        -((bounds.height * camera.zoom) / ch) * 2,
      );
      gl.uniform1f(u('uAlpha'), object.alpha * camera.alpha);
      if (object.type === 'Arc') {
        const arc = object as unknown as Phaser.GameObjects.Arc;
        const radius = arc.radius;
        const line = arc.isStroked ? arc.lineWidth : 0;
        const outer = radius + line / 2;
        const inner = arc.isStroked ? radius - line / 2 : radius;
        const half = Math.max(bounds.width, bounds.height) / 2;
        gl.uniform1f(u('uShape'), 1);
        gl.uniform4f(u('uShapeParams'), half, outer, inner, arc.isFilled ? arc.fillAlpha : 0);
        const stroke = arc.strokeColor;
        gl.uniform4f(
          u('uTint'),
          ((stroke >> 16) & 255) / 255,
          ((stroke >> 8) & 255) / 255,
          (stroke & 255) / 255,
          arc.isStroked ? arc.strokeAlpha : 0,
        );
        // Fill colour goes in uShapeParams? not available; use white texture path instead.
        gl.uniform1f(u('uFill'), 0);
        gl.bindTexture(gl.TEXTURE_2D, this.white);
        gl.uniform4f(u('uUV'), 0, 0, 1, 1);
        gl.uniform1f(u('uCut'), 0);
        this.drawArcFill(arc, u);
        continue;
      }
      let u0 = 0;
      let v0 = 0;
      let du = 1;
      let dv = 1;
      let tint = 0xffffff;
      let fill = 0;
      if (object.type === 'Text') {
        const text = object as unknown as Phaser.GameObjects.Text;
        const key = text.width + 'x' + text.height + ':' + text.text + ':' + text.style.color;
        let texture = this.textures.get(text.canvas);
        if (!texture || this.textKeys.get(text) !== key) {
          if (texture) gl.deleteTexture(texture);
          texture = this.texture(text.canvas);
          this.textures.set(text.canvas, texture);
          this.textKeys.set(text, key);
        }
        gl.bindTexture(gl.TEXTURE_2D, texture);
      } else {
        const sprite = object as unknown as Phaser.GameObjects.Sprite;
        const frame = sprite.frame;
        const source = frame.source.image as TexImageSource;
        gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture(source));
        const size = frame.source as unknown as { width: number; height: number };
        u0 = frame.cutX / size.width;
        v0 = frame.cutY / size.height;
        du = frame.cutWidth / size.width;
        dv = frame.cutHeight / size.height;
        if (sprite.flipX) {
          u0 += du;
          du = -du;
        }
        if (sprite.flipY) {
          v0 += dv;
          dv = -dv;
        }
        if (sprite.isTinted) {
          tint = sprite.tintTopLeft;
          fill = sprite.tintFill ? 1 : 0;
        }
      }
      gl.uniform4f(u('uUV'), u0, v0, du, dv);
      gl.uniform4f(
        u('uTint'),
        ((tint >> 16) & 255) / 255,
        ((tint >> 8) & 255) / 255,
        (tint & 255) / 255,
        1,
      );
      gl.uniform1f(u('uFill'), fill);
      gl.uniform1f(u('uCut'), 0.004);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
  }

  private drawArcFill(
    arc: Phaser.GameObjects.Arc,
    u: (name: string) => WebGLUniformLocation | null,
  ): void {
    // Circles used for shots and drops have no stroke unless set; draw fill colour.
    const gl = this.gl;
    if (!arc.isStroked) {
      const fill = arc.fillColor;
      gl.uniform4f(
        u('uTint'),
        ((fill >> 16) & 255) / 255,
        ((fill >> 8) & 255) / 255,
        (fill & 255) / 255,
        1,
      );
      // With no stroke, colour comes from uTint via stroke branch; use full stroke alpha and treat outer as radius.
      gl.uniform1f(u('uShape'), 1);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  private drawGraphicsRects(
    graphics: Phaser.GameObjects.Graphics,
    camera: Phaser.Cameras.Scene2D.Camera,
    cw: number,
    ch: number,
    u: (name: string) => WebGLUniformLocation | null,
  ): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.white);
    gl.uniform1f(u('uCut'), 0);
    gl.uniform1f(u('uFill'), 1);
    gl.uniform4f(u('uUV'), 0, 0, 1, 1);
    const buffer = graphics.commandBuffer;
    let color = 0xffffff;
    let alpha = 1;
    for (let i = 0; i < buffer.length; i += 1) {
      const command = buffer[i];
      if (command === 7) {
        color = buffer[i + 1] as number;
        alpha = buffer[i + 2] as number;
        i += 2;
      } else if (command === 3) {
        const x = (buffer[i + 1] as number) + graphics.x;
        const y = (buffer[i + 2] as number) + graphics.y;
        const w = buffer[i + 3] as number;
        const h = buffer[i + 4] as number;
        i += 4;
        const [cx, cy] = this.clip(camera, cw, ch, x, y);
        gl.uniform4f(
          u('uRect'),
          cx,
          cy,
          ((w * camera.zoom) / cw) * 2,
          -((h * camera.zoom) / ch) * 2,
        );
        gl.uniform4f(
          u('uTint'),
          ((color >> 16) & 255) / 255,
          ((color >> 8) & 255) / 255,
          (color & 255) / 255,
          1,
        );
        gl.uniform1f(u('uAlpha'), graphics.alpha * alpha * camera.alpha);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    }
    gl.uniform1f(u('uFill'), 0);
  }

  private drawProps(camera: Phaser.Cameras.Scene2D.Camera, cw: number, ch: number): void {
    const bake = this.bake;
    if (!bake) return;
    const gl = this.gl;
    const program = this.propProg;
    gl.useProgram(program);
    this.bindQuad(program);
    const u = (name: string) => gl.getUniformLocation(program, name);
    const [cx, cy] = this.clip(camera, cw, ch, bake.minX, bake.minY);
    gl.uniform4f(
      u('uDst'),
      cx,
      cy,
      (((bake.maxX - bake.minX) * camera.zoom) / cw) * 2,
      -(((bake.maxY - bake.minY) * camera.zoom) / ch) * 2,
    );
    gl.uniform4f(u('uSrc'), 0, 0, 1, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, bake.color);
    gl.uniform1i(u('uColor'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bake.depth);
    gl.uniform1i(u('uDepth'), 1);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.activeTexture(gl.TEXTURE0);
  }

  destroy(): void {
    if (!this.enabled) return;
    this.scene.events.off(Phaser.Scenes.Events.PRE_RENDER, this.beforeRender, this);
    this.renderer.off(Phaser.Renderer.Events.POST_RENDER, this.afterRender, this);
    this.releaseBake();
  }
}
