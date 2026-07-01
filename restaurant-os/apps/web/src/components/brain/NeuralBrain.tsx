import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { BrainState, OperationalRiskLevel } from "../../lib/api";

// Cores por nível de risco (o cérebro "sente" a operação).
const RISK_COLOR: Record<OperationalRiskLevel, number> = {
  NORMAL: 0x4ff0c8,
  ATTENTION: 0xf5b301,
  OVERLOAD: 0xff7a45,
  CRITICAL: 0xff3b5c,
};

// Posições 3D dos estágios (arranjo cerebral) + topologia das sinapses.
const NODE_POS: Record<string, [number, number, number]> = {
  cozinha: [0, 1.5, 0.1],
  prontos: [1.6, 0.9, 0.35],
  pedidos: [-1.5, 0.7, 0.45],
  mesas: [0, 0.05, 1.05],
  contas: [-1.15, -1.15, 0.25],
  caixa: [1.25, -1.05, 0.15],
};
const SYNAPSES: Array<[string, string]> = [
  ["mesas", "pedidos"],
  ["pedidos", "cozinha"],
  ["cozinha", "prontos"],
  ["prontos", "mesas"],
  ["mesas", "contas"],
  ["contas", "caixa"],
];
const MAX_PARTICLES = 12;

interface NodeObj {
  id: string;
  core: THREE.Mesh;
  halo: THREE.Sprite;
  base: THREE.Vector3;
  targetScale: number;
  scale: number;
}
interface SynapseObj {
  from: THREE.Vector3;
  to: THREE.Vector3;
  points: THREE.Points;
  offsets: number[];
  active: number; // partículas ativas (por intensidade)
}

function makeGlowTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.55)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

/**
 * Cérebro operacional em WebGL (three.js): nuvem de neurônios + estágios como
 * nós luminosos + sinapses com pulsos de eventos viajando. Cor = risco.
 * Data-driven via ref (não reconstrói a cena a cada poll).
 */
