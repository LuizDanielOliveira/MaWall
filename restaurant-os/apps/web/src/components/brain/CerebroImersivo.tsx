import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import * as THREE from "three";
import {
  BrainCircuit,
  Coins,
  Gauge,
  Moon,
  Navigation,
  Sparkles,
  TrendingUp,
  X,
} from "lucide-react";
import type {
  Edge,
  Hub,
  HubTone,
  ImmersiveIntel,
  ImmersiveOrb,
  Region,
} from "./immersive-data";
import type { AgentStatus, Deliberation } from "../../lib/api";
import {
  useImmersiveFrameScheduler,
  useImmersiveRenderPolicy,
} from "../../lib/immersive-performance";
import { readBrainPalette } from "./brain-palette";
import i18n from "../../i18n";

/** Tokens --ros-brain-* materializados (CSS var nao vale no WebGL). O modulo
 *  so carrega ao entrar no cerebro (lazy), com o DOM tokenizado ja montado. */
const BRAIN = readBrainPalette();

const TONE_COLOR: Record<HubTone, string> = {
  danger: BRAIN.danger,
  warn: BRAIN.warm,
  ok: BRAIN.ok,
  neutral: BRAIN.node,
  bar: BRAIN.violet,
};

/** Cor 3D de cada agente da Sinapse. */
const AGENT_HEX: Record<string, string> = {
  info: BRAIN.info,
  violet: BRAIN.violet,
  cyan: BRAIN.cyan,
  accent: BRAIN.accent,
  amber: BRAIN.warm,
  success: BRAIN.ok,
  danger: BRAIN.danger,
};

/** Para onde cada agente projeta seu "nervo" (regiao que ele observa/age). */
const AGENT_REGION: Record<string, string | null> = {
  sentinela: "salao",
  cronista: null, // alimenta o proprio nucleo (memoria)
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
  /** Fase 8-B: % das recomendacoes resolvidas no mundo real (sem clique). */
  resolutionRate: number | null;
  avgResolutionMin: number | null;
  /** Fase 8-A: permanencia mediana aprendida da casa (min). */
  stayMedianMin: number | null;
};

