import * as THREE from 'three';
import type { Results } from '../core/aggregate';

/**
 * Three.js results stage: animated 3D bars (poll/quiz), a spring-loaded
 * rating meter (rating), and a floating 3D word cloud (word cloud).
 *
 * Accessibility & safety:
 * - The canvas is aria-hidden; the same numbers are always rendered as real
 *   text by the caller (and as projected DOM labels here), so screen readers
 *   and low-vision users never depend on WebGL.
 * - Word textures are drawn with canvas fillText: user text can never become markup.
 * - Honours prefers-reduced-motion (no sway, no particles drift, values snap).
 * - Pauses rendering when the tab is hidden; caps pixel ratio at 2 for GPU cost.
 */

type Mode = 'bars' | 'rating' | 'words' | 'idle';

interface BarObj {
  mesh: THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>;
  cap: THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>;
  target: number;
  current: number;
  lastCount: number;
  label: HTMLElement;
  value: HTMLElement;
  color: THREE.Color;
  x: number;
  dim: boolean;
  correct: boolean;
}

interface WordObj {
  sprite: THREE.Sprite;
  tex: THREE.CanvasTexture;
  aspect: number;
  targetPos: THREE.Vector3;
  targetScale: number;
  scale: number;
  phase: number;
}

const css = (name: string, fallback: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

export class ResultStage {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 100);
  private root = new THREE.Group();
  private barsGroup = new THREE.Group();
  private gaugeGroup = new THREE.Group();
  private wordsGroup = new THREE.Group();
  private idleGroup = new THREE.Group();
  private labels: HTMLElement;
  private bars = new Map<string, BarObj>();
  private words = new Map<string, WordObj>();
  private gauge: { segs: THREE.Mesh<THREE.RingGeometry, THREE.MeshStandardMaterial>[]; needle: THREE.Group; angle: number; vel: number; target: number; lift: number[]; max: number; readout: HTMLElement } | null = null;
  private dust: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private burst: { pts: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>; vel: Float32Array; life: Float32Array; next: number };
  private mode: Mode = 'idle';
  private raf = 0;
  private clock = new THREE.Clock();
  private ro: ResizeObserver;
  private reduced: boolean;
  private disposed = false;
  private palette: THREE.Color[] = [];
  private textColor = '#E8F1F2';
  private barGap = 2;

  constructor(private host: HTMLElement) {
    this.reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const canvas = this.renderer.domElement;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.className = 'stage3d-canvas';
    this.labels = document.createElement('div');
    this.labels.className = 'stage3d-labels';
    host.append(canvas, this.labels);

    this.readTheme();
    this.camera.position.set(0, 3.1, 10);
    this.camera.lookAt(0, 1.6, 0);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x223344, 1.4));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(4, 8, 6);
    this.scene.add(key);
    const rim = new THREE.PointLight(this.palette[1]!.getHex(), 30, 30);
    rim.position.set(-5, 4, -3);
    this.scene.add(rim);

    // Floor: concentric rings that read as a "stage" without being busy.
    const floor = new THREE.Group();
    for (let i = 1; i <= 5; i++) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(i * 1.15 - 0.015, i * 1.15 + 0.015, 96),
        new THREE.MeshBasicMaterial({ color: this.palette[1], transparent: true, opacity: 0.22 - i * 0.035, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      floor.add(ring);
    }
    floor.position.y = -0.01;
    this.root.add(floor);

    this.dust = this.makeDust();
    this.burst = this.makeBurst();
    this.scene.add(this.dust, this.burst.pts);

    // Idle: a slowly turning ring "pulse" mark.
    const torus = new THREE.Mesh(
      new THREE.TorusGeometry(1.6, 0.06, 16, 120),
      new THREE.MeshStandardMaterial({ color: this.palette[0], emissive: this.palette[0], emissiveIntensity: 0.6 }),
    );
    torus.position.y = 1.8;
    const torus2 = torus.clone();
    torus2.scale.setScalar(0.7);
    (torus2.material as THREE.MeshStandardMaterial) = new THREE.MeshStandardMaterial({ color: this.palette[1], emissive: this.palette[1], emissiveIntensity: 0.6 });
    this.idleGroup.add(torus, torus2);

    this.root.add(this.barsGroup, this.gaugeGroup, this.wordsGroup, this.idleGroup);
    this.scene.add(this.root);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    document.addEventListener('visibilitychange', this.onVis);
    this.setMode('idle');
    this.loop();
  }

  private onVis = () => {
    if (document.hidden) cancelAnimationFrame(this.raf);
    else {
      this.clock.getDelta();
      this.loop();
    }
  };

  private readTheme() {
    this.palette = ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6'].map((v, i) =>
      new THREE.Color(css(v, ['#FF7A45', '#4FE3C1', '#FFC94D', '#59B8FF', '#FF5C8A', '#B3E35A'][i]!)),
    );
    this.textColor = css('--text', '#E8F1F2');
  }

  private makeDust() {
    const n = this.reduced ? 120 : 420;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 22;
      pos[i * 3 + 1] = Math.random() * 9 - 1;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 14 - 2;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return new THREE.Points(g, new THREE.PointsMaterial({ color: this.palette[1], size: 0.045, transparent: true, opacity: 0.55, depthWrite: false }));
  }

  private makeBurst() {
    const n = 240;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3).fill(-999), 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: this.palette[2], size: 0.09, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
    return { pts, vel: new Float32Array(n * 3), life: new Float32Array(n), next: 0 };
  }

  private emitBurst(x: number, y: number, z: number, count: number, color: THREE.Color) {
    if (this.reduced) return;
    const pos = this.burst.pts.geometry.getAttribute('position') as THREE.BufferAttribute;
    this.burst.pts.material.color.copy(color);
    const n = this.burst.life.length;
    for (let k = 0; k < count; k++) {
      const i = this.burst.next++ % n;
      pos.setXYZ(i, x + (Math.random() - 0.5) * 0.5, y, z + (Math.random() - 0.5) * 0.3);
      this.burst.vel[i * 3] = (Math.random() - 0.5) * 1.6;
      this.burst.vel[i * 3 + 1] = 1.5 + Math.random() * 2.5;
      this.burst.vel[i * 3 + 2] = (Math.random() - 0.5) * 1.2;
      this.burst.life[i] = 1;
    }
    pos.needsUpdate = true;
  }

  private resize() {
    const w = Math.max(1, this.host.clientWidth);
    const hgt = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, hgt, false);
    this.camera.aspect = w / hgt;
    // Pull the camera back on narrow screens so everything stays in frame.
    this.camera.position.z = w / hgt < 1.2 ? 15 : 10;
    this.camera.updateProjectionMatrix();
  }

  private setMode(m: Mode) {
    this.mode = m;
    this.barsGroup.visible = m === 'bars';
    this.gaugeGroup.visible = m === 'rating';
    this.wordsGroup.visible = m === 'words';
    this.idleGroup.visible = m === 'idle';
    if (m !== 'bars') this.clearBars();
    if (m !== 'rating') this.clearGauge();
    if (m !== 'words') this.clearWords();
  }

  /** Feed new aggregate results; the scene animates towards them. */
  update(results: Results | null) {
    if (this.disposed) return;
    this.readTheme();
    if (!results || results.kind === 'none' || results.kind === 'qa') return this.setMode('idle');
    if (results.kind === 'bars') {
      if (this.mode !== 'bars') this.setMode('bars');
      return this.updateBars(results.bars);
    }
    if (results.kind === 'rating') {
      if (this.mode !== 'rating') this.setMode('rating');
      return this.updateGauge(results.avg, results.max, results.dist, results.count);
    }
    if (results.kind === 'words') {
      if (this.mode !== 'words') this.setMode('words');
      return this.updateWords(results.words);
    }
  }

  /* ---------------------------- bars ---------------------------- */

  private updateBars(data: { id: string; label: string; count: number; pct: number; correct?: boolean }[]) {
    const ids = new Set(data.map((d) => d.id));
    for (const [id, b] of this.bars) if (!ids.has(id)) this.removeBar(id, b);
    const max = Math.max(1, ...data.map((d) => d.count));
    const n = data.length;
    // Spread bars over a fixed stage width so labels have room whatever the option count.
    const gap = Math.min(2.4, 10.5 / Math.max(1, n));
    const width = Math.min(1.3, gap * 0.62);
    this.barGap = gap;
    const revealed = data.some((d) => d.correct !== undefined);
    data.forEach((d, i) => {
      let b = this.bars.get(d.id);
      const color = this.palette[i % this.palette.length]!.clone();
      if (!b) {
        const geo = new THREE.BoxGeometry(width, 1, width * 0.7);
        geo.translate(0, 0.5, 0);
        const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.22, roughness: 0.35, metalness: 0.15 });
        const mesh = new THREE.Mesh(geo, mat);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(width * 1.02, 0.06, width * 0.72), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: color, emissiveIntensity: 1.4 }));
        this.barsGroup.add(mesh, cap);
        const label = document.createElement('div');
        label.className = 'bar-label';
        const value = document.createElement('div');
        value.className = 'bar-value';
        this.labels.append(label, value);
        b = { mesh, cap, target: 0, current: 0.02, lastCount: 0, label, value, color, x: 0, dim: false, correct: false };
        this.bars.set(d.id, b);
      }
      b.x = (i - (n - 1) / 2) * gap;
      b.mesh.position.x = b.cap.position.x = b.x;
      b.target = 0.05 + (d.count / max) * 4.2;
      b.label.textContent = d.label; // textContent: user-authored labels are never parsed as HTML
      b.value.textContent = `${d.pct}%`;
      b.value.title = `${d.count} votes`;
      b.correct = !!d.correct;
      b.dim = revealed && !d.correct;
      const c = b.correct ? this.palette[1]! : b.dim ? new THREE.Color(css('--muted', '#8FA9B0')) : color;
      b.mesh.material.color.copy(c);
      b.mesh.material.emissive.copy(c);
      b.cap.material.emissive.copy(c);
      b.label.classList.toggle('is-correct', b.correct);
      b.label.classList.toggle('is-dim', b.dim);
      if (d.count > b.lastCount) this.emitBurst(b.x, b.current, 0, Math.min(30, 6 + (d.count - b.lastCount) * 4), c);
      b.lastCount = d.count;
    });
  }

  private removeBar(id: string, b: BarObj) {
    this.barsGroup.remove(b.mesh, b.cap);
    b.mesh.geometry.dispose();
    b.mesh.material.dispose();
    b.cap.geometry.dispose();
    b.cap.material.dispose();
    b.label.remove();
    b.value.remove();
    this.bars.delete(id);
  }

  private clearBars() {
    for (const [id, b] of this.bars) this.removeBar(id, b);
  }

  /* ---------------------------- rating meter ---------------------------- */

  private buildGauge(max: number) {
    this.clearGauge();
    const R = 2.9;
    const segs: THREE.Mesh<THREE.RingGeometry, THREE.MeshStandardMaterial>[] = [];
    const span = Math.PI / max;
    const warm = this.palette[4]!;
    const mid = this.palette[2]!;
    const cool = this.palette[1]!;
    for (let i = 0; i < max; i++) {
      const t = max === 1 ? 1 : i / (max - 1);
      const color = t < 0.5 ? warm.clone().lerp(mid, t * 2) : mid.clone().lerp(cool, (t - 0.5) * 2);
      // Segment i covers the arc from left (value 1) to right (value max).
      const start = Math.PI - (i + 1) * span + 0.025;
      const geo = new THREE.RingGeometry(R - 0.55, R, 48, 1, start, span - 0.05);
      const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, side: THREE.DoubleSide, roughness: 0.4 });
      const seg = new THREE.Mesh(geo, mat);
      segs.push(seg);
      this.gaugeGroup.add(seg);
    }
    // Needle pivots at the hub; built pointing straight up (+Y).
    const needle = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.ConeGeometry(0.11, R - 0.25, 24), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: this.palette[0], emissiveIntensity: 0.9 }));
    blade.position.y = (R - 0.25) / 2;
    const hub = new THREE.Mesh(new THREE.SphereGeometry(0.28, 32, 16), new THREE.MeshStandardMaterial({ color: this.palette[0], emissive: this.palette[0], emissiveIntensity: 0.5, metalness: 0.4, roughness: 0.3 }));
    needle.add(blade, hub);
    needle.position.z = 0.05;
    this.gaugeGroup.add(needle);
    this.gaugeGroup.position.set(0, 0.6, 0);
    const readout = document.createElement('div');
    readout.className = 'gauge-readout';
    this.labels.append(readout);
    this.gauge = { segs, needle, angle: Math.PI / 2, vel: 0, target: Math.PI / 2, lift: segs.map(() => 0), max, readout };
  }

  private updateGauge(avg: number, max: number, dist: number[], count: number) {
    if (!this.gauge || this.gauge.max !== max) this.buildGauge(max);
    const g = this.gauge!;
    const frac = count ? (avg - 1) / Math.max(1, max - 1) : 0;
    // angle measured from +X axis; value 1 at the left (PI), value max at the right (0).
    g.target = Math.PI * (1 - frac);
    const peak = Math.max(1, ...dist);
    g.lift = dist.map((d) => d / peak);
    g.readout.textContent = count ? `${avg.toFixed(1)} / ${max}` : `Waiting for ratings`;
    g.readout.dataset.count = `${count} ${count === 1 ? 'rating' : 'ratings'}`;
    if (count) this.emitBurst(Math.cos(g.target) * 2.6, 0.6 + Math.sin(g.target) * 2.6, 0.2, 10, this.palette[2]!);
  }

  private clearGauge() {
    if (!this.gauge) return;
    this.gaugeGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | undefined;
      mat?.dispose();
    });
    this.gaugeGroup.clear();
    this.gauge.readout.remove();
    this.gauge = null;
  }

  /* ---------------------------- word cloud ---------------------------- */

  private wordTexture(word: string, color: string): { tex: THREE.CanvasTexture; aspect: number } {
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d')!;
    const font = `700 96px ${css('--font-display', 'sans-serif')}`;
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(word).width) + 40;
    c.width = Math.min(2048, w);
    c.height = 140;
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.globalAlpha = 0.55;
    ctx.fillText(word, 20, 72, c.width - 40); // soft glow pass
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
    ctx.fillText(word, 20, 72, c.width - 40); // crisp pass on top
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return { tex, aspect: c.width / c.height };
  }

  private updateWords(data: { word: string; count: number }[]) {
    const keep = new Set(data.map((d) => d.word));
    for (const [w, o] of this.words) {
      if (!keep.has(w)) {
        this.wordsGroup.remove(o.sprite);
        o.tex.dispose();
        o.sprite.material.dispose();
        this.words.delete(w);
      }
    }
    const max = Math.max(1, ...data.map((d) => d.count));
    data.forEach((d, i) => {
      let o = this.words.get(d.word);
      if (!o) {
        const color = '#' + this.palette[i % this.palette.length]!.getHexString();
        const { tex, aspect } = this.wordTexture(d.word, color);
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
        sprite.scale.set(0.01, 0.01, 1);
        this.wordsGroup.add(sprite);
        o = { sprite, tex, aspect, targetPos: new THREE.Vector3(), targetScale: 1, scale: 0.01, phase: Math.random() * Math.PI * 2 };
        this.words.set(d.word, o);
        this.emitBurst(0, 2, 0, 8, this.palette[i % this.palette.length]!);
      }
      // Golden-angle spiral: biggest words in the middle, readable, no overlap-prone sphere backs.
      const r = i === 0 ? 0 : 1.15 * Math.sqrt(i);
      const a = i * 2.39996;
      o.targetPos.set(Math.cos(a) * r * 2.1, 2.1 + Math.sin(a) * r * 0.78, ((i * 37) % 11) / 11 - 0.5);
      o.targetScale = 0.38 + 0.95 * Math.pow(d.count / max, 0.7);
    });
  }

  private clearWords() {
    for (const [, o] of this.words) {
      this.wordsGroup.remove(o.sprite);
      o.tex.dispose();
      o.sprite.material.dispose();
    }
    this.words.clear();
  }

  /* ---------------------------- frame loop ---------------------------- */

  private loop = () => {
    if (this.disposed || document.hidden) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    const ease = this.reduced ? 1 : 1 - Math.pow(0.0015, dt); // frame-rate independent smoothing

    if (!this.reduced) {
      this.root.rotation.y = Math.sin(t * 0.25) * 0.1;
      const p = this.dust.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        let y = p.getY(i) + dt * 0.18;
        if (y > 8) y = -1;
        p.setY(i, y);
      }
      p.needsUpdate = true;
    }

    // Burst particles: simple ballistic motion with fade.
    const bp = this.burst.pts.geometry.getAttribute('position') as THREE.BufferAttribute;
    let alive = false;
    for (let i = 0; i < this.burst.life.length; i++) {
      if (this.burst.life[i]! <= 0) continue;
      alive = true;
      this.burst.life[i]! -= dt * 0.9;
      this.burst.vel[i * 3 + 1]! -= dt * 3.2;
      bp.setXYZ(i, bp.getX(i) + this.burst.vel[i * 3]! * dt, bp.getY(i) + this.burst.vel[i * 3 + 1]! * dt, bp.getZ(i) + this.burst.vel[i * 3 + 2]! * dt);
      if (this.burst.life[i]! <= 0) bp.setXYZ(i, 0, -999, 0);
    }
    if (alive) bp.needsUpdate = true;

    if (this.mode === 'idle') {
      this.idleGroup.children.forEach((m, i) => {
        m.rotation.x = t * (0.3 + i * 0.2);
        m.rotation.y = t * (0.4 - i * 0.15);
      });
    }

    if (this.mode === 'bars') {
      for (const b of this.bars.values()) {
        b.current += (b.target - b.current) * ease;
        b.mesh.scale.y = Math.max(0.02, b.current);
        b.cap.position.y = b.current + 0.03;
        if (b.correct && !this.reduced) b.mesh.material.emissiveIntensity = 0.45 + Math.sin(t * 4) * 0.25;
        else b.mesh.material.emissiveIntensity = b.dim ? 0.05 : 0.22;
      }
    }

    if (this.mode === 'rating' && this.gauge) {
      const g = this.gauge;
      if (this.reduced) g.angle = g.target;
      else {
        // Damped spring gives the needle a satisfying overshoot-and-settle.
        const k = 38;
        const c = 7.5;
        g.vel += (k * (g.target - g.angle) - c * g.vel) * dt;
        g.angle += g.vel * dt;
      }
      g.needle.rotation.z = g.angle - Math.PI / 2;
      g.segs.forEach((s, i) => {
        const lift = g.lift[i] ?? 0;
        s.position.z += (lift * 0.6 - s.position.z) * ease;
        s.material.emissiveIntensity = 0.2 + lift * 0.9;
        const sc = 1 + lift * 0.06;
        s.scale.set(sc, sc, 1);
      });
    }

    if (this.mode === 'words') {
      for (const o of this.words.values()) {
        o.scale += (o.targetScale - o.scale) * ease;
        o.sprite.position.lerp(o.targetPos, ease);
        if (!this.reduced) o.sprite.position.y += Math.sin(t * 0.9 + o.phase) * 0.004;
        o.sprite.scale.set(o.scale * o.aspect * 0.55, o.scale * 0.55, 1);
      }
    }

    this.renderer.render(this.scene, this.camera);
    this.placeLabels();
  };

  private v = new THREE.Vector3();
  private placeLabels() {
    const w = this.host.clientWidth;
    const hgt = this.host.clientHeight;
    const project = (x: number, y: number, z: number) => {
      this.v.set(x, y, z).applyMatrix4(this.root.matrixWorld).project(this.camera);
      return [((this.v.x + 1) / 2) * w, ((1 - this.v.y) / 2) * hgt] as const;
    };
    if (this.mode === 'bars') {
      for (const b of this.bars.values()) {
        const [lx, ly] = project(b.x, -0.15, 0.4);
        const [ax] = project(b.x - this.barGap / 2, -0.15, 0.4);
        const [bx] = project(b.x + this.barGap / 2, -0.15, 0.4);
        b.label.style.width = `${Math.max(60, (bx - ax) * 0.94).toFixed(0)}px`;
        b.label.style.transform = `translate(-50%, 0) translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px)`;
        const [vx, vy] = project(b.x, b.current + 0.15, 0);
        b.value.style.transform = `translate(-50%, -100%) translate(${vx.toFixed(1)}px, ${vy.toFixed(1)}px)`;
      }
    }
    if (this.mode === 'rating' && this.gauge) {
      const [x, y] = project(0, 0.0, 0);
      this.gauge.readout.style.transform = `translate(-50%, 0) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    document.removeEventListener('visibilitychange', this.onVis);
    this.ro.disconnect();
    this.clearBars();
    this.clearGauge();
    this.clearWords();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      (m.material as THREE.Material | undefined)?.dispose?.();
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.remove();
  }
}