export function NeuralBrain({ state }: { state: BrainState | null }) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<BrainState | null>(state);
  stateRef.current = state;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 100);
    camera.position.set(0, 0, 6.2);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    mount.appendChild(renderer.domElement);

    const brain = new THREE.Group();
    scene.add(brain);

    const glowTex = makeGlowTexture();

    // ── Nuvem de neurônios (massa do cérebro): dois lobos elipsoidais ──
    const NEURONS = 2200;
    const positions = new Float32Array(NEURONS * 3);
    for (let i = 0; i < NEURONS; i++) {
      const lobe = i % 2 === 0 ? -1 : 1;
      const u = Math.random();
      const v = Math.random();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r = Math.cbrt(Math.random());
      positions[i * 3] = lobe * 0.9 + Math.sin(phi) * Math.cos(theta) * 1.35 * r;
      positions[i * 3 + 1] = Math.cos(phi) * 1.7 * r;
      positions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * 1.2 * r;
    }
    const neuronGeo = new THREE.BufferGeometry();
    neuronGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const neuronMat = new THREE.PointsMaterial({
      color: 0x5566ff,
      size: 0.035,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const neurons = new THREE.Points(neuronGeo, neuronMat);
    brain.add(neurons);

    // ── Nós (estágios) ──
    const nodes: NodeObj[] = [];
    for (const [id, pos] of Object.entries(NODE_POS)) {
      const base = new THREE.Vector3(...pos);
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(0.13, 24, 24),
        new THREE.MeshBasicMaterial({ color: 0xffffff }),
      );
      core.position.copy(base);
      brain.add(core);

      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: 0x4ff0c8,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      halo.position.copy(base);
      halo.scale.setScalar(0.9);
      brain.add(halo);

      nodes.push({ id, core, halo, base, targetScale: 1, scale: 1 });
    }

    // ── Sinapses (linhas + partículas de fluxo) ──
    const synapses: SynapseObj[] = [];
    for (const [a, b] of SYNAPSES) {
      const from = new THREE.Vector3(...NODE_POS[a]);
      const to = new THREE.Vector3(...NODE_POS[b]);

      const lineGeo = new THREE.BufferGeometry().setFromPoints([from, to]);
      const line = new THREE.Line(
        lineGeo,
        new THREE.LineBasicMaterial({
          color: 0x2b3566,
          transparent: true,
          opacity: 0.55,
        }),
      );
      brain.add(line);

      const pPos = new Float32Array(MAX_PARTICLES * 3);
      for (let i = 0; i < MAX_PARTICLES; i++) pPos[i * 3 + 1] = 999; // parqueados
      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
      const pMat = new THREE.PointsMaterial({
        map: glowTex,
        color: 0x4ff0c8,
        size: 0.16,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const points = new THREE.Points(pGeo, pMat);
      brain.add(points);

      synapses.push({
        from,
        to,
        points,
        offsets: Array.from({ length: MAX_PARTICLES }, () => Math.random()),
        active: 0,
      });
    }

    // ── Resize ──
    const resize = () => {
      const w = mount.clientWidth || 640;
      const h = mount.clientHeight || 460;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    // ── Loop ──
    let raf = 0;
    const clock = new THREE.Clock();

    const applyState = () => {
      const s = stateRef.current;
      const risk = (s?.riskLevel ?? "NORMAL") as OperationalRiskLevel;
      const color = new THREE.Color(RISK_COLOR[risk] ?? RISK_COLOR.NORMAL);
      const countById = new Map((s?.stages ?? []).map((x) => [x.id, x.count]));

      for (const node of nodes) {
        const c = countById.get(node.id) ?? 0;
        node.targetScale = 1 + Math.min(2.2, c * 0.32);
        (node.halo.material as THREE.SpriteMaterial).color.copy(color);
      }
      const flow = new Map(
        (s?.flow ?? []).map((e) => [`${e.from}->${e.to}`, e.intensity]),
      );
      SYNAPSES.forEach(([a, b], i) => {
        const inten = flow.get(`${a}->${b}`) ?? flow.get(`${b}->${a}`) ?? 0;
        synapses[i].active = Math.min(MAX_PARTICLES, Math.round(inten));
        (synapses[i].points.material as THREE.PointsMaterial).color.copy(color);
      });
    };
    let lastApply = 0;

    const render = () => {
      const dt = clock.getDelta();
      const t = clock.elapsedTime;
      if (t - lastApply > 0.4) {
        applyState();
        lastApply = t;
      }

      brain.rotation.y += dt * 0.14;
      brain.rotation.x = Math.sin(t * 0.25) * 0.12;

      const pulse = stateRef.current?.pulse ?? 0;
      const breathe = 1 + Math.sin(t * 1.6) * (0.01 + Math.min(0.05, pulse * 0.004));
      brain.scale.setScalar(breathe);
      neuronMat.opacity = 0.4 + Math.sin(t * 2) * 0.08;

      for (const node of nodes) {
        node.scale += (node.targetScale - node.scale) * Math.min(1, dt * 4);
        node.core.scale.setScalar(node.scale);
        node.halo.scale.setScalar(0.7 * node.scale + 0.25 * Math.sin(t * 3 + node.base.x));
      }

      for (const syn of synapses) {
        const arr = syn.points.geometry.getAttribute("position") as THREE.BufferAttribute;
        for (let i = 0; i < MAX_PARTICLES; i++) {
          if (i < syn.active) {
            syn.offsets[i] = (syn.offsets[i] + dt * 0.35) % 1;
            const p = syn.offsets[i];
            arr.setXYZ(
              i,
              syn.from.x + (syn.to.x - syn.from.x) * p,
              syn.from.y + (syn.to.y - syn.from.y) * p,
              syn.from.z + (syn.to.z - syn.from.z) * p,
            );
          } else {
            arr.setXYZ(i, 0, 999, 0);
          }
        }
        arr.needsUpdate = true;
      }

      renderer.render(scene, camera);
      raf = requestAnimationFrame(render);
    };
    applyState();
    render();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.dispose();
      glowTex.dispose();
      neuronGeo.dispose();
      neuronMat.dispose();
      scene.traverse((obj) => {
        const anyObj = obj as THREE.Mesh;
        anyObj.geometry?.dispose?.();
        const mat = anyObj.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose?.();
      });
      if (renderer.domElement.parentNode === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, []);

  return <div ref={mountRef} className="neural-brain-canvas" />;
}
