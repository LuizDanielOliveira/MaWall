import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { BrainCircuit, Sparkles, X } from "lucide-react";
import type { Edge, Hub, HubTone, ImmersiveOrb, Region } from "./immersive-data";
import type { AgentStatus } from "../../lib/api";

const TONE_COLOR: Record<HubTone, string> = {
  danger: "#ff7368",
  warn: "#ffcf72",
  ok: "#5fe6a6",
  neutral: "#8fb0ff",
  bar: "#b79cff",
};

/** Cor 3D de cada agente da Sinapse (hex — CSS var não vale no WebGL). */
const AGENT_HEX: Record<string, string> = {
  info: "#5aa9d6",
  violet: "#b79cff",
  cyan: "#6fd8e6",
  accent: "#8f9dff",
  amber: "#ffcf72",
  success: "#5fe6a6",
};

/** Para onde cada agente projeta seu "nervo" (região que ele observa/age). */
const AGENT_REGION: Record<string, string | null> = {
  sentinela: "salao",
  cronista: null, // alimenta o próprio núcleo (memória)
  oraculo: "previsao",
  estrategista: "cozinha",
  piloto: "caixa",
  auditor: "salao",
};

type HubNode = { hub: Hub; pos: THREE.Vector3 };

type LabelHandle = {
  el: HTMLDivElement;
  node: HubNode;
  dot: HTMLElement;
  nm: HTMLElement;
  mt: HTMLElement;
  bar: HTMLElement;
};

type RegionLabelHandle = { el: HTMLDivElement; pos: THREE.Vector3 };

function glowTexture(): THREE.Texture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d")!;
  const rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  rg.addColorStop(0, "rgba(255,255,255,1)");
  rg.addColorStop(0.3, "rgba(220,236,255,.85)");
  rg.addColorStop(0.55, "rgba(150,180,255,.35)");
  rg.addColorStop(1, "rgba(150,180,255,0)");
  g.fillStyle = rg;
  g.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

const jit = () => (Math.random() - 0.5) * 0.5;

export type BrainMemory = {
  size: number;
  decisions: number;
  feedbacks: number;
  acceptanceRate: number | null;
  /** Fase 8-B: % das recomendações resolvidas no mundo real (sem clique). */
  resolutionRate: number | null;
  avgResolutionMin: number | null;
  /** Fase 8-A: permanência mediana aprendida da casa (min). */
  stayMedianMin: number | null;
};