export function CerebroImersivo({
  regions,
  hubs,
  edges,
  orbs,
  thoughts,
  intel,
  memory,
  agents,
  council,
  onExit,
}: {
  regions: Region[];
  hubs: Hub[];
  edges: Edge[];
  orbs: ImmersiveOrb[];
  thoughts: string[];
  intel: ImmersiveIntel;
  memory: BrainMemory | null;
  agents: AgentStatus[];
  council: Deliberation | null;
  onExit: () => void;
}) {
  const { t } = useTranslation();
  const [chipsVisible, setChipsVisible] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const starsRef = useRef<HTMLCanvasElement | null>(null);
  const brainRef = useRef<HTMLCanvasElement | null>(null);
  const labelsRef = useRef<HTMLDivElement | null>(null);
  const flashRef = useRef<HTMLDivElement | null>(null);
  const thoughtRef = useRef<HTMLSpanElement | null>(null);
  const deliberationRef = useRef<HTMLDivElement | null>(null);

  // Dados vivos: refs (nao disparam nem esperam re-render da cena 3D).
  const hubsRef = useRef<Hub[]>(hubs);
  const edgesRef = useRef<Edge[]>(edges);
  const memoryRef = useRef<BrainMemory | null>(memory);
  const agentsRef = useRef<AgentStatus[]>(agents);
  const councilRef = useRef<Deliberation | null>(council);
  hubsRef.current = hubs;
  edgesRef.current = edges;
  memoryRef.current = memory;
  agentsRef.current = agents;
  councilRef.current = council;

  const {
    dpr,
    isDocumentVisible,
    prefersReducedMotion,
    shouldAnimate,
  } = useImmersiveRenderPolicy();
  const { requestFrame, subscribeFrame } =
    useImmersiveFrameScheduler(shouldAnimate);

  const enterRef = useRef<() => void>(() => {});
  const starsWarpRef = useRef<() => void>(() => {});
  const focusRegionRef = useRef<(i: number) => void>(() => {});

  // Entra automaticamente ao montar: o "de fora" ja e o painel claro
  // (BrainDashboard); este componente E o "de dentro".
  useEffect(() => {
    enterRef.current();
    if (!prefersReducedMotion) starsWarpRef.current();
    if (prefersReducedMotion) {
      setChipsVisible(true);
      return;
    }
    const timer = window.setTimeout(() => setChipsVisible(true), 1300);
    return () => window.clearTimeout(timer);
  }, [prefersReducedMotion]);

  useEffect(() => {
    requestFrame();
  }, [agents, council, edges, hubs, memory, requestFrame]);

  // ---- Typewriter do console de raciocinio, sobre pensamentos reais ----
  useEffect(() => {
    if (!thoughts.length) return;
    const el = thoughtRef.current;
    if (prefersReducedMotion) {
      if (el) el.textContent = thoughts[0];
      return;
    }
    if (!isDocumentVisible) return;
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
  }, [isDocumentVisible, prefersReducedMotion, thoughts]);

  // ---- Estrelas de fundo (canvas 2D) + efeito de warp ----
  useEffect(() => {
    const canvas = starsRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    const resize = () => {
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      requestFrame();
    };
    resize();
    window.addEventListener("resize", resize);

    const palette = BRAIN.stars;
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

    let warping = false;
    let warpStart = 0;
    starsWarpRef.current = () => {
      if (prefersReducedMotion) {
        warping = false;
        if (flashRef.current) flashRef.current.style.opacity = "0";
        requestFrame();
        return;
      }
      warping = true;
      warpStart = performance.now();
      requestFrame();
    };

    const t0 = performance.now();
    const drawStars = (frameTime: number) => {
      const t = (frameTime - t0) / 1000;
      const W = canvas.width;
      const H = canvas.height;
      ctx.clearRect(0, 0, W, H);

      if (warping) {
        const p = Math.min(1, (frameTime - warpStart) / 1500);
        if (streaks.length < 220) {
          for (let k = 0; k < 12; k++) {
            streaks.push({
              a: Math.random() * 6.28,
              d: Math.random() * 0.15,
              v: 0.006 + Math.random() * 0.02,
              len: 0,
            });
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
        for (let i = streaks.length - 1; i >= 0; i--)
          if (streaks[i].d > 0.8) streaks.splice(i, 1);
        if (flashRef.current)
          flashRef.current.style.opacity = (
            Math.sin(Math.min(1, p / 0.9) * Math.PI) * 0.85
          ).toFixed(3);
        if (p >= 1) {
          warping = false;
          streaks.length = 0;
          if (flashRef.current) flashRef.current.style.opacity = "0";
        }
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
    };
    const unsubscribeFrame = subscribeFrame(drawStars);
    requestFrame();

    return () => {
      unsubscribeFrame();
      window.removeEventListener("resize", resize);
    };
  }, [dpr, prefersReducedMotion, requestFrame, subscribeFrame]);

  // ---- Universo 3D (WebGL) ----
  useEffect(() => {
    const canvas = brainRef.current;
    const labelsHost = labelsRef.current;
    if (!canvas || !labelsHost) return;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
    });
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight, false);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x05080f, 0.13);
    const camera = new THREE.PerspectiveCamera(
      55,
      window.innerWidth / window.innerHeight,
      0.05,
      100,
    );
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
      const cc = (pick < 0.5 ? white : pick < 0.8 ? cyan : indigo)
        .clone()
        .multiplyScalar(0.55 + Math.random() * 0.45);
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
        new THREE.PointsMaterial({
          size: 0.028,
          map: sprite,
          vertexColors: true,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          sizeAttenuation: true,
          opacity: 0.9,
        }),
      ),
    );
    ambGroup.add(
      new THREE.Points(
        ageo,
        new THREE.PointsMaterial({
          size: 0.08,
          map: sprite,
          vertexColors: true,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          sizeAttenuation: true,
          opacity: 0.08,
        }),
      ),
    );
    scene.add(ambGroup);

    // Ilhas-regiao: glow suave + rotulo.
    const regions3D = regions.map((r) => ({
      ...r,
      pos: new THREE.Vector3(...r.center),
    }));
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
        new THREE.PointsMaterial({
          size: 1.05,
          map: sprite,
          vertexColors: true,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          sizeAttenuation: true,
          opacity: 0.14,
        }),
      ),
    );

    // ---- Nucleo de MEMORIA: para onde os dados vao depois de usados. ----
    // Cresce com o conhecimento real (decisoes + vereditos) e pulsa a cada
    // ingestao. E o "aprendizado" visivel: neuronios → nucleo → memoria.
    const memCenter = new THREE.Vector3(0, 0, 0);
    const makeMemSprite = (color: number, opacity: number) => {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: sprite,
          color,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          opacity,
        }),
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

    // ---- CORPO DO CEREBRO: osso (esqueleto de lattice) + carne (membrana
    // translucida). O organismo ganha VOLUME — nao e mais so um ponto de luz.
    // A carne respira com o coracao; o esqueleto gira devagar, vivo.
    const brainBody = new THREE.Group();
    brainBody.rotation.z = 0.25;
    scene.add(brainBody);

    // Osso: duas cascas de lattice (o esqueleto que sustenta a memoria).
    const boneMatA = new THREE.LineBasicMaterial({
      color: 0x9aa6ff,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const boneMatB = new THREE.LineBasicMaterial({
      color: 0x7f8fe0,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const boneGeoA = new THREE.WireframeGeometry(
      new THREE.IcosahedronGeometry(0.62, 1),
    );
    const boneA = new THREE.LineSegments(boneGeoA, boneMatA);
    const boneGeoB = new THREE.WireframeGeometry(
      new THREE.IcosahedronGeometry(0.5, 1),
    );
    const boneB = new THREE.LineSegments(boneGeoB, boneMatB);
    boneB.rotation.y = 0.7;
    brainBody.add(boneA, boneB);

    // Carne: membrana que envolve o esqueleto e pulsa com o batimento.
    const fleshMat = new THREE.MeshBasicMaterial({
      color: 0x6f9bff,
      transparent: true,
      opacity: 0.05,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.BackSide,
    });
    const fleshGeo = new THREE.IcosahedronGeometry(0.74, 3);
    const flesh = new THREE.Mesh(fleshGeo, fleshMat);
    brainBody.add(flesh);

    // Pacotes de ingestao: cada dado usado viaja do seu hub ate o nucleo.
    const ING = 120;
    const ingestion = Array.from({ length: ING }, () => ({
      h: 0,
      t: Math.random(),
      sp: 0.003 + Math.random() * 0.007,
    }));
    const ipos = new Float32Array(ING * 3);
    const icol = new Float32Array(ING * 3);
    const igeo = new THREE.BufferGeometry();
    igeo.setAttribute("position", new THREE.BufferAttribute(ipos, 3));
    igeo.setAttribute("color", new THREE.BufferAttribute(icol, 3));
    scene.add(
      new THREE.Points(
        igeo,
        new THREE.PointsMaterial({
          size: 0.06,
          map: sprite,
          vertexColors: true,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          sizeAttenuation: true,
          opacity: 0.9,
        }),
      ),
    );
    const whiteColor = new THREE.Color(0xffffff);

    // ---- AGENTES da Sinapse: 6 entidades vivas orbitando o nucleo. Cada uma
    // e um servico real; o estado (alert/working/idle) vem do backend e muda
    // o brilho, a velocidade da orbita e a intensidade do nervo ate o nucleo.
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
      new THREE.MeshBasicMaterial({
        color: 0x8f9dff,
        transparent: true,
        opacity: 0.12,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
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
        const hex = AGENT_HEX[agent.tone] ?? BRAIN.accent;
        const color = new THREE.Color(hex);
        const core = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: sprite,
            color,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            opacity: 0.95,
          }),
        );
        const halo = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: sprite,
            color,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            opacity: 0.3,
          }),
        );
        scene.add(core, halo);
        const el = document.createElement("div");
        el.className = `bi-agent-lbl state-${agent.state}`;
        el.style.color = hex;
        el.style.setProperty("--agent", hex);
        const dot = document.createElement("b");
        const name = document.createElement("span");
        name.className = "bi-agent-nm";
        const role = document.createElement("span");
        role.className = "bi-agent-rl";
        el.append(dot, name, role);
        labelsHost.appendChild(el);
        name.textContent = agent.name;
        role.textContent = `${agent.role} · ${agent.metric}`;
        const regionKey = AGENT_REGION[agent.key] ?? null;
        const regionPos = regionKey
          ? (regions3D.find((r) => r.key === regionKey)?.pos ?? null)
          : null;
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
    const agentSig = () =>
      agentsRef.current.map((a) => `${a.key}:${a.state}:${a.metric}`).join("|");
    let lastAgentSig = agentSig();

    // ---- Coracao: o nucleo bate num ritmo. A batida pulsa o proprio nucleo e
    // da um empurrao no sangue (sem anel expandindo — so o pulso interno).
    const HEART_PERIOD = 1.5;
    let lastBeat = -HEART_PERIOD;
    let beatPulse = 0;

    // ---- Nervos: fluxo agente → nucleo (o agente alimentando a memoria).
    const NERVE = 96;
    const nerve = Array.from({ length: NERVE }, () => ({
      a: 0,
      t: Math.random(),
      sp: 0.012 + Math.random() * 0.02,
    }));
    const nvpos = new Float32Array(NERVE * 3);
    const nvcol = new Float32Array(NERVE * 3);
    const nvgeo = new THREE.BufferGeometry();
    nvgeo.setAttribute("position", new THREE.BufferAttribute(nvpos, 3));
    nvgeo.setAttribute("color", new THREE.BufferAttribute(nvcol, 3));
    scene.add(
      new THREE.Points(
        nvgeo,
        new THREE.PointsMaterial({
          size: 0.075,
          map: sprite,
          vertexColors: true,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          sizeAttenuation: true,
          opacity: 0.95,
        }),
      ),
    );

    // ---- CONSELHO ao vivo: a deliberacao REAL acontecendo no organismo.
    // Percorre os passos em ordem; o agente que "fala" acende, e quando ele
    // responde a outro (addressed) um arco de sinapse liga os dois com um
    // pulso viajando. E literalmente ver os agentes trabalhando juntos.
    const COUNCIL_STEP_MS = 2400;
    let councilIdx = 0;
    let councilStepAt = performance.now();
    let councilSig = "";
    let lastCaptionIdx = -1;
    const ARC_SEG = 26;
    const arcPos = new Float32Array(ARC_SEG * 3);
    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute("position", new THREE.BufferAttribute(arcPos, 3));
    const arcLine = new THREE.Line(
      arcGeo,
      new THREE.LineBasicMaterial({
        color: 0xdfeaff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    scene.add(arcLine);
    const arcPulse = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: sprite,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    arcPulse.scale.setScalar(0.16);
    scene.add(arcPulse);
    const arcTmpMid = new THREE.Vector3();
    const bezier = (
      out: THREE.Vector3,
      a: THREE.Vector3,
      m: THREE.Vector3,
      b: THREE.Vector3,
      t: number,
    ) => {
      const it = 1 - t;
      out.set(
        it * it * a.x + 2 * it * t * m.x + t * t * b.x,
        it * it * a.y + 2 * it * t * m.y + t * t * b.y,
        it * it * a.z + 2 * it * t * m.z + t * t * b.z,
      );
    };

    // Rotulo da memoria (HTML projetado, atualizado com dados reais).
    // Texto via i18n.t em tempo de sync (a cada ~2.5s), nunca por frame.
    const memLabel = document.createElement("div");
    memLabel.className = "bi-mem-lbl";
    labelsHost.appendChild(memLabel);
    const memLabelPos = new THREE.Vector3(0, -0.62, 0);
    const updateMemLabel = () => {
      const mem = memoryRef.current;
      const title = i18n.t("brainImmersive.memoryLabel.title");
      if (!mem) {
        memLabel.textContent = title;
        return;
      }
      const acc =
        mem.acceptanceRate != null
          ? ` · ${i18n.t("brainImmersive.memoryLabel.acceptance", { pct: Math.round(mem.acceptanceRate * 100) })}`
          : "";
      const summary = document.createElement("span");
      summary.textContent =
        i18n.t("brainImmersive.memoryLabel.summary", {
          records: mem.size.toLocaleString("pt-BR"),
          decisions: mem.decisions.toLocaleString("pt-BR"),
          feedbacks: mem.feedbacks.toLocaleString("pt-BR"),
        }) + acc;
      const children: Node[] = [document.createTextNode(title), summary];
      if (mem.resolutionRate != null) {
        const resolution = document.createElement("span");
        resolution.textContent = mem.avgResolutionMin
          ? i18n.t("brainImmersive.memoryLabel.resolvedRealWithTime", {
              pct: Math.round(mem.resolutionRate * 100),
              minutes: mem.avgResolutionMin,
            })
          : i18n.t("brainImmersive.memoryLabel.resolvedReal", {
              pct: Math.round(mem.resolutionRate * 100),
            });
        children.push(resolution);
      }
      if (mem.stayMedianMin != null) {
        const pattern = document.createElement("span");
        pattern.textContent = i18n.t("brainImmersive.memoryLabel.stayPattern", {
          minutes: mem.stayMedianMin,
        });
        children.push(pattern);
      }
      memLabel.replaceChildren(...children);
    };
    updateMemLabel();

    // Hubs: posicao fixa por id (jitter estavel dentro da regiao).
    const jitterById = new Map<string, THREE.Vector3>();
    function nodeFor(hub: Hub): HubNode {
      const region =
        regions3D.find((r) => r.key === hub.region) ?? regions3D[0];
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
      new THREE.PointsMaterial({
        size: 0.17,
        map: sprite,
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
        opacity: 1,
      }),
    );
    const hubHalo = new THREE.Points(
      hgeo,
      new THREE.PointsMaterial({
        size: 0.36,
        map: sprite,
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
        opacity: 0.26,
      }),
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
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    scene.add(lines);

    const P = 240;
    const packets = Array.from({ length: P }, () => ({
      e: 0,
      t: Math.random(),
      sp: 0.004 + Math.random() * 0.012,
    }));
    const ppos = new Float32Array(P * 3);
    const pcol = new Float32Array(P * 3);
    const pgeo = new THREE.BufferGeometry();
    pgeo.setAttribute("position", new THREE.BufferAttribute(ppos, 3));
    pgeo.setAttribute("color", new THREE.BufferAttribute(pcol, 3));
    scene.add(
      new THREE.Points(
        pgeo,
        new THREE.PointsMaterial({
          size: 0.085,
          map: sprite,
          vertexColors: true,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          sizeAttenuation: true,
          opacity: 1,
        }),
      ),
    );

    // Rotulos HTML projetados por frame.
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
        const dot = document.createElement("b");
        dot.style.background = col;
        dot.style.boxShadow = `0 0 8px ${col}`;
        const nm = document.createElement("span");
        nm.className = "bi-lbl-nm";
        const mt = document.createElement("span");
        mt.className = "bi-lbl-mt";
        mt.style.color = BRAIN.muted;
        mt.style.fontSize = "10px";
        const bar = document.createElement("i");
        bar.className = "bi-lbl-bar";
        el.append(dot, nm, mt, bar);
        labelsHost!.appendChild(el);
        nm.textContent = hub.name;
        mt.textContent = `· ${hub.message}`;
        bar.style.width = `${Math.round(hub.progress * 100)}%`;
        return { el, node: { hub, pos }, dot, nm, mt, bar };
      });
    }
    rebuildLabels();

    // Controles de orbita (arrastar + scroll) + foco por regiao.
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
      requestFrame();
    };
    enterRef.current = () => {
      if (prefersReducedMotion) {
        warp = false;
        targetRad = 1.75;
        rad = 1.75;
        requestFrame();
        return;
      }
      warp = true;
      warpStart = performance.now();
      warpFromRad = rad;
      targetRad = 1.75;
      requestFrame();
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
      requestFrame();
    };
    const onUp = () => {
      dragging = false;
      if (rootRef.current) rootRef.current.style.cursor = "grab";
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      targetRad = Math.max(
        0.6,
        Math.min(7.5, targetRad * (1 + e.deltaY * 0.0011)),
      );
      requestFrame();
    };
    canvas.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    const resize = () => {
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      requestFrame();
    };
    window.addEventListener("resize", resize);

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
        .filter(
          (pair): pair is [number, number] =>
            pair[0] != null && pair[1] != null,
        )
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
        p.e = validEdges.length
          ? Math.floor(Math.random() * validEdges.length)
          : 0;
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

    const animate = (now: number) => {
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
      camera.position.set(
        target.x + rad * sp * Math.sin(az),
        target.y + rad * Math.cos(pol),
        target.z + rad * sp * Math.cos(az),
      );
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

      // Ingestao: dado usado viaja hub → nucleo (aprendizado visivel).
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
        const c = new THREE.Color(
          TONE_COLOR[nodes[ig.h % nodes.length].hub.tone],
        ).lerp(whiteColor, t * 0.85);
        icol[i * 3] = c.r;
        icol[i * 3 + 1] = c.g;
        icol[i * 3 + 2] = c.b;
      }
      igeo.setDrawRange(0, nodes.length ? ingestion.length : 0);
      igeo.attributes.position.needsUpdate = true;
      igeo.attributes.color.needsUpdate = true;

      // ---- CORACAO: batida ritmica. A cada batida o nucleo pulsa e o sangue
      // ganha um empurrao (o organismo pulsa como um todo — sem anel).
      const tSec = now / 1000;
      if (tSec - lastBeat >= HEART_PERIOD) {
        lastBeat = tSec;
        beatPulse = 1;
        memPulse = Math.min(1.6, memPulse + 0.5);
      }
      beatPulse = Math.max(0, beatPulse - dt * 1.7);

      // ---- CONSELHO ao vivo: qual agente esta "falando" agora e a quem responde.
      const council = councilRef.current;
      let speakerKey: string | null = null;
      let addressedKey: string | null = null;
      let stepLocalT = 0;
      if (council && council.steps.length) {
        const sig = council.steps.map((s) => s.agentKey).join(">");
        if (sig !== councilSig) {
          councilSig = sig;
          councilIdx = 0;
          councilStepAt = now;
          lastCaptionIdx = -1;
        }
        if (now - councilStepAt > COUNCIL_STEP_MS) {
          councilIdx = (councilIdx + 1) % council.steps.length;
          councilStepAt = now;
        }
        stepLocalT = Math.min(1, (now - councilStepAt) / COUNCIL_STEP_MS);
        const step = council.steps[councilIdx];
        speakerKey = step.agentKey;
        addressedKey = step.addressed ?? null;
        // Legenda sincronizada (atualiza so na virada do passo, nao a cada frame).
        if (councilIdx !== lastCaptionIdx && deliberationRef.current) {
          lastCaptionIdx = councilIdx;
          const hex = AGENT_HEX[step.tone] ?? BRAIN.accent;
          const indicator = document.createElement("i");
          indicator.style.background = hex;
          indicator.style.boxShadow = `0 0 10px ${hex}`;
          const speaker = document.createElement("b");
          speaker.style.color = hex;
          speaker.textContent = step.agentName;
          const act = document.createElement("em");
          act.textContent = step.act;
          const text = document.createElement("span");
          text.textContent = step.text;
          const content: Node[] = [
            indicator,
            speaker,
            document.createTextNode(" "),
            act,
          ];
          if (step.addressed) {
            const addressed = document.createElement("u");
            addressed.textContent = `→ ${step.addressed}`;
            content.push(document.createTextNode(" "), addressed);
          }
          content.push(text);
          deliberationRef.current.replaceChildren(...content);
        }
      }

      // ---- AGENTES: orbitam o nucleo; alert = mais rapido e mais brilhante.
      // O agente que fala no Conselho ganha um destaque forte (pulso vivo).
      for (const ag of agentEntities) {
        const speed =
          ag.state === "alert" ? 0.5 : ag.state === "working" ? 0.28 : 0.12;
        ag.angle += speed * dt;
        const bob = Math.sin(ag.angle * 2 + tSec) * 0.12;
        ag.pos.set(
          memCenter.x + Math.cos(ag.angle) * AGENT_ORBIT_R,
          memCenter.y + bob,
          memCenter.z + Math.sin(ag.angle) * AGENT_ORBIT_R,
        );
        const isSpeaking = ag.key === speakerKey;
        const isAddressed = ag.key === addressedKey;
        const speakBoost = isSpeaking ? 0.5 : isAddressed ? 0.28 : 0;
        const beat = 1 + speakBoost;
        const bright =
          ag.state === "idle" ? 0.5 : ag.state === "alert" ? 1 : 0.8;
        ag.core.position.copy(ag.pos);
        ag.halo.position.copy(ag.pos);
        ag.core.scale.setScalar(0.17 * beat);
        ag.halo.scale.setScalar(0.5 * beat);
        (ag.core.material as THREE.SpriteMaterial).opacity = Math.min(
          1,
          0.7 + bright * 0.25 + speakBoost * 0.4,
        );
        (ag.halo.material as THREE.SpriteMaterial).opacity =
          0.14 + bright * 0.2 + speakBoost * 0.35;
        if (ag.labelEl) ag.labelEl.classList.toggle("is-speaking", isSpeaking);
      }

      // Arco de sinapse: liga quem fala a quem ele responde (a colaboracao
      // visivel), com um pulso branco viajando de um agente ao outro.
      const arcMat = arcLine.material as THREE.LineBasicMaterial;
      const pulseMat = arcPulse.material as THREE.SpriteMaterial;
      const speaker = speakerKey
        ? agentEntities.find((a) => a.key === speakerKey)
        : null;
      const addressed = addressedKey
        ? agentEntities.find((a) => a.key === addressedKey)
        : null;
      if (speaker && addressed) {
        arcTmpMid
          .copy(speaker.pos)
          .add(addressed.pos)
          .multiplyScalar(0.5)
          .multiplyScalar(1.4);
        for (let s = 0; s < ARC_SEG; s++) {
          bezier(tmp, speaker.pos, arcTmpMid, addressed.pos, s / (ARC_SEG - 1));
          arcPos[s * 3] = tmp.x;
          arcPos[s * 3 + 1] = tmp.y;
          arcPos[s * 3 + 2] = tmp.z;
        }
        arcGeo.setDrawRange(0, ARC_SEG);
        arcGeo.attributes.position.needsUpdate = true;
        const fade = Math.sin(Math.min(1, stepLocalT * 1.3) * Math.PI);
        arcMat.opacity = 0.55 * fade;
        const pt = Math.min(1, stepLocalT * 1.25);
        bezier(tmp, speaker.pos, arcTmpMid, addressed.pos, pt);
        arcPulse.position.copy(tmp);
        pulseMat.opacity = 0.9 * fade;
      } else {
        arcMat.opacity *= 0.86;
        pulseMat.opacity *= 0.86;
      }

      // ---- NERVOS: sangue do agente → nucleo (alimenta a memoria).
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
        // agentes em espera quase nao emitem; alert emitem forte.
        const emit =
          ag.state === "idle" ? 0.15 : ag.state === "alert" ? 1 : 0.6;
        const t = nv.t;
        const arc = Math.sin(t * Math.PI) * 0.12;
        nvpos[i * 3] = ag.pos.x + (memCenter.x - ag.pos.x) * t;
        nvpos[i * 3 + 1] = ag.pos.y + (memCenter.y - ag.pos.y) * t + arc;
        nvpos[i * 3 + 2] = ag.pos.z + (memCenter.z - ag.pos.z) * t;
        const c = ag.color
          .clone()
          .lerp(whiteColor, t * 0.8)
          .multiplyScalar(emit);
        nvcol[i * 3] = c.r;
        nvcol[i * 3 + 1] = c.g;
        nvcol[i * 3 + 2] = c.b;
      }
      nvgeo.setDrawRange(0, agentEntities.length ? nerve.length : 0);
      nvgeo.attributes.position.needsUpdate = true;
      nvgeo.attributes.color.needsUpdate = true;

      // Nucleo (MEMORIA VIVA): ESTAVEL — cresce so com o tamanho real da
      // memoria, sem pulsar (o batimento saiu a pedido do usuario).
      memPulse = Math.max(0, memPulse - dt * 1.6);
      const base = memBaseScale();
      memCore.scale.setScalar(base * 0.8);
      memMid.scale.setScalar(base * 1.9);
      memOuter.scale.setScalar(base * 3.4);
      (memCore.material as THREE.SpriteMaterial).opacity = 0.9;

      // Corpo: o esqueleto (osso) gira devagar; a carne (membrana) fica
      // ESTAVEL — sem respirar/pulsar (so o giro e vivo).
      brainBody.rotation.y += dt * 0.12;
      boneB.rotation.y -= dt * 0.09;
      boneB.rotation.x += dt * 0.05;
      // Fica sempre confortavelmente dentro da orbita dos agentes (1.05).
      const bodyScale = Math.min(1.18, base * 1.12);
      brainBody.scale.setScalar(bodyScale);
      flesh.scale.setScalar(1);
      fleshMat.opacity = 0.06;
      boneMatA.opacity = 0.22;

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
      // Rotulos dos agentes (nome + papel + metrica), projetados por frame.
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
        memLabel.style.opacity = Math.max(
          0,
          Math.min(0.95, 1.7 - dist * 0.22),
        ).toFixed(2);
      }
    };
    const unsubscribeFrame = subscribeFrame(animate);
    requestFrame();

    return () => {
      unsubscribeFrame();
      canvas.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("resize", resize);
      labelsHost.replaceChildren();
      sprite.dispose();
      ageo.dispose();
      rgeo.dispose();
      hgeo.dispose();
      lgeo.dispose();
      pgeo.dispose();
      igeo.dispose();
      nvgeo.dispose();
      boneGeoA.dispose();
      boneGeoB.dispose();
      fleshGeo.dispose();
      arcGeo.dispose();
      renderer.dispose();
    };
    // Cena montada uma vez; dados vivos chegam via refs (hubsRef/edgesRef).
  }, [dpr, prefersReducedMotion, regions, requestFrame, subscribeFrame]);

  return (
    <div
      ref={rootRef}
      className="brain-immersive"
      data-render-mode={shouldAnimate ? "continuous" : "on-demand"}
    >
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
            <div className="bi-brand-title">{t("brainImmersive.header.title")}</div>
            <div className="bi-brand-sub">
              {t("brainImmersive.header.subtitle")}
            </div>
          </div>
        </div>
        <div className="bi-header-actions">
          <button type="button" className="bi-exit" onClick={onExit}>
            <X size={15} /> {t("brainImmersive.header.exit")}
          </button>
        </div>
      </div>

      <div className={`bi-chips ${chipsVisible ? "is-visible" : ""}`}>
        {regions.map((r, i) => (
          <button
            key={r.key}
            type="button"
            className="bi-chip"
            onClick={() => focusRegionRef.current(i)}
          >
            <span
              className="bi-chip-dot"
              style={{ background: r.color, boxShadow: `0 0 8px ${r.color}` }}
            />
            {r.name}
          </button>
        ))}
      </div>

      <IntelPanel intel={intel} />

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
            <span className="bi-orb-dot" style={{ background: BRAIN.violet }} />
            <span className="bi-orb-value">
              {memory.size.toLocaleString("pt-BR")}
            </span>
            <span className="bi-orb-label">{t("brainImmersive.orbs.memory")}</span>
          </div>
        )}
      </div>

      <div className="bi-console">
        <div className="bi-console-card">
          <div className="bi-console-head">
            <span className="bi-console-icon">
              <Sparkles size={12} />
            </span>
            <span className="bi-console-title">
              {t("brainImmersive.console.title")}
            </span>
            <span className="bi-console-tag">{t("brainImmersive.console.tag")}</span>
          </div>
          <div
            className="bi-console-flow"
            aria-label={t("brainImmersive.console.flowAria")}
          >
            <span>
              <b>{t("brainImmersive.console.inputLabel")}</b>{" "}
              {t("brainImmersive.console.inputDetail")}
            </span>
            <i>→</i>
            <span>
              <b>{t("brainImmersive.console.decisionLabel")}</b>{" "}
              {t("brainImmersive.console.decisionDetail")}
            </span>
            <i>→</i>
            <span>
              <b>{t("brainImmersive.console.outputLabel")}</b>{" "}
              {t("brainImmersive.console.outputDetail")}
            </span>
          </div>
          <div className="bi-console-body">
            <span ref={thoughtRef} />
            <span className="bi-caret" />
          </div>
        </div>
      </div>

      <div className={`bi-hint ${chipsVisible ? "is-visible" : ""}`}>
        <span>{t("brainImmersive.hint.drag")}</span>
        <span>{t("brainImmersive.hint.scroll")}</span>
      </div>
    </div>
  );
}