export function CerebroImersivo({
  regions,
  hubs,
  edges,
  orbs,
  thoughts,
  memory,
  agents,
  onExit,
}: {
  regions: Region[];
  hubs: Hub[];
  edges: Edge[];
  orbs: ImmersiveOrb[];
  thoughts: string[];
  memory: BrainMemory | null;
  agents: AgentStatus[];
  onExit: () => void;
}) {
  const [chipsVisible, setChipsVisible] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const starsRef = useRef<HTMLCanvasElement | null>(null);
  const brainRef = useRef<HTMLCanvasElement | null>(null);
  const labelsRef = useRef<HTMLDivElement | null>(null);
  const flashRef = useRef<HTMLDivElement | null>(null);
  const thoughtRef = useRef<HTMLSpanElement | null>(null);

  // Dados vivos: refs (não disparam nem esperam re-render da cena 3D).
  const hubsRef = useRef<Hub[]>(hubs);
  const edgesRef = useRef<Edge[]>(edges);
  const memoryRef = useRef<BrainMemory | null>(memory);
  const agentsRef = useRef<AgentStatus[]>(agents);
  hubsRef.current = hubs;
  edgesRef.current = edges;
  memoryRef.current = memory;
  agentsRef.current = agents;

  const enterRef = useRef<() => void>(() => {});
  const starsWarpRef = useRef<() => void>(() => {});
  const focusRegionRef = useRef<(i: number) => void>(() => {});

  // Entra automaticamente ao montar: o "de fora" já é o painel claro
  // (BrainDashboard); este componente É o "de dentro".
  useEffect(() => {
    enterRef.current();
    starsWarpRef.current();
    const timer = window.setTimeout(() => setChipsVisible(true), 1300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Typewriter do console de raciocínio, sobre pensamentos reais ----
  useEffect(() => {
    if (!thoughts.length) return;
    let ti = 0;
    let ci = 0;
    let phase: "typing" | "hold" | "clear" = "typing";
    let hold = 0;
    const timer = window.setInterval(() => {
      const el = thoughtRef.current;
      if (!el) return;
      const text = thoughts[ti % thoughts.length];
      if (phase === "typing") {
        ci++;
        el.textContent = text.slice(0, ci);
        if (ci >= text.length) {
          phase = "hold";
          hold = 0;
        }
      } else if (phase === "hold") {
        hold++;
        if (hold > 55) phase = "clear";
      } else {
        ci -= 4;
        if (ci <= 0) {
          ci = 0;
          ti = (ti + 1) % thoughts.length;
          phase = "typing";
        }
        el.textContent = text.slice(0, Math.max(0, ci));
      }
    }, 40);
    return () => window.clearInterval(timer);
  }, [thoughts]);

  // ---- Estrelas de fundo (canvas 2D) + efeito de warp ----
  useEffect(() => {
    const canvas = starsRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
    };
    resize();
    window.addEventListener("resize", resize);

    const palette = ["#ffffff", "#cfe4ff", "#bcd0ff", "#e9f3ff", "#a9c6ff"];
    const stars = Array.from({ length: 260 }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      z: Math.random() * 0.8 + 0.2,
      r: Math.random() * 1.6 + 0.4,
      tw: Math.random() * 6.28,
      sp: Math.random() * 2 + 0.5,
      c: palette[i % palette.length],
      vx: (Math.random() - 0.5) * 0.006,
      vy: (Math.random() - 0.5) * 0.006,
    }));
    const streaks: Array<{ a: number; d: number; v: number; len: number }> = [];

    let mounted = true;
    let raf = 0;
    let warping = false;
    let warpStart = 0;
    starsWarpRef.current = () => {
      warping = true;
      warpStart = performance.now();
    };

    const t0 = performance.now();
    const loop = () => {
      if (!mounted) return;
      const t = (performance.now() - t0) / 1000;
      const W = canvas.width;
      const H = canvas.height;
      ctx.clearRect(0, 0, W, H);

      if (warping) {
        const p = Math.min(1, (performance.now() - warpStart) / 1500);
        if (streaks.length < 220) {
          for (let k = 0; k < 12; k++) {
            streaks.push({ a: Math.random() * 6.28, d: Math.random() * 0.15, v: 0.006 + Math.random() * 0.02, len: 0 });
          }
        }
        ctx.lineCap = "round";
        const cx = W / 2;
        const cy = H / 2;
        for (const s of streaks) {
          s.d += s.v * (1 + p * 6);
          s.len = Math.min(0.5, s.len + 0.02);
          const r1 = s.d * Math.max(W, H);
          const r2 = (s.d + s.len) * Math.max(W, H);
          ctx.strokeStyle = `rgba(200,224,255,${0.15 + p * 0.5})`;
          ctx.lineWidth = (1 + p * 2.2) * dpr;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(s.a) * r1, cy + Math.sin(s.a) * r1);
          ctx.lineTo(cx + Math.cos(s.a) * r2, cy + Math.sin(s.a) * r2);
          ctx.stroke();
        }
        for (let i = streaks.length - 1; i >= 0; i--) if (streaks[i].d > 0.8) streaks.splice(i, 1);
        if (flashRef.current) flashRef.current.style.opacity = (Math.sin(Math.min(1, p / 0.9) * Math.PI) * 0.85).toFixed(3);
        if (p >= 1) {
          warping = false;
          streaks.length = 0;
          if (flashRef.current) flashRef.current.style.opacity = "0";
        }
        raf = requestAnimationFrame(loop);
        return;
      }

      for (const s of stars) {
        s.x += (s.vx * s.z * 0.4) / (W / 1000 || 1);
        s.y += (s.vy * s.z * 0.4) / (H / 1000 || 1);
        if (s.x < 0) s.x += 1;
        if (s.x > 1) s.x -= 1;
        if (s.y < 0) s.y += 1;
        if (s.y > 1) s.y -= 1;
        const a = 0.4 + 0.55 * Math.sin(s.tw + t * s.sp);
        ctx.globalAlpha = Math.max(0.05, a) * s.z;
        ctx.fillStyle = s.c;
        ctx.beginPath();
        ctx.arc(s.x * W, s.y * H, s.r * s.z * dpr, 0, 6.28);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(loop);
    };
    loop();

    return () => {
      mounted = false;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, []);

  // ---- Universo 3D (WebGL) ----
  useEffect(() => {
    const canvas = brainRef.current;
    const labelsHost = labelsRef.current;
    if (!canvas || !labelsHost) return;

    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(window.innerWidth, window.innerHeight, false);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x05080f, 0.13);
    const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.05, 100);
    const sprite = glowTexture();

    // Poeira ambiente do universo.
    const N = 5200;
    const apos = new Float32Array(N * 3);
    const acol = new Float32Array(N * 3);
    const cyan = new THREE.Color(0x9fc4ff);
    const white = new THREE.Color(0xffffff);
    const indigo = new THREE.Color(0x8f9dff);
    for (let i = 0; i < N; i++) {
      const u = Math.random();
      const v = Math.random();
      const th = 2 * Math.PI * u;
      const ph = Math.acos(2 * v - 1);
      const rr = 2.4 * Math.pow(Math.random(), 0.5) + 0.3;
      apos[i * 3] = Math.sin(ph) * Math.cos(th) * rr;
      apos[i * 3 + 1] = Math.sin(ph) * Math.sin(th) * rr * 0.8;
      apos[i * 3 + 2] = Math.cos(ph) * rr;
      const pick = Math.random();
      const cc = (pick < 0.5 ? white : pick < 0.8 ? cyan : indigo).clone().multiplyScalar(0.55 + Math.random() * 0.45);
      acol[i * 3] = cc.r;
      acol[i * 3 + 1] = cc.g;
      acol[i * 3 + 2] = cc.b;
    }
    const ageo = new THREE.BufferGeometry();
    ageo.setAttribute("position", new THREE.BufferAttribute(apos, 3));
    ageo.setAttribute("color", new THREE.BufferAttribute(acol, 3));
    const ambGroup = new THREE.Group();
    ambGroup.add(
      new THREE.Points(
        ageo,
        new THREE.PointsMaterial({ size: 0.028, map: sprite, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, opacity: 0.9 }),
      ),
    );
    ambGroup.add(
      new THREE.Points(
        ageo,
        new THREE.PointsMaterial({ size: 0.08, map: sprite, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, opacity: 0.08 }),
      ),
    );
    scene.add(ambGroup);

    // Ilhas-região: glow suave + rótulo.
    const regions3D = regions.map((r) => ({ ...r, pos: new THREE.Vector3(...r.center) }));
    const rpos = new Float32Array(regions3D.length * 3);
    const rcol = new Float32Array(regions3D.length * 3);
    regions3D.forEach((r, i) => {
      rpos[i * 3] = r.pos.x;
      rpos[i * 3 + 1] = r.pos.y;
      rpos[i * 3 + 2] = r.pos.z;
      const c = new THREE.Color(r.color);
      rcol[i * 3] = c.r;
      rcol[i * 3 + 1] = c.g;
      rcol[i * 3 + 2] = c.b;
    });
    const rgeo = new THREE.BufferGeometry();
    rgeo.setAttribute("position", new THREE.BufferAttribute(rpos, 3));
    rgeo.setAttribute("color", new THREE.BufferAttribute(rcol, 3));
    scene.add(
      new THREE.Points(
        rgeo,
        new THREE.PointsMaterial({ size: 1.05, map: sprite, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, opacity: 0.14 }),
      ),
    );

    // ---- Núcleo de MEMÓRIA: para onde os dados vão depois de usados. ----
    // Cresce com o conhecimento real (decisões + vereditos) e pulsa a cada
    // ingestão. É o "aprendizado" visível: neurônios → núcleo → memória.
    const memCenter = new THREE.Vector3(0, 0, 0);
    const makeMemSprite = (color: number, opacity: number) => {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: sprite, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity }),
      );
      scene.add(s);
      return s;
    };
    const memCore = makeMemSprite(0xf2f7ff, 0.95);
    const memMid = makeMemSprite(0x9fc4ff, 0.4);
    const memOuter = makeMemSprite(0x8f9dff, 0.16);
    let memPulse = 0;
    const memBaseScale = () => {
      const size = memoryRef.current?.size ?? 0;
      return 0.34 + Math.min(0.85, Math.log10(1 + size) * 0.3);
    };

    // Pacotes de ingestão: cada dado usado viaja do seu hub até o núcleo.
    const ING = 120;
    const ingestion = Array.from({ length: ING }, () => ({ h: 0, t: Math.random(), sp: 0.003 + Math.random() * 0.007 }));
    const ipos = new Float32Array(ING * 3);
    const icol = new Float32Array(ING * 3);
    const igeo = new THREE.BufferGeometry();
    igeo.setAttribute("position", new THREE.BufferAttribute(ipos, 3));
    igeo.setAttribute("color", new THREE.BufferAttribute(icol, 3));
    scene.add(
      new THREE.Points(
        igeo,
        new THREE.PointsMaterial({ size: 0.06, map: sprite, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, opacity: 0.9 }),
      ),
    );
    const whiteColor = new THREE.Color(0xffffff);

    // ---- AGENTES da Sinapse: 6 entidades vivas orbitando o núcleo. Cada uma
    // é um serviço real; o estado (alert/working/idle) vem do backend e muda
    // o brilho, a velocidade da órbita e a intensidade do nervo até o núcleo.
    type AgentEntity = {
      key: string;
      core: THREE.Sprite;
      halo: THREE.Sprite;
      labelEl: HTMLDivElement;
      angle: number;
      color: THREE.Color;
      pos: THREE.Vector3;
      region: THREE.Vector3 | null;
      state: AgentStatus["state"];
    };
    const AGENT_ORBIT_R = 1.05;
    const agentEntities: AgentEntity[] = [];

    const orbitRing = new THREE.Mesh(
      new THREE.TorusGeometry(AGENT_ORBIT_R, 0.004, 8, 120),
      new THREE.MeshBasicMaterial({ color: 0x8f9dff, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    orbitRing.rotation.x = Math.PI / 2.35;
    scene.add(orbitRing);

    const buildAgents = () => {
      for (const a of agentEntities) {
        scene.remove(a.core, a.halo);
        a.labelEl.remove();
      }
      agentEntities.length = 0;
      const list = agentsRef.current;
      list.forEach((agent, i) => {
        const hex = AGENT_HEX[agent.tone] ?? "#8f9dff";
        const color = new THREE.Color(hex);
        const core = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: sprite, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.95 }),
        );
        const halo = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: sprite, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.3 }),
        );
        scene.add(core, halo);
        const el = document.createElement("div");
        el.className = `bi-agent-lbl state-${agent.state}`;
        el.style.color = hex;
        el.style.setProperty("--agent", hex);
        el.innerHTML = `<b></b><span class="bi-agent-nm"></span><span class="bi-agent-rl"></span>`;
        labelsHost.appendChild(el);
        el.querySelector<HTMLElement>(".bi-agent-nm")!.textContent = agent.name;
        el.querySelector<HTMLElement>(".bi-agent-rl")!.textContent = `${agent.role} · ${agent.metric}`;
        const regionKey = AGENT_REGION[agent.key] ?? null;
        const regionPos = regionKey ? regions3D.find((r) => r.key === regionKey)?.pos ?? null : null;
        agentEntities.push({
          key: agent.key,
          core,
          halo,
          labelEl: el,
          angle: (i / Math.max(1, list.length)) * Math.PI * 2,
          color,
          pos: new THREE.Vector3(),
          region: regionPos ? regionPos.clone() : null,
          state: agent.state,
        });
      });
    };
    buildAgents();
    const agentSig = () => agentsRef.current.map((a) => `${a.key}:${a.state}:${a.metric}`).join("|");
    let lastAgentSig = agentSig();

    // ---- Coração: o núcleo bate num ritmo; a cada batida um anel de pulso
    // expande pelo organismo (o batimento visível) e acelera o sangue.
    const HEART_PERIOD = 1.5;
    let lastBeat = -HEART_PERIOD;
    let beatPulse = 0;
    const RINGS = 3;
    const ringMeshes = Array.from({ length: RINGS }, () => {
      const m = new THREE.Mesh(
        new THREE.RingGeometry(0.9, 0.94, 72),
        new THREE.MeshBasicMaterial({ color: 0xbfd4ff, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      m.rotation.x = Math.PI / 2.35;
      scene.add(m);
      return m;
    });
    const ringState = ringMeshes.map(() => ({ t: 1 }));
    let nextRing = 0;

    // ---- Nervos: fluxo agente → núcleo (o agente alimentando a memória).
    const NERVE = 96;
    const nerve = Array.from({ length: NERVE }, () => ({ a: 0, t: Math.random(), sp: 0.012 + Math.random() * 0.02 }));
    const nvpos = new Float32Array(NERVE * 3);
    const nvcol = new Float32Array(NERVE * 3);
    const nvgeo = new THREE.BufferGeometry();
    nvgeo.setAttribute("position", new THREE.BufferAttribute(nvpos, 3));
    nvgeo.setAttribute("color", new THREE.BufferAttribute(nvcol, 3));
    scene.add(
      new THREE.Points(
        nvgeo,
        new THREE.PointsMaterial({ size: 0.075, map: sprite, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, opacity: 0.95 }),
      ),
    );

    // Rótulo da memória (HTML projetado, atualizado com dados reais).
    const memLabel = document.createElement("div");
    memLabel.className = "bi-mem-lbl";
    labelsHost.appendChild(memLabel);
    const memLabelPos = new THREE.Vector3(0, -0.62, 0);
    const updateMemLabel = () => {
      const mem = memoryRef.current;
      if (!mem) {
        memLabel.textContent = "MEMÓRIA VIVA";
        return;
      }
      const acc = mem.acceptanceRate != null ? ` · ${Math.round(mem.acceptanceRate * 100)}% aceitação` : "";
      const resolution =
        mem.resolutionRate != null
          ? `<span>${Math.round(mem.resolutionRate * 100)}% resolvidas no mundo real${mem.avgResolutionMin ? ` em ~${mem.avgResolutionMin}min` : ""} · sem clique humano</span>`
          : "";
      const pattern =
        mem.stayMedianMin != null
          ? `<span>normal da casa: permanência mediana de ${mem.stayMedianMin}min</span>`
          : "";
      memLabel.innerHTML = `MEMÓRIA VIVA<span>${mem.size.toLocaleString("pt-BR")} registros (${mem.decisions.toLocaleString("pt-BR")} decisões · ${mem.feedbacks.toLocaleString("pt-BR")} vereditos)${acc}</span>${resolution}${pattern}`;
    };
    updateMemLabel();

    // Hubs: posição fixa por id (jitter estável dentro da região).
    const jitterById = new Map<string, THREE.Vector3>();
    function nodeFor(hub: Hub): HubNode {
      const region = regions3D.find((r) => r.key === hub.region) ?? regions3D[0];
      let offset = jitterById.get(hub.id);
      if (!offset) {
        offset = new THREE.Vector3(jit(), jit() * 0.7, jit());
        jitterById.set(hub.id, offset);
      }
      return { hub, pos: region.pos.clone().add(offset) };
    }

    let nodes: HubNode[] = hubsRef.current.map(nodeFor);
    const MAX_HUBS = 64;
    const hpos = new Float32Array(MAX_HUBS * 3);
    const hcol = new Float32Array(MAX_HUBS * 3);
    const hgeo = new THREE.BufferGeometry();
    hgeo.setAttribute("position", new THREE.BufferAttribute(hpos, 3));
    hgeo.setAttribute("color", new THREE.BufferAttribute(hcol, 3));
    const hubPoints = new THREE.Points(
      hgeo,
      new THREE.PointsMaterial({ size: 0.17, map: sprite, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, opacity: 1 }),
    );
    const hubHalo = new THREE.Points(
      hgeo,
      new THREE.PointsMaterial({ size: 0.36, map: sprite, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, opacity: 0.26 }),
    );
    scene.add(hubPoints, hubHalo);

    // Arestas + pacotes de eventos fluindo entre hubs.
    const MAX_EDGES = 96;
    const lpos = new Float32Array(MAX_EDGES * 6);
    const lcol = new Float32Array(MAX_EDGES * 6);
    const lgeo = new THREE.BufferGeometry();
    lgeo.setAttribute("position", new THREE.BufferAttribute(lpos, 3));
    lgeo.setAttribute("color", new THREE.BufferAttribute(lcol, 3));
    const lines = new THREE.LineSegments(
      lgeo,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    scene.add(lines);

    const P = 240;
    const packets = Array.from({ length: P }, () => ({ e: 0, t: Math.random(), sp: 0.004 + Math.random() * 0.012 }));
    const ppos = new Float32Array(P * 3);
    const pcol = new Float32Array(P * 3);
    const pgeo = new THREE.BufferGeometry();
    pgeo.setAttribute("position", new THREE.BufferAttribute(ppos, 3));
    pgeo.setAttribute("color", new THREE.BufferAttribute(pcol, 3));
    scene.add(
      new THREE.Points(
        pgeo,
        new THREE.PointsMaterial({ size: 0.085, map: sprite, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, opacity: 1 }),
      ),
    );

    // Rótulos HTML projetados por frame.
    const regionLabels: RegionLabelHandle[] = regions3D.map((r) => {
      const el = document.createElement("div");
      el.className = "bi-rlbl";
      el.textContent = r.name;
      labelsHost.appendChild(el);
      return { el, pos: r.pos };
    });

    let labels: LabelHandle[] = [];
    function rebuildLabels() {
      labelsHost!.querySelectorAll(".bi-lbl").forEach((el) => el.remove());
      labels = nodes.map(({ hub, pos }) => {
        const el = document.createElement("div");
        el.className = "bi-lbl";
        const col = TONE_COLOR[hub.tone];
        el.style.color = col;
        el.style.borderColor = `${col}55`;
        el.innerHTML = `<b style="background:${col};box-shadow:0 0 8px ${col}"></b><span class="bi-lbl-nm"></span><span class="bi-lbl-mt" style="color:#8ea0b2;font-size:10px"></span><i class="bi-lbl-bar"></i>`;
        labelsHost!.appendChild(el);
        const nm = el.querySelector<HTMLElement>(".bi-lbl-nm")!;
        const mt = el.querySelector<HTMLElement>(".bi-lbl-mt")!;
        const bar = el.querySelector<HTMLElement>(".bi-lbl-bar")!;
        const dot = el.querySelector<HTMLElement>("b")!;
        nm.textContent = hub.name;
        mt.textContent = `· ${hub.message}`;
        bar.style.width = `${Math.round(hub.progress * 100)}%`;
        return { el, node: { hub, pos }, dot, nm, mt, bar };
      });
    }
    rebuildLabels();

    // Controles de órbita (arrastar + scroll) + foco por região.
    let az = 0.6;
    let pol = 1.2;
    let rad = 6.4;
    let targetRad = 6.4;
    let azVel = 0;
    let polVel = 0;
    let dragging = false;
    let lx = 0;
    let ly = 0;
    const target = new THREE.Vector3(0, 0, 0);
    const targetGoal = new THREE.Vector3(0, 0, 0);
    let pendingFocus: number | null = null;
    let warp = false;
    let warpStart = 0;
    let warpFromRad = rad;

    focusRegionRef.current = (i: number) => {
      pendingFocus = i;
    };
    enterRef.current = () => {
      warp = true;
      warpStart = performance.now();
      warpFromRad = rad;
      targetRad = 1.75;
    };

    const onDown = (e: PointerEvent) => {
      dragging = true;
      lx = e.clientX;
      ly = e.clientY;
      if (rootRef.current) rootRef.current.style.cursor = "grabbing";
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      azVel = -(e.clientX - lx) * 0.005;
      polVel = -(e.clientY - ly) * 0.005;
      lx = e.clientX;
      ly = e.clientY;
    };
    const onUp = () => {
      dragging = false;
      if (rootRef.current) rootRef.current.style.cursor = "grab";
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      targetRad = Math.max(0.6, Math.min(7.5, targetRad * (1 + e.deltaY * 0.0011)));
    };
    canvas.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    const resize = () => {
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", resize);

    let mounted = true;
    let raf = 0;
    let lastT = performance.now();
    let lastSync = 0;
    const tmp = new THREE.Vector3();

    const syncFromData = () => {
      nodes = hubsRef.current.map(nodeFor);
      const idIndex = new Map(nodes.map((n, i) => [n.hub.id, i]));
      nodes.forEach((n, i) => {
        if (i >= MAX_HUBS) return;
        hpos[i * 3] = n.pos.x;
        hpos[i * 3 + 1] = n.pos.y;
        hpos[i * 3 + 2] = n.pos.z;
        const c = new THREE.Color(TONE_COLOR[n.hub.tone]);
        hcol[i * 3] = c.r;
        hcol[i * 3 + 1] = c.g;
        hcol[i * 3 + 2] = c.b;
      });
      hgeo.setDrawRange(0, Math.min(nodes.length, MAX_HUBS));
      hgeo.attributes.position.needsUpdate = true;
      hgeo.attributes.color.needsUpdate = true;

      const validEdges = edgesRef.current
        .map((e) => [idIndex.get(e.from), idIndex.get(e.to)] as const)
        .filter((pair): pair is [number, number] => pair[0] != null && pair[1] != null)
        .slice(0, MAX_EDGES);
      validEdges.forEach(([a, b], i) => {
        const pa = nodes[a].pos;
        const pb = nodes[b].pos;
        lpos[i * 6] = pa.x;
        lpos[i * 6 + 1] = pa.y;
        lpos[i * 6 + 2] = pa.z;
        lpos[i * 6 + 3] = pb.x;
        lpos[i * 6 + 4] = pb.y;
        lpos[i * 6 + 5] = pb.z;
        for (let s = 0; s < 2; s++) {
          lcol[i * 6 + s * 3] = 0.5;
          lcol[i * 6 + s * 3 + 1] = 0.62;
          lcol[i * 6 + s * 3 + 2] = 0.85;
        }
      });
      lgeo.setDrawRange(0, validEdges.length * 2);
      lgeo.attributes.position.needsUpdate = true;
      lgeo.attributes.color.needsUpdate = true;

      for (const p of packets) {
        p.e = validEdges.length ? Math.floor(Math.random() * validEdges.length) : 0;
      }

      rebuildLabels();
      updateMemLabel();
      const sig = agentSig();
      if (sig !== lastAgentSig) {
        buildAgents();
        lastAgentSig = sig;
      }
      return validEdges;
    };
    let currentEdges = syncFromData();

    const animate = () => {
      if (!mounted) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastT) / 1000);
      lastT = now;

      if (now - lastSync > 2500) {
        currentEdges = syncFromData();
        lastSync = now;
      }

      if (pendingFocus != null) {
        targetGoal.copy(regions3D[pendingFocus].pos);
        targetRad = 2.2;
        pendingFocus = null;
      }
      target.lerp(targetGoal, 0.05);

      az += azVel;
      pol += polVel;
      azVel *= 0.9;
      polVel *= 0.9;
      if (!dragging) az += 0.0006;
      pol = Math.max(0.3, Math.min(2.85, pol));

      if (warp) {
        const p = Math.min(1, (now - warpStart) / 1500);
        rad = warpFromRad + (1.75 - warpFromRad) * (p * p * (3 - 2 * p));
        camera.fov = 55 + Math.sin(p * Math.PI) * 34;
        camera.updateProjectionMatrix();
        if (p >= 1) warp = false;
      } else {
        rad += (targetRad - rad) * 0.06;
        if (camera.fov !== 55) {
          camera.fov += (55 - camera.fov) * 0.1;
          camera.updateProjectionMatrix();
        }
      }
      const sp = Math.sin(pol);
      camera.position.set(target.x + rad * sp * Math.sin(az), target.y + rad * Math.cos(pol), target.z + rad * sp * Math.cos(az));
      camera.lookAt(target);
      ambGroup.rotation.y += 0.0004;

      // Pacotes viajando pelas arestas reais.
      for (let i = 0; i < packets.length; i++) {
        const pk = packets[i];
        if (!currentEdges.length) continue;
        pk.t += pk.sp;
        if (pk.t >= 1) {
          const [, bIdx] = currentEdges[pk.e];
          const lb = labels[bIdx];
          if (lb) {
            lb.el.style.boxShadow = `0 0 16px ${lb.el.style.color}`;
            window.setTimeout(() => {
              if (lb.el) lb.el.style.boxShadow = "none";
            }, 220);
          }
          pk.t = 0;
          pk.e = Math.floor(Math.random() * currentEdges.length);
          pk.sp = 0.004 + Math.random() * 0.012;
        }
        const [aIdx, bIdx] = currentEdges[pk.e] ?? [0, 0];
        const a = nodes[aIdx]?.pos;
        const b = nodes[bIdx]?.pos;
        if (a && b) {
          ppos[i * 3] = a.x + (b.x - a.x) * pk.t;
          ppos[i * 3 + 1] = a.y + (b.y - a.y) * pk.t;
          ppos[i * 3 + 2] = a.z + (b.z - a.z) * pk.t;
          const c = new THREE.Color(TONE_COLOR[nodes[aIdx].hub.tone]);
          pcol[i * 3] = c.r;
          pcol[i * 3 + 1] = c.g;
          pcol[i * 3 + 2] = c.b;
        }
      }
      pgeo.setDrawRange(0, currentEdges.length ? packets.length : 0);
      pgeo.attributes.position.needsUpdate = true;
      pgeo.attributes.color.needsUpdate = true;

      // Ingestão: dado usado viaja hub → núcleo (aprendizado visível).
      for (let i = 0; i < ingestion.length; i++) {
        const ig = ingestion[i];
        if (!nodes.length) break;
        ig.t += ig.sp;
        if (ig.t >= 1) {
          ig.t = 0;
          ig.h = Math.floor(Math.random() * nodes.length);
          ig.sp = 0.003 + Math.random() * 0.007;
          memPulse = Math.min(1.4, memPulse + 0.28);
        }
        const from = nodes[ig.h % nodes.length]?.pos;
        if (!from) continue;
        const t = ig.t;
        const arc = Math.sin(t * Math.PI) * 0.16;
        ipos[i * 3] = from.x + (memCenter.x - from.x) * t;
        ipos[i * 3 + 1] = from.y + (memCenter.y - from.y) * t + arc;
        ipos[i * 3 + 2] = from.z + (memCenter.z - from.z) * t;
        const c = new THREE.Color(TONE_COLOR[nodes[ig.h % nodes.length].hub.tone]).lerp(whiteColor, t * 0.85);
        icol[i * 3] = c.r;
        icol[i * 3 + 1] = c.g;
        icol[i * 3 + 2] = c.b;
      }
      igeo.setDrawRange(0, nodes.length ? ingestion.length : 0);
      igeo.attributes.position.needsUpdate = true;
      igeo.attributes.color.needsUpdate = true;

      // ---- CORAÇÃO: batida rítmica. A cada batida um anel expande e o sangue
      // ganha um empurrão (o organismo pulsa como um todo).
      const tSec = now / 1000;
      if (tSec - lastBeat >= HEART_PERIOD) {
        lastBeat = tSec;
        beatPulse = 1;
        const rs = ringState[nextRing];
        rs.t = 0;
        nextRing = (nextRing + 1) % RINGS;
        memPulse = Math.min(1.6, memPulse + 0.5);
      }
      beatPulse = Math.max(0, beatPulse - dt * 1.7);
      for (let i = 0; i < ringMeshes.length; i++) {
        const rs = ringState[i];
        if (rs.t >= 1) {
          (ringMeshes[i].material as THREE.MeshBasicMaterial).opacity = 0;
          continue;
        }
        rs.t = Math.min(1, rs.t + dt * 0.7);
        const scale = 0.6 + rs.t * 3.6;
        ringMeshes[i].scale.setScalar(scale);
        (ringMeshes[i].material as THREE.MeshBasicMaterial).opacity = (1 - rs.t) * 0.32;
      }

      // ---- AGENTES: orbitam o núcleo; alert = mais rápido e mais brilhante.
      for (const ag of agentEntities) {
        const speed = ag.state === "alert" ? 0.5 : ag.state === "working" ? 0.28 : 0.12;
        ag.angle += speed * dt;
        const bob = Math.sin(ag.angle * 2 + tSec) * 0.12;
        ag.pos.set(
          memCenter.x + Math.cos(ag.angle) * AGENT_ORBIT_R,
          memCenter.y + bob,
          memCenter.z + Math.sin(ag.angle) * AGENT_ORBIT_R,
        );
        const beat = 1 + beatPulse * (ag.state === "alert" ? 0.5 : 0.2);
        const bright = ag.state === "idle" ? 0.5 : ag.state === "alert" ? 1 : 0.8;
        ag.core.position.copy(ag.pos);
        ag.halo.position.copy(ag.pos);
        ag.core.scale.setScalar(0.17 * beat);
        ag.halo.scale.setScalar(0.5 * beat);
        (ag.core.material as THREE.SpriteMaterial).opacity = 0.7 + bright * 0.25;
        (ag.halo.material as THREE.SpriteMaterial).opacity = 0.14 + bright * 0.2;
      }

      // ---- NERVOS: sangue do agente → núcleo (alimenta a memória).
      for (let i = 0; i < nerve.length; i++) {
        const nv = nerve[i];
        if (agentEntities.length === 0) break;
        nv.t += nv.sp;
        if (nv.t >= 1) {
          nv.t = 0;
          nv.a = Math.floor(Math.random() * agentEntities.length);
          nv.sp = 0.012 + Math.random() * 0.02;
        }
        const ag = agentEntities[nv.a % agentEntities.length];
        // agentes em espera quase não emitem; alert emitem forte.
        const emit = ag.state === "idle" ? 0.15 : ag.state === "alert" ? 1 : 0.6;
        const t = nv.t;
        const arc = Math.sin(t * Math.PI) * 0.12;
        nvpos[i * 3] = ag.pos.x + (memCenter.x - ag.pos.x) * t;
        nvpos[i * 3 + 1] = ag.pos.y + (memCenter.y - ag.pos.y) * t + arc;
        nvpos[i * 3 + 2] = ag.pos.z + (memCenter.z - ag.pos.z) * t;
        const c = ag.color.clone().lerp(whiteColor, t * 0.8).multiplyScalar(emit);
        nvcol[i * 3] = c.r;
        nvcol[i * 3 + 1] = c.g;
        nvcol[i * 3 + 2] = c.b;
      }
      nvgeo.setDrawRange(0, agentEntities.length ? nerve.length : 0);
      nvgeo.attributes.position.needsUpdate = true;
      nvgeo.attributes.color.needsUpdate = true;

      // Núcleo: respiração + batida do coração + pulso de ingestão.
      memPulse = Math.max(0, memPulse - dt * 1.6);
      const base = memBaseScale();
      const heartKick = beatPulse * beatPulse * 0.28;
      const breathe = 1 + Math.sin(now / 900) * 0.03 + memPulse * 0.18 + heartKick;
      memCore.scale.setScalar(base * 0.8 * breathe);
      memMid.scale.setScalar(base * 1.9 * breathe);
      memOuter.scale.setScalar(base * 3.4 * (1 + memPulse * 0.3 + heartKick));
      (memCore.material as THREE.SpriteMaterial).opacity = 0.85 + Math.max(memPulse, heartKick) * 0.15;

      renderer.render(scene, camera);

      const Wd = window.innerWidth;
      const Hd = window.innerHeight;
      for (const l of labels) {
        tmp.copy(l.node.pos).project(camera);
        if (tmp.z > 1) {
          l.el.style.opacity = "0";
          continue;
        }
        const x = (tmp.x * 0.5 + 0.5) * Wd;
        const y = (-tmp.y * 0.5 + 0.5) * Hd;
        const dist = camera.position.distanceTo(l.node.pos);
        const op = Math.max(0, Math.min(1, 1.6 - dist * 0.32));
        const sc = Math.max(0.5, Math.min(1.25, 1.4 - dist * 0.16));
        l.el.style.transform = `translate(-50%,-50%) translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${sc.toFixed(2)})`;
        l.el.style.opacity = op.toFixed(2);
        l.el.style.zIndex = String(1000 - Math.round(dist * 100));
      }
      for (const l of regionLabels) {
        tmp.copy(l.pos).project(camera);
        if (tmp.z > 1) {
          l.el.style.opacity = "0";
          continue;
        }
        const x = (tmp.x * 0.5 + 0.5) * Wd;
        const y = (-tmp.y * 0.5 + 0.5) * Hd;
        const dist = camera.position.distanceTo(l.pos);
        const op = Math.max(0, Math.min(0.6, 1.4 - dist * 0.2));
        const sc = Math.max(0.7, Math.min(1.6, 1.7 - dist * 0.14));
        l.el.style.transform = `translate(-50%,-50%) translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${sc.toFixed(2)})`;
        l.el.style.opacity = op.toFixed(2);
      }
      // Rótulos dos agentes (nome + papel + métrica), projetados por frame.
      for (const ag of agentEntities) {
        tmp.copy(ag.pos).project(camera);
        if (tmp.z > 1) {
          ag.labelEl.style.opacity = "0";
          continue;
        }
        const x = (tmp.x * 0.5 + 0.5) * Wd;
        const y = (-tmp.y * 0.5 + 0.5) * Hd;
        const dist = camera.position.distanceTo(ag.pos);
        const op = Math.max(0, Math.min(1, 1.7 - dist * 0.28));
        const sc = Math.max(0.55, Math.min(1.15, 1.3 - dist * 0.14));
        ag.labelEl.style.transform = `translate(-50%,-50%) translate(${x.toFixed(1)}px,${(y - 20).toFixed(1)}px) scale(${sc.toFixed(2)})`;
        ag.labelEl.style.opacity = op.toFixed(2);
        ag.labelEl.style.zIndex = String(1200 - Math.round(dist * 100));
      }

      tmp.copy(memLabelPos).project(camera);
      if (tmp.z > 1) {
        memLabel.style.opacity = "0";
      } else {
        const x = (tmp.x * 0.5 + 0.5) * Wd;
        const y = (-tmp.y * 0.5 + 0.5) * Hd;
        const dist = camera.position.distanceTo(memLabelPos);
        memLabel.style.transform = `translate(-50%,0) translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
        memLabel.style.opacity = Math.max(0, Math.min(0.95, 1.7 - dist * 0.22)).toFixed(2);
      }
      raf = requestAnimationFrame(animate);
    };
    animate();

    return () => {
      mounted = false;
      cancelAnimationFrame(raf);
      canvas.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("resize", resize);
      labelsHost.innerHTML = "";
      sprite.dispose();
      ageo.dispose();
      rgeo.dispose();
      hgeo.dispose();
      lgeo.dispose();
      pgeo.dispose();
      igeo.dispose();
      renderer.dispose();
    };
    // Cena montada uma vez; dados vivos chegam via refs (hubsRef/edgesRef).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regions]);

  return (
    <div ref={rootRef} className="brain-immersive">
      <canvas ref={starsRef} className="bi-canvas bi-z1" />
      <div className="bi-glow-overlay" />
      <canvas ref={brainRef} className="bi-canvas bi-z2" />
      <div ref={labelsRef} className="bi-labels" />
      <div className="bi-vignette" />
      <div ref={flashRef} className="bi-flash" />

      <div className="bi-header">
        <div className="bi-brand">
          <div className="bi-brand-icon">
            <BrainCircuit size={21} />
          </div>
          <div>
            <div className="bi-brand-title">Sinapse · Organismo</div>
            <div className="bi-brand-sub">dentro do sistema · o sangue correndo</div>
          </div>
        </div>
        <div className="bi-header-actions">
          <button type="button" className="bi-exit" onClick={onExit}>
            <X size={15} /> Voltar ao painel
          </button>
        </div>
      </div>

      <div className={`bi-chips ${chipsVisible ? "is-visible" : ""}`}>
        {regions.map((r, i) => (
          <button key={r.key} type="button" className="bi-chip" onClick={() => focusRegionRef.current(i)}>
            <span className="bi-chip-dot" style={{ background: r.color, boxShadow: `0 0 8px ${r.color}` }} />
            {r.name}
          </button>
        ))}
      </div>

      <div className="bi-orbs">
        {orbs.map((o) => (
          <div key={o.key} className="bi-orb">
            <span className="bi-orb-dot" style={{ background: o.color }} />
            <span className="bi-orb-value">
              {o.value}
              <span className="bi-orb-unit">{o.unit}</span>
            </span>
            <span className="bi-orb-label">{o.label}</span>
          </div>
        ))}
        {memory && (
          <div className="bi-orb bi-orb-memory">
            <span className="bi-orb-dot" style={{ background: "#b79cff" }} />
            <span className="bi-orb-value">{memory.size.toLocaleString("pt-BR")}</span>
            <span className="bi-orb-label">Memória</span>
          </div>
        )}
      </div>

      <div className="bi-console">
        <div className="bi-console-card">
          <div className="bi-console-head">
            <span className="bi-console-icon">
              <Sparkles size={12} />
            </span>
            <span className="bi-console-title">Sinapse · raciocínio ao vivo</span>
            <span className="bi-console-tag">6 agentes · tempo real</span>
          </div>
          <div className="bi-console-body">
            <span ref={thoughtRef} />
            <span className="bi-caret" />
          </div>
        </div>
      </div>

      <div className={`bi-hint ${chipsVisible ? "is-visible" : ""}`}>
        <span>arraste para orbitar</span>
        <span>scroll para mergulhar · toque numa ilha para focar</span>
      </div>
    </div>
  );
}