function fmtMoney(cents: number): string {
  return `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;
}
function fmtMin(min: number): string {
  if (min < 60) return `${min}min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m > 0 ? `${h}h${m}` : `${h}h`;
}

/**
 * HUD de INTELIGENCIA dentro do organismo: tudo que a Sinapse mediu/aprendeu,
 * com dado real — impacto economico (Passo 3), credito por contexto (Passo 2,
 * bandit), confianca (metacognicao), descobertas (sono) e iniciativa.
 */
function IntelPanel({ intel }: { intel: ImmersiveIntel }) {
  const { t } = useTranslation();
  const hasArms = intel.arms.length > 0;
  return (
    <aside className="bi-intel" aria-label={t("brainImmersive.intel.aria")}>
      <div className="bi-intel-head">
        <span className="bi-intel-pulse" />
        {t("brainImmersive.intel.title")}
      </div>

      {intel.impact && (
        <div className="bi-intel-impact">
          <div className="bi-intel-impact-icon">
            <Coins size={16} />
          </div>
          <div className="bi-intel-impact-body">
            <span className="bi-intel-impact-label">
              {t("brainImmersive.intel.impactWindow", {
                days: intel.impact.windowDays,
              })}
            </span>
            <strong className="bi-intel-impact-money">
              {fmtMoney(intel.impact.realizedCents)}
            </strong>
            <span className="bi-intel-impact-sub">
              {t("brainImmersive.intel.impactSub", {
                time: fmtMin(intel.impact.realizedMinutes),
                rate:
                  intel.impact.hitRate != null
                    ? Math.round(intel.impact.hitRate * 100)
                    : "—",
              })}
            </span>
          </div>
        </div>
      )}

      {hasArms && (
        <div className="bi-intel-block">
          <span className="bi-intel-block-title">
            <TrendingUp size={12} /> {t("brainImmersive.intel.whatWorks")}
          </span>
          {intel.arms.map((a) => {
            const pct = Math.round(a.rate * 100);
            const tone = pct >= 60 ? "ok" : pct >= 40 ? "mid" : "low";
            return (
              <div
                key={`${a.label}-${a.bucket}`}
                className={`bi-intel-arm is-${tone}`}
              >
                <span className="bi-intel-arm-name">
                  {a.label} · {a.bucket}
                </span>
                <span className="bi-intel-arm-bar">
                  <i style={{ width: `${pct}%` }} />
                </span>
                <span className="bi-intel-arm-pct">{pct}%</span>
              </div>
            );
          })}
        </div>
      )}

      {intel.autonomy.length > 0 && (
        <div className="bi-intel-block">
          <span className="bi-intel-block-title">
            <Gauge size={12} /> {t("brainImmersive.intel.autonomy")}
          </span>
          {intel.autonomy.map((r) => (
            <div key={r.label} className={`bi-intel-auton dir-${r.direction}`}>
              <span className="bi-intel-auton-name">{r.label}</span>
              <span className="bi-intel-auton-ladder">
                {[0, 1, 2, 3, 4].map((i) => (
                  <i
                    key={i}
                    className={
                      i === r.stepIndex ? "on" : i < r.stepIndex ? "fill" : ""
                    }
                  />
                ))}
              </span>
              <span className="bi-intel-auton-lvl">
                {r.direction === "up" && "▲"}
                {r.direction === "down" && "▼"} {r.levelLabel}
              </span>
            </div>
          ))}
        </div>
      )}

      {intel.delivery &&
        (intel.delivery.dispatched > 0 || intel.delivery.pending > 0) && (
          <div className="bi-intel-block">
            <span className="bi-intel-block-title">
              <Navigation size={12} /> {t("brainImmersive.intel.routes")}
            </span>
            <div className="bi-intel-deliv">
              <span>
                <b>{intel.delivery.dispatched}</b>{" "}
                {t("brainImmersive.intel.enRoute")}
              </span>
              <span>
                <b>{intel.delivery.pending}</b>{" "}
                {t("brainImmersive.intel.pendingDeliveries")}
              </span>
              <span>
                <b>{intel.delivery.routeKm}</b>{" "}
                {t("brainImmersive.intel.routedKm")}
              </span>
            </div>
          </div>
        )}

      <div className="bi-intel-stats">
        <div className="bi-intel-stat">
          <Gauge size={13} />
          <strong>
            {intel.confidence != null
              ? `${Math.round(intel.confidence * 100)}%`
              : "—"}
          </strong>
          <span>{t("brainImmersive.intel.confidence")}</span>
        </div>
        <div className="bi-intel-stat">
          <Moon size={13} />
          <strong>{intel.hypotheses}</strong>
          <span>{t("brainImmersive.intel.discoveries")}</span>
        </div>
        <div className="bi-intel-stat">
          <Sparkles size={13} />
          <strong>{intel.nudges}</strong>
          <span>{t("brainImmersive.intel.initiatives")}</span>
        </div>
        {intel.fillsInMin != null && (
          <div className="bi-intel-stat">
            <TrendingUp size={13} />
            <strong>~{intel.fillsInMin}min</strong>
            <span>{t("brainImmersive.intel.fillsIn")}</span>
          </div>
        )}
      </div>
    </aside>
  );
}
